import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Image, Pressable, Text, View } from "react-native";
import { Link, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSession } from "../../../context/SessionContext";
import { getSupabaseClient } from "../../../lib/supabase/client";
import {
  fetchMerchantMembershipStatus,
  type MerchantMembershipSummary,
} from "../../../services/merchant-registration";

const mffLogo = require("../../../assets/logo.jpg");

export default function VerificationPending() {
  const router = useRouter();
  const { status, identity, logoutToGuest } = useSession("merchant");
  const [membership, setMembership] = useState<MerchantMembershipSummary | null>(null);
  const [checking, setChecking] = useState(false);

  const checkStatus = useCallback(async () => {
    if (status !== "authenticated" || !identity?.id) return;
    setChecking(true);
    try {
      const next = await fetchMerchantMembershipStatus(identity.id);
      setMembership(next);
      if (next.hasMembership && next.approvalStatus === "approved" && !next.isSuspended) {
        router.replace("/(web)/dashboard");
      }
    } catch {
      // Keep status screen visible cleanly
    } finally {
      setChecking(false);
    }
  }, [status, identity?.id, router]);

  useEffect(() => {
    void checkStatus();
  }, [checkStatus]);

  useEffect(() => {
    if (status !== "authenticated" || !identity?.id || !membership?.storeId) return;

    const client = getSupabaseClient("merchant");
    const channel = client
      .channel(`merchant-verification-${membership.storeId}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "stores",
          filter: `id=eq.${membership.storeId}`,
        },
        () => {
          void checkStatus();
        }
      )
      .subscribe();

    const pollInterval = setInterval(() => {
      void checkStatus();
    }, 10000);

    return () => {
      clearInterval(pollInterval);
      void client.removeChannel(channel);
    };
  }, [status, identity?.id, membership?.storeId, checkStatus]);

  const handleSignOut = async () => {
    await logoutToGuest();
    router.replace("/");
  };

  const isSuspended = Boolean(membership?.isSuspended);
  const isRejected = membership?.approvalStatus === "rejected";
  const isApproved = membership?.approvalStatus === "approved" && !isSuspended;
  const isBlocked = isSuspended || isRejected;
  const needsRevision =
    !isApproved &&
    !isBlocked &&
    Boolean(membership?.revisionRequestedAt && membership?.revisionNote);

  const isStep1 = status === "authenticated" ? Boolean(membership?.hasMembership) : true;
  const isStep2 = isStep1;
  const isStep3 = isApproved || isBlocked || needsRevision;
  const isStep4 = isApproved;

  const liveStatusLabel = isSuspended
    ? "Store Suspended"
    : isRejected
      ? "Application Declined"
      : isApproved
        ? "Approved & Live"
        : needsRevision
          ? "Revision Requested"
          : "Under Admin Review...";

  const liveBadgeLabel = checking
    ? "Updating..."
    : isApproved
      ? "Ready"
      : isBlocked || needsRevision
        ? "Action Needed"
        : "";

  const statusDetailText = isSuspended
    ? "Your store has been temporarily suspended pending a compliance review and is hidden from customers. Please contact platform support for details."
    : isRejected
      ? "Your store application was declined during review. Please contact platform support for details before reapplying."
      : isApproved
        ? "Your store application has been approved! Redirecting you to your Merchant Dashboard..."
        : needsRevision
          ? "An administrator reviewed your application and requested updates below. Your existing details are saved — edit only what is needed and resubmit."
          : "Your store details and business permit are under review. You can track the progress of your application here.";

  return (
    <View className="flex-1 bg-[#F8FAFC] items-center justify-center px-5 py-8">
      <View className="w-full max-w-[460px]">
        <View className="flex-row items-center justify-center gap-2 mb-6">
          <View className="w-7 h-7 rounded-lg bg-white border border-gray-200 p-0.5 items-center justify-center overflow-hidden shadow-2xs">
            <Image
              source={mffLogo}
              style={{ width: 22, height: 22, borderRadius: 4 }}
              resizeMode="contain"
              accessibilityLabel="Mati FoodFinder logo"
            />
          </View>
          <Text className="text-gray-900 text-sm font-bold tracking-tight">Mati FoodFinder</Text>
        </View>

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
                ? "Store Temporarily Suspended"
                : isRejected
                  ? "Application Not Approved"
                  : isApproved
                    ? "Application Approved!"
                    : needsRevision
                      ? "Revision Requested"
                      : "Application Under Review"}
            </Text>

            {membership?.storeName ? (
              <View className="px-2.5 py-1 rounded-full bg-orange-50 border border-orange-200">
                <Text className="text-[11px] font-semibold text-[#EA5410]">
                  {membership.storeName}
                </Text>
              </View>
            ) : null}
          </View>

          {/* Real-Time Application Status Stepper (Active Delivery style) */}
          <View className="bg-gray-50 rounded-xl p-3.5 border border-gray-200/80 mb-4">
            <View className="flex-row justify-between items-center gap-2 mb-3">
              <View className="flex-row items-center gap-1.5 flex-1 min-w-0">
                {(isApproved || isBlocked || needsRevision) && (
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
                <View
                  className={`w-6 h-6 rounded-full items-center justify-center ${
                    isStep1 ? "bg-[#EA5410]" : "bg-gray-200"
                  }`}
                >
                  <Ionicons
                    name="document-text-outline"
                    size={12}
                    color={isStep1 ? "white" : "#6B7280"}
                  />
                </View>
                <Text
                  className={`text-[9px] mt-1 font-bold ${
                    isStep1 ? "text-gray-900" : "text-gray-400"
                  }`}
                >
                  Submitted
                </Text>
              </View>

              <View
                className={`flex-1 h-0.5 mx-1 ${isStep2 ? "bg-[#EA5410]" : "bg-gray-200"}`}
              />

              <View className="items-center">
                <View
                  className={`w-6 h-6 rounded-full items-center justify-center ${
                    isStep2 ? "bg-[#EA5410]" : "bg-gray-200"
                  }`}
                >
                  <Ionicons
                    name="shield-checkmark-outline"
                    size={12}
                    color={isStep2 ? "white" : "#6B7280"}
                  />
                </View>
                <Text
                  className={`text-[9px] mt-1 font-bold ${
                    isStep2 ? "text-gray-900" : "text-gray-400"
                  }`}
                >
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
                className={`flex-1 h-0.5 mx-1 ${
                  isStep4 ? "bg-emerald-600" : "bg-gray-200"
                }`}
              />

              <View className="items-center">
                <View
                  className={`w-6 h-6 rounded-full items-center justify-center ${
                    isStep4 ? "bg-emerald-600" : "bg-gray-200"
                  }`}
                >
                  <Ionicons
                    name="storefront-outline"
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

          {needsRevision && membership?.revisionNote ? (
            <View className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 mb-4">
              <View className="flex-row items-center gap-1.5 mb-1">
                <Ionicons name="information-circle-outline" size={14} color="#B45309" />
                <Text className="text-[11px] font-bold text-amber-900 uppercase tracking-wider">
                  Requested Changes from Admin
                </Text>
              </View>
              <Text className="text-xs text-amber-900 leading-relaxed whitespace-pre-wrap">
                {membership.revisionNote}
              </Text>
            </View>
          ) : null}

          <Text className="text-gray-500 text-xs text-center leading-relaxed mb-5">
            {statusDetailText}
          </Text>

          <View className="w-full gap-2.5">
            {status === "authenticated" && isApproved ? (
              <Pressable
                onPress={() => router.replace("/(web)/dashboard")}
                className="w-full bg-emerald-600 py-2.5 rounded-lg items-center flex-row justify-center gap-1.5 hover:bg-emerald-700 transition-colors"
              >
                <Ionicons name="storefront-outline" size={14} color="white" />
                <Text className="text-white font-bold text-xs">Open Merchant Dashboard</Text>
              </Pressable>
            ) : status === "authenticated" && needsRevision && membership?.storeId ? (
              <Pressable
                onPress={() =>
                  router.push(
                    `/(web)/auth/store-register?mode=resubmit&storeId=${membership.storeId}`
                  )
                }
                className="w-full bg-amber-600 py-2.5 rounded-lg items-center flex-row justify-center gap-1.5 hover:bg-amber-700 transition-colors"
              >
                <Ionicons name="create-outline" size={14} color="white" />
                <Text className="text-white font-bold text-xs">Edit & Resubmit Application</Text>
              </Pressable>
            ) : status === "authenticated" && !isBlocked ? (
              <Pressable
                onPress={checkStatus}
                disabled={checking}
                className="w-full bg-[#EA5410] py-2.5 rounded-lg items-center flex-row justify-center gap-1.5 hover:bg-[#D04508] transition-colors"
              >
                {checking ? (
                  <ActivityIndicator size="small" color="white" />
                ) : (
                  <>
                    <Ionicons name="refresh" size={14} color="white" />
                    <Text className="text-white font-bold text-xs">Refresh Status Now</Text>
                  </>
                )}
              </Pressable>
            ) : (
              <Link href="/(web)/auth/store-login" asChild>
                <Pressable className="w-full bg-[#EA5410] py-2.5 rounded-lg items-center hover:bg-[#D04508] transition-colors">
                  <Text className="text-white font-bold text-xs">Go to Merchant Portal</Text>
                </Pressable>
              </Link>
            )}

            {status === "authenticated" ? (
              <Pressable
                onPress={handleSignOut}
                className="w-full bg-gray-100 border border-gray-200 py-2.5 rounded-lg items-center hover:bg-gray-200/70 transition-colors"
              >
                <Text className="text-gray-700 font-semibold text-xs">Sign Out & Back to Home</Text>
              </Pressable>
            ) : (
              <Link href="/" asChild>
                <Pressable className="w-full bg-gray-100 border border-gray-200 py-2.5 rounded-lg items-center hover:bg-gray-200/70 transition-colors">
                  <Text className="text-gray-700 font-semibold text-xs">Back to Home</Text>
                </Pressable>
              </Link>
            )}
          </View>
        </View>
      </View>
    </View>
  );
}
