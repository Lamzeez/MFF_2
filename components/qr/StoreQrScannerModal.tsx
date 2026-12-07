import React, { useEffect, useRef, useState } from "react";
import { View, Text, ScrollView, Pressable, Modal, StyleSheet, Platform } from "react-native";
import { Ionicons } from "@expo/vector-icons";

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
  checkinQrToken?: string | null;
}

interface StoreQrScannerModalProps {
  visible: boolean;
  onClose: () => void;
  userName?: string;
  stores?: QrCheckInStoreOption[];
  onPerformCheckIn: (storeName: string, storeId?: string) => void;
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
}: {
  cameraMod: ExpoCameraModule;
  visible: boolean;
  onScanned: (rawData: string) => void;
}) {
  const { CameraView, useCameraPermissions } = cameraMod;
  const [permission, requestPermission] = useCameraPermissions();

  useEffect(() => {
    if (!visible) return;
    if (Platform.OS !== "web" && permission && !permission.granted && permission.canAskAgain) {
      void requestPermission();
    }
  }, [visible, permission, requestPermission]);

  if (permission?.granted) {
    return (
      <>
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
          onBarcodeScanned={(result: { data?: string }) => {
            if (result?.data) onScanned(result.data);
          }}
        />
        <View className="w-28 h-28 border-2 border-[#EA5410] rounded-2xl items-center justify-center bg-black/15" />
        <View className="absolute bottom-2.5 px-3 py-1 rounded-full bg-black/65">
          <Text className="text-white text-[11px] font-medium">
            Align store counter QR inside frame
          </Text>
        </View>
      </>
    );
  }

  return (
    <View className="items-center px-4">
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
  onPerformCheckIn,
}: StoreQrScannerModalProps) {
  const cameraMod = visible ? getExpoCameraModule() : null;
  const [scanError, setScanError] = useState<string | null>(null);
  const scanLockedRef = useRef(false);

  useEffect(() => {
    scanLockedRef.current = false;
    setScanError(null);
  }, [visible]);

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
        setScanError("This store QR code is outdated. Please scan the latest counter QR.");
        setTimeout(() => {
          scanLockedRef.current = false;
        }, 1800);
        return;
      }
    }

    const matchedStore = matchedByToken || matchedById;
    if (!matchedStore) {
      setScanError("Unrecognized QR code. Align a Mati FoodFinder store counter QR inside the frame.");
      setTimeout(() => {
        scanLockedRef.current = false;
      }, 1800);
      return;
    }

    setScanError(null);
    onClose();
    onPerformCheckIn(matchedStore.name, matchedStore.id);
  };

  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <View style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close store check-in modal"
        />

        <View
          style={styles.card}
          className="bg-white rounded-2xl p-5 border border-gray-100"
        >
          {/* Header */}
          <View className="flex-row items-start justify-between gap-3 mb-4">
            <View className="flex-1">
              <Text className="text-base font-bold text-gray-900 tracking-tight">
                Store QR Check-In
              </Text>
              <Text className="text-xs text-gray-500 mt-0.5 leading-4">
                {userName
                  ? `Signed in as ${userName}. Scan a counter QR or pick a live store below.`
                  : "Scan a counter QR or select a live Mati store below."}
              </Text>
            </View>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close QR scanner"
              className="w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 items-center justify-center shrink-0 cursor-pointer"
            >
              <Ionicons name="close" size={16} color="#4B5563" />
            </Pressable>
          </View>

          {/* Live Camera QR Viewfinder (graceful fallback if ExpoCamera isn't in current native APK) */}
          <View className="h-48 bg-gray-900 rounded-xl items-center justify-center mb-3 overflow-hidden relative">
            {cameraMod ? (
              <LiveCameraQrScanner
                cameraMod={cameraMod}
                visible={visible}
                onScanned={handleBarcodeScanned}
              />
            ) : (
              <View className="items-center px-4">
                <View className="w-14 h-14 border-2 border-[#EA5410] rounded-xl items-center justify-center bg-[#EA5410]/10 mb-2">
                  <Ionicons name="scan-outline" size={26} color="#EA5410" />
                </View>
                <Text className="text-gray-200 text-xs font-semibold text-center">
                  Rebuild APK to enable live camera QR scanning
                </Text>
                <Text className="text-gray-400 text-[11px] text-center mt-1">
                  You can still check in using a live store below.
                </Text>
              </View>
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

          {/* Live Stores Quick Check-In */}
          <Text className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider mb-2">
            Available Mati Stores
          </Text>

          {stores.length === 0 ? (
            <View className="py-5 px-3 bg-gray-50 rounded-xl border border-gray-100 items-center">
              <Text className="text-xs text-gray-500 text-center">
                No active stores available for check-in right now.
              </Text>
            </View>
          ) : (
            <ScrollView
              style={{ maxHeight: 185 }}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ gap: 8 }}
            >
              {stores.map((store) => (
                <Pressable
                  key={store.id || store.name}
                  onPress={() => {
                    onClose();
                    onPerformCheckIn(store.name, store.id);
                  }}
                  className="bg-gray-50 hover:bg-gray-100 border border-gray-200/80 px-3.5 py-2.5 rounded-xl flex-row items-center justify-between gap-2.5 active:opacity-90 cursor-pointer"
                >
                  <View className="flex-1 min-w-0">
                    <Text className="text-xs font-bold text-gray-900" numberOfLines={1}>
                      {store.name}
                    </Text>
                    <Text className="text-[11px] text-gray-500 mt-0.5" numberOfLines={1}>
                      {store.barangay ? `${store.barangay}, Mati City` : store.category || "Mati City"}
                    </Text>
                  </View>
                  <View className="bg-white px-2.5 py-1 rounded-lg border border-gray-200 shrink-0">
                    <Text className="text-[11px] font-bold text-[#EA5410]">Check In</Text>
                  </View>
                </Pressable>
              ))}
            </ScrollView>
          )}
        </View>
      </View>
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
