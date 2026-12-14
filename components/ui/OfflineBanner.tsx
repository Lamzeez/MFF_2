import React from "react";
import { View, Text, Pressable, ActivityIndicator } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { NetworkStatus } from "../../hooks/useNetworkStatus";

// Network state is owned by the root layout (app/_layout.tsx) so the layout
// can cancel the screens' own top safe-area padding while a banner shows.
export function OfflineBanner({
  isOffline,
  isReconnecting,
  wasOffline,
  retryConnection,
}: NetworkStatus) {
  const insets = useSafeAreaInsets();

  if (isOffline) {
    return (
      <View
        testID="offline-banner"
        className="bg-amber-600 px-4 pb-2 border-b border-amber-700 shadow-sm z-50"
        style={{ paddingTop: insets.top + 4, zIndex: 50 }}
      >
        <View className="w-full max-w-7xl self-center flex-row items-center justify-between gap-2">
          <View className="flex-row items-center gap-2 flex-1 pr-2">
            <Ionicons name="cloud-offline-outline" size={16} color="white" />
            <Text className="text-white text-xs font-bold flex-1" numberOfLines={2}>
              You have no connection. The app tries again by itself.
            </Text>
          </View>

          <Pressable
            onPress={() => {
              void retryConnection();
            }}
            disabled={isReconnecting}
            accessibilityRole="button"
            accessibilityLabel={isReconnecting ? "Retrying connection" : "Retry connection"}
            accessibilityState={{ busy: isReconnecting, disabled: isReconnecting }}
            className={`bg-amber-700/80 active:bg-amber-800 px-3 py-1.5 rounded-lg flex-row items-center justify-center gap-1.5 shrink-0 min-w-[88px] ${
              isReconnecting ? "opacity-85 cursor-wait" : "cursor-pointer"
            }`}
          >
            {isReconnecting ? (
              <>
                <ActivityIndicator
                  size="small"
                  color="#FFFFFF"
                  style={{ width: 14, height: 14, transform: [{ scale: 0.78 }] }}
                />
                <Text className="text-white text-xs font-extrabold">Retrying...</Text>
              </>
            ) : (
              <>
                <Ionicons name="refresh" size={12} color="white" />
                <Text className="text-white text-xs font-extrabold">Retry</Text>
              </>
            )}
          </Pressable>
        </View>
      </View>
    );
  }

  if (wasOffline) {
    return (
      <View
        testID="reconnected-banner"
        className="bg-emerald-600 px-4 pb-2 flex-row items-center justify-center gap-2 border-b border-emerald-700 shadow-sm z-50"
        style={{ paddingTop: insets.top + 4, zIndex: 50 }}
      >
        <Ionicons name="checkmark-circle" size={16} color="white" />
        <Text className="text-white text-xs font-bold">
          Good. You are connected again.
        </Text>
      </View>
    );
  }

  return null;
}
