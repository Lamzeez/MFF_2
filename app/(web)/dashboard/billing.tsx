import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSession } from "../../../context/SessionContext";
import { usePrompt } from "../../../context/PromptContext";
import { subscribeMerchantTabRefresh } from "../../../lib/merchant-tab-refresh";
import {
  fetchStoreById,
  fetchUserStoreId,
  selectMerchantSubscriptionPlan,
  type LiveStoreProfile,
} from "../../../services/catalog";
import {
  fetchStoreSubscriptionInvoices,
  subscribeToStoreSubscriptionPayments,
  type StoreSubscriptionInvoice,
} from "../../../services/paymongo";
import { ActionSuccessModal } from "../../../components/ui/ActionSuccessModal";
import { SubscriptionConfirmModal } from "../../../components/ui/SubscriptionConfirmModal";
import { GcashSubscriptionModal } from "../../../components/ui/GcashSubscriptionModal";
import { MerchantFilterDropdown } from "../../../components/merchant/MerchantFilterDropdown";
import {
  SUBSCRIPTION_TIERS,
  canStoreAccessCommunity,
  getSubscriptionTierTheme,
  resolveStoreSubscriptionSummary,
  normalizeSubscriptionTier,
} from "../../../lib/subscription-tiers";
import {
  emitMerchantNavigateTab,
  emitStoreSubscriptionUpdated,
  type MerchantTabKey,
} from "../../../lib/merchant-subscription-sync";
import type { StoreSubscriptionTier } from "../../../types/restaurant";

type HistoryFilter = "all" | "paid" | "pending" | "cancelled";

function formatPaymentMethodLabel(method: string | null | undefined, _isPaid: boolean): string {
  if (!method) {
    return "InstaPay QR";
  }
  const clean = method.toLowerCase();
  if (clean === "instapay" || clean === "qrph" || clean === "qr_ph") return "InstaPay QR";
  if (clean === "gcash") return "GCash";
  if (clean === "paymaya" || clean === "maya") return "Maya";
  if (clean === "grab_pay" || clean === "grabpay") return "GrabPay";
  if (clean === "qrph" || clean === "qr_ph") return "QR Ph";
  if (clean === "card") return "Card";
  if (clean === "dob" || clean === "online_banking") return "Online Banking";
  return method.toUpperCase();
}

