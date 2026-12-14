import "../lib/setup-animations";
import { Slot, type ErrorBoundaryProps } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { View, Text, Pressable, LogBox } from "react-native";
import {
  SafeAreaView,
  SafeAreaInsetsContext,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import "../global.css";
import "../lib/crypto-polyfill";
import { AuthProvider } from "../context/AuthContext";
import { PromptProvider } from "../context/PromptContext";
import { OfflineBanner } from "../components/ui/OfflineBanner";
import { SessionGuardAndTimer } from "../components/auth/SessionGuardAndTimer";
import { useNetworkStatus } from "../hooks/useNetworkStatus";

// Suppress known non-breaking development warning banners from blocking the screen
LogBox.ignoreAllLogs(true);

export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  return (
    <SafeAreaView className="flex-1 bg-[#F8FAFC] items-center justify-center p-6">
      <View className="w-full max-w-sm bg-white rounded-2xl border border-gray-200 p-5 items-center shadow-sm">
        <Text className="text-base font-bold text-gray-900 text-center">
          Something went wrong
        </Text>
        <Text className="text-xs text-gray-500 text-center mt-2 leading-5">
          {error?.message || "An unexpected error occurred. Please try again."}
        </Text>
        <Pressable
          onPress={retry}
          accessibilityRole="button"
          className="mt-4 w-full py-2.5 px-4 bg-[#EA5410] rounded-xl items-center active:opacity-90"
        >
          <Text className="text-xs font-bold text-white">Try Again</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

export default function RootLayout() {
  const network = useNetworkStatus();
  const insets = useSafeAreaInsets();
  // The banner already pads by the top inset; screens add the same inset
  // again via their own SafeAreaView. Native SafeAreaView (safe-area-context
  // v5) applies its padding natively and ignores context, so cancel it
  // physically: pull the screen up by one inset while a banner shows, and
  // zero the context inset for hook-based padding. The banner's explicit
  // zIndex keeps it painted above the narrow strip it overlaps.
  const bannerVisible = network.isOffline || network.wasOffline;

  return (
    <AuthProvider>
      <PromptProvider>
        <SessionGuardAndTimer>
          <StatusBar style="dark" />
          <OfflineBanner {...network} />
          <View style={{ flex: 1, marginTop: bannerVisible ? -insets.top : 0 }}>
            <SafeAreaInsetsContext.Provider
              value={bannerVisible ? { ...insets, top: 0 } : insets}
            >
              <Slot />
            </SafeAreaInsetsContext.Provider>
          </View>
        </SessionGuardAndTimer>
      </PromptProvider>
    </AuthProvider>
  );
}
