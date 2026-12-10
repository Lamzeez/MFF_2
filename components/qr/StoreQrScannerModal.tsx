import React, { useEffect, useMemo, useRef, useState } from "react";
import { View, Text, ScrollView, Pressable, Modal, StyleSheet, Platform, TextInput, ActivityIndicator } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { calculateHaversineDistanceKm } from "../../lib/geo-serviceability";

type ExpoCameraModule = {
  CameraView: React.ComponentType<any>;
  useCameraPermissions: () => [
    { granted: boolean; canAskAgain?: boolean } | null,
    () => Promise<{ granted: boolean; canAskAgain?: boolean } | null>,
  ];
};

let cachedCameraModule: ExpoCameraModule | null | undefined;

function hasNativeExpoCamera(): boolean {
  if (Platform.OS === "web") return true;
  try {
    if ((globalThis as any)?.expo?.modules?.ExpoCamera) return true;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const core = require("expo-modules-core");
    if (typeof core?.requireOptionalNativeModule === "function") {
      return Boolean(core.requireOptionalNativeModule("ExpoCamera"));
    }
  } catch {
    // Ignore missing native module registry
  }
  return false;
}

function getExpoCameraModule(): ExpoCameraModule | null {
  if (cachedCameraModule !== undefined) return cachedCameraModule;
  if (!hasNativeExpoCamera()) {
    cachedCameraModule = null;
    return null;
  }
  try {
    // Lazy-load only after verifying ExpoCamera exists in the native binary.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require("expo-camera");
    if (mod?.CameraView && typeof mod?.useCameraPermissions === "function") {
      cachedCameraModule = mod as ExpoCameraModule;
      return cachedCameraModule;
    }
    cachedCameraModule = null;
  } catch {
    cachedCameraModule = null;
  }
  return cachedCameraModule;
}

export interface QrCheckInStoreOption {
  id?: string;
  name: string;
  barangay?: string;
  category?: string;
  latitude?: number | null;
  longitude?: number | null;
  checkinQrToken?: string | null;
}

/** Outcome of a check-in attempt — the modal closes only on `ok: true`. */
export type QrCheckInResult = { ok: true } | { ok: false; message: string };

interface StoreQrScannerModalProps {
  visible: boolean;
  onClose: () => void;
  userName?: string;
  stores?: QrCheckInStoreOption[];
  /** Device location used to rank nearby restaurants nearest-first. */
  userLocation?: { latitude: number; longitude: number } | null;
  onPerformCheckIn: (storeName: string, storeId?: string) => Promise<QrCheckInResult>;
}

const NEARBY_RESTAURANTS_LIMIT = 7;

type RankedQrStore = QrCheckInStoreOption & { distanceKm: number | null };

function formatDistanceAway(distanceKm: number): string {
  if (distanceKm < 1) return `${Math.round(distanceKm * 1000)} m away`;
  return `${distanceKm.toFixed(1)} km away`;
}

interface ParsedStoreQrPayload {
  storeId?: string;
  storeName?: string;
  token?: string;
}

function parseStoreCheckInQrPayload(raw: string): ParsedStoreQrPayload {
  const trimmed = (raw || "").trim();
  if (!trimmed) return {};

  if (/^mff:\/\/check-in/i.test(trimmed) || trimmed.includes("token=")) {
    const queryIndex = trimmed.indexOf("?");
    const query = queryIndex >= 0 ? trimmed.slice(queryIndex + 1) : trimmed;
    const params = new URLSearchParams(query);
    return {
      storeId: params.get("storeId")?.trim() || undefined,
      storeName: params.get("storeName")?.trim() || undefined,
      token: params.get("token")?.trim() || undefined,
    };
  }

  return { token: trimmed };
}

