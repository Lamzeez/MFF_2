import React from "react";
import { View, Text, Pressable, Modal, StyleSheet, Image } from "react-native";
import { Ionicons } from "@expo/vector-icons";

const mffLogo = require("../../assets/logo.jpg");

interface GuestGateModalProps {
  visible: boolean;
  onClose: () => void;
  actionDescription: string;
  onQuickSignIn: () => void;
  onNavigateToAuth: () => void;
}

export function GuestGateModal({
  visible,
  onClose,
  actionDescription,
  onQuickSignIn,
  onNavigateToAuth,
}: GuestGateModalProps) {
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
          accessibilityLabel="Close sign-in prompt"
        />

        <View
          style={styles.card}
          className="bg-white rounded-2xl p-6 border border-gray-100 relative"
        >
          <Pressable
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Close"
            className="w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 items-center justify-center absolute right-4 top-4 cursor-pointer"
          >
            <Ionicons name="close" size={16} color="#4B5563" />
          </Pressable>

          <View className="w-12 h-12 rounded-xl bg-white border border-gray-200 p-1 items-center justify-center self-center mb-3 overflow-hidden">
            <Image
              source={mffLogo}
              style={{ width: 38, height: 38, borderRadius: 8 }}
              resizeMode="contain"
              accessibilityLabel="Mati FoodFinder logo"
            />
          </View>

          <Text className="text-base font-bold text-gray-900 text-center tracking-tight">
            Sign In to Mati FoodFinder
          </Text>
          <Text className="text-xs text-gray-500 text-center mt-1 mb-4 leading-5">
            Sign in to {actionDescription}.
          </Text>

          <View className="bg-gray-50 rounded-xl px-3.5 py-3 mb-5 border border-gray-100 gap-2">
            <View className="flex-row items-center gap-2">
              <Ionicons name="checkmark" size={14} color="#EA5410" />
              <Text className="text-xs text-gray-700 font-medium flex-1">
                Track Cash-on-Delivery orders live
              </Text>
            </View>
            <View className="flex-row items-center gap-2">
              <Ionicons name="checkmark" size={14} color="#EA5410" />
              <Text className="text-xs text-gray-700 font-medium flex-1">
                Book available dining tables
              </Text>
            </View>
            <View className="flex-row items-center gap-2">
              <Ionicons name="checkmark" size={14} color="#EA5410" />
              <Text className="text-xs text-gray-700 font-medium flex-1">
                Check in at local Mati partner stores
              </Text>
            </View>
          </View>

          <View className="gap-2.5">
            <Pressable
              onPress={onQuickSignIn}
              accessibilityRole="button"
              className="w-full py-3 bg-[#EA5410] hover:bg-[#D04508] rounded-xl items-center active:opacity-95 cursor-pointer"
            >
              <Text className="text-white font-bold text-xs">Sign In</Text>
            </Pressable>

            <Pressable
              onPress={onNavigateToAuth}
              accessibilityRole="button"
              className="w-full py-2.5 bg-white border border-gray-200 hover:bg-gray-50 rounded-xl items-center active:bg-gray-100 cursor-pointer"
            >
              <Text className="text-gray-800 font-semibold text-xs">Create Account</Text>
            </Pressable>

            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              className="py-1.5 items-center cursor-pointer"
            >
              <Text className="text-[11px] text-gray-400 font-medium">Continue as Guest</Text>
            </Pressable>
          </View>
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
    maxWidth: 340,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.22,
    shadowRadius: 24,
    elevation: 16,
  },
});
