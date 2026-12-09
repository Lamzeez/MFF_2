import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSession } from "../../../context/SessionContext";
import {
  fetchOwnRiderApplication,
  type OwnRiderApplicationDraft,
} from "../../../services/rider-registration";
import { DriverPageIntro } from "../../../components/ui/DriverPageIntro";

const mffLogo = require("../../../assets/logo.jpg");

/**
 * Courier application status timeline.
 *
 * Mirrors the store verification screen (`app/(web)/auth/verification.tsx`)
 * so couriers get the same Submitted → In Review → Revision/Decision →
 * Approved tracker, the same "Requested Changes" card, and the same
 * "Edit & Resubmit Application" hand-off.
 */
export default function RiderVerificationScreen() {
  const router = useRouter();
  const { status, identity, logoutToGuest } = useSession("rider");
  const [application, setApplication] = useState<OwnRiderApplicationDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const checkStatus = useCallback(
    async (showSpinner = false) => {
      if (status !== "authenticated" || !identity?.id) {
        setLoading(false);
        return;
      }
      if (showSpinner) setChecking(true);
      try {
        const next = await fetchOwnRiderApplication();
        setApplication(next);
        setLoadError(null);
        if (next?.application_status === "approved") {
          router.replace("/(mobile)/rider");
        }
      } catch (err: unknown) {
        setLoadError(
          err instanceof Error
            ? err.message
            : "Could not load your courier application status."
        );
      } finally {
        setLoading(false);
        setChecking(false);
      }
    },
    [status, identity?.id, router]
  );

  useEffect(() => {
    void checkStatus();
  }, [checkStatus]);

  useEffect(() => {
    if (status !== "authenticated") return;
    const poll = setInterval(() => {
      void checkStatus();
    }, 10000);
    return () => clearInterval(poll);
  }, [status, checkStatus]);

  const handleSignOut = async () => {
    await logoutToGuest();
    router.replace("/login");
  };

  const renderGuest = () => (
    <View className="flex-1 bg-[#F8FAFC] items-center justify-center px-5 py-8">
      <DriverPageIntro className="mb-4 text-center" />
      <View className="w-full max-w-[460px] bg-white border border-gray-200/90 rounded-2xl p-6 shadow-sm items-center">
        <View className="w-12 h-12 rounded-xl items-center justify-center mb-3 border bg-orange-50 border-orange-200">
          <Ionicons name="person-circle-outline" size={24} color="#EA5410" />
        </View>
        <Text className="text-lg font-bold text-gray-900 text-center mb-1.5">
          Sign In to Check Status
        </Text>
        <Text className="text-gray-500 text-xs text-center leading-relaxed mb-5">
          Sign in with your rider email and password to view your courier
          application timeline.
        </Text>
        <Pressable
          onPress={() => router.replace("/(mobile)/auth/rider-login")}
          className="w-full bg-[#EA5410] py-2.5 rounded-lg items-center mb-2.5 hover:bg-[#D04508] transition-colors"
        >
          <Text className="text-white font-bold text-xs">Go to Rider Login</Text>
        </Pressable>
        <Pressable
          onPress={() => router.replace("/")}
          className="w-full bg-gray-100 border border-gray-200 py-2.5 rounded-lg items-center hover:bg-gray-200/70 transition-colors"
        >
          <Text className="text-gray-700 font-semibold text-xs">Back to Home</Text>
        </Pressable>
      </View>
    </View>
  );

  if (status === "loading") {
    return (
      <SafeAreaView className="flex-1 bg-[#F8FAFC] items-center justify-center px-5">
        <ActivityIndicator size="large" color="#EA5410" />
        <Text className="text-xs text-gray-500 mt-3 font-medium">
          Checking your courier session...
        </Text>
      </SafeAreaView>
    );
  }

  if (status !== "authenticated") {
    return (
      <SafeAreaView className="flex-1 bg-[#F8FAFC]" edges={["top", "bottom"]}>
        {renderGuest()}
      </SafeAreaView>
    );
  }

  if (loading) {
    return (
      <SafeAreaView className="flex-1 bg-[#F8FAFC] items-center justify-center px-5">
        <ActivityIndicator size="large" color="#EA5410" />
        <Text className="text-xs text-gray-500 mt-3 font-medium">
          Loading courier application...
        </Text>
      </SafeAreaView>
    );
  }

  if (!application) {
    return (
      <SafeAreaView className="flex-1 bg-[#F8FAFC]" edges={["top", "bottom"]}>
        <View className="flex-1 items-center justify-center px-5 py-8">
          <View className="w-full max-w-[460px] bg-white border border-gray-200/90 rounded-2xl p-6 shadow-sm items-center">
            <View className="w-12 h-12 rounded-xl items-center justify-center mb-3 border bg-gray-50 border-gray-200">
              <Ionicons name="document-outline" size={24} color="#6B7280" />
            </View>
            <Text className="text-lg font-bold text-gray-900 text-center mb-1.5">
              No Courier Application Found
            </Text>
            <Text className="text-gray-500 text-xs text-center leading-relaxed mb-5">
              {loadError ||
                "This account does not have a courier application on file. Apply as a delivery rider to get started."}
            </Text>
            <Pressable
              onPress={() => router.replace("/(mobile)/auth/rider-register")}
              className="w-full bg-[#EA5410] py-2.5 rounded-lg items-center mb-2.5 hover:bg-[#D04508] transition-colors"
            >
              <Text className="text-white font-bold text-xs">Apply to Deliver</Text>
            </Pressable>
            <Pressable
              onPress={handleSignOut}
              className="w-full bg-gray-100 border border-gray-200 py-2.5 rounded-lg items-center hover:bg-gray-200/70 transition-colors"
            >
              <Text className="text-gray-700 font-semibold text-xs">
                Sign Out & Back to Home
              </Text>
            </Pressable>
          </View>
        </View>
      </SafeAreaView>
    );
  }

  const applicationStatus = application.application_status;
  const isSuspended = applicationStatus === "suspended";
  const isRejected = applicationStatus === "rejected";
  const isApproved = applicationStatus === "approved";
  const isBlocked = isSuspended || isRejected;
  const needsRevision =
    !isApproved && !isBlocked && Boolean(application.revision_note);

  const isStep3 = isApproved || isBlocked || needsRevision;
  const isStep4 = isApproved;

  const liveStatusLabel = isSuspended
    ? "Courier Suspended"
    : isRejected
      ? "Application Declined"
      : isApproved
        ? "Approved & Active"
        : needsRevision
          ? "Revision Requested"
          : "Under Review...";

  const liveBadgeLabel = checking
    ? "Updating..."
    : isApproved
      ? "Ready"
      : isBlocked || needsRevision
        ? "Action Needed"
        : "";

  const statusDetailText = isSuspended
    ? "Your courier account has been temporarily suspended pending a compliance review. Please contact platform support for details."
    : isRejected
      ? "Your courier application was declined during review. Please contact platform support for details before reapplying."
      : isApproved
        ? "Your courier application has been approved! Opening your Courier Portal..."
        : needsRevision
          ? "Your application has been reviewed and needs the updates below. Your existing details are saved — edit only what is needed and resubmit."
          : "Your courier details and verification documents are under review. You can track the progress of your application here.";

  return (
    <SafeAreaView className="flex-1 bg-[#F8FAFC]" edges={["top", "bottom"]}>
      {/* Sticky Brand Bar */}
      <View className="w-full bg-[#F8FAFC] border-b border-gray-200/70 z-20">
        <View className="w-full max-w-[520px] self-center px-5 py-3 flex-row items-center justify-between gap-2">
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
          <View className="px-2 py-0.5 rounded-full bg-orange-50 border border-orange-200">
            <Text className="text-[10px] font-bold text-[#EA5410]">
              Courier Application
            </Text>
          </View>
        </View>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ flexGrow: 1 }}
      >
        <View className="w-full max-w-[520px] self-center px-5 py-6">
          <DriverPageIntro className="mb-3 px-1 text-center" />
          <View className="bg-white border border-gray-200/90 rounded-2xl p-6 shadow-sm">
            <View className="items-center mb-4">
              <View
                className={`w-12 h-12 rounded-xl items-center justify-center mb-3 border ${
                  isApproved
                    ? "bg-emerald-50 border-emerald-200"
                    : isBlocked
                      ? "bg-red-50 border-red-200"
                      : needsRevision
                        ? "bg-amber-50 border-amber-200"
                        : "bg-orange-50 border-orange-200"
                }`}
              >
                <Ionicons
                  name={
                    isApproved
                      ? "checkmark-circle-outline"
                      : isSuspended
                        ? "ban-outline"
                        : isRejected
                          ? "close-circle-outline"
                          : needsRevision
                            ? "create-outline"
                            : "hourglass-outline"
                  }
                  size={24}
                  color={
                    isApproved
                      ? "#059669"
                      : isBlocked
                        ? "#DC2626"
                        : needsRevision
                          ? "#D97706"
                          : "#EA5410"
                  }
                />
              </View>

              <Text className="text-lg font-bold text-gray-900 text-center mb-1.5">
                {isSuspended
                  ? "Courier Temporarily Suspended"
                  : isRejected
                    ? "Application Not Approved"
                    : isApproved
                      ? "Application Approved!"
                      : needsRevision
                        ? "Revision Requested"
                        : "Application Under Review"}
              </Text>

              {application.display_name ? (
                <View className="px-2.5 py-1 rounded-full bg-orange-50 border border-orange-200">
                  <Text className="text-[11px] font-semibold text-[#EA5410]">
                    {application.display_name}
                  </Text>
                </View>
              ) : null}
            </View>

            {/* Status Stepper */}
            <View className="bg-gray-50 rounded-xl p-3.5 border border-gray-200/80 mb-4">
              <View className="flex-row justify-between items-center gap-2 mb-3">
                <View className="flex-row items-center gap-1.5 flex-1 min-w-0">
                  {isStep3 && (
                    <View
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        isApproved
                          ? "bg-emerald-600"
                          : isBlocked
                            ? "bg-red-600"
                            : "bg-amber-500"
                      }`}
                    />
                  )}
                  <Text className="text-xs font-bold text-gray-900" numberOfLines={1}>
                    {liveStatusLabel}
                  </Text>
                </View>
                {liveBadgeLabel ? (
                  <Text
                    className={`text-[11px] font-bold shrink-0 ${
                      isApproved
                        ? "text-emerald-700"
                        : isBlocked
                          ? "text-red-600"
                          : needsRevision
                            ? "text-amber-700"
                            : "text-[#EA5410]"
                    }`}
                  >
                    {liveBadgeLabel}
                  </Text>
                ) : null}
              </View>

              <View className="flex-row items-center justify-between px-1">
                <View className="items-center">
                  <View className="w-6 h-6 rounded-full items-center justify-center bg-[#EA5410]">
                    <Ionicons name="document-text-outline" size={12} color="white" />
                  </View>
                  <Text className="text-[9px] mt-1 font-bold text-gray-900">
                    Submitted
                  </Text>
                </View>

                <View className="flex-1 h-0.5 mx-1 bg-[#EA5410]" />

                <View className="items-center">
                  <View className="w-6 h-6 rounded-full items-center justify-center bg-[#EA5410]">
                    <Ionicons name="shield-checkmark-outline" size={12} color="white" />
                  </View>
                  <Text className="text-[9px] mt-1 font-bold text-gray-900">
                    In Review
                  </Text>
                </View>

                <View
                  className={`flex-1 h-0.5 mx-1 ${
                    isApproved
                      ? "bg-emerald-600"
                      : isBlocked
                        ? "bg-red-600"
                        : needsRevision
                          ? "bg-amber-500"
                          : "bg-gray-200"
                  }`}
                />

                <View className="items-center">
                  <View
                    className={`w-6 h-6 rounded-full items-center justify-center ${
                      isApproved
                        ? "bg-emerald-600"
                        : isBlocked
                          ? "bg-red-600"
                          : needsRevision
                            ? "bg-amber-500"
                            : "bg-gray-200"
                    }`}
                  >
                    <Ionicons
                      name={
                        isSuspended
                          ? "ban-outline"
                          : isRejected
                            ? "close-circle-outline"
                            : isApproved
                              ? "checkmark-done-outline"
                              : needsRevision
                                ? "create-outline"
                                : "time-outline"
                      }
                      size={12}
                      color={isStep3 ? "white" : "#6B7280"}
                    />
                  </View>
                  <Text
                    className={`text-[9px] mt-1 font-bold ${
                      isApproved
                        ? "text-emerald-700"
                        : isBlocked
                          ? "text-red-600"
                          : needsRevision
                            ? "text-amber-700"
                            : "text-gray-400"
                    }`}
                  >
                    {isSuspended
                      ? "Suspended"
                      : isRejected
                        ? "Declined"
                        : needsRevision
                          ? "Revise"
                          : "Decision"}
                  </Text>
                </View>

                <View
                  className={`flex-1 h-0.5 mx-1 ${isStep4 ? "bg-emerald-600" : "bg-gray-200"}`}
                />

                <View className="items-center">
                  <View
                    className={`w-6 h-6 rounded-full items-center justify-center ${
                      isStep4 ? "bg-emerald-600" : "bg-gray-200"
                    }`}
                  >
                    <Ionicons
                      name="bicycle-outline"
                      size={12}
                      color={isStep4 ? "white" : "#6B7280"}
                    />
                  </View>
                  <Text
                    className={`text-[9px] mt-1 font-bold ${
                      isStep4 ? "text-emerald-700" : "text-gray-400"
                    }`}
                  >
                    Approved
                  </Text>
                </View>
              </View>
            </View>

            {needsRevision && application.revision_note ? (
              <View className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 mb-4">
                <View className="flex-row items-center gap-1.5 mb-1">
                  <Ionicons
                    name="information-circle-outline"
                    size={14}
                    color="#B45309"
                  />
                  <Text className="text-[11px] font-bold text-amber-900 uppercase tracking-wider">
                    Requested Changes
                  </Text>
                </View>
                <Text className="text-xs text-amber-900 leading-relaxed whitespace-pre-wrap">
                  {application.revision_note}
                </Text>
              </View>
            ) : null}

            {loadError ? (
              <View className="bg-red-50 border border-red-200 rounded-xl p-3 mb-4">
                <Text className="text-[11px] font-semibold text-red-700">
                  {loadError}
                </Text>
              </View>
            ) : null}

            <Text className="text-gray-500 text-xs text-center leading-relaxed mb-5">
              {statusDetailText}
            </Text>

            <View className="w-full gap-2.5">
              {isApproved ? (
                <Pressable
                  onPress={() => router.replace("/(mobile)/rider")}
                  className="w-full bg-emerald-600 py-2.5 rounded-lg items-center flex-row justify-center gap-1.5 hover:bg-emerald-700 transition-colors"
                >
                  <Ionicons name="bicycle-outline" size={14} color="white" />
                  <Text className="text-white font-bold text-xs">
                    Open Courier Portal
                  </Text>
                </Pressable>
              ) : needsRevision ? (
                <Pressable
                  onPress={() =>
                    router.push("/(mobile)/auth/rider-register?mode=resubmit")
                  }
                  className="w-full bg-amber-600 py-2.5 rounded-lg items-center flex-row justify-center gap-1.5 hover:bg-amber-700 transition-colors"
                >
                  <Ionicons name="create-outline" size={14} color="white" />
                  <Text className="text-white font-bold text-xs">
                    Edit & Resubmit Application
                  </Text>
                </Pressable>
              ) : !isBlocked ? (
                <Pressable
                  onPress={() => void checkStatus(true)}
                  disabled={checking}
                  className="w-full bg-[#EA5410] py-2.5 rounded-lg items-center flex-row justify-center gap-1.5 hover:bg-[#D04508] transition-colors"
                >
                  {checking ? (
                    <ActivityIndicator size="small" color="white" />
                  ) : (
                    <>
                      <Ionicons name="refresh" size={14} color="white" />
                      <Text className="text-white font-bold text-xs">
                        Refresh Status Now
                      </Text>
                    </>
                  )}
                </Pressable>
              ) : null}

              <Pressable
                onPress={handleSignOut}
                className="w-full bg-gray-100 border border-gray-200 py-2.5 rounded-lg items-center hover:bg-gray-200/70 transition-colors"
              >
                <Text className="text-gray-700 font-semibold text-xs">
                  Sign Out & Back to Home
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
