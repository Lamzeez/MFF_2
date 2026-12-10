import React, { useEffect } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

interface FloatingErrorModalProps {
  visible: boolean;
  title: string;
  message: string;
  tone?: "error" | "success";
  actionLabel?: string;
  onAction?: () => void;
  /** Optional second button (e.g. "Cancel") shown beside the action button. */
  cancelLabel?: string;
  onClose: () => void;
  centered?: boolean;
  showOkButton?: boolean;
}

/**
 * Compact floating prompt card positioned centered in the upper portion of the screen.
 * Tapping outside dismisses immediately; only renders a button when explicitly required.
 */
export function FloatingErrorModal({
  visible,
  title,
  message,
  tone = "error",
  actionLabel,
  onAction,
  cancelLabel,
  onClose,
  centered = false,
  showOkButton = false,
}: FloatingErrorModalProps) {
  const isSuccess = tone === "success";
  const hasAction = Boolean(actionLabel && onAction);
  // Two-option confirmation dialogs (Cancel + action button) show a "?"
  // icon; plain warning/error prompts keep the "!" alert icon, and
  // success prompts keep the check.
  const isConfirmation = Boolean(cancelLabel && hasAction);
  const shouldShowOkButton = Boolean(showOkButton && !isSuccess && !hasAction);
  const hasButton = hasAction || shouldShowOkButton;
  // Pure buttonless success prompts float cleanly near the upper-center unless explicitly centered;
  // error dialogs and interactive confirmation/action dialogs sit centered vertically & horizontally.
  const isUpperFloatingSuccess = isSuccess && !hasButton && !centered;

  useEffect(() => {
    if (!visible || hasButton) return;
    const timer = setTimeout(() => {
      onClose();
    }, 3000);
    return () => clearTimeout(timer);
  }, [visible, hasButton, title, message, onClose]);

  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <View style={[styles.backdrop, isUpperFloatingSuccess && styles.backdropUpper]}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Dismiss prompt"
        />

        <View
          style={styles.card}
          className="bg-white rounded-2xl px-5 py-4 border border-gray-200"
        >
          <View className="items-center">
            <View
              className={`w-10 h-10 rounded-full items-center justify-center mb-2.5 ${
                isConfirmation ? "bg-orange-50" : isSuccess ? "bg-emerald-50" : "bg-red-50"
              }`}
            >
              <Ionicons
                name={isConfirmation ? "help-circle" : isSuccess ? "checkmark-circle" : "alert-circle"}
                size={22}
                color={isConfirmation ? "#EA5410" : isSuccess ? "#059669" : "#DC2626"}
              />
            </View>

            <Text className="text-sm font-bold text-gray-900 text-center">
              {title}
            </Text>
            <Text className="text-xs text-gray-600 text-center leading-5 mt-1">
              {message}
            </Text>

            {hasButton ? (
              cancelLabel && hasAction ? (
                <View className="flex-row items-center gap-2 w-full mt-3.5">
                  <Pressable
                    onPress={onClose}
                    accessibilityRole="button"
                    accessibilityLabel={cancelLabel}
                    className="flex-1 py-2.5 px-4 rounded-xl bg-gray-100 border border-gray-200 active:bg-gray-200 items-center justify-center cursor-pointer"
                  >
                    <Text className="text-xs font-bold text-gray-700">{cancelLabel}</Text>
                  </Pressable>
                  <Pressable
                    onPress={onAction}
                    accessibilityRole="button"
                    accessibilityLabel={actionLabel}
                    className="flex-1 py-2.5 px-4 rounded-xl bg-[#EA5410] hover:bg-[#D04508] items-center justify-center cursor-pointer"
                  >
                    <Text className="text-xs font-bold text-white">{actionLabel}</Text>
                  </Pressable>
                </View>
              ) : (
                <Pressable
                  onPress={hasAction ? onAction : onClose}
                  accessibilityRole="button"
                  className="w-full mt-3.5 py-2.5 px-4 rounded-xl bg-[#EA5410] hover:bg-[#D04508] items-center justify-center cursor-pointer"
                >
                  <Text className="text-xs font-bold text-white">
                    {hasAction ? actionLabel : "OK"}
                  </Text>
                </Pressable>
              )
            ) : null}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.45)",
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 20,
    zIndex: 9999,
  },
  backdropUpper: {
    justifyContent: "center",
    paddingBottom: 64,
  },
  card: {
    width: "100%",
    maxWidth: 340,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.2,
    shadowRadius: 20,
    elevation: 14,
  },
});
