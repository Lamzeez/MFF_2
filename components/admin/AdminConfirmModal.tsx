import React from "react";
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { FontAwesome6, Ionicons } from "@expo/vector-icons";

export interface AdminConfirmModalProps {
  visible: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "primary" | "danger" | "success";
  icon?: keyof typeof Ionicons.glyphMap;
  /** Icon font for `icon`. Defaults to Ionicons; "fa6" renders Font Awesome 6. */
  iconFont?: "ionicons" | "fa6";
  loading?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

const TONE_MAP = {
  primary: {
    iconBg: "#FFF7ED",
    iconBorder: "#FFEDD5",
    iconColor: "#EA5410",
    confirmBg: "#EA5410",
    defaultIcon: "alert-circle-outline" as const,
  },
  danger: {
    iconBg: "#FEF2F2",
    iconBorder: "#FECACA",
    iconColor: "#DC2626",
    confirmBg: "#DC2626",
    defaultIcon: "warning-outline" as const,
  },
  success: {
    iconBg: "#ECFDF5",
    iconBorder: "#A7F3D0",
    iconColor: "#059669",
    confirmBg: "#059669",
    defaultIcon: "checkmark-circle-outline" as const,
  },
};

export function AdminConfirmModal({
  visible,
  title,
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  tone = "primary",
  icon,
  iconFont = "ionicons",
  loading = false,
  onConfirm,
  onCancel,
}: AdminConfirmModalProps) {
  if (!visible) return null;

  const palette = TONE_MAP[tone];
  const resolvedIcon = icon || palette.defaultIcon;

  return (
    <Modal
      visible={visible}
      transparent={true}
      animationType="fade"
      onRequestClose={onCancel}
      statusBarTranslucent={true}
    >
      <View style={styles.overlay}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onCancel}
          disabled={loading}
          accessibilityRole="button"
          accessibilityLabel="Cancel and close modal"
        />

        <View style={styles.card}>
          <View
            style={[
              styles.iconWrapper,
              { backgroundColor: palette.iconBg, borderColor: palette.iconBorder },
            ]}
          >
            {iconFont === "fa6" ? (
              <FontAwesome6 name={resolvedIcon as never} size={26} color={palette.iconColor} />
            ) : (
              <Ionicons name={resolvedIcon} size={28} color={palette.iconColor} />
            )}
          </View>

          <Text style={styles.title}>{title}</Text>
          <Text style={styles.message}>{message}</Text>

          <View style={styles.buttonRow}>
            <Pressable
              style={styles.cancelButton}
              onPress={onCancel}
              disabled={loading}
              accessibilityRole="button"
              accessibilityLabel={cancelLabel}
            >
              <Text style={styles.cancelButtonText}>{cancelLabel}</Text>
            </Pressable>

            <Pressable
              style={[
                styles.confirmButton,
                { backgroundColor: palette.confirmBg },
                loading && styles.buttonDisabled,
              ]}
              onPress={onConfirm}
              disabled={loading}
              accessibilityRole="button"
              accessibilityLabel={confirmLabel}
            >
              {loading ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.confirmButtonText}>{confirmLabel}</Text>
              )}
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.55)",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 20,
    zIndex: 9999,
  },
  card: {
    width: "100%",
    maxWidth: 400,
    backgroundColor: "#FFFFFF",
    borderRadius: 20,
    paddingTop: 24,
    paddingBottom: 22,
    paddingHorizontal: 24,
    alignItems: "center",
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.2,
    shadowRadius: 20,
    elevation: 12,
    zIndex: 10000,
  },
  iconWrapper: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 14,
    borderWidth: 1,
  },
  title: {
    fontSize: 17,
    fontWeight: "700",
    color: "#111827",
    textAlign: "center",
    letterSpacing: -0.2,
    marginBottom: 6,
  },
  message: {
    fontSize: 13,
    color: "#6B7280",
    textAlign: "center",
    lineHeight: 18,
    marginBottom: 20,
    paddingHorizontal: 4,
  },
  buttonRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    width: "100%",
  },
  cancelButton: {
    flex: 1,
    minHeight: 42,
    paddingVertical: 11,
    paddingHorizontal: 14,
    backgroundColor: "#F3F4F6",
    borderWidth: 1,
    borderColor: "#E5E7EB",
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  cancelButtonText: {
    color: "#374151",
    fontSize: 13,
    fontWeight: "600",
    textAlign: "center",
  },
  confirmButton: {
    flex: 1,
    minHeight: 42,
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  confirmButtonText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "700",
    textAlign: "center",
  },
  buttonDisabled: {
    opacity: 0.6,
  },
});
