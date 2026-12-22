import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { useRouter, type Href } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { FloatingErrorModal } from "../components/ui/FloatingErrorModal";
import { useActivePortalSession, useSession } from "../context/SessionContext";
import {
  authMessage,
  createAuthService,
  probePortalScope,
} from "../services/auth";
import type { AuthPortalScope } from "../types/auth";
import { getAuthProbeClient } from "../lib/supabase/client";
import { fetchMerchantMembershipStatus } from "../services/merchant-registration";
import { useWebEnterSubmit } from "../lib/use-web-enter-submit";

const mffLogo = require("../assets/logo.jpg");

type LoginMode = "login" | "recover" | "recover-code" | "new-password" | "confirm-email";

const HOME_BY_SCOPE: Record<AuthPortalScope, Href> = {
  admin: "/(web)/system-admin",
  merchant: "/(web)/dashboard",
  rider: "/(mobile)/rider",
  customer: "/(mobile)/(tabs)/discover",
};

function authErrorMessage(error: unknown): string {
  const message = authMessage(error);
  const rawMessage =
    typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof (error as { message: unknown }).message === "string"
      ? (error as { message: string }).message
      : "";
  const hasCode = typeof error === "object" && error !== null && "code" in error;
  return rawMessage && !hasCode ? rawMessage : message;
}

