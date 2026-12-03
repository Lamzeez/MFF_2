import React from "react";
import { ActivityIndicator, Image, Platform, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Redirect } from "expo-router";
import LandingPage from "../components/portal/LandingPage";
import { useSession } from "../context/SessionContext";
import { isExclusiveCustomerIdentity } from "../services/auth";

const mffLogo = require("../assets/logo.jpg");

function hasBrowserSessionHint(): boolean {
  if (Platform.OS !== "web" || typeof window === "undefined") return false;
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key && /^sb-.*-auth-token/i.test(key)) {
        const raw = window.localStorage.getItem(key);
        if (raw && raw.includes("access_token")) return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Native Android/iOS Welcome & Auto-Resume Router (Customers · Delivery Riders · Store Owners).
 * Automatically resumes any persisted role session; when signed out, renders the exact same
 * Mati FoodFinder LandingPage as the OnRender web version.
 */
function NativeIndex() {
  const customerSession = useSession("customer");
  const riderSession = useSession("rider");
  const merchantSession = useSession("merchant");

  const anyLoading =
    customerSession.status === "loading" ||
    riderSession.status === "loading" ||
    merchantSession.status === "loading";

  if (anyLoading) {
    return (
      <SafeAreaView className="flex-1 bg-[#F8FAFC] items-center justify-center p-6">
        <Image
          source={mffLogo}
          style={{ width: 64, height: 64, borderRadius: 16 }}
          resizeMode="contain"
          accessibilityLabel="Mati FoodFinder logo"
        />
        <ActivityIndicator size="large" color="#EA5410" style={{ marginTop: 16 }} />
        <Text className="text-xs font-semibold text-gray-500 mt-3">
          Loading Mati FoodFinder...
        </Text>
      </SafeAreaView>
    );
  }

  if (
    merchantSession.status === "authenticated" &&
    merchantSession.identity?.roles.includes("merchant")
  ) {
    return <Redirect href="/(web)/dashboard" />;
  }

  if (
    riderSession.status === "authenticated" &&
    riderSession.identity?.roles.includes("rider")
  ) {
    return <Redirect href="/(mobile)/rider" />;
  }

  if (
    customerSession.status === "authenticated" &&
    isExclusiveCustomerIdentity(customerSession.identity)
  ) {
    return <Redirect href="/(mobile)/(tabs)/discover" />;
  }

  return <LandingPage />;
}

export default function Index() {
  // Native Android/iOS APK auto-resumes any persisted role session and otherwise
  // renders the exact same Mati FoodFinder Welcome Page as OnRender.
  if (Platform.OS !== "web") {
    return <NativeIndex />;
  }

  return <WebIndex />;
}

function WebIndex() {
  const { status, identity } = useSession("customer");

  // Authenticated exclusive customers cannot linger on the guest Landing Page
  // and are routed straight into customer discovery; partner/admin sessions stay isolated.
  if (status === "authenticated" && isExclusiveCustomerIdentity(identity)) {
    return <Redirect href="/(mobile)/(tabs)/discover" />;
  }

  // Wait for session verification only if browser storage actually holds an active token.
  // Signed-out visitors render LandingPage immediately with zero loading-spinner delay.
  if (status === "loading" && hasBrowserSessionHint()) {
    return (
      <View className="flex-1 bg-[#F8FAFC] items-center justify-center">
        <ActivityIndicator size="large" color="#EA5410" />
      </View>
    );
  }

  // Signed-out visitors see the public Mati FoodFinder Landing Page directly at '/'.
  return <LandingPage />;
}
