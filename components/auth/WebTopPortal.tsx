import React, { type ReactNode } from "react";
import { Modal } from "react-native";

interface WebTopPortalProps {
  visible: boolean;
  onRequestClose: () => void;
  children: ReactNode;
}

export function WebTopPortal({ visible, onRequestClose, children }: WebTopPortalProps) {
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