function LiveCameraQrScanner({
  cameraMod,
  visible,
  onScanned,
  largeFrame = false,
  suspended = false,
}: {
  cameraMod: ExpoCameraModule;
  visible: boolean;
  onScanned: (rawData: string) => void;
  largeFrame?: boolean;
  /** While a scan attempt is verifying, unmount the preview so it freezes. */
  suspended?: boolean;
}) {
  const { CameraView, useCameraPermissions } = cameraMod;
  const scannerInsets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();

  useEffect(() => {
    if (!visible || suspended) return;
    if (Platform.OS !== "web" && permission && !permission.granted && permission.canAskAgain) {
      void requestPermission();
    }
  }, [visible, suspended, permission, requestPermission]);

  if (permission?.granted) {
    return (
      <>
        {suspended ? (
          <View style={StyleSheet.absoluteFill} className="bg-black" />
        ) : (
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
            onBarcodeScanned={(result: { data?: string }) => {
              if (result?.data) onScanned(result.data);
            }}
          />
        )}
        <View
          className={`border-[#EA5410] rounded-3xl items-center justify-center bg-black/15 ${
            largeFrame ? "w-56 h-56 border-[6px]" : "w-28 h-28 border-4"
          }`}
        />
        {!suspended ? (
          <View
            className="absolute px-3 py-1 rounded-full bg-black/65"
            style={{ bottom: scannerInsets.bottom + 12 }}
          >
            <Text className="text-white text-[11px] font-medium">
              Align the restaurant counter QR inside the frame
            </Text>
          </View>
        ) : null}
      </>
    );
  }

  return (
    <View className={`items-center justify-center px-4 ${largeFrame ? "flex-1" : ""}`}>
      <View className="w-14 h-14 border-2 border-[#EA5410] rounded-xl items-center justify-center bg-[#EA5410]/10 mb-2">
        <Ionicons name="camera-outline" size={26} color="#EA5410" />
      </View>
      <Text className="text-gray-200 text-xs font-semibold text-center">
        {permission && !permission.canAskAgain
          ? "Camera permission denied"
          : "Camera access needed to scan QR"}
      </Text>
      {(!permission || permission.canAskAgain) && (
        <Pressable
          onPress={() => void requestPermission()}
          className="mt-2.5 px-3.5 py-1.5 rounded-lg bg-[#EA5410] active:opacity-90 cursor-pointer"
        >
          <Text className="text-white text-xs font-bold">Enable Camera</Text>
        </Pressable>
      )}
    </View>
  );
}

/**
 * Floating modal for in-store QR check-in using live camera QR scanning
 * (expo-camera when present in the native build) plus live store list fallback.
 */
