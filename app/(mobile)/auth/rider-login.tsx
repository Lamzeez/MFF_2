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
import { usePrompt } from "../../../context/PromptContext";
import { authMessage } from "../../../services/auth";
import { getSupabaseClient } from "../../../lib/supabase/client";
import { ActionSuccessModal } from "../../../components/ui/ActionSuccessModal";
import { DriverPageIntro } from "../../../components/ui/DriverPageIntro";
import { useWebEnterSubmit } from "../../../lib/use-web-enter-submit";

const riderBackdrop = require("../../../assets/rider-bg.jpg");
const mffLogo = require("../../../assets/logo.jpg");

type RiderLoginMode = "login" | "confirm-email" | "recover" | "recover-code" | "new-password";

export default function RiderLoginScreen() {
  const router = useRouter();
  const {
    status,
    identity,
    signIn,
    logoutToGuest,
    verifyCode,
    resendConfirmation,
    requestRecovery,
    updatePassword,
  } = useSession("rider");

  const { showError, showSuccess } = usePrompt();
  const [mode, setMode] = useState<RiderLoginMode>("login");
  const [riderEmail, setRiderEmail] = useState("");
  const [riderPassword, setRiderPassword] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [successModalTitle, setSuccessModalTitle] = useState("Signed In Successfully");
  const [successModalMessage, setSuccessModalMessage] = useState("Welcome back! Opening Courier Portal...");
  const isSubmittingLoginRef = useRef(false);
  const navigatedAfterLoginRef = useRef(false);

  useWebEnterSubmit(
    () => {
      if (mode === "login") {
        void handleLogin();
      } else {
        void handleSecondaryAction();
      }
    },
    loading || showSuccessModal
  );

  const setErrorMessage = useCallback(
    (msg: string | null) => {
      if (msg) showError("Sign In Notice", msg);
    },
    [showError]
  );

  const setNoticeMessage = useCallback(
    (msg: string | null) => {
      if (msg) showSuccess("Success", msg);
    },
    [showSuccess]
  );

  const switchMode = (nextMode: RiderLoginMode) => {
    setMode(nextMode);
  };

  useEffect(() => {
    if (
      status === "authenticated" &&
      identity &&
      !showSuccessModal &&
      !isSubmittingLoginRef.current &&
      !navigatedAfterLoginRef.current
    ) {
      navigatedAfterLoginRef.current = true;
      router.replace(
        identity.roles.includes("rider")
          ? "/(mobile)/rider"
          : "/(mobile)/auth/rider-verification"
      );
    }
  }, [status, identity, showSuccessModal, router]);

  const handleCloseSuccessModal = useCallback(() => {
    if (navigatedAfterLoginRef.current) return;
    navigatedAfterLoginRef.current = true;
    setShowSuccessModal(false);
    // Let Android native Modal detach before replacing the screen to prevent Fabric teardown crashes.
    const delayMs = Platform.OS === "web" ? 0 : 120;
    setTimeout(() => {
      router.replace("/(mobile)/rider");
    }, delayMs);
  }, [router]);

  const handleLogin = async () => {
    setErrorMessage(null);
    if (!riderEmail.trim() || !riderPassword.trim()) {
      setErrorMessage("Enter your rider email and password.");
      return;
    }

    isSubmittingLoginRef.current = true;
    setLoading(true);
    try {
      await signIn(riderEmail.trim(), riderPassword);
      const client = getSupabaseClient("rider");
      const { data: roles, error: rolesError } = await client.rpc("get_my_application_roles");
      if (rolesError || !roles || !roles.includes("rider")) {
        const { data: userData } = await client.auth.getUser().catch(() => ({ data: { user: null } }));
        const meta = userData?.user?.user_metadata as Record<string, unknown> | undefined;
        const reviewStatus = typeof meta?.rider_application_status === "string" ? meta.rider_application_status : "";
        const hasRiderApplication = Boolean(
          reviewStatus || meta?.license_number || meta?.license_document_url || meta?.vehicle_document_url
        );
        isSubmittingLoginRef.current = false;
        if (hasRiderApplication) {
          // Pending/revision couriers keep a rider-scope session so they can
          // track their application status and resubmit required documents.
          isSubmittingLoginRef.current = false;
          navigatedAfterLoginRef.current = true;
          router.replace("/(mobile)/auth/rider-verification");
          return;
        }
        await logoutToGuest();
        setErrorMessage("This account is not registered as a delivery rider in Mati City.");
        return;
      }

      // Approved courier: show an explicit success prompt before entering dispatch.
      const { data: approvedUser } = await client.auth.getUser().catch(() => ({ data: { user: null } }));
      const approvedMeta = approvedUser?.user?.user_metadata as Record<string, unknown> | undefined;
      const approvedStatus = typeof approvedMeta?.rider_application_status === "string" ? approvedMeta.rider_application_status : "";
      if (approvedStatus === "approved") {
        setSuccessModalTitle("Application Approved");
        setSuccessModalMessage("Your courier application has been approved. Welcome to Mati FoodFinder Courier Portal.");
      } else {
        setSuccessModalTitle("Signed In Successfully");
        setSuccessModalMessage("Welcome back! Opening Courier Portal...");
      }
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

      // Rejected/suspended courier applications are blocked at account-status
      // level (signIn throws). Distinguish rejection so the driver sees a clear prompt.
      if (msg.toLowerCase().includes("cannot access signed-in features")) {
        try {
          const client = getSupabaseClient("rider");
          const { data: userData } = await client.auth.getUser();
          const meta = userData?.user?.user_metadata as Record<string, unknown> | undefined;
          const reviewStatus = typeof meta?.rider_application_status === "string" ? meta.rider_application_status : "";
          const hasCourierApplication = Boolean(
            reviewStatus || meta?.license_number || meta?.license_document_url || meta?.vehicle_document_url
          );
          await logoutToGuest();
          if (reviewStatus === "rejected") {
            showError(
              "Application Rejected",
              "Your courier application was not approved. Please contact the Mati FoodFinder admin team for details or to reapply."
            );
            return;
          }
          if (reviewStatus === "suspended" || hasCourierApplication) {
            showError(
              "Account Suspended",
              "Your courier account is currently suspended. Please contact the Mati FoodFinder admin team for assistance."
            );
            return;
          }
        } catch {
          await logoutToGuest().catch(() => {});
        }
      }

      setErrorMessage(errMessage && !hasCode ? errMessage : msg);
    } finally {
      setLoading(false);
    }
  };

  const handleSecondaryAction = async () => {
    setErrorMessage(null);
    setNoticeMessage(null);
    const cleanEmail = riderEmail.trim().toLowerCase();

    if (mode === "confirm-email") {
      if (!cleanEmail || otpCode.trim().length < 6) {
        setErrorMessage("Enter your rider email and the 6-digit verification code.");
        return;
      }
      setLoading(true);
      try {
        await verifyCode(cleanEmail, otpCode.trim(), "signup");
        setOtpCode("");
        setMode("login");
        setNoticeMessage(
          "Email verified! Once your rider application is approved by admin, you can sign in."
        );
      } catch (err: unknown) {
        setErrorMessage(authMessage(err));
      } finally {
        setLoading(false);
      }
      return;
    }

    if (mode === "recover") {
      if (!cleanEmail) {
        setErrorMessage("Enter your rider email to receive a reset code.");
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
        setErrorMessage("Enter your rider email and the 6-digit reset code.");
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
        setRiderPassword("");
        setMode("login");
        setNoticeMessage("Password updated. Sign in with your new password.");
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
    const cleanEmail = riderEmail.trim().toLowerCase();
    if (!cleanEmail) {
      setErrorMessage("Enter your rider email first.");
      return;
    }
    setLoading(true);
    try {
      if (mode === "confirm-email") {
        await resendConfirmation(cleanEmail);
        setNoticeMessage("A new 6-digit verification code has been sent to your email.");
      } else {
        await requestRecovery(cleanEmail);
        setNoticeMessage("A new 6-digit reset code has been sent to your email.");
      }
    } catch (err: unknown) {
      setErrorMessage(authMessage(err));
    } finally {
      setLoading(false);
    }
  };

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
                  <DriverPageIntro className="mb-3 text-center" />
                  <Text className="text-xl sm:text-2xl font-bold text-gray-900 tracking-tight text-center">
                    Courier Portal
                  </Text>
                  <Text className="text-gray-500 text-xs mt-1 text-center leading-relaxed">
                    Sign in to access live delivery jobs, Mati navigation, and COD earnings.
                  </Text>
                </View>

                <View className="bg-white border border-gray-200/90 rounded-2xl p-5 shadow-sm">
                  <View className="gap-3.5">
                    {mode !== "new-password" ? (
                      <View>
                        <Text className="text-[11px] font-semibold text-gray-700 mb-1 ml-0.5">
                          Rider Email
                        </Text>
                        <View className="relative flex-row items-center">
                          <View className="absolute left-3 z-10">
                            <Ionicons name="mail-outline" size={15} color="#9CA3AF" />
                          </View>
                          <TextInput
                            value={riderEmail}
                            onChangeText={setRiderEmail}
                            placeholder="rider@example.com"
                            accessibilityLabel="Courier email"
                            onSubmitEditing={mode === "login" ? handleLogin : handleSecondaryAction}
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
                            value={riderPassword}
                            onChangeText={setRiderPassword}
                            placeholder="••••••••••••"
                            accessibilityLabel="Courier password"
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
                            hitSlop={6}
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

                    {mode === "confirm-email" || mode === "recover-code" ? (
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
                            hitSlop={6}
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
                      accessibilityLabel="Log in to Courier Portal"
                      onPress={() =>
                        mode === "login" ? void handleLogin() : void handleSecondaryAction()
                      }
                      disabled={loading}
                      className="mt-1 bg-[#EA5410] rounded-lg py-2.5 items-center shadow-sm hover:bg-[#D04508] active:opacity-90 transition-colors cursor-pointer"
                    >
                      {loading ? (
                        <ActivityIndicator size="small" color="white" />
                      ) : (
                        <Text className="text-white font-bold text-xs tracking-wide">
                          {mode === "login"
                            ? "Log In"
                            : mode === "confirm-email"
                              ? "Verify Email"
                              : mode === "recover"
                                ? "Send Reset Code"
                                : mode === "recover-code"
                                  ? "Verify Reset Code"
                                  : "Update Password"}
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
                        <Text className="text-[11px] text-gray-500">New rider in Mati?</Text>
                        <Pressable
                          accessibilityRole="button"
                          hitSlop={8}
                          onPress={() => router.push("/(mobile)/auth/rider-register")}
                          className="cursor-pointer py-0.5"
                        >
                          <Text className="text-[11px] text-[#EA5410] font-semibold">
                            Apply to deliver
                          </Text>
                        </Pressable>
                      </View>

                      <View className="mt-3 pt-3 border-t border-gray-100 items-center">
                        <Pressable
                          accessibilityRole="button"
                          hitSlop={8}
                          onPress={() => router.push("/(mobile)/auth/rider-verification")}
                          className="cursor-pointer"
                        >
                          <Text className="text-[11px] text-gray-500 text-center">
                            Already applied?{" "}
                            <Text className="text-[#EA5410] font-semibold">
                              Check application status
                            </Text>
                          </Text>
                        </Pressable>
                      </View>

                      <View className="mt-3 pt-3 border-t border-gray-100 items-center">
                        <Pressable
                          accessibilityRole="button"
                          hitSlop={8}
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

          {/* Right Column: Courier Delivery Showcase Artwork */}
          <View className="flex-1 min-h-[340px] md:min-h-[460px] relative rounded-2xl overflow-hidden border border-gray-200/80 bg-orange-50 shadow-md">
            <Image
              source={riderBackdrop}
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
              accessibilityLabel="Mati City express food delivery courier showcase"
            />
          </View>
        </View>
      </ScrollView>

      <ActionSuccessModal
        visible={showSuccessModal}
        title={successModalTitle}
        message={successModalMessage}
        buttonLabel="Continue"
        autoCloseMs={1500}
        onClose={handleCloseSuccessModal}
        centered
      />
    </SafeAreaView>
  );
}
