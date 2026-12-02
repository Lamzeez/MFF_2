import React, { useMemo, useState } from "react";
import { Modal, Pressable, ScrollView, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

export interface MerchantFilterOption<T extends string = string> {
  value: T;
  label: string;
}

interface MerchantFilterDropdownProps<T extends string = string> {
  label?: string;
  value: T;
  options: readonly MerchantFilterOption<T>[];
  onChange: (nextValue: T) => void;
  minWidth?: number;
}

/**
 * Clean, single-control dropdown filter for Merchant Portal tables and lists.
 * Uses a compact modal overlay so menus never clip inside fixed-height containers.
 */
export function MerchantFilterDropdown<T extends string = string>({
  label,
  value,
  options,
  onChange,
  minWidth = 148,
}: MerchantFilterDropdownProps<T>) {
  const [open, setOpen] = useState(false);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) ?? options[0],
    [options, value]
  );

  return (
    <View>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={label ? `${label}: ${selectedOption?.label || value}` : selectedOption?.label || value}
        style={{ minWidth }}
        className="h-8 px-3 rounded-lg bg-white border border-gray-200 hover:border-gray-300 flex-row items-center justify-between gap-2 cursor-pointer"
      >
        <View className="flex-row items-center gap-1.5 flex-1 min-w-0">
          {label ? (
            <Text className="text-[11px] font-medium text-gray-400 shrink-0">{label}:</Text>
          ) : null}
          <Text className="text-xs font-semibold text-gray-800" numberOfLines={1}>
            {selectedOption?.label ?? value}
          </Text>
        </View>
        <Ionicons name="chevron-down" size={13} color="#6B7280" />
      </Pressable>

      <Modal
        visible={open}
        transparent
        animationType="fade"
        onRequestClose={() => setOpen(false)}
        statusBarTranslucent
      >
        <View className="flex-1 bg-black/30 items-center justify-start pt-20 px-4">
          <Pressable
            onPress={() => setOpen(false)}
            accessibilityRole="button"
            accessibilityLabel="Close filter menu"
            className="absolute inset-0"
          />

          <View className="w-full max-w-xs bg-white rounded-xl border border-gray-200 shadow-lg overflow-hidden">
            <View className="px-3.5 py-2.5 border-b border-gray-100 flex-row items-center justify-between">
              <Text className="text-xs font-bold text-gray-900">
                {label ? `Filter by ${label}` : "Filter"}
              </Text>
              <Pressable
                onPress={() => setOpen(false)}
                className="w-6 h-6 rounded-md bg-gray-100 items-center justify-center cursor-pointer"
              >
                <Ionicons name="close" size={13} color="#4B5563" />
              </Pressable>
            </View>

            <ScrollView className="max-h-[280px]" contentContainerStyle={{ padding: 6 }}>
              {options.map((opt) => {
                const isSelected = opt.value === value;
                return (
                  <Pressable
                    key={opt.value}
                    onPress={() => {
                      onChange(opt.value);
                      setOpen(false);
                    }}
                    className={`px-3 py-2 rounded-lg flex-row items-center justify-between cursor-pointer ${
                      isSelected ? "bg-orange-50" : "hover:bg-gray-50"
                    }`}
                  >
                    <Text
                      className={`text-xs ${
                        isSelected ? "font-bold text-[#EA5410]" : "font-medium text-gray-700"
                      }`}
                    >
                      {opt.label}
                    </Text>
                    {isSelected ? (
                      <Ionicons name="checkmark" size={14} color="#EA5410" />
                    ) : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}
