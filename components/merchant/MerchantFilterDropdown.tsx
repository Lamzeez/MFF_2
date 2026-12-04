import React, { useMemo, useRef, useState } from "react";
import {
  Dimensions,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  Text,
  View,
} from "react-native";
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
  fullWidth?: boolean;
}

interface AnchorRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Anchored dropdown filter for Merchant Portal tables and lists.
 * Measures the trigger button so the menu opens directly below (or flips above if near viewport bottom).
 */
export function MerchantFilterDropdown<T extends string = string>({
  label,
  value,
  options,
  onChange,
  minWidth = 148,
  fullWidth = false,
}: MerchantFilterDropdownProps<T>) {
  const triggerRef = useRef<View>(null);
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<AnchorRect | null>(null);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) ?? options[0],
    [options, value]
  );

  const openAnchoredMenu = () => {
    const node = triggerRef.current as any;
    if (Platform.OS === "web" && node && typeof node.getBoundingClientRect === "function") {
      const rect = node.getBoundingClientRect();
      setAnchor({
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
      });
      setOpen(true);
      return;
    }

    if (node && typeof node.measureInWindow === "function") {
      node.measureInWindow((x: number, y: number, width: number, height: number) => {
        // On Android, Modal with statusBarTranslucent starts at physical y=0 (behind status bar),
        // while measureInWindow reports y relative to the app window below the status bar.
        const androidStatusBarOffset =
          Platform.OS === "android" ? StatusBar.currentHeight ?? 0 : 0;
        setAnchor({ x, y: y + androidStatusBarOffset, width, height });
        setOpen(true);
      });
      return;
    }

    setAnchor(null);
    setOpen(true);
  };

  const menuStyle = useMemo(() => {
    const viewport =
      Platform.OS === "web" && typeof window !== "undefined"
        ? { width: window.innerWidth, height: window.innerHeight }
        : Dimensions.get("window");

    const menuWidth = anchor?.width ? Math.max(anchor.width, minWidth) : minWidth;
    const estimatedHeight = Math.min(260, options.length * 38 + 12);

    if (!anchor) {
      return {
        position: "absolute" as const,
        top: 80,
        right: 20,
        width: menuWidth,
      };
    }

    const spaceBelow = viewport.height - (anchor.y + anchor.height + 6);
    const openAbove = spaceBelow < estimatedHeight && anchor.y > estimatedHeight + 12;

    // Match the trigger button's exact left & right edges (clamped safely to viewport bounds)
    const fitsLeftAligned = anchor.x + menuWidth <= viewport.width - 12;
    const rawLeft = fitsLeftAligned ? anchor.x : anchor.x + anchor.width - menuWidth;
    const clampedLeft = Math.max(12, Math.min(rawLeft, viewport.width - menuWidth - 12));
    const top = openAbove
      ? Math.max(12, anchor.y - estimatedHeight - 6)
      : Math.min(anchor.y + anchor.height + 6, viewport.height - estimatedHeight - 12);

    return {
      position: "absolute" as const,
      top,
      left: clampedLeft,
      width: menuWidth,
    };
  }, [anchor, minWidth, options.length]);

  return (
    <View ref={triggerRef} collapsable={false}>
      <Pressable
        onPress={openAnchoredMenu}
        accessibilityRole="button"
        accessibilityLabel={
          label ? `${label}: ${selectedOption?.label || value}` : selectedOption?.label || value
        }
        style={fullWidth ? { width: "100%" } : { minWidth }}
        className="h-9 px-3 rounded-xl bg-white border border-gray-200 hover:border-gray-300 flex-row items-center justify-between gap-2 cursor-pointer"
      >
        <View className="flex-row items-center gap-1.5 flex-1 min-w-0">
          {label ? (
            <Text className="text-[11px] font-medium text-gray-400 shrink-0">{label}:</Text>
          ) : null}
          <Text className="text-xs font-semibold text-gray-800" numberOfLines={1}>
            {selectedOption?.label ?? value}
          </Text>
        </View>
        <Ionicons name={open ? "chevron-up" : "chevron-down"} size={13} color="#6B7280" />
      </Pressable>

      <Modal
        visible={open}
        transparent
        animationType="none"
        onRequestClose={() => setOpen(false)}
        statusBarTranslucent
      >
        <View className="flex-1">
          <Pressable
            onPress={() => setOpen(false)}
            accessibilityRole="button"
            accessibilityLabel="Close filter menu"
            className="absolute inset-0"
          />

          <View
            style={[
              menuStyle,
              {
                shadowColor: "#0F172A",
                shadowOffset: { width: 0, height: 8 },
                shadowOpacity: 0.12,
                shadowRadius: 16,
                elevation: 10,
              },
            ]}
            className="bg-white rounded-xl border border-gray-200 overflow-hidden"
          >
            <ScrollView className="max-h-[250px]" contentContainerStyle={{ padding: 5 }}>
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
