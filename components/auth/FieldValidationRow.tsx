import React from "react";
import { Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

export function FieldValidationRow({
  error,
  validMessage,
  showError,
  showValid,
}: {
  error?: string;
  validMessage?: string;
  showError: boolean;
  showValid: boolean;
}) {
  if (showError && error) {
    return (
      <View className="flex-row items-center gap-1 mt-1.5 ml-0.5">
        <Ionicons name="alert-circle-outline" size={12} color="#DC2626" />
        <Text className="text-[11px] font-medium text-red-600 flex-1">{error}</Text>
      </View>
    );
  }
  if (showValid && validMessage) {
    return (
      <View className="flex-row items-center gap-1 mt-1.5 ml-0.5">
        <Ionicons name="checkmark-circle" size={12} color="#059669" />
        <Text className="text-[11px] font-medium text-emerald-700 flex-1">{validMessage}</Text>
      </View>
    );
  }
  return null;
}
