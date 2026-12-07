import React, { type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Modal, View } from "react-native";

interface WebTopPortalProps {
  visible: boolean;
  onRequestClose: () => void;
  children: ReactNode;
}

export function WebTopPortal({ visible, onRequestClose, children }: WebTopPortalProps) {
  if (!visible) return null;

  if (typeof document !== "undefined" && document.body) {
    return createPortal(
      <View
        style={{
          position: "fixed" as any,
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          zIndex: 999999,
        }}
      >
        {children}
      </View>,
      document.body
    );
  }

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onRequestClose}
    >
      {children}
    </Modal>
  );
}