export default function StoreBilling() {
  const { identity } = useSession("merchant");
  const { showError, showSuccess } = usePrompt();

  const getOptimisticTier = (): StoreSubscriptionTier | null => {
    if (Platform.OS === "web" && typeof window !== "undefined") {
      try {
        const cached =
          window.sessionStorage.getItem("mff_store_active_plan") ||
          window.localStorage.getItem("mff_store_active_plan");
        if (cached === "standard" || cached === "commercial" || cached === "basic") {
          return cached;
        }
      } catch {}
    }
    return null;
  };

  const getInitialStoreProfile = (): LiveStoreProfile | null => {
    if (Platform.OS === "web" && typeof window !== "undefined") {
      try {
        const raw =
          window.sessionStorage.getItem("mff_cached_store_profile") ||
          window.localStorage.getItem("mff_cached_store_profile");
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === "object" && parsed.id) {
            return parsed as LiveStoreProfile;
          }
        }
      } catch {}
    }
    return null;
  };

  const [optimisticTier, setOptimisticTier] = useState<StoreSubscriptionTier | null>(getOptimisticTier);
  const [storeId, setStoreId] = useState<string | null>(null);
  const [storeProfile, setStoreProfile] = useState<LiveStoreProfile | null>(getInitialStoreProfile);
  const [invoices, setInvoices] = useState<StoreSubscriptionInvoice[]>([]);
  const [loadingBilling, setLoadingBilling] = useState(true);
  const [refreshingBilling, setRefreshingBilling] = useState(false);
  const [updatingTier, setUpdatingTier] = useState<StoreSubscriptionTier | null>(null);
  const [confirmingTier, setConfirmingTier] = useState<(typeof SUBSCRIPTION_TIERS)[number] | null>(null);
  const [gcashPaymentTier, setGcashPaymentTier] = useState<(typeof SUBSCRIPTION_TIERS)[number] | null>(null);
  const [showPaymentSuccessModal, setShowPaymentSuccessModal] = useState(false);
  const [paymentSuccessMessage, setPaymentSuccessMessage] = useState("");
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>("all");

  const navigateMerchantTab = (tab: MerchantTabKey) => {
    emitMerchantNavigateTab(tab);
  };

  const loadBillingData = useCallback(
    async (isRefresh = false) => {
      if (!identity?.id) {
        setLoadingBilling(false);
        return;
      }

      if (isRefresh) {
        setRefreshingBilling(true);
      } else {
        setLoadingBilling(true);
      }

      try {
        const targetStoreId = await fetchUserStoreId(identity.id);
        setStoreId(targetStoreId);
        if (!targetStoreId) {
          setInvoices([]);
          setStoreProfile(null);
          return;
        }

        const [fetchedStore, storeInvoices] = await Promise.all([
          fetchStoreById(targetStoreId),
          fetchStoreSubscriptionInvoices(targetStoreId),
        ]);

        if (fetchedStore) {
          const targetTier = normalizeSubscriptionTier(fetchedStore.subscription_tier);
          const targetStatus = fetchedStore.subscription_status;

          const mergedStore: LiveStoreProfile = {
            ...fetchedStore,
            subscription_tier: targetTier,
            subscription_status: targetStatus,
          };

          setStoreProfile(mergedStore);
          setOptimisticTier(targetTier);

          emitStoreSubscriptionUpdated({
            storeId: targetStoreId,
            subscriptionTier: targetTier,
            subscriptionStatus: targetStatus,
            trialStartedAt: mergedStore.trial_started_at ?? null,
            trialEndsAt: mergedStore.trial_ends_at ?? null,
            subscribedAt: mergedStore.subscribed_at ?? null,
          });

          if (Platform.OS === "web" && typeof window !== "undefined") {
            try {
              window.sessionStorage.setItem("mff_cached_store_profile", JSON.stringify(mergedStore));
              window.localStorage.setItem("mff_cached_store_profile", JSON.stringify(mergedStore));
              window.sessionStorage.setItem("mff_store_active_plan", targetTier);
              window.localStorage.setItem("mff_store_active_plan", targetTier);
            } catch {}
          }
        }
        setInvoices(storeInvoices || []);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "Could not load store billing details.";
        showError("Billing Error", msg);
      } finally {
        setLoadingBilling(false);
        setRefreshingBilling(false);
      }
    },
    [identity?.id, showError]
  );

  useEffect(() => {
    void loadBillingData(false);
  }, [loadBillingData]);

  useEffect(() => {
    return subscribeMerchantTabRefresh("billing", () => loadBillingData(true));
  }, [loadBillingData]);

  useEffect(() => {
    if (!storeId) return;
    return subscribeToStoreSubscriptionPayments(storeId, () => {
      void loadBillingData(true);
    });
  }, [storeId, loadBillingData]);

  const latestPaidInvoice = useMemo(
    () => invoices.find((inv) => inv.status === "paid") ?? null,
    [invoices]
  );

  const pendingSubscriptionInvoice = useMemo(
    () =>
      invoices.find(
        (inv) => inv.status === "pending" && Boolean(inv.payment_reference_number)
      ) ?? null,
    [invoices]
  );

  const resubmissionRequestedInvoice = useMemo(
    () =>
      !pendingSubscriptionInvoice
        ? invoices.find((inv) => inv.status === "resubmission_requested") ?? null
        : null,
    [invoices, pendingSubscriptionInvoice]
  );

  const subscriptionSummary = useMemo(() => {
    const effectiveTier = optimisticTier || storeProfile?.subscription_tier || undefined;
    const effectiveStatus =
      storeProfile?.subscription_status || (optimisticTier ? "active" : undefined);

    return resolveStoreSubscriptionSummary({
      subscriptionTier: effectiveTier,
      subscriptionStatus: effectiveStatus,
      trialStartedAt: storeProfile?.trial_started_at,
      trialEndsAt: storeProfile?.trial_ends_at,
      subscribedAt: storeProfile?.subscribed_at,
      billingCycleStart: latestPaidInvoice?.billing_cycle_start ?? null,
      billingCycleEnd: latestPaidInvoice?.billing_cycle_end ?? null,
    });
  }, [storeProfile, optimisticTier, latestPaidInvoice]);

  const filteredInvoices = useMemo(() => {
    if (historyFilter === "all") return invoices;
    if (historyFilter === "cancelled") {
      return invoices.filter(
        (inv) =>
          inv.status === "cancelled" ||
          inv.status === "expired" ||
          inv.status === "failed" ||
          inv.status === "rejected"
      );
    }
    return invoices.filter((inv) => inv.status === historyFilter);
  }, [invoices, historyFilter]);

  const executePlanSelection = async (tier: StoreSubscriptionTier) => {
    if (!storeId) return;
    setUpdatingTier(tier);

    if (tier === "basic" && subscriptionSummary.isTrialActive) {
      try {
        const res = await selectMerchantSubscriptionPlan(storeId, tier);
        if (res.success && res.data) {
          const nextTier = normalizeSubscriptionTier(res.data.subscription_tier);
          setOptimisticTier(nextTier);
          setStoreProfile((prev) =>
            prev
              ? {
                  ...prev,
                  subscription_tier: res.data!.subscription_tier,
                  subscription_status: res.data!.subscription_status,
                  trial_started_at: res.data!.trial_started_at,
                  trial_ends_at: res.data!.trial_ends_at,
                  subscribed_at: res.data!.subscribed_at,
                }
              : prev
          );
          emitStoreSubscriptionUpdated({
            storeId,
            subscriptionTier: nextTier,
            subscriptionStatus: res.data.subscription_status,
            trialStartedAt: res.data.trial_started_at,
            trialEndsAt: res.data.trial_ends_at,
            subscribedAt: res.data.subscribed_at,
          });
          setConfirmingTier(null);
          showSuccess("Plan Active", "Basic Plan is active under your 2-month free trial.");
        } else {
          showError("Plan Update Failed", res.error || "Could not update subscription plan.");
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "Failed to update subscription plan.";
        showError("Plan Update Failed", msg);
      } finally {
        setUpdatingTier(null);
      }
      return;
    }

    setConfirmingTier(null);
    setUpdatingTier(null);
    const tierDef = SUBSCRIPTION_TIERS.find((t) => t.id === tier) || null;
    if (tierDef) setGcashPaymentTier(tierDef);
  };

  const storeName = storeProfile?.name || "Your Store";
  const hasCommunityAccess = canStoreAccessCommunity(subscriptionSummary.tier);

  const historyFilterOptions = useMemo(
    () => [
      { value: "all" as const, label: `All (${invoices.length})` },
      {
        value: "paid" as const,
        label: `Paid (${invoices.filter((i) => i.status === "paid").length})`,
      },
      {
        value: "pending" as const,
        label: `Pending (${invoices.filter((i) => i.status === "pending").length})`,
      },
      {
        value: "cancelled" as const,
        label: `Cancelled (${invoices.filter((i) => i.status !== "paid" && i.status !== "pending").length})`,
      },
    ],
    [invoices]
  );

  const statusBadgeText = subscriptionSummary.isTemporarilyOffline
    ? "Expired"
    : subscriptionSummary.isGracePeriod
      ? `Grace (${subscriptionSummary.graceDaysRemaining}d left)`
      : subscriptionSummary.isActivePaid
        ? "Active"
        : "Free Trial";

  return (
    <View className="flex-1 p-4 lg:p-6 w-full max-w-5xl self-center">
      <View className="mb-4">
        <Text className="text-xl lg:text-2xl font-bold text-gray-900 tracking-tight">
          Billing & Plans
        </Text>
        <Text className="text-xs text-gray-500 mt-0.5">
          View your current subscription plan, invoices, and plan upgrades.
        </Text>
      </View>

      {/* Pending InstaPay QR Verification Banner */}
      {pendingSubscriptionInvoice ? (
        <View className="rounded-xl px-4 py-3 mb-5 border bg-amber-50 border-amber-200 flex-row items-start gap-2.5">
          <Ionicons
            name="time-outline"
            size={18}
            color="#B45309"
            style={{ marginTop: 1 }}
          />
          <View className="flex-1">
            <Text className="text-xs font-bold text-amber-900">
              Pending Verification: {pendingSubscriptionInvoice.tier.toUpperCase()} Plan
            </Text>
            <Text className="text-xs text-amber-800 mt-0.5 leading-5">
              Your InstaPay QR payment of ₱{Number(pendingSubscriptionInvoice.amount).toFixed(2)}{" "}
              (Ref #{pendingSubscriptionInvoice.payment_reference_number}) waits for System Admin
              review. Your plan starts after approval.
            </Text>
          </View>
        </View>
      ) : null}

      {/* Resubmission Requested Banner */}
      {resubmissionRequestedInvoice ? (
        <View className="rounded-xl px-4 py-3 mb-5 border bg-amber-50 border-amber-200 flex-row items-start gap-2.5">
          <Ionicons
            name="refresh-outline"
            size={18}
            color="#B45309"
            style={{ marginTop: 1 }}
          />
          <View className="flex-1">
            <Text className="text-xs font-bold text-amber-900">
              Resubmission Requested: {resubmissionRequestedInvoice.tier.toUpperCase()} Plan
            </Text>
            <Text className="text-xs text-amber-800 mt-0.5 leading-5">
              {resubmissionRequestedInvoice.rejection_reason ||
                "Fix your payment details and submit a new Receipt Screenshot."}{" "}
              Select the plan below to resubmit your Reference Number and Receipt Screenshot.
            </Text>
          </View>
        </View>
      ) : null}

      {/* 7-Day Expiration / Grace Period Warning */}
      {(subscriptionSummary.isExpiringSoon ||
        subscriptionSummary.isGracePeriod ||
        subscriptionSummary.isTemporarilyOffline) &&
        subscriptionSummary.expiryWarningMessage && (
          <View
            className={`rounded-xl px-4 py-3 mb-5 border flex-row items-start gap-2.5 ${
              subscriptionSummary.isTemporarilyOffline
                ? "bg-rose-50 border-rose-200"
                : "bg-amber-50 border-amber-200"
            }`}
          >
            <Ionicons
              name={subscriptionSummary.isTemporarilyOffline ? "alert-circle-outline" : "warning-outline"}
              size={16}
              color={subscriptionSummary.isTemporarilyOffline ? "#DC2626" : "#B45309"}
              style={{ marginTop: 1 }}
            />
            <Text
              className={`text-xs flex-1 leading-5 ${
                subscriptionSummary.isTemporarilyOffline ? "text-rose-800" : "text-amber-900"
              }`}
            >
              {subscriptionSummary.expiryWarningMessage}
            </Text>
          </View>
        )}

      {/* Active Plan Status Card (No Redundant Date Copy, Clean Non-Dot Status Badge) */}
      <View className="bg-white p-5 rounded-2xl border border-gray-200 mb-5">
        <View className="flex-row justify-between items-center gap-3 pb-4 border-b border-gray-100">
          <View className="flex-1 min-w-0">
            <Text className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider">
              {storeProfile?.name || (loadingBilling ? "Loading..." : storeName)}
            </Text>
            <Text
              style={{
                color:
                  loadingBilling && !storeProfile && !optimisticTier
                    ? "#111827"
                    : getSubscriptionTierTheme(subscriptionSummary.tier).titleHex,
              }}
              className="text-lg font-bold mt-0.5"
            >
              {loadingBilling && !storeProfile && !optimisticTier
                ? "Loading plan..."
                : `${subscriptionSummary.tierDef.name} Plan`}
            </Text>
          </View>

          <View className="flex-row items-center gap-2 shrink-0">
            {storeProfile || optimisticTier ? (
              <View
                className={`px-2.5 py-1 rounded-md border ${
                  subscriptionSummary.isTemporarilyOffline
                    ? "bg-rose-50 border-rose-200"
                    : subscriptionSummary.isGracePeriod || subscriptionSummary.isExpiringSoon
                      ? "bg-amber-50 border-amber-200"
                      : "bg-emerald-600 border-emerald-600"
                }`}
              >
                <Text
                  className={`font-semibold text-[11px] uppercase tracking-wider ${
                    subscriptionSummary.isTemporarilyOffline
                      ? "text-rose-700"
                      : subscriptionSummary.isGracePeriod || subscriptionSummary.isExpiringSoon
                        ? "text-amber-800"
                        : "text-white"
                  }`}
                >
                  {statusBadgeText}
                </Text>
              </View>
            ) : (
              <ActivityIndicator size="small" color="#9CA3AF" />
            )}
          </View>
        </View>

        {/* Subscription Cycle Dates */}
        <View className="flex-row flex-wrap gap-3 pt-4">
          <View className="flex-1 min-w-[150px] bg-gray-50 border border-gray-200 rounded-xl px-3.5 py-3">
            <Text className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">
              Date Started
            </Text>
            <Text className="text-sm font-bold text-gray-900 mt-0.5">
              {subscriptionSummary.startDateLabel}
            </Text>
          </View>

          <View className="flex-1 min-w-[150px] bg-gray-50 border border-gray-200 rounded-xl px-3.5 py-3">
            <Text className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">
              Date Ending
            </Text>
            <Text className="text-sm font-bold text-gray-900 mt-0.5">
              {subscriptionSummary.endDateLabel}
            </Text>
          </View>

          <View className="flex-1 min-w-[150px] bg-gray-50 border border-gray-200 rounded-xl px-3.5 py-3">
            <Text className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">
              Remaining
            </Text>
            <Text
              className={`text-sm font-bold mt-0.5 ${
                subscriptionSummary.isExpiringSoon || subscriptionSummary.isTemporarilyOffline
                  ? "text-rose-700"
                  : "text-gray-900"
              }`}
            >
              {subscriptionSummary.isTemporarilyOffline
                ? "Renewal required"
                : subscriptionSummary.daysRemaining !== null
                  ? `${subscriptionSummary.daysRemaining} day${subscriptionSummary.daysRemaining === 1 ? "" : "s"}`
                  : "Active"}
            </Text>
          </View>
        </View>
      </View>

      {/* Subscription Tiers — No Commission, Ever */}
      <View className="bg-white p-5 rounded-2xl border border-gray-200 mb-5">
        <View className="mb-4">
          <Text className="text-base font-bold text-gray-900 tracking-tight">
            Subscription Tiers — No Commission, Ever
          </Text>
          <Text className="text-xs text-gray-500 mt-0.5">
            2-Month FREE TRIAL for all new stores.
          </Text>
        </View>

        <View className="flex-col lg:flex-row gap-4">
          {SUBSCRIPTION_TIERS.map((tier) => {
            const isCurrentTier =
              (!loadingBilling || storeProfile || optimisticTier) &&
              subscriptionSummary.tier === tier.id;
            const isSubmittingThis = updatingTier === tier.id;
            const isActiveAndCurrent = isCurrentTier && subscriptionSummary.isActivePaid;
            const isFreeTrialCurrent = isCurrentTier && subscriptionSummary.isTrialActive;
            const tierTheme = getSubscriptionTierTheme(tier.id);
            const isColoredTier = tier.id !== "basic";

            return (
              <View
                key={tier.id}
                style={{
                  borderColor: isCurrentTier
                    ? tierTheme.cardActiveBorderHex
                    : tierTheme.cardBorderHex,
                  borderWidth: isCurrentTier || isColoredTier ? 2 : 1,
                }}
                className="flex-1 bg-white rounded-xl overflow-hidden flex-col justify-between"
              >
                <View>
                  <View
                    style={{
                      backgroundColor: tierTheme.cardHeaderBgHex,
                      borderBottomColor: tierTheme.cardHeaderBorderHex,
                      borderBottomWidth: isColoredTier ? 2 : 1,
                    }}
                    className="px-4 py-4"
                  >
                    <View className="flex-row items-center justify-between gap-2 mb-1">
                      <Text
                        style={{ color: tierTheme.titleHex }}
                        className="text-sm font-bold"
                      >
                        {tier.name}
                      </Text>
                      {isCurrentTier ? (
                        <Text
                          style={{ color: tierTheme.badgeTextHex }}
                          className="text-[10px] font-bold uppercase tracking-wider"
                        >
                          {isFreeTrialCurrent ? "Free Trial" : "Current"}
                        </Text>
                      ) : null}
                    </View>
                    <View className="flex-row items-baseline">
                      <Text className="text-2xl font-extrabold text-gray-900 tabular-nums">
                        ₱{tier.pricePhp}
                      </Text>
                      <Text className="text-xs font-medium text-gray-500 ml-0.5">
                        {tier.periodLabel}
                      </Text>
                    </View>
                  </View>

                  <View className="px-4 py-4 gap-2">
                    {tier.features.map((feature) => (
                      <View key={feature} className="flex-row items-center gap-2">
                        <Ionicons
                          name="checkmark"
                          size={13}
                          color={
                            tier.id === "basic"
                              ? isCurrentTier
                                ? "#4B5563"
                                : "#9CA3AF"
                              : tierTheme.accentHex
                          }
                        />
                        <Text className="text-xs text-gray-700 flex-1">{feature}</Text>
                      </View>
                    ))}
                  </View>
                </View>

                <View className="px-4 pb-4 pt-1">
                  {(() => {
                    const isPaidTierBlockedByPending =
                      Boolean(pendingSubscriptionInvoice) &&
                      !(tier.id === "basic" && subscriptionSummary.isTrialActive);
                    const isPendingThisTier =
                      pendingSubscriptionInvoice?.tier?.toLowerCase() === tier.id;
                    const isDisabled =
                      loadingBilling ||
                      Boolean(updatingTier) ||
                      isActiveAndCurrent ||
                      isPaidTierBlockedByPending ||
                      !storeId;

                    return (
                      <Pressable
                        disabled={isDisabled}
                        onPress={() => {
                          if (pendingSubscriptionInvoice) {
                            showError(
                              "Pending Subscription",
                              `You already have a pending ${pendingSubscriptionInvoice.tier.toUpperCase()} Plan payment (Ref #${pendingSubscriptionInvoice.payment_reference_number}). Wait for System Admin review.`
                            );
                            return;
                          }
                          if (tier.id === "basic" && subscriptionSummary.isTrialActive) {
                            setConfirmingTier(tier);
                          } else {
                            setGcashPaymentTier(tier);
                          }
                        }}
                        style={
                          isActiveAndCurrent || isPaidTierBlockedByPending
                            ? undefined
                            : { backgroundColor: tierTheme.actionButtonBgHex }
                        }
                        className={`h-9 rounded-lg items-center justify-center flex-row gap-1.5 cursor-pointer ${
                          isActiveAndCurrent
                            ? "bg-gray-100 border border-gray-200"
                            : isPaidTierBlockedByPending
                              ? isPendingThisTier
                                ? "bg-amber-50 border border-amber-200"
                                : "bg-gray-100 border border-gray-200"
                              : ""
                        }`}
                      >
                        {isSubmittingThis ? <ActivityIndicator size="small" color="white" /> : null}
                        <Text
                          className={`text-xs font-bold ${
                            isActiveAndCurrent
                              ? "text-gray-500"
                              : isPaidTierBlockedByPending
                                ? isPendingThisTier
                                  ? "text-amber-800"
                                  : "text-gray-400"
                                : "text-white"
                          }`}
                        >
                          {isSubmittingThis
                            ? "Updating..."
                            : isActiveAndCurrent
                              ? "Current Plan"
                              : isPendingThisTier
                                ? "Pending Verification"
                                : isPaidTierBlockedByPending
                                  ? "Awaiting Verification"
                                  : isFreeTrialCurrent && tier.id === "basic"
                                    ? "Active (Free Trial)"
                                    : `Pay via InstaPay QR · ₱${tier.pricePhp}`}
                        </Text>
                      </Pressable>
                    );
                  })()}
                </View>
              </View>
            );
          })}
        </View>
      </View>

      {/* History (True Fixed-Height Container + Dropdown Filter) */}
      <View className="bg-white p-5 rounded-2xl border border-gray-200 mb-5">
        <View className="flex-row justify-between items-center gap-3 pb-3.5 border-b border-gray-100 mb-3.5">
          <Text className="text-sm font-bold text-gray-900">History</Text>

          <MerchantFilterDropdown
            label="Status"
            value={historyFilter}
            options={historyFilterOptions}
            onChange={setHistoryFilter}
            minWidth={150}
          />
        </View>

        <View style={{ height: 300 }}>
          {loadingBilling ? (
            <View className="flex-1 items-center justify-center">
              <ActivityIndicator size="small" color="#EA5410" />
              <Text className="text-xs text-gray-400 mt-2">Loading history...</Text>
            </View>
          ) : filteredInvoices.length === 0 ? (
            <View className="flex-1 bg-gray-50 border border-gray-200 rounded-xl items-center justify-center px-4">
              <Ionicons name="receipt-outline" size={22} color="#9CA3AF" />
              <Text className="text-xs font-semibold text-gray-600 mt-2">
                No records found
              </Text>
            </View>
          ) : (
            <ScrollView
              className="flex-1"
              contentContainerStyle={{ gap: 10, paddingRight: 2 }}
              showsVerticalScrollIndicator
            >
              {filteredInvoices.map((inv) => {
                const dateObj = new Date(inv.created_at);
                const dateStr = dateObj.toLocaleDateString("en-PH", {
                  year: "numeric",
                  month: "short",
                  day: "numeric",
                });
                const timeStr = dateObj.toLocaleTimeString("en-PH", {
                  hour: "numeric",
                  minute: "2-digit",
                  hour12: true,
                });
                const isPaid = inv.status === "paid";
                const isPending = inv.status === "pending";
                const isResubmission = inv.status === "resubmission_requested";
                const isRejected = inv.status === "rejected";
                const isCancelled = !isPaid && !isPending && !isResubmission && !isRejected;
                const methodStr = formatPaymentMethodLabel(inv.payment_method, isPaid);

                return (
                  <View
                    key={inv.id}
                    className="bg-gray-50/70 border border-gray-200 p-3.5 rounded-xl flex-col sm:flex-row justify-between items-start sm:items-center gap-2.5"
                  >
                    <View className="flex-1 min-w-0">
                      <View className="flex-row items-center gap-2 flex-wrap">
                        <Text className="text-xs font-bold text-gray-900 uppercase">
                          {inv.tier} Plan
                        </Text>
                        <Text
                          className={`text-[10px] font-bold uppercase ${
                            isPaid
                              ? "text-emerald-700"
                              : isPending
                                ? "text-amber-700"
                                : isResubmission
                                  ? "text-indigo-700"
                                  : isRejected
                                    ? "text-red-700"
                                    : "text-gray-500"
                          }`}
                        >
                          {isPaid
                            ? "Paid"
                            : isPending
                              ? "Pending Verification"
                              : isResubmission
                                ? "Resubmission Requested"
                                : isRejected
                                  ? "Rejected"
                                  : "Cancelled"}
                        </Text>
                        <Text className="text-[11px] text-gray-500">via {methodStr}</Text>
                        {inv.payment_reference_number ? (
                          <Text className="text-[11px] font-semibold text-gray-700">
                            · Ref #{inv.payment_reference_number}
                          </Text>
                        ) : null}
                      </View>

                      <Text className="text-[11px] text-gray-500 mt-1">
                        {isResubmission
                          ? `Action needed: ${inv.rejection_reason || "Fix your Reference Number or Receipt Screenshot."}`
                          : isRejected
                            ? `Rejected: ${inv.rejection_reason || "Submit a valid receipt."}`
                            : isCancelled
                              ? "Payment did not complete."
                              : isPending
                                ? "Waiting for System Admin review."
                              : `${new Date(inv.billing_cycle_start).toLocaleDateString("en-PH", { month: "short", day: "numeric" })} - ${new Date(inv.billing_cycle_end).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" })}`}
                      </Text>
                    </View>

                    <View className="items-end shrink-0">
                      <Text className="text-sm font-bold text-gray-900 tabular-nums">
                        ₱{Number(inv.amount).toFixed(2)}
                      </Text>
                      <Text className="text-[10px] text-gray-400 mt-0.5">
                        {dateStr} · {timeStr}
                      </Text>
                    </View>
                  </View>
                );
              })}
            </ScrollView>
          )}
        </View>
      </View>

      <SubscriptionConfirmModal
        visible={Boolean(confirmingTier)}
        currentTierName={subscriptionSummary.tierDef.name + " Plan"}
        targetTier={confirmingTier}
        isConnecting={Boolean(updatingTier)}
        onCancel={() => setConfirmingTier(null)}
        onConfirm={() => {
          if (confirmingTier) {
            void executePlanSelection(confirmingTier.id);
          }
        }}
      />

      <GcashSubscriptionModal
        visible={Boolean(gcashPaymentTier)}
        targetTier={gcashPaymentTier}
        storeId={storeId}
        onClose={() => setGcashPaymentTier(null)}
        onSubmitted={(invoice) => {
          const tierLabel = (invoice?.tier || gcashPaymentTier?.name || "Selected").toUpperCase();
          const refText = invoice?.payment_reference_number
            ? ` (Ref #${invoice.payment_reference_number})`
            : "";
          setGcashPaymentTier(null);
          setPaymentSuccessMessage(
            `Your InstaPay QR payment proof${refText} for the ${tierLabel} Plan is submitted. It waits for System Admin review.`
          );
          setShowPaymentSuccessModal(true);
          void loadBillingData(true);
        }}
      />

      <ActionSuccessModal
        visible={showPaymentSuccessModal}
        title="Payment Proof Submitted"
        message={paymentSuccessMessage}
        buttonLabel="OK"
        icon="checkmark-circle"
        iconColor="#059669"
        iconBgColor="#ECFDF5"
        onClose={() => {
          setShowPaymentSuccessModal(false);
        }}
      />
    </View>
  );
}
