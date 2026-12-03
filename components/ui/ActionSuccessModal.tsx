import React, { useCallback, useEffect, useRef } from "react";
import { View, Text, Pressable, Modal, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";

export interface ActionSuccessModalProps {
  visible: boolean;
  title: string;
  message?: string;
  buttonLabel?: string | null;
  icon?: keyof typeof Ionicons.glyphMap;
  iconColor?: string;
  iconBgColor?: string;
  autoCloseMs?: number;
  onClose: () => void;
}

export function ActionSuccessModal({
  visible,
  title,
  message,
  buttonLabel = "Continue",
  icon = "checkmark-circle",
  iconColor = "#059669",
  iconBgColor = "#ECFDF5",
  autoCloseMs,
  onClose: onCloseProp,
}: ActionSuccessModalProps) {
  const onCloseRef = useRef(onCloseProp);
  const closedForOpenCycleRef = useRef(false);
  onCloseRef.current = onCloseProp;

  useEffect(() => {
    if (visible) {
      closedForOpenCycleRef.current = false;
    }
  }, [visible]);

  const onClose = useCallback(() => {
    if (closedForOpenCycleRef.current) return;
    closedForOpenCycleRef.current = true;
    onCloseRef.current();
  }, []);

  useEffect(() => {
    if (!visible || !autoCloseMs) return;
    const timer = setTimeout(() => {
      onClose();
    }, autoCloseMs);
    return () => clearTimeout(timer);
  }, [visible, autoCloseMs, onClose]);

  if (!visible) return null;

  const hasButton = typeof buttonLabel === "string" && buttonLabel.trim().length > 0;

  return (
    <Modal
      visible={visible}
      transparent={true}
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent={true}
    >
      <View style={[styles.overlay, !hasButton && styles.overlayUpper]}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close modal"
        />

        <View style={styles.card}>
          <View style={[styles.iconWrapper, { backgroundColor: iconBgColor }]}>
            <Ionicons name={icon} size={26} color={iconColor} />
          </View>

          <Text style={styles.title}>{title}</Text>
          {message ? (
            <Text style={[styles.message, !hasButton && styles.messageCompact]}>
              {message}
            </Text>
          ) : null}

          {hasButton ? (
            <Pressable
              style={({ pressed }) => [
                styles.actionButton,
                pressed && styles.actionButtonPressed,
              ]}
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel={buttonLabel}
            >
              <Text style={styles.actionButtonText}>{buttonLabel}</Text>
            </Pressable>
          ) : null}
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
  overlayUpper: {
    justifyContent: "flex-start",
    paddingTop: 68,
  },
  card: {
    width: "100%",
    maxWidth: 320,
    backgroundColor: "#FFFFFF",
    borderRadius: 18,
    paddingTop: 20,
    paddingBottom: 18,
    paddingHorizontal: 20,
    alignItems: "center",
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.2,
    shadowRadius: 20,
    elevation: 12,
    zIndex: 10000,
  },
  iconWrapper: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 12,
  },
  title: {
    fontSize: 15,
    fontWeight: "700",
    color: "#111827",
    textAlign: "center",
    letterSpacing: -0.2,
    marginBottom: 4,
  },
  message: {
    fontSize: 12,
    color: "#6B7280",
    textAlign: "center",
    lineHeight: 18,
    marginBottom: 16,
    paddingHorizontal: 4,
  },
  messageCompact: {
    marginBottom: 0,
  },
  actionButton: {
    width: "100%",
    paddingVertical: 10,
    backgroundColor: "#EA5410",
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  actionButtonPressed: {
    opacity: 0.9,
    transform: [{ scale: 0.99 }],
  },
  actionButtonText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "700",
    letterSpacing: 0.2,
  },
});
