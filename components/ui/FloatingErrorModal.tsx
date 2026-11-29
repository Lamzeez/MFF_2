import React from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

interface FloatingErrorModalProps {
  visible: boolean;
  title: string;
  message: string;
  tone?: "error" | "success";
  actionLabel?: string;
  onAction?: () => void;
  onClose: () => void;
}

/**
 * Centered floating prompt card over a dimmed backdrop.
 * Clicking or tapping anywhere outside the card dismisses it immediately.
 */
export function FloatingErrorModal({
  visible,
  title,
  message,
  tone = "error",
  actionLabel,
  onAction,
  onClose,
}: FloatingErrorModalProps) {
  if (!visible) return null;

  const isSuccess = tone === "success";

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
          accessibilityLabel="Dismiss prompt"
        />

        <View
          style={styles.card}
          className="bg-white rounded-2xl p-5 border border-gray-100"
        >
          <View className="items-center">
            <View
              className={`w-11 h-11 rounded-full items-center justify-center mb-3 ${
                isSuccess ? "bg-emerald-50" : "bg-red-50"
              }`}
            >
              <Ionicons
                name={isSuccess ? "checkmark-circle" : "alert-circle"}
                size={24}
                color={isSuccess ? "#059669" : "#DC2626"}
              />
            </View>

            <Text className="text-sm font-bold text-gray-900 text-center">
              {title}
            </Text>
            <Text className="text-xs text-gray-600 text-center leading-5 mt-1.5">
              {message}
            </Text>

            {actionLabel && onAction ? (
              <Pressable
                onPress={onAction}
                accessibilityRole="button"
                className="w-full mt-4 py-2.5 px-4 rounded-xl bg-[#EA5410] hover:bg-[#D04508] items-center justify-center cursor-pointer"
              >
                <Text className="text-xs font-bold text-white">{actionLabel}</Text>
              </Pressable>
            ) : (
              <Text className="text-[10px] font-medium text-gray-400 mt-3.5 text-center">
                Tap anywhere outside to dismiss
              </Text>
            )}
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
    shadowOpacity: 0.25,
    shadowRadius: 24,
    elevation: 16,
  },
});
