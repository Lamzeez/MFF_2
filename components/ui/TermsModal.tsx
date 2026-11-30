import React from "react";
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { getStreamlinedPolicyForRole } from "../../lib/terms-and-conditions";

interface TermsModalProps {
  visible: boolean;
  role: "customer" | "merchant" | "rider";
  onClose: () => void;
  onAccept?: () => void;
  showAcceptButton?: boolean;
  closeButtonLabel?: string;
}

export function TermsModal({
  visible,
  role,
  onClose,
  onAccept,
  showAcceptButton = false,
  closeButtonLabel,
}: TermsModalProps) {
  const { width, height } = useWindowDimensions();
  const terms = getStreamlinedPolicyForRole(role);
  const isStreamlinedModal = true;

  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      transparent={true}
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent={true}
    >
      <View style={styles.backdrop}>
        {/* Backdrop overlay that dismisses modal on outside click */}
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close terms modal"
        />

        {/* Floating Modal Content Card (unified store-register Privacy Policy & T&Cs style) */}
        <View
          style={[
            styles.cardContainer,
            {
              maxHeight: height * 0.85,
              maxWidth: Math.min(width - 32, 540),
            },
          ]}
        >
          {/* Centered Header with Close Button */}
          <View className="px-5 sm:px-6 pt-5 pb-4 border-b border-gray-100 flex-row items-center justify-center relative bg-white">
            <View className="items-center px-9">
              <Text className="text-base sm:text-lg font-black text-gray-900 tracking-tight leading-tight text-center">
                {terms.roleName}
              </Text>
            </View>

            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close"
              className="w-9 h-9 rounded-full bg-gray-100 hover:bg-gray-200 items-center justify-center cursor-pointer transition-colors absolute right-4 top-4"
            >
              <Ionicons name="close" size={18} color="#4B5563" />
            </Pressable>
          </View>

          {/* Scrollable Privacy Policy & Terms Content */}
          <ScrollView
            className="px-5 sm:px-6 py-5"
            showsVerticalScrollIndicator={true}
            contentContainerStyle={{ paddingBottom: 16 }}
          >
            <View className="gap-6 py-1">
              {terms.sections.map((section) => (
                <View key={section.id} className="items-center px-1">
                  <Text className="text-sm sm:text-base font-bold text-[#EA5410] text-center mb-2">
                    {section.title}
                  </Text>
                  <Text className="text-xs sm:text-[13px] text-gray-600 leading-relaxed text-center max-w-lg">
                    {section.content}
                  </Text>
                </View>
              ))}
            </View>
          </ScrollView>

          {/* Modal Actions Footer */}
          <View className="p-4 sm:p-5 border-t border-gray-100 bg-white flex-row gap-3">
            <Pressable
              onPress={onClose}
              className={`py-3 px-4 rounded-xl items-center justify-center cursor-pointer transition-colors ${
                isStreamlinedModal && !showAcceptButton
                  ? "w-full bg-[#EA5410] hover:bg-[#D04508] active:bg-[#B83C06] shadow-sm"
                  : "flex-1 border border-gray-200 hover:bg-gray-50 active:bg-gray-100"
              }`}
            >
              <Text
                className={`text-xs font-bold ${
                  isStreamlinedModal && !showAcceptButton ? "text-white" : "text-gray-700"
                }`}
              >
                {closeButtonLabel || (showAcceptButton ? "Decline" : "I Understand")}
              </Text>
            </Pressable>

            {showAcceptButton && (
              <Pressable
                onPress={() => {
                  onAccept?.();
                  onClose();
                }}
                className="flex-1 py-3 px-4 rounded-xl bg-[#EA5410] hover:bg-[#D04508] active:bg-[#B83B06] items-center justify-center cursor-pointer shadow-sm transition-colors"
              >
                <Text className="text-xs font-bold text-white tracking-wide">
                  I Agree
                </Text>
              </Pressable>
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
    backgroundColor: "rgba(0, 0, 0, 0.55)",
    justifyContent: "center",
    alignItems: "center",
    padding: 16,
    zIndex: 9999,
  },
  cardContainer: {
    width: "100%",
    backgroundColor: "#FFFFFF",
    borderRadius: 24,
    overflow: "hidden",
    ...Platform.select({
      ios: {
        shadowColor: "#000",
        shadowOffset: { width: 0, height: 10 },
        shadowOpacity: 0.15,
        shadowRadius: 24,
      },
      android: {
        elevation: 12,
      },
      web: {
        boxShadow: "0 20px 40px -10px rgba(0, 0, 0, 0.25)",
      },
    }),
  },
});
