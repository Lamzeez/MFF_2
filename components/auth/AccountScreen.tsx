import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Redirect, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { AccountForm } from "./AccountForm";
import { useSession } from "../../context/SessionContext";
import { isExclusiveCustomerIdentity } from "../../services/auth";

const mffLogo = require("../../assets/logo.jpg");

export function AccountScreen({ initialMode }: { initialMode: "login" | "register" }) {
  const router = useRouter();
  const { height: windowHeight } = useWindowDimensions();
  const { identity, recovering, logoutToGuest } = useSession("customer");
  const customerIdentity = isExclusiveCustomerIdentity(identity) ? identity : null;

  const scrollViewRef = useRef<ScrollView>(null);
  const scrollOffsetRef = useRef(0);
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  const alignFocusedInputAboveKeyboard = useCallback(
    (kbHeight: number, kbTopY?: number) => {
      if (Platform.OS === "web" || kbHeight <= 0) return;
      const focused = (TextInput.State as any)?.currentlyFocusedInput?.();
      if (!focused || typeof focused.measureInWindow !== "function") return;
      focused.measureInWindow((_x: number, y: number, _w: number, h: number) => {
        const inputBottom = y + h;
        const topY = kbTopY && kbTopY > 0 ? kbTopY : windowHeight - kbHeight;
        const visibleBottom = topY - 16;
        if (inputBottom > visibleBottom) {
          const nextY = Math.max(0, scrollOffsetRef.current + (inputBottom - visibleBottom));
          scrollViewRef.current?.scrollTo({ y: nextY, animated: true });
        }
      });
    },
    [windowHeight]
  );

  useEffect(() => {
    const showSub = Keyboard.addListener("keyboardDidShow", (e) => {
      const kbHeight = e.endCoordinates?.height || 0;
      const kbTopY = e.endCoordinates?.screenY || 0;
      setKeyboardHeight(kbHeight);
      setTimeout(() => alignFocusedInputAboveKeyboard(kbHeight, kbTopY), 80);
    });
    const hideSub = Keyboard.addListener("keyboardDidHide", () => {
      setKeyboardHeight(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [alignFocusedInputAboveKeyboard]);

  if (initialMode === "login") {
    return <Redirect href="/(mobile)/auth/customer-login" />;
  }

  return (
    <SafeAreaView className="flex-1 bg-[#F8FAFC]" edges={["top", "bottom"]}>
      {/* Sticky Top Bar: Back to Home + Brand Mark */}
      <View className="w-full bg-[#F8FAFC] border-b border-gray-200/70 z-20">
        <View className="w-full max-w-lg self-center px-5 sm:px-6 py-3 flex-row items-center justify-between gap-2">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to Welcome Page"
            hitSlop={8}
            onPress={() => router.replace("/welcome")}
            className="flex-row items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-gray-200 active:bg-gray-100 shadow-2xs cursor-pointer"
          >
            <Ionicons name="arrow-back" size={12} color="#374151" />
            <Text className="text-[11px] font-semibold text-gray-700">Back to Welcome Page</Text>
          </Pressable>

          <View className="flex-row items-center gap-2">
            <View className="w-7 h-7 rounded-lg bg-white border border-gray-200 p-0.5 items-center justify-center overflow-hidden shadow-2xs">
              <Image
                source={mffLogo}
                style={{ width: 22, height: 22, borderRadius: 4 }}
                resizeMode="contain"
                accessibilityLabel="Mati FoodFinder logo"
              />
            </View>
            <Text className="text-gray-900 text-xs font-bold tracking-tight">
              Mati FoodFinder
            </Text>
          </View>
        </View>
      </View>

      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} className="flex-1">
        <ScrollView
          ref={scrollViewRef}
          onScroll={(e) => {
            scrollOffsetRef.current = e.nativeEvent.contentOffset.y;
          }}
          scrollEventThrottle={16}
          className="flex-1 px-4 sm:px-5 pt-4"
          automaticallyAdjustKeyboardInsets
          contentContainerStyle={{
            paddingBottom: keyboardHeight > 0 ? keyboardHeight + 48 : 24,
          }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View className="w-full max-w-md self-center">
          {customerIdentity && !recovering ? (
            <View className="bg-white border border-gray-200/90 rounded-3xl p-6 items-center my-6 shadow-sm">
              {/* Active Session Tag */}
              <View className="bg-orange-100 px-3 py-1 rounded-full mb-5">
                <Text className="text-[10px] font-black text-[#EA5410] uppercase tracking-wider">
                  ACTIVE SESSION
                </Text>
              </View>

              {/* Avatar with Verified Badge */}
              <View className="relative mb-4">
                <View className="w-20 h-20 rounded-3xl bg-[#111827] items-center justify-center shadow-sm">
                  <Ionicons name="person" size={38} color="white" />
                </View>
                <View className="w-6 h-6 rounded-full bg-emerald-500 border-2 border-white items-center justify-center absolute -bottom-1 -right-1 shadow-xs">
                  <Ionicons name="checkmark" size={13} color="white" />
                </View>
              </View>

              <Text className="text-2xl font-black text-gray-900 mb-1 text-center tracking-tight">
                Welcome back, {customerIdentity.profile.display_name || "Foodie"}!
              </Text>
              <Text className="text-xs text-gray-500 mb-5 text-center font-medium">
                You're signed in with {customerIdentity.email}
              </Text>

              {/* Quick Perks / Attributes */}
              <View className="flex-row items-center justify-center gap-2 mb-6">
                <View className="bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-full flex-row items-center gap-1.5">
                  <Ionicons name="shield-checkmark" size={13} color="#047857" />
                  <Text className="text-[11px] font-bold text-emerald-800">Verified Account</Text>
                </View>
                <View className="bg-orange-50 border border-orange-200 px-3 py-1.5 rounded-full flex-row items-center gap-1.5">
                  <Ionicons name="cash-outline" size={13} color="#EA5410" />
                  <Text className="text-[11px] font-bold text-[#EA5410]">COD Active</Text>
                </View>
              </View>

              {/* Primary Action: Explore Mati Food */}
              <Pressable
                onPress={() => router.replace("/(mobile)/(tabs)/discover")}
                className="w-full py-4 bg-[#EA5410] rounded-2xl items-center shadow-sm active:opacity-90 flex-row justify-center gap-2 mb-3"
              >
                <Ionicons name="restaurant-outline" size={18} color="white" />
                <Text className="font-extrabold text-white text-sm">Start Exploring Mati Food</Text>
              </Pressable>

              {/* Secondary Action: View Orders */}
              <Pressable
                onPress={() => router.replace("/(mobile)/(tabs)/orders")}
                className="w-full py-3.5 bg-gray-100 rounded-2xl items-center border border-gray-200/80 active:bg-gray-200 flex-row justify-center gap-2 mb-4"
              >
                <Ionicons name="receipt-outline" size={16} color="#374151" />
                <Text className="font-bold text-gray-800 text-xs">View Orders & Table Bookings</Text>
              </Pressable>

              {/* Sign Out / Switch User */}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Sign out of this account"
                onPress={async () => {
                  await logoutToGuest();
                }}
                className="py-2 px-4 items-center flex-row justify-center gap-1.5"
              >
                <Ionicons name="log-out-outline" size={15} color="#dc2626" />
                <Text className="text-xs font-bold text-red-600">Switch Account or Sign Out</Text>
              </Pressable>
            </View>
          ) : (
            <View className="w-full md:bg-white md:border md:border-gray-200/90 md:rounded-3xl md:p-7 md:mt-4 md:shadow-sm">
              <AccountForm
                initialMode={initialMode}
                onSuccess={() => router.replace("/(mobile)/(tabs)/discover")}
              />
            </View>
          )}

          {!identity && (
            <Pressable
              onPress={() => router.replace("/(mobile)/(tabs)/discover")}
              className="py-4 items-center flex-row justify-center gap-1.5 mt-2"
            >
              <Text className="text-xs font-bold text-gray-500">
                Continue browsing as Guest
              </Text>
              <Ionicons name="arrow-forward" size={14} color="#6b7280" />
            </Pressable>
          )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