export default function CentralLoginScreen() {
  const router = useRouter();
  const customerSession = useSession("customer");
  const merchantSession = useSession("merchant");
  const riderSession = useSession("rider");
  const adminSession = useSession("admin");
  const { activeScope, loading: sessionLoading, homeHref } = useActivePortalSession();

  const probeAuth = useMemo(() => createAuthService(getAuthProbeClient(), "customer"), []);

  const [mode, setMode] = useState<LoginMode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);

  const submittingRef = useRef(false);
  const navigatedRef = useRef(false);

  useWebEnterSubmit(
    () => {
      if (mode === "login") {
        void handleSignIn();
      } else {
        void handleRecovery();
      }
    },
    loading || Boolean(errorMessage)
  );

  const getSession = useCallback(
    (scope: AuthPortalScope) => {
      switch (scope) {
        case "admin":
          return adminSession;
        case "merchant":
          return merchantSession;
        case "rider":
          return riderSession;
        default:
          return customerSession;
      }
    },
    [adminSession, customerSession, merchantSession, riderSession]
  );

  // Signed-in visitors who land on /login are sent to their existing portal.
  useEffect(() => {
    if (sessionLoading || loading) return;
    if (submittingRef.current || navigatedRef.current) return;
    if (activeScope && homeHref) {
      router.replace(homeHref as Href);
    }
  }, [activeScope, homeHref, sessionLoading, loading, router]);

  const switchMode = (nextMode: LoginMode) => {
    setMode(nextMode);
    setErrorMessage(null);
    setNoticeMessage(null);
    setOtpCode("");
    setNewPassword("");
  };

  const handleSignIn = async () => {
    setErrorMessage(null);
    setNoticeMessage(null);
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password.trim()) {
      setErrorMessage("Enter your email address and password.");
      return;
    }

    submittingRef.current = true;
    setLoading(true);
    try {
      const { scope, userId } = await probePortalScope(
        getAuthProbeClient(),
        cleanEmail,
        password
      );
      const session = getSession(scope);
      await session.signIn(cleanEmail, password);

      if (scope === "admin") {
        // Consumed once by the System Admin layout to show its login
        // success modal after routing to the console.
        try {
          if (typeof window !== "undefined" && window.sessionStorage) {
            window.sessionStorage.setItem("mff_admin_login_success_pending", "1");
          }
        } catch {}
      }

      if (scope === "merchant") {
        const membership = await fetchMerchantMembershipStatus(userId);
        if (!membership.hasMembership) {
          await session.logoutToGuest();
          submittingRef.current = false;
          setErrorMessage("This account does not have an active store merchant role.");
          return;
        }
        if (membership.isSuspended) {
          await session.logoutToGuest();
          submittingRef.current = false;
          setErrorMessage(
            "This store is currently suspended due to policy review. Contact platform support."
          );
          return;
        }
        if (membership.approvalStatus === "rejected") {
          await session.logoutToGuest();
          submittingRef.current = false;
          setErrorMessage("Your store application was declined. Contact support for assistance.");
          return;
        }
        navigatedRef.current = true;
        router.replace(
          membership.approvalStatus === "pending"
            ? "/(web)/auth/verification"
            : HOME_BY_SCOPE.merchant
        );
        return;
      }

      navigatedRef.current = true;
      router.replace(HOME_BY_SCOPE[scope]);
    } catch (err: unknown) {
      submittingRef.current = false;
      setErrorMessage(authErrorMessage(err));
    } finally {
      if (!navigatedRef.current) {
        setLoading(false);
      }
    }
  };

  const handleRecovery = async () => {
    setErrorMessage(null);
    setNoticeMessage(null);
    const cleanEmail = email.trim().toLowerCase();

    if (mode === "recover") {
      if (!cleanEmail) {
        setErrorMessage("Enter your email address to receive a reset code.");
        return;
      }
      setLoading(true);
      try {
        await probeAuth.requestRecovery(cleanEmail);
        setOtpCode("");
        setMode("recover-code");
        setNoticeMessage("If an account exists for this email, a 6-digit reset code has been sent.");
      } catch (err: unknown) {
        setErrorMessage(authErrorMessage(err));
      } finally {
        setLoading(false);
      }
      return;
    }

    if (mode === "recover-code") {
      if (!cleanEmail || otpCode.trim().length < 6) {
        setErrorMessage("Enter your email and the 6-digit reset code.");
        return;
      }
      setLoading(true);
      try {
        await probeAuth.verifyCode(cleanEmail, otpCode.trim(), "recovery");
        setOtpCode("");
        setNewPassword("");
        setMode("new-password");
        setNoticeMessage("Code verified. Enter your new password below.");
      } catch (err: unknown) {
        setErrorMessage(authErrorMessage(err));
      } finally {
        setLoading(false);
      }
      return;
    }

    if (mode === "new-password") {
      if (newPassword.trim().length < 12) {
        setErrorMessage("Use a password with at least 12 characters.");
        return;
      }
      setLoading(true);
      try {
        await probeAuth.updatePassword(newPassword);
        await probeAuth.signOut().catch(() => {});
        setNewPassword("");
        setPassword("");
        setMode("login");
        setNoticeMessage("Password updated. Sign in with your new password.");
      } catch (err: unknown) {
        setErrorMessage(authErrorMessage(err));
      } finally {
        setLoading(false);
      }
      return;
    }

    if (mode === "confirm-email") {
      if (!cleanEmail || otpCode.trim().length < 6) {
        setErrorMessage("Enter your email and the 6-digit verification code.");
        return;
      }
      setLoading(true);
      try {
        await probeAuth.verifyCode(cleanEmail, otpCode.trim(), "signup");
        setOtpCode("");
        setMode("login");
        setNoticeMessage("Email verified. Sign in to continue.");
      } catch (err: unknown) {
        setErrorMessage(authErrorMessage(err));
      } finally {
        setLoading(false);
      }
    }
  };

  const handleResendCode = async () => {
    setErrorMessage(null);
    setNoticeMessage(null);
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setErrorMessage("Enter your email address first.");
      return;
    }
    setLoading(true);
    try {
      if (mode === "confirm-email") {
        await probeAuth.resendConfirmation(cleanEmail);
        setNoticeMessage("A new 6-digit verification code has been sent.");
      } else {
        await probeAuth.requestRecovery(cleanEmail);
        setNoticeMessage("A new 6-digit reset code has been sent.");
      }
    } catch (err: unknown) {
      setErrorMessage(authErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const title =
    mode === "login"
      ? "Sign in to Mati FoodFinder"
      : mode === "recover"
        ? "Reset your password"
        : mode === "recover-code"
          ? "Enter your reset code"
          : mode === "new-password"
            ? "Choose a new password"
            : "Confirm your email";

  const description =
    mode === "login"
      ? "One secure sign-in for customers, store owners, and delivery riders."
      : mode === "recover"
        ? "Enter the email address linked to your Mati FoodFinder account."
        : mode === "recover-code"
          ? "Check your inbox for the 6-digit reset code."
          : mode === "new-password"
            ? "Use at least 12 characters."
            : "Enter the 6-digit code we sent to your email during registration.";

  const showEmailField = mode !== "new-password";
  const showPasswordField = mode === "login" || mode === "new-password";
  const showOtpField = mode === "recover-code" || mode === "confirm-email";
  const secondaryLabel =
    mode === "recover"
      ? "Send reset code"
      : mode === "recover-code"
        ? "Verify code"
        : mode === "new-password"
          ? "Update password"
          : "Verify email";

  return (
    <SafeAreaView className="flex-1 bg-[#F8FAFC]" edges={["top", "bottom"]}>
      {/* Sticky Top Bar: Back to Home + Brand Mark */}
      <View className="w-full bg-[#F8FAFC] border-b border-gray-200/70 z-20">
        <View className="w-full max-w-[1160px] self-center px-5 sm:px-6 lg:px-8 py-3 flex-row items-center justify-between gap-2">
          <Pressable
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => router.replace("/")}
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
            <Text className="text-sm font-bold text-gray-900">Mati FoodFinder</Text>
          </View>
        </View>
      </View>

      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ flexGrow: 1 }}
        >
          <View className="flex-1 w-full max-w-[520px] self-center px-5 py-8">
            <View className="items-center mb-6">
              <View className="w-16 h-16 rounded-2xl bg-white border border-gray-200 items-center justify-center overflow-hidden shadow-sm mb-3">
                <Image
                  source={mffLogo}
                  style={{ width: 52, height: 52, borderRadius: 12 }}
                  resizeMode="contain"
                  accessibilityLabel="Mati FoodFinder logo"
                />
              </View>
              <Text className="text-xl sm:text-2xl font-bold text-gray-900 text-center tracking-tight">
                {title}
              </Text>
              <Text className="text-[11px] sm:text-xs text-gray-500 text-center mt-2 leading-5 max-w-[380px]">
                {description}
              </Text>
            </View>

            <View className="w-full bg-white border border-gray-200 rounded-2xl p-5 shadow-sm">
              {noticeMessage ? (
                <View className="bg-[#FFF7ED] border border-[#FED7AA] rounded-xl p-3 mb-4 flex-row items-start gap-2">
                  <Ionicons name="information-circle" size={15} color="#EA5410" />
                  <Text className="text-[#9A3412] text-[11px] font-semibold flex-1 leading-snug">
                    {noticeMessage}
                  </Text>
                </View>
              ) : null}

              <View className="gap-3.5">
                {showEmailField ? (
                  <View>
                    <Text className="text-[11px] font-semibold text-gray-600 mb-1 ml-0.5">
                      Email
                    </Text>
                    <View className="relative flex-row items-center">
                      <View className="absolute left-3 z-10">
                        <Ionicons name="mail-outline" size={15} color="#9CA3AF" />
                      </View>
                      <TextInput
                        value={email}
                        onChangeText={setEmail}
                        placeholder="you@example.com"
                        accessibilityLabel="Email address"
                        onSubmitEditing={mode === "login" ? handleSignIn : handleRecovery}
                        className="w-full bg-[#F8FAFC] border border-gray-200 rounded-xl pl-9 pr-3 py-2.5 text-xs text-gray-900 focus:border-[#EA5410]"
                        placeholderTextColor="#9CA3AF"
                        keyboardType="email-address"
                        autoCapitalize="none"
                        autoComplete="email"
                        editable={!loading}
                      />
                    </View>
                  </View>
                ) : null}

                {showPasswordField ? (
                  <View>
                    <Text className="text-[11px] font-semibold text-gray-600 mb-1 ml-0.5">
                      {mode === "new-password" ? "New password" : "Password"}
                    </Text>
                    <View className="relative flex-row items-center">
                      <View className="absolute left-3 z-10">
                        <Ionicons name="lock-closed-outline" size={15} color="#9CA3AF" />
                      </View>
                      <TextInput
                        value={mode === "new-password" ? newPassword : password}
                        onChangeText={mode === "new-password" ? setNewPassword : setPassword}
                        placeholder="••••••••••••"
                        accessibilityLabel={
                          mode === "new-password" ? "New password" : "Password"
                        }
                        secureTextEntry={!showPassword}
                        onSubmitEditing={mode === "login" ? handleSignIn : undefined}
                        className="w-full bg-[#F8FAFC] border border-gray-200 rounded-xl pl-9 pr-10 py-2.5 text-xs text-gray-900 focus:border-[#EA5410]"
                        placeholderTextColor="#9CA3AF"
                        autoComplete={mode === "new-password" ? "new-password" : "password"}
                        editable={!loading}
                      />
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={showPassword ? "Hide password" : "Show password"}
                        onPress={() => setShowPassword((current) => !current)}
                        className="absolute right-3 z-10"
                      >
                        <Ionicons
                          name={showPassword ? "eye-off-outline" : "eye-outline"}
                          size={15}
                          color="#9CA3AF"
                        />
                      </Pressable>
                    </View>
                  </View>
                ) : null}

                {showOtpField ? (
                  <View>
                    <Text className="text-[11px] font-semibold text-gray-600 mb-1 ml-0.5">
                      6-digit code
                    </Text>
                    <View className="relative flex-row items-center">
                      <View className="absolute left-3 z-10">
                        <Ionicons name="keypad-outline" size={15} color="#9CA3AF" />
                      </View>
                      <TextInput
                        value={otpCode}
                        onChangeText={(value) => setOtpCode(value.replace(/\D/g, "").slice(0, 6))}
                        placeholder="123456"
                        accessibilityLabel="6-digit verification code"
                        className="w-full bg-[#F8FAFC] border border-gray-200 rounded-xl pl-9 pr-3 py-2.5 text-xs text-gray-900 tracking-[4px] focus:border-[#EA5410]"
                        placeholderTextColor="#9CA3AF"
                        keyboardType="number-pad"
                        maxLength={6}
                        editable={!loading}
                      />
                    </View>
                  </View>
                ) : null}

                {mode === "login" ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Forgot password"
                    onPress={() => switchMode("recover")}
                    className="self-end -mt-1"
                  >
                    <Text className="text-[11px] font-bold text-[#EA5410]">
                      Forgot password?
                    </Text>
                  </Pressable>
                ) : null}

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    mode === "login" ? "Sign in" : secondaryLabel
                  }
                  onPress={mode === "login" ? handleSignIn : handleRecovery}
                  disabled={loading}
                  className="mt-1 bg-[#EA5410] rounded-xl py-3 items-center active:opacity-90 transition-colors"
                >
                  {loading ? (
                    <ActivityIndicator size="small" color="white" />
                  ) : (
                    <Text className="text-white font-bold text-xs tracking-wide">
                      {mode === "login" ? "Sign In" : secondaryLabel}
                    </Text>
                  )}
                </Pressable>

                {showOtpField ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Resend code"
                    onPress={handleResendCode}
                    disabled={loading}
                    className="items-center"
                  >
                    <Text className="text-[11px] font-semibold text-gray-500">
                      Didn&apos;t get a code?{" "}
                      <Text className="font-bold text-[#EA5410]">Resend</Text>
                    </Text>
                  </Pressable>
                ) : null}

                {mode !== "login" ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Back to sign in"
                    onPress={() => switchMode("login")}
                    className="items-center"
                  >
                    <Text className="text-[11px] font-semibold text-gray-500">
                      Back to <Text className="font-bold text-[#EA5410]">Sign In</Text>
                    </Text>
                  </Pressable>
                ) : null}

                {mode === "login" ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Confirm a new account email"
                    onPress={() => switchMode("confirm-email")}
                    className="items-center"
                  >
                    <Text className="text-[11px] font-semibold text-gray-500">
                      Need to confirm a new account?{" "}
                      <Text className="font-bold text-[#EA5410]">Verify email</Text>
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </View>

            {mode === "login" ? (
              <View className="mt-6">
                <View className="flex-row items-center gap-3 mb-4">
                  <View className="flex-1 h-px bg-gray-200" />
                  <Text className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                    New here?
                  </Text>
                  <View className="flex-1 h-px bg-gray-200" />
                </View>
                <Text className="text-center text-[11px] font-semibold text-gray-500 mb-3">
                  Register as
                </Text>
                <View className="flex-row flex-wrap gap-2 justify-center">
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Register as a customer"
                    onPress={() => router.push("/(mobile)/auth/customer-register")}
                    className="px-3 py-2 rounded-lg bg-white border border-gray-200 shadow-sm active:bg-gray-100"
                  >
                    <Text className="text-[11px] font-bold text-gray-700">Customer</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Register a store"
                    onPress={() => router.push("/(web)/auth/store-register")}
                    className="px-3 py-2 rounded-lg bg-white border border-gray-200 shadow-sm active:bg-gray-100"
                  >
                    <Text className="text-[11px] font-bold text-gray-700">Store Owner</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Register as a rider"
                    onPress={() => router.push("/(mobile)/auth/rider-register")}
                    className="px-3 py-2 rounded-lg bg-white border border-gray-200 shadow-sm active:bg-gray-100"
                  >
                    <Text className="text-[11px] font-bold text-gray-700">Delivery Rider</Text>
                  </Pressable>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Continue as guest"
                  onPress={() => router.push("/(mobile)/(tabs)/discover")}
                  className="items-center mt-4"
                >
                  <Text className="text-[11px] font-semibold text-gray-500">
                    Or continue as <Text className="font-bold text-[#EA5410]">Guest</Text>
                  </Text>
                </Pressable>
              </View>
            ) : null}

            <View className="flex-row items-center justify-center gap-4 mt-8 flex-wrap">
              <View className="flex-row items-center gap-1.5">
                <Ionicons name="shield-checkmark-outline" size={13} color="#047857" />
                <Text className="text-[10px] font-semibold text-gray-500">Secure sign-in</Text>
              </View>
              <View className="flex-row items-center gap-1.5">
                <Ionicons name="people-outline" size={13} color="#EA5410" />
                <Text className="text-[10px] font-semibold text-gray-500">
                  Customers • Stores • Riders
                </Text>
              </View>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      <FloatingErrorModal
        visible={Boolean(errorMessage)}
        title="Unable to Sign In"
        message={errorMessage || ""}
        tone="error"
        showOkButton
        centered
        onClose={() => setErrorMessage(null)}
      />
    </SafeAreaView>
  );
}
