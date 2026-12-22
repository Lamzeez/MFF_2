import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { Link, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useSession } from "../../../context/SessionContext";
import { authMessage } from "../../../services/auth";
import { ActionSuccessModal } from "../../../components/ui/ActionSuccessModal";
import { FloatingErrorModal } from "../../../components/ui/FloatingErrorModal";
import { useWebEnterSubmit } from "../../../lib/use-web-enter-submit";

const customerBackdrop = require("../../../assets/customer-bg.jpg");
const mffLogo = require("../../../assets/logo.jpg");

type LoginMode = "login" | "recover" | "recover-code" | "new-password" | "confirm-email";

export default function CustomerLoginScreen() {
  const router = useRouter();
  const {
    status,
    identity,
    signIn,
    requestRecovery,
    verifyCode,
    resendConfirmation,
    updatePassword,
  } = useSession("customer");

  const [mode, setMode] = useState<LoginMode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const isSubmittingLoginRef = useRef(false);
  const navigatedAfterLoginRef = useRef(false);

  useWebEnterSubmit(
    () => {
      void handleAuthAction();
    },
    loading || showSuccessModal || Boolean(errorMessage)
  );

  useEffect(() => {
    if (
      status === "authenticated" &&
      identity &&
      !showSuccessModal &&
      !isSubmittingLoginRef.current &&
      !navigatedAfterLoginRef.current
    ) {
      navigatedAfterLoginRef.current = true;
      router.replace("/(mobile)/(tabs)/discover");
    }
  }, [status, identity, showSuccessModal, router]);

  const handleCloseSuccessModal = useCallback(() => {
    if (navigatedAfterLoginRef.current) return;
    navigatedAfterLoginRef.current = true;
    setShowSuccessModal(false);
    // Let Android native Modal detach before replacing the screen to prevent Fabric teardown crashes.
    const delayMs = Platform.OS === "web" ? 0 : 120;
    setTimeout(() => {
      router.replace("/(mobile)/(tabs)/discover");
    }, delayMs);
  }, [router]);

  const switchMode = (nextMode: LoginMode) => {
    setMode(nextMode);
    setErrorMessage(null);
    setNoticeMessage(null);
  };

  const handleAuthAction = async () => {
    setErrorMessage(null);
    setNoticeMessage(null);
    const cleanEmail = email.trim().toLowerCase();

    if (mode === "login") {
      if (!cleanEmail || !password.trim()) {
        setErrorMessage("Enter your customer email and password.");
        return;
      }
      isSubmittingLoginRef.current = true;
      setLoading(true);
      try {
        await signIn(cleanEmail, password);
        setShowSuccessModal(true);
      } catch (err: unknown) {
        isSubmittingLoginRef.current = false;
        const msg = authMessage(err);
        const errMessage =
          typeof err === "object" &&
          err !== null &&
          "message" in err &&
          typeof (err as { message: unknown }).message === "string"
            ? (err as { message: string }).message
            : "";
        const hasCode = typeof err === "object" && err !== null && "code" in err;
        setErrorMessage(errMessage && !hasCode ? errMessage : msg);
      } finally {
        setLoading(false);
      }
      return;
    }

    if (mode === "recover") {
      if (!cleanEmail) {
        setErrorMessage("Enter your email address to receive a reset code.");
        return;
      }
      setLoading(true);
      try {
        await requestRecovery(cleanEmail);
        setOtpCode("");
        setMode("recover-code");
        setNoticeMessage("If an account exists for this email, a 6-digit reset code has been sent.");
      } catch (err: unknown) {
        setErrorMessage(authMessage(err));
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
        await verifyCode(cleanEmail, otpCode.trim(), "recovery");
        setOtpCode("");
        setNewPassword("");
        setMode("new-password");
        setNoticeMessage("Code verified. Enter your new password below.");
      } catch (err: unknown) {
        setErrorMessage(authMessage(err));
      } finally {
        setLoading(false);
      }
      return;
    }

    if (mode === "new-password") {
      if (newPassword.trim().length < 8) {
        setErrorMessage("New password must be at least 8 characters.");
        return;
      }
      setLoading(true);
      try {
        await updatePassword(newPassword);
        setNewPassword("");
        setPassword("");
        setMode("login");
        setNoticeMessage("Password updated. Sign in with your new password.");
      } catch (err: unknown) {
        setErrorMessage(authMessage(err));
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
        await verifyCode(cleanEmail, otpCode.trim(), "signup");
        setOtpCode("");
        setShowSuccessModal(true);
      } catch (err: unknown) {
        setErrorMessage(authMessage(err));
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
        await resendConfirmation(cleanEmail);
        setNoticeMessage("A new 6-digit verification code has been sent.");
      } else {
        await requestRecovery(cleanEmail);
        setNoticeMessage("A new 6-digit reset code has been sent.");
      }
    } catch (err: unknown) {
      setErrorMessage(authMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = handleAuthAction;

  return (
    <SafeAreaView className="flex-1 bg-[#F8FAFC]" edges={["top", "bottom"]}>
      {/* Sticky Top Bar: Back to Home + Brand Mark */}
      <View className="w-full bg-[#F8FAFC] border-b border-gray-200/70 z-20">
        <View className="w-full max-w-[1160px] self-center px-5 sm:px-6 lg:px-8 py-3 flex-row items-center justify-between gap-2">
          <Pressable
            accessibilityRole="button"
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

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1 }}>
        <View className="flex-1 w-full max-w-[1160px] self-center px-5 sm:px-6 lg:px-8 py-5 md:py-6 flex-col md:flex-row gap-6 lg:gap-10 items-stretch">
          {/* Left Column: Compact Light Login Card */}
          <View className="w-full md:w-[320px] lg:w-[350px] shrink-0 flex-col justify-between">
            {/* Centered Auth Section */}
            <View className="flex-1 justify-center items-center py-4">
              <View className="w-full max-w-[320px]">
                <View className="mb-5 items-center">
                  <Text className="text-xl sm:text-2xl font-bold text-gray-900 tracking-tight text-center">
                    Customer Sign In
                  </Text>
                  <Text className="text-gray-500 text-xs mt-1 text-center leading-relaxed">
                    Sign in to discover local food, order delivery, and book tables in Mati City.
                  </Text>
                </View>

                <View className="bg-white border border-gray-200/90 rounded-2xl p-5 shadow-sm">
                  {noticeMessage ? (
                    <View className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 mb-4 flex-row items-center gap-2">
                      <Ionicons name="checkmark-circle" size={15} color="#059669" />
                      <Text className="text-emerald-800 text-[11px] font-semibold flex-1 leading-snug">
                        {noticeMessage}
                      </Text>
                    </View>
                  ) : null}

                  <View className="gap-3.5">
                    {mode !== "new-password" ? (
                      <View>
                        <Text className="text-[11px] font-semibold text-gray-700 mb-1 ml-0.5">
                          Email
                        </Text>
                        <View className="relative flex-row items-center">
                          <View className="absolute left-3 z-10">
                            <Ionicons name="mail-outline" size={15} color="#9CA3AF" />
                          </View>
                          <TextInput
                            value={email}
                            onChangeText={setEmail}
                            placeholder="foodie@example.com"
                            accessibilityLabel="Customer email"
                            onSubmitEditing={handleLogin}
                            className="w-full bg-gray-50 border border-gray-200 rounded-lg pl-9 pr-3 py-2.5 text-xs text-gray-900 focus:border-[#EA5410] focus:bg-white"
                            placeholderTextColor="#9CA3AF"
                            keyboardType="email-address"
                            autoCapitalize="none"
                            autoComplete="email"
                          />
                        </View>
                      </View>
                    ) : null}

                    {mode === "login" ? (
                      <View>
                        <Text className="text-[11px] font-semibold text-gray-700 mb-1 ml-0.5">
                          Password
                        </Text>
                        <View className="relative flex-row items-center">
                          <View className="absolute left-3 z-10">
                            <Ionicons name="lock-closed-outline" size={15} color="#9CA3AF" />
                          </View>
                          <TextInput
                            value={password}
                            onChangeText={setPassword}
                            placeholder="••••••••••••"
                            accessibilityLabel="Customer password"
                            secureTextEntry={!showPassword}
                            onSubmitEditing={handleLogin}
                            className="w-full bg-gray-50 border border-gray-200 rounded-lg pl-9 pr-10 py-2.5 text-xs text-gray-900 focus:border-[#EA5410] focus:bg-white"
                            placeholderTextColor="#9CA3AF"
                            autoComplete="password"
                          />
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={showPassword ? "Hide password" : "Show password"}
                            onPress={() => setShowPassword(!showPassword)}
                            className="absolute right-3 z-10 cursor-pointer"
                          >
                            <Ionicons
                              name={showPassword ? "eye-off-outline" : "eye-outline"}
                              size={15}
                              color="#6B7280"
                            />
                          </Pressable>
                        </View>
                        <View className="items-end mt-1.5">
                          <Pressable
                            accessibilityRole="button"
                            onPress={() => switchMode("recover")}
                            className="cursor-pointer"
                          >
                            <Text className="text-[11px] font-semibold text-[#EA5410]">
                              Forgot Password?
                            </Text>
                          </Pressable>
                        </View>
                      </View>
                    ) : null}

                    {mode === "recover-code" || mode === "confirm-email" ? (
                      <View>
                        <Text className="text-[11px] font-semibold text-gray-700 mb-1 ml-0.5">
                          6-Digit Code
                        </Text>
                        <TextInput
                          value={otpCode}
                          onChangeText={(text) => setOtpCode(text.replace(/\D/g, "").slice(0, 6))}
                          placeholder="000000"
                          accessibilityLabel="6-digit verification code"
                          keyboardType="number-pad"
                          maxLength={6}
                          className="w-full bg-gray-50 border border-gray-200 rounded-lg px-3 py-2.5 text-center text-sm font-bold tracking-[6px] text-gray-900 focus:border-[#EA5410] focus:bg-white"
                          placeholderTextColor="#9CA3AF"
                        />
                        <View className="items-end mt-1.5">
                          <Pressable
                            accessibilityRole="button"
                            disabled={loading}
                            onPress={() => void handleResendCode()}
                            className="cursor-pointer"
                          >
                            <Text className="text-[11px] font-semibold text-[#EA5410]">
                              Resend code
                            </Text>
                          </Pressable>
                        </View>
                      </View>
                    ) : null}

                    {mode === "new-password" ? (
                      <View>
                        <Text className="text-[11px] font-semibold text-gray-700 mb-1 ml-0.5">
                          New Password
                        </Text>
                        <TextInput
                          value={newPassword}
                          onChangeText={setNewPassword}
                          placeholder="At least 8 characters"
                          accessibilityLabel="New password"
                          secureTextEntry={!showPassword}
                          className="w-full bg-gray-50 border border-gray-200 rounded-lg px-3 py-2.5 text-xs text-gray-900 focus:border-[#EA5410] focus:bg-white"
                          placeholderTextColor="#9CA3AF"
                        />
                      </View>
                    ) : null}

                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Log in to Customer Account"
                      onPress={() => void handleAuthAction()}
                      disabled={loading}
                      className="mt-1 bg-[#EA5410] rounded-lg py-2.5 items-center shadow-sm hover:bg-[#D04508] active:opacity-90 transition-colors cursor-pointer"
                    >
                      {loading ? (
                        <ActivityIndicator size="small" color="white" />
                      ) : (
                        <Text className="text-white font-bold text-xs tracking-wide">
                          {mode === "login"
                            ? "Log In"
                            : mode === "recover"
                              ? "Send Reset Code"
                              : mode === "recover-code"
                                ? "Verify Reset Code"
                                : mode === "new-password"
                                  ? "Update Password"
                                  : "Verify Email"}
                        </Text>
                      )}
                    </Pressable>

                    {mode !== "login" ? (
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => switchMode("login")}
                        className="py-1 items-center cursor-pointer"
                      >
                        <Text className="text-[11px] font-semibold text-gray-500">
                          Back to Sign In
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>

                  {mode === "login" ? (
                    <>
                      <View className="flex-row flex-wrap justify-center items-center mt-4 pt-3.5 border-t border-gray-100 gap-1">
                        <Text className="text-[11px] text-gray-500">New to Mati FoodFinder?</Text>
                        <Pressable
                          accessibilityRole="button"
                          hitSlop={8}
                          onPress={() => router.push("/(mobile)/auth/customer-register")}
                          className="cursor-pointer py-0.5"
                        >
                          <Text className="text-[11px] text-[#EA5410] font-semibold">
                            Create account
                          </Text>
                        </Pressable>
                      </View>

                      <Pressable
                        accessibilityRole="button"
                        hitSlop={8}
                        onPress={() => router.replace("/(mobile)/(tabs)/discover")}
                        className="mt-2.5 py-1.5 items-center flex-row justify-center gap-1 cursor-pointer"
                      >
                        <Text className="text-[11px] font-semibold text-gray-500">
                          Continue browsing as Guest
                        </Text>
                        <Ionicons name="arrow-forward" size={12} color="#6B7280" />
                      </Pressable>

                      <View className="mt-3 pt-3 border-t border-gray-100 items-center">
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => switchMode("confirm-email")}
                          className="cursor-pointer"
                        >
                          <Text className="text-[11px] text-gray-500 text-center">
                            Have an unverified email?{" "}
                            <Text className="text-[#EA5410] font-semibold">Enter 6-digit code</Text>
                          </Text>
                        </Pressable>
                      </View>
                    </>
                  ) : null}
                </View>
              </View>
            </View>

            <View className="h-3 hidden md:flex" />
          </View>

          {/* Right Column: Mati FoodFinder Culinary & Dining Discovery Showcase Artwork */}
          <View className="flex-1 min-h-[340px] md:min-h-[460px] relative rounded-2xl overflow-hidden border border-gray-200/80 bg-orange-50 shadow-md">
            <Image
              source={customerBackdrop}
              style={{
                position: "absolute",
                top: 0,
                right: 0,
                bottom: 0,
                left: 0,
                width: "100%",
                height: "100%",
              }}
              resizeMode="cover"
              accessibilityLabel="Mati FoodFinder authentic local food discovery, seafood dining, and coastal hospitality showcase"
            />
          </View>
        </View>
      </ScrollView>

      <FloatingErrorModal
        visible={Boolean(errorMessage)}
        title="Unable to Sign In"
        message={errorMessage || ""}
        tone="error"
        showOkButton
        centered
        onClose={() => setErrorMessage(null)}
      />

      <ActionSuccessModal
        visible={showSuccessModal}
        title="Signed In Successfully"
        message="Welcome back to Mati FoodFinder!"
        buttonLabel="Continue"
        autoCloseMs={1500}
        onClose={handleCloseSuccessModal}
      />
    </SafeAreaView>
  );
}
