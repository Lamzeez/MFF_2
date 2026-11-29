import React from "react";
import { View, Text, ScrollView, Pressable, Modal, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";

export interface QrCheckInStoreOption {
  id?: string;
  name: string;
  barangay?: string;
  category?: string;
}

interface StoreQrScannerModalProps {
  visible: boolean;
  onClose: () => void;
  userName?: string;
  stores?: QrCheckInStoreOption[];
  onPerformCheckIn: (storeName: string, storeId?: string) => void;
}

/**
 * Clean, compact floating modal for in-store QR check-in.
 * Matches the GuestGateModal floating card aesthetic and uses live Supabase stores.
 */
export function StoreQrScannerModal({
  visible,
  onClose,
  userName,
  stores = [],
  onPerformCheckIn,
}: StoreQrScannerModalProps) {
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

          {/* Clean Viewfinder */}
          <View className="h-36 bg-gray-900 rounded-xl items-center justify-center mb-4">
            <View className="w-20 h-20 border-2 border-[#EA5410] rounded-xl items-center justify-center bg-[#EA5410]/10">
              <Ionicons name="scan-outline" size={32} color="#EA5410" />
            </View>
            <Text className="text-gray-200 text-[11px] font-medium mt-2">
              Align store counter QR inside frame
            </Text>
          </View>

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
              style={{ maxHeight: 200 }}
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