export function StoreQrScannerModal({
  visible,
  onClose,
  userName,
  stores = [],
  userLocation,
  onPerformCheckIn,
}: StoreQrScannerModalProps) {
  const cameraMod = visible ? getExpoCameraModule() : null;
  const insets = useSafeAreaInsets();
  const [scanError, setScanError] = useState<string | null>(null);
  const [scannerActive, setScannerActive] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [pendingStoreKey, setPendingStoreKey] = useState<string | null>(null);
  const [pendingStoreName, setPendingStoreName] = useState<string | null>(null);
  const scanLockedRef = useRef(false);

  useEffect(() => {
    scanLockedRef.current = false;
    setScanError(null);
    setScannerActive(false);
    setSearchQuery("");
    setPendingStoreKey(null);
    setPendingStoreName(null);
  }, [visible]);

  // Nearest-first ranking (stores without coordinates sort last), then capped
  // at 7 unless the user is searching the full list.
  const rankedStores = useMemo<RankedQrStore[]>(() => {
    const withDistance = stores.map((store) => {
      const hasCoords =
        userLocation &&
        typeof store.latitude === "number" &&
        Number.isFinite(store.latitude) &&
        typeof store.longitude === "number" &&
        Number.isFinite(store.longitude);
      return {
        ...store,
        distanceKm: hasCoords
          ? calculateHaversineDistanceKm(
              userLocation.latitude,
              userLocation.longitude,
              store.latitude as number,
              store.longitude as number
            )
          : null,
      };
    });
    return withDistance.sort((a, b) => {
      if (a.distanceKm == null && b.distanceKm == null) return a.name.localeCompare(b.name);
      if (a.distanceKm == null) return 1;
      if (b.distanceKm == null) return -1;
      if (a.distanceKm !== b.distanceKm) return a.distanceKm - b.distanceKm;
      return a.name.localeCompare(b.name);
    });
  }, [stores, userLocation]);

  const visibleStores = useMemo<RankedQrStore[]>(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return rankedStores.slice(0, NEARBY_RESTAURANTS_LIMIT);
    return rankedStores.filter(
      (store) =>
        store.name.toLowerCase().includes(query) ||
        (store.barangay || "").toLowerCase().includes(query) ||
        (store.category || "").toLowerCase().includes(query)
    );
  }, [rankedStores, searchQuery]);

  /**
   * Runs one check-in attempt behind the loading screen. The container
   * closes ONLY when the attempt succeeds; on failure it stays open with
   * the reason shown inline — a scan-originated failure keeps the scanner
   * open so the user can point at the QR again, a list failure keeps the
   * sheet open so another restaurant can be picked.
   */
  const attemptCheckIn = async (store: QrCheckInStoreOption, fromScanner: boolean) => {
    if (pendingStoreKey) return;
    setPendingStoreKey(store.id || store.name);
    setPendingStoreName(store.name);
    setScanError(null);
    const handleFailure = (message: string) => {
      setScanError(message);
      if (fromScanner) {
        // Stay in the scanner; brief cool-down so the same QR still in
        // frame doesn't instantly retrigger before the user reads the error.
        setTimeout(() => {
          scanLockedRef.current = false;
        }, 2500);
      } else {
        scanLockedRef.current = false;
      }
    };
    try {
      const result = await onPerformCheckIn(store.name, store.id);
      if (result.ok) {
        onClose();
        return;
      }
      handleFailure(result.message);
    } catch {
      handleFailure("Check-in failed. Please try again.");
    } finally {
      setPendingStoreKey(null);
      setPendingStoreName(null);
    }
  };

  const handleBarcodeScanned = (raw: string) => {
    if (scanLockedRef.current) return;
    const rawData = raw.trim();
    if (!rawData) return;

    scanLockedRef.current = true;
    const parsed = parseStoreCheckInQrPayload(rawData);

    const matchedByToken = parsed.token
      ? stores.find(
          (s) =>
            s.checkinQrToken &&
            s.checkinQrToken.trim().toLowerCase() === parsed.token!.toLowerCase()
        )
      : undefined;

    const matchedById = parsed.storeId
      ? stores.find((s) => s.id && s.id === parsed.storeId)
      : undefined;

    if (matchedById && matchedById.checkinQrToken && parsed.token) {
      if (matchedById.checkinQrToken.trim().toLowerCase() !== parsed.token.toLowerCase()) {
        setScanError("This restaurant QR code is outdated. Please scan the latest counter QR.");
        setTimeout(() => {
          scanLockedRef.current = false;
        }, 1800);
        return;
      }
    }

    const matchedStore = matchedByToken || matchedById;
    if (!matchedStore) {
      setScanError("Unrecognized QR code. Align a Mati FoodFinder restaurant counter QR inside the frame.");
      setTimeout(() => {
        scanLockedRef.current = false;
      }, 1800);
      return;
    }

    setScanError(null);
    void attemptCheckIn(matchedStore, true);
  };

  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={() => {
        if (pendingStoreKey) return;
        if (scannerActive) setScannerActive(false);
        else onClose();
      }}
      statusBarTranslucent
    >
      {scannerActive && cameraMod ? (
        /* Full-screen scanner — only after the user taps "Scan Restaurant QR" */
        <View className="flex-1 bg-black items-center justify-center">
          <LiveCameraQrScanner
            cameraMod={cameraMod}
            visible={visible}
            onScanned={handleBarcodeScanned}
            largeFrame
            suspended={pendingStoreKey != null}
          />
          <View
            className="absolute top-0 left-0 right-0 flex-row items-center gap-3 px-4 pb-3"
            style={{ paddingTop: insets.top + 12 }}
          >
            <Pressable
              onPress={() => setScannerActive(false)}
              disabled={pendingStoreKey != null}
              accessibilityRole="button"
              accessibilityLabel="Back to restaurant check-in"
              className={`w-9 h-9 rounded-full bg-black/55 items-center justify-center shrink-0 cursor-pointer ${
                pendingStoreKey ? "opacity-40" : ""
              }`}
            >
              <Ionicons name="arrow-back" size={18} color="white" />
            </Pressable>
            <Text className="text-white text-base font-bold flex-1" numberOfLines={1}>
              {pendingStoreKey ? "Checking in…" : "Scan Restaurant QR"}
            </Text>
          </View>
          {scanError ? (
            <View
              className="absolute left-4 right-4 px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 flex-row items-center gap-2"
              style={{ bottom: insets.bottom + 64 }}
            >
              <Ionicons name="alert-circle" size={15} color="#DC2626" />
              <Text className="text-[11px] font-semibold text-rose-700 flex-1">{scanError}</Text>
            </View>
          ) : null}
          {pendingStoreKey ? (
            /* Loading screen while the scan attempt is being verified */
            <View
              className="absolute inset-0 bg-black/75 items-center justify-center px-8"
              accessibilityLiveRegion="polite"
              accessibilityLabel="Checking you in, please wait"
            >
              <ActivityIndicator size="large" color="#EA5410" />
              <Text className="text-white text-base font-bold mt-4">Checking you in…</Text>
              <Text className="text-gray-300 text-[11px] text-center leading-4 mt-1.5">
                {pendingStoreName
                  ? `Verifying your location for ${pendingStoreName}.`
                  : "Verifying your location."}{" "}
                Please keep this screen open — this closes on its own once you’re checked in.
              </Text>
            </View>
          ) : null}
        </View>
      ) : (
        <>
          <View style={styles.backdrop}>
            <Pressable
              style={StyleSheet.absoluteFill}
              disabled={pendingStoreKey != null}
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close restaurant check-in modal"
            />

            <View
              style={styles.card}
              className="bg-white rounded-2xl p-5 border border-gray-100"
            >
              {/* Header */}
              <View className="flex-row items-start justify-between gap-3 mb-4">
                <View className="flex-1">
                  <Text className="text-base font-bold text-gray-900 tracking-tight">
                    Restaurant QR Check-In
                  </Text>
                  <Text className="text-xs text-gray-500 mt-0.5 leading-4">
                    {userName
                      ? `Signed in as ${userName}. Scan a counter QR or pick a nearby restaurant below.`
                      : "Scan a counter QR or select a nearby Mati restaurant below."}
                  </Text>
                </View>
                <Pressable
                  onPress={onClose}
                  disabled={pendingStoreKey != null}
                  accessibilityRole="button"
                  accessibilityLabel="Close QR scanner"
                  accessibilityState={{ disabled: pendingStoreKey != null }}
                  className={`w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 items-center justify-center shrink-0 cursor-pointer ${
                    pendingStoreKey ? "opacity-40" : ""
                  }`}
                >
                  <Ionicons name="close" size={16} color="#4B5563" />
                </Pressable>
              </View>

          {/* Instruction first — the camera opens full-screen only on tap */}
          <View className="items-center px-4 py-4 mb-3 bg-gray-50 rounded-2xl border border-gray-100">
            <View className="w-12 h-12 rounded-2xl bg-orange-50 border border-orange-100 items-center justify-center mb-2.5">
              <Ionicons name="qr-code-outline" size={24} color="#EA5410" />
            </View>
            <Text className="text-sm font-bold text-gray-900 text-center">
              Check in at the restaurant
            </Text>
            <Text className="text-[11px] text-gray-500 text-center leading-4 mt-1 mb-3.5">
              Tap below, then point your camera at the QR code at the restaurant counter. You’ll be
              checked in automatically.
            </Text>
            {cameraMod ? (
              <Pressable
                onPress={() => setScannerActive(true)}
                disabled={pendingStoreKey != null}
                accessibilityRole="button"
                accessibilityLabel="Scan Restaurant QR"
                className={`flex-row items-center gap-2 px-5 py-2.5 rounded-full bg-[#EA5410] active:opacity-90 cursor-pointer ${
                  pendingStoreKey ? "opacity-50" : ""
                }`}
              >
                <Ionicons name="scan-outline" size={16} color="white" />
                <Text className="text-white text-xs font-bold">Scan Restaurant QR</Text>
              </Pressable>
            ) : (
              <Text className="text-[11px] text-gray-400 text-center leading-4">
                Live camera scanning isn’t available in this build yet — you can still check in by
                picking a restaurant below.
              </Text>
            )}
          </View>

          {scanError ? (
            <View className="mb-3 px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 flex-row items-center gap-2">
              <Ionicons name="alert-circle" size={15} color="#DC2626" />
              <Text className="text-[11px] font-semibold text-rose-700 flex-1">
                {scanError}
              </Text>
            </View>
          ) : null}

          {/* Nearby Restaurants Quick Check-In (nearest first, top 7 by default) */}
          <Text className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider mb-2">
            Nearby Restaurants
          </Text>

          <View className="flex-row items-center gap-2 bg-gray-50 border border-gray-200/80 rounded-xl px-3 mb-2">
            <Ionicons name="search-outline" size={15} color="#9CA3AF" />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Search more restaurants…"
              placeholderTextColor="#9CA3AF"
              accessibilityLabel="Search restaurants"
              className="flex-1 py-2.5 text-xs text-gray-900"
              returnKeyType="search"
            />
            {searchQuery.length > 0 ? (
              <Pressable
                onPress={() => setSearchQuery("")}
                accessibilityRole="button"
                accessibilityLabel="Clear restaurant search"
                hitSlop={6}
                className="cursor-pointer"
              >
                <Ionicons name="close-circle" size={16} color="#9CA3AF" />
              </Pressable>
            ) : null}
          </View>

          {stores.length === 0 ? (
            <View className="py-5 px-3 bg-gray-50 rounded-xl border border-gray-100 items-center">
              <Text className="text-xs text-gray-500 text-center">
                No restaurants available for check-in right now.
              </Text>
            </View>
          ) : visibleStores.length === 0 ? (
            <View className="py-5 px-3 bg-gray-50 rounded-xl border border-gray-100 items-center">
              <Text className="text-xs text-gray-500 text-center">
                No restaurants match “{searchQuery.trim()}”. Try another name.
              </Text>
            </View>
          ) : (
            <ScrollView
              style={{ maxHeight: 240 }}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ gap: 8 }}
            >
              {visibleStores.map((store) => (
                <Pressable
                  key={store.id || store.name}
                  disabled={pendingStoreKey != null}
                  accessibilityRole="button"
                  accessibilityLabel={`Check in at ${store.name}`}
                  accessibilityState={{ disabled: pendingStoreKey != null }}
                  onPress={() => void attemptCheckIn(store, false)}
                  className={`bg-gray-50 hover:bg-gray-100 border border-gray-200/80 px-3.5 py-2.5 rounded-xl flex-row items-center justify-between gap-2.5 active:opacity-90 cursor-pointer ${
                    pendingStoreKey && pendingStoreKey !== (store.id || store.name) ? "opacity-50" : ""
                  }`}
                >
                  <View className="flex-1 min-w-0">
                    <Text className="text-xs font-bold text-gray-900" numberOfLines={1}>
                      {store.name}
                    </Text>
                    <Text className="text-[11px] text-gray-500 mt-0.5" numberOfLines={1}>
                      {[
                        store.barangay ? `${store.barangay}, Mati City` : store.category || "Mati City",
                        store.distanceKm != null ? formatDistanceAway(store.distanceKm) : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                  </View>
                  <View className="bg-white px-2.5 py-1 rounded-lg border border-gray-200 shrink-0 flex-row items-center gap-1.5">
                    {pendingStoreKey === (store.id || store.name) ? (
                      <>
                        <ActivityIndicator size="small" color="#EA5410" />
                        <Text className="text-[11px] font-bold text-[#EA5410]">Checking…</Text>
                      </>
                    ) : (
                      <Text className="text-[11px] font-bold text-[#EA5410]">Check In</Text>
                    )}
                  </View>
                </Pressable>
              ))}
            </ScrollView>
          )}
            </View>
          </View>
        </>
      )}
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.55)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
    zIndex: 9999,
  },
  card: {
    width: "100%",
    maxWidth: 360,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.22,
    shadowRadius: 24,
    elevation: 16,
  },
});
