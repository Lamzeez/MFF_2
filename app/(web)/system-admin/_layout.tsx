import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Slot, Link, Redirect, usePathname, useRouter } from "expo-router";
import { ActivityIndicator, Image, Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { FontAwesome6, Ionicons } from "@expo/vector-icons";
import { useSession } from "../../../context/SessionContext";
import { hasAdminApplicationRole } from "../../../services/auth";
import {
  fetchAdminRemittanceReportsWithStatus,
  fetchAdminRiderApplicationEvents,
  fetchAdminRiderApplicationsWithStatus,
  fetchAdminStoreApplicationEvents,
  fetchAdminStoreApplicationsWithStatus,
  fetchAdminSupportCounts,
  fetchAdminSupportQueue,
  fetchCodReinstatementRequests,
  getRiderApplicationStatus,
  subscribeToAdminCodReviews,
  subscribeToAdminStores,
  subscribeToAdminSupportCases,
  subscribeToAdminUsers,
  type CodReinstatementRequest,
  type RiderApplicationHistoryItem,
  type RiderApplicationItem,
  type StoreApplication,
  type StoreApplicationHistoryItem,
  type SupportCounts,
  type SupportQueueItem,
} from "../../../services/admin";
import { fetchAdminModerationReportsWithStatus } from "../../../services/community";
import {
  fetchAdminSubscriptionPayments,
  subscribeToAdminSubscriptionPayments,
  type AdminSubscriptionPaymentItem,
} from "../../../services/paymongo";
import {
  fetchAdminRiderPlatformFeeRemittances,
  subscribeToAdminRiderPlatformFeeRemittances,
  type AdminRiderPlatformFeeRemittanceItem,
} from "../../../services/rider-remittance";
import { isAdminNavItemActive } from "../../../lib/admin-report";
import { canAccessSystemAdmin } from "../../../lib/platform-policy";
import { LogoutConfirmModal } from "../../../components/ui/LogoutConfirmModal";
import { ActionSuccessModal } from "../../../components/ui/ActionSuccessModal";

const mffLogo = require("../../../assets/logo.jpg");

const ADMIN_NAV_ITEMS = [
  {
    label: "Dashboard",
    href: "/(web)/system-admin",
    icon: "grid-outline" as const,
    activeIcon: "grid" as const,
  },
  {
    label: "Applications",
    href: "/(web)/system-admin/approvals",
    icon: "checkmark-done-circle-outline" as const,
    activeIcon: "checkmark-done-circle" as const,
  },
  {
    label: "Users",
    href: "/(web)/system-admin/users",
    icon: "people-outline" as const,
    activeIcon: "people" as const,
  },
  {
    label: "Moderation",
    href: "/(web)/system-admin/moderation",
    icon: "shield-outline" as const,
    activeIcon: "shield" as const,
  },
  {
    label: "Analytics",
    href: "/(web)/system-admin/metrics",
    icon: "bar-chart-outline" as const,
    activeIcon: "bar-chart" as const,
  },
] as const;

export default function SystemAdminLayout() {
  const pathname = usePathname();
  const router = useRouter();
  const { status, identity, logoutToGuest } = useSession("admin");
  const { width } = useWindowDimensions();

  const [showLogoutConfirm, setShowLogoutConfirm] = useState<boolean>(false);
  const [showLogoutSuccess, setShowLogoutSuccess] = useState<boolean>(false);
  const [showLoginSuccess, setShowLoginSuccess] = useState<boolean>(false);
  const [signingOut, setSigningOut] = useState<boolean>(false);
  const [showNotificationsModal, setShowNotificationsModal] = useState<boolean>(false);
  const [pendingStores, setPendingStores] = useState<StoreApplication[]>([]);
  const [pendingRiders, setPendingRiders] = useState<RiderApplicationItem[]>([]);
  const [storeApplicationEvents, setStoreApplicationEvents] = useState<StoreApplicationHistoryItem[]>([]);
  const [riderApplicationEvents, setRiderApplicationEvents] = useState<RiderApplicationHistoryItem[]>([]);
  const [codReviewRequests, setCodReviewRequests] = useState<CodReinstatementRequest[]>([]);
  const [supportCounts, setSupportCounts] = useState<SupportCounts | null>(null);
  const [supportOpenCases, setSupportOpenCases] = useState<SupportQueueItem[]>([]);
  const [subscriptionPayments, setSubscriptionPayments] = useState<AdminSubscriptionPaymentItem[]>([]);
  const [platformFeeRemittances, setPlatformFeeRemittances] = useState<AdminRiderPlatformFeeRemittanceItem[]>([]);
  const [moderationPendingCounts, setModerationPendingCounts] = useState<{
    community: number;
    remittance: number;
  }>({ community: 0, remittance: 0 });
  const [readNotifIds, setReadNotifIds] = useState<Record<string, true>>(() => {
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        const raw = window.localStorage.getItem("mff_admin_read_notifs");
        if (raw) return JSON.parse(raw);
      }
    } catch {}
    return {};
  });

  const markNotifRead = useCallback((id: string) => {
    setReadNotifIds((prev) => {
      if (prev[id]) return prev;
      const next = { ...prev, [id]: true as const };
      try {
        if (typeof window !== "undefined" && window.localStorage) {
          window.localStorage.setItem("mff_admin_read_notifs", JSON.stringify(next));
        }
      } catch {}
      return next;
    });
  }, []);

  const isAdminUnlocked =
    status === "authenticated" && !!identity && hasAdminApplicationRole(identity.roles);

  // Show the login success modal once per actual sign-in. The central login
  // sets this session-scoped flag only after a successful admin sign-in;
  // persisted-session reloads never set it, so the modal does not repeat.
  useEffect(() => {
    if (!isAdminUnlocked) return;
    try {
      if (
        typeof window !== "undefined" &&
        window.sessionStorage?.getItem("mff_admin_login_success_pending")
      ) {
        window.sessionStorage.removeItem("mff_admin_login_success_pending");
        setShowLoginSuccess(true);
      }
    } catch {}
  }, [isAdminUnlocked]);

  const loadPendingApplications = useCallback(async () => {
    if (!isAdminUnlocked) {
      setPendingStores([]);
      setPendingRiders([]);
      setStoreApplicationEvents([]);
      setRiderApplicationEvents([]);
      setCodReviewRequests([]);
      setSupportCounts(null);
      setSupportOpenCases([]);
      setSubscriptionPayments([]);
      setPlatformFeeRemittances([]);
      setModerationPendingCounts({ community: 0, remittance: 0 });
      return;
    }
    try {
      const [
        storesRes,
        ridersRes,
        storeEventsRes,
        riderEventsRes,
        codRes,
        supportCountsRes,
        supportQueueRes,
        communityRes,
        remittanceRes,
        subPaymentsRes,
        platformFeeRes,
      ] = await Promise.all([
        fetchAdminStoreApplicationsWithStatus(),
        fetchAdminRiderApplicationsWithStatus(),
        fetchAdminStoreApplicationEvents(),
        fetchAdminRiderApplicationEvents(),
        fetchCodReinstatementRequests(),
        fetchAdminSupportCounts(),
        fetchAdminSupportQueue(20),
        fetchAdminModerationReportsWithStatus(),
        fetchAdminRemittanceReportsWithStatus(),
        fetchAdminSubscriptionPayments().catch(() => [] as AdminSubscriptionPaymentItem[]),
        fetchAdminRiderPlatformFeeRemittances().catch(
          () => [] as AdminRiderPlatformFeeRemittanceItem[]
        ),
      ]);
      setPendingStores(storesRes.data || []);
      setPendingRiders(ridersRes.data || []);
      setStoreApplicationEvents(storeEventsRes);
      setRiderApplicationEvents(riderEventsRes);
      setCodReviewRequests(codRes.data || []);
      setSupportCounts(supportCountsRes.data || null);
      setSupportOpenCases(supportQueueRes.data || []);
      setSubscriptionPayments(subPaymentsRes || []);
      setPlatformFeeRemittances(platformFeeRes || []);
      setModerationPendingCounts({
        community: (communityRes.reports || []).filter((r) => r.status === "pending").length,
        remittance: (remittanceRes.data || []).filter((r) => r.status === "pending").length,
      });
    } catch {
      // Non-blocking background notification refresh
    }
  }, [isAdminUnlocked]);

  useEffect(() => {
    if (!isAdminUnlocked) return;
    void loadPendingApplications();
    const unsubStores = subscribeToAdminStores(() => {
      void loadPendingApplications();
    });
    const unsubUsers = subscribeToAdminUsers(() => {
      void loadPendingApplications();
    });
    const unsubCodReviews = subscribeToAdminCodReviews(() => {
      void loadPendingApplications();
    });
    const unsubSupportCases = subscribeToAdminSupportCases(() => {
      void loadPendingApplications();
    });
    const unsubSubscriptionPayments = subscribeToAdminSubscriptionPayments(() => {
      void loadPendingApplications();
    });
    const unsubPlatformFeeRemittances = subscribeToAdminRiderPlatformFeeRemittances(() => {
      void loadPendingApplications();
    });
    return () => {
      unsubStores();
      unsubUsers();
      unsubCodReviews();
      unsubSupportCases();
      unsubSubscriptionPayments();
      unsubPlatformFeeRemittances();
    };
  }, [isAdminUnlocked, loadPendingApplications]);

  // One notification per application-history version (v1, v2, v3, ...):
  // entries accumulate and are never overwritten, and each carries a unique
  // ID so read state is tracked per event, not per applicant. Applications
  // with no history rows (submitted before history tracking existed) fall
  // back to a single v1 item derived from their current status.
  const adminNotifications = useMemo(() => {
    const storeById = new Map<string, StoreApplication>(
      pendingStores.map((s) => [s.id, s] as [string, StoreApplication])
    );
    const riderById = new Map<string, RiderApplicationItem>(
      pendingRiders.map((r) => [r.id, r] as [string, RiderApplicationItem])
    );

    const storeEventNotifs = storeApplicationEvents.flatMap((event) => {
      const app = storeById.get(event.store_id);
      if (!app) return [];
      const label = `${app.name} (${app.owner_name || "Merchant"})`;
      const titleByEvent: Record<string, string> = {
        submitted: "New Store Application",
        resubmitted: "Store Application Resubmitted",
        revision_requested: "Store Application Revision Requested",
        approved: "Store Application Approved",
        rejected: "Store Application Rejected",
        suspended: "Store Application Suspended",
        reinstated: "Store Application Reinstated",
      };
      const message =
        event.event_type === "submitted"
          ? `${label} is ready for review.`
          : event.event_type === "resubmitted"
            ? `${label} resubmitted changes and is ready for review.`
            : event.event_type === "revision_requested"
              ? event.note
                ? `${label} — revision requested: ${event.note}`
                : `${label} — revision requested.`
              : `${label} — ${event.event_type}.`;
      return [
        {
          id: `store-${event.store_id}-v${event.version_number}-${event.id}`,
          entityId: event.store_id,
          kind: "store" as const,
          isPending:
            app.approval_status === "pending" &&
            (event.event_type === "submitted" || event.event_type === "resubmitted"),
          title: `${titleByEvent[event.event_type] ?? "Store Application"} (v${event.version_number})`,
          message,
          createdAt: event.created_at,
        },
      ];
    });

    const riderEventNotifs = riderApplicationEvents.flatMap((event) => {
      const app = riderById.get(event.rider_id);
      if (!app) return [];
      const label = app.display_name || app.email || "Courier applicant";
      const titleByEvent: Record<string, string> = {
        submitted: "New Rider Application",
        resubmitted: "Rider Application Resubmitted",
        revision_requested: "Rider Application Revision Requested",
        approved: "Rider Application Approved",
        rejected: "Rider Application Rejected",
        suspended: "Rider Application Suspended",
        reinstated: "Rider Application Reinstated",
      };
      const message =
        event.event_type === "submitted"
          ? `${label} is ready for review.`
          : event.event_type === "resubmitted"
            ? `${label} resubmitted changes and is ready for review.`
            : event.event_type === "revision_requested"
              ? event.note
                ? `${label} — revision requested: ${event.note}`
                : `${label} — revision requested.`
              : `${label} — ${event.event_type}.`;
      return [
        {
          id: `rider-${event.rider_id}-v${event.version_number}-${event.id}`,
          entityId: event.rider_id,
          kind: "rider" as const,
          isPending:
            getRiderApplicationStatus(app) === "pending" &&
            (event.event_type === "submitted" || event.event_type === "resubmitted"),
          title: `${titleByEvent[event.event_type] ?? "Rider Application"} (v${event.version_number})`,
          message,
          createdAt: event.created_at,
        },
      ];
    });

    const storeIdsWithEvents = new Set(storeApplicationEvents.map((e) => e.store_id));
    const storeFallbackNotifs = pendingStores
      .filter((s) => !storeIdsWithEvents.has(s.id))
      .map((s) => {
        const isPending = s.approval_status === "pending";
        const resubmittedAt = s.last_resubmitted_at ?? null;
        const isResubmitted = isPending && Boolean(resubmittedAt);
        return {
          id: `store-${s.id}-v1`,
          entityId: s.id,
          kind: "store" as const,
          isPending,
          title: `${
            isResubmitted
              ? "Store Application Resubmitted"
              : isPending
                ? "New Store Application"
                : "Store Application"
          } (v1)`,
          message: isResubmitted
            ? `${s.name} (${s.owner_name || "Merchant"}) resubmitted changes and is ready for review.`
            : isPending
              ? `${s.name} (${s.owner_name || "Merchant"}) is ready for review.`
              : `${s.name} (${s.owner_name || "Merchant"}) — ${s.approval_status}.`,
          createdAt: resubmittedAt ?? s.created_at,
        };
      });

    const riderIdsWithEvents = new Set(riderApplicationEvents.map((e) => e.rider_id));
    const riderFallbackNotifs = pendingRiders
      .filter((r) => !riderIdsWithEvents.has(r.id))
      .map((r) => {
        const rStatus = getRiderApplicationStatus(r);
        const isPending = rStatus === "pending";
        const resubmittedAt = r.last_resubmitted_at ?? null;
        const isResubmitted = isPending && Boolean(resubmittedAt);
        return {
          id: `rider-${r.id}-v1`,
          entityId: r.id,
          kind: "rider" as const,
          isPending,
          title: `${
            isResubmitted
              ? "Rider Application Resubmitted"
              : isPending
                ? "New Rider Application"
                : "Rider Application"
          } (v1)`,
          message: isResubmitted
            ? `${r.display_name || r.email || "Courier applicant"} resubmitted changes and is ready for review.`
            : isPending
              ? `${r.display_name || r.email || "Courier applicant"} is ready for review.`
              : `${r.display_name || r.email || "Courier applicant"} — ${rStatus}.`,
          createdAt: resubmittedAt ?? r.created_at,
        };
      });

    const codReviewNotifs = codReviewRequests
      .filter((request) => request.status === "pending")
      .map((request) => ({
        id: `cod-review-${request.id}`,
        entityId: request.id,
        kind: "cod" as const,
        isPending: true,
        title: "COD Reinstatement Request",
        message: `${request.display_name || "A customer"} asked for a COD delivery review (${request.cod_strikes} strike${request.cod_strikes === 1 ? "" : "s"}).`,
        createdAt: request.created_at,
      }));

    const supportCaseNotifs = supportOpenCases.map((item) => ({
      id: `support-${item.id}`,
      entityId: item.id,
      kind: "support" as const,
      isPending: true,
      title: "Support Case Needs Review",
      message: `${item.opened_by_name || "A user"} reported: ${item.reason_category}${
        item.order_number ? ` (order ${item.order_number})` : ""
      }.`,
      createdAt: item.created_at,
    }));

    const subscriptionNotifs = subscriptionPayments
      .filter((p) => p.status === "pending")
      .map((p) => ({
        id: `subscription-${p.id}`,
        entityId: p.id,
        kind: "subscription" as const,
        isPending: true,
        title: "Subscription Payment Submitted",
        message: `${p.store_name} submitted InstaPay Ref #${p.payment_reference_number || "N/A"} for ${p.tier.toUpperCase()} Plan (₱${Number(p.amount).toFixed(2)}).`,
        createdAt: p.created_at,
      }));

    const platformFeeNotifs = platformFeeRemittances
      .filter((r) => r.status === "pending")
      .map((r) => ({
        id: `platform-fee-${r.id}`,
        entityId: r.id,
        kind: "platform_fee" as const,
        isPending: true,
        title: "Driver Service Fee Submitted",
        message: `${r.rider_name} submitted InstaPay Ref #${r.payment_reference_number || "N/A"} (₱${(r.amount_centavos / 100).toFixed(2)}).`,
        createdAt: r.created_at,
      }));

    return [
      ...storeEventNotifs,
      ...riderEventNotifs,
      ...storeFallbackNotifs,
      ...riderFallbackNotifs,
      ...codReviewNotifs,
      ...supportCaseNotifs,
      ...subscriptionNotifs,
      ...platformFeeNotifs,
    ].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }, [
    pendingStores,
    pendingRiders,
    storeApplicationEvents,
    riderApplicationEvents,
    codReviewRequests,
    supportOpenCases,
    subscriptionPayments,
    platformFeeRemittances,
  ]);

  const unreadCount = useMemo(
    () => adminNotifications.filter((n) => n.isPending && !readNotifIds[n.id]).length,
    [adminNotifications, readNotifIds]
  );

  const pendingCodReviewCount = useMemo(
    () => codReviewRequests.filter((request) => request.status === "pending").length,
    [codReviewRequests]
  );

  const pendingSubscriptionCount = useMemo(
    () => subscriptionPayments.filter((p) => p.status === "pending").length,
    [subscriptionPayments]
  );

  const pendingPlatformFeeCount = useMemo(
    () => platformFeeRemittances.filter((r) => r.status === "pending").length,
    [platformFeeRemittances]
  );

  const moderationTotalPending = useMemo(
    () =>
      pendingCodReviewCount +
      pendingSubscriptionCount +
      pendingPlatformFeeCount +
      moderationPendingCounts.community +
      moderationPendingCounts.remittance +
      (supportCounts?.support_open ?? supportOpenCases.length),
    [
      pendingCodReviewCount,
      pendingSubscriptionCount,
      pendingPlatformFeeCount,
      moderationPendingCounts,
      supportCounts,
      supportOpenCases.length,
    ]
  );

  const applicationsUnreadCount = useMemo(
    () =>
      adminNotifications.filter(
        (n) =>
          n.kind !== "cod" &&
          n.kind !== "support" &&
          n.kind !== "subscription" &&
          n.kind !== "platform_fee" &&
          n.isPending &&
          !readNotifIds[n.id]
      ).length,
    [adminNotifications, readNotifIds]
  );

  const markAllNotifsRead = useCallback(() => {
    setReadNotifIds((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const notif of adminNotifications) {
        if (!next[notif.id]) {
          next[notif.id] = true as const;
          changed = true;
        }
      }
      if (!changed) return prev;
      try {
        if (typeof window !== "undefined" && window.localStorage) {
          window.localStorage.setItem("mff_admin_read_notifs", JSON.stringify(next));
        }
      } catch {}
      return next;
    });
  }, [adminNotifications]);

  const handleConfirmSignOut = () => {
    setShowLogoutConfirm(false);
    setShowLogoutSuccess(true);
  };

  const handleLogoutSuccessClose = async () => {
    setShowLogoutSuccess(false);
    setSigningOut(true);
    try {
      await logoutToGuest();
    } finally {
      setSigningOut(false);
      router.replace("/");
    }
  };

  // System Admin console is restricted to desktop viewports.
  if (!canAccessSystemAdmin(width)) {
    return (
      <SafeAreaView className="flex-1 bg-[#0B0F17] items-center justify-center p-5">
        <View className="max-w-sm w-full bg-[#111827] border border-gray-800 rounded-2xl p-6 items-center text-center shadow-2xl">
          <View className="w-12 h-12 bg-[#EA5410]/20 rounded-xl items-center justify-center mb-4 border border-[#EA5410]/30">
            <Ionicons name="desktop-outline" size={24} color="#EA5410" />
          </View>
          <Text className="text-white text-lg font-bold text-center mb-1.5">
            Desktop Required
          </Text>
          <Text className="text-gray-400 text-xs text-center leading-relaxed mb-5">
            The admin console is available on desktop browsers only.
          </Text>
          <Pressable
            onPress={() => router.replace("/")}
            className="w-full bg-[#EA5410] py-2.5 rounded-xl items-center active:opacity-90"
          >
            <Text className="text-white font-bold text-xs">Back to Home</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  if (status === "loading") {
    return (
      <View className="flex-1 bg-[#141413] items-center justify-center p-6">
        <ActivityIndicator size="large" color="#EA5410" />
      </View>
    );
  }

  if (!isAdminUnlocked) {
    // Administrators sign in through the centralized role-aware login page.
    return <Redirect href="/login" />;
  }

  return (
    <View className="flex-1 flex-row bg-[#F8FAFC] h-screen w-full">
      {/* Sidebar Navigation */}
      <View className="w-56 lg:w-60 bg-[#0B0F17] h-full flex-col justify-between hidden md:flex border-r border-gray-900 shadow-xl z-20">
        <View>
          {/* Header */}
          <View className="p-4 border-b border-gray-800/80 flex-row items-center gap-2.5">
            <View className="w-8 h-8 bg-white rounded-xl p-0.5 items-center justify-center overflow-hidden shadow-sm">
              <Image
                source={mffLogo}
                style={{ width: 26, height: 26, borderRadius: 6 }}
                resizeMode="contain"
                accessibilityLabel="Mati FoodFinder logo"
              />
            </View>
            <View className="flex-1 min-w-0">
              <Text className="text-white text-sm font-bold tracking-tight leading-tight">
                Mati FoodFinder
              </Text>
              <Text className="text-gray-400 text-[11px] font-medium mt-0.5">
                Administrator
              </Text>
            </View>
            <Pressable
              onPress={() => {
                void loadPendingApplications();
                setShowNotificationsModal(true);
              }}
              accessibilityRole="button"
              accessibilityLabel="Admin Notifications"
              className="relative w-8 h-8 rounded-lg bg-[#111827] border border-gray-800 items-center justify-center hover:bg-gray-800 cursor-pointer shrink-0"
            >
              <Ionicons name="notifications-outline" size={16} color="#E5E7EB" />
              {unreadCount > 0 ? (
                <View className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#EA5410] items-center justify-center">
                  <Text className="text-[9px] font-bold text-white tabular-nums">
                    {unreadCount > 9 ? "9+" : unreadCount}
                  </Text>
                </View>
              ) : null}
            </Pressable>
          </View>

          {/* Nav Items */}
          <ScrollView className="px-3 py-4">
            <View className="gap-1">
              {ADMIN_NAV_ITEMS.map((item) => {
                const isActive = isAdminNavItemActive(pathname, item.href);
                const badgeCount =
                  item.href === "/(web)/system-admin/approvals"
                    ? applicationsUnreadCount
                    : item.href === "/(web)/system-admin/moderation"
                      ? moderationTotalPending
                      : item.href === "/(web)/system-admin/users"
                        ? (supportCounts?.suspension_review_pending ?? 0)
                        : 0;
                return (
                  <Link key={item.label} href={item.href as any} asChild>
                    <Pressable
                      accessibilityRole="tab"
                      accessibilityState={{ selected: isActive }}
                      className={`px-3 py-2.5 rounded-lg flex-row items-center gap-2.5 border transition-colors ${
                        isActive
                          ? "bg-[#1B2230] border-white/10"
                          : "border-transparent hover:bg-white/[0.04] active:bg-white/[0.08]"
                      }`}
                    >
                      <Ionicons
                        name={isActive ? item.activeIcon : item.icon}
                        size={15}
                        color={isActive ? "#FB923C" : "#6B7280"}
                      />
                      <Text
                        className={`text-xs flex-1 ${
                          isActive ? "text-white font-semibold" : "text-gray-400 font-medium"
                        }`}
                      >
                        {item.label}
                      </Text>
                      {badgeCount > 0 ? (
                        <View className="px-1.5 py-0.5 rounded-full bg-[#EA5410]">
                          <Text className="text-[9px] font-bold text-white tabular-nums">
                            {badgeCount}
                          </Text>
                        </View>
                      ) : null}
                    </Pressable>
                  </Link>
                );
              })}
            </View>
          </ScrollView>
        </View>

        {/* Footer Admin Info */}
        <View className="p-3 border-t border-gray-800/80 bg-[#070A0F]">
          <View className="flex-row items-center gap-2.5 mb-2 p-2 rounded-lg bg-[#111827] border border-gray-800">
            <View className="w-7 h-7 rounded-md bg-orange-500/20 items-center justify-center">
              <Ionicons name="person-outline" size={13} color="#EA5410" />
            </View>
            <View className="flex-1 min-w-0">
              <Text className="text-[11px] font-bold text-white" numberOfLines={1}>
                {identity?.profile.display_name || "Administrator"}
              </Text>
              {identity?.email ? (
                <Text className="text-[10px] text-gray-400 font-medium" numberOfLines={1}>
                  {identity.email}
                </Text>
              ) : null}
            </View>
          </View>

          <Pressable
            onPress={() => setShowLogoutConfirm(true)}
            className="px-3 py-2 rounded-lg hover:bg-red-500/10 flex-row items-center justify-center gap-1.5 border border-transparent hover:border-red-500/20 transition-colors"
          >
            <Ionicons name="log-out-outline" size={14} color="#F87171" />
            <Text className="text-red-400 font-semibold text-xs">Sign Out</Text>
          </Pressable>
        </View>
      </View>

      {/* Main Content Area */}
      <View className="flex-1 min-w-0 h-screen overflow-hidden flex-col">
        {/* Compact Header */}
        <View className="md:hidden bg-[#0B0F17] px-4 py-2.5 flex-row justify-between items-center z-20 shadow-md">
          <View className="flex-row items-center gap-2">
            <View className="w-7 h-7 rounded-lg bg-white p-0.5 items-center justify-center overflow-hidden">
              <Image
                source={mffLogo}
                style={{ width: 22, height: 22, borderRadius: 4 }}
                resizeMode="contain"
                accessibilityLabel="Mati FoodFinder logo"
              />
            </View>
            <Text className="text-white font-bold text-sm">Admin</Text>
          </View>
          <Pressable onPress={() => setShowLogoutConfirm(true)} className="px-2.5 py-1 bg-gray-900 rounded-lg">
            <Text className="text-red-400 text-[11px] font-bold">Sign Out</Text>
          </Pressable>
        </View>

        {/* Dynamic Route Content */}
        <ScrollView contentContainerStyle={{ flexGrow: 1 }} className="flex-1">
          <SafeAreaView className="flex-1" edges={["top"]}>
            <Slot />
          </SafeAreaView>
        </ScrollView>
      </View>

      {/* System Admin Application Notifications Modal */}
      <Modal
        visible={showNotificationsModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowNotificationsModal(false)}
      >
        <View className="flex-1 bg-black/55 justify-center items-center p-4">
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setShowNotificationsModal(false)}
            accessibilityRole="button"
            accessibilityLabel="Close admin notifications"
          />
          <View
            style={{ height: 600, maxHeight: "88vh" as any }}
            className="bg-white rounded-2xl w-full max-w-lg border border-gray-200 shadow-2xl overflow-hidden flex-col"
          >
            <View className="px-5 py-4 border-b border-gray-100 flex-row items-center justify-between shrink-0">
              <Text className="text-base font-bold text-gray-900">
                Admin Notifications
              </Text>
              <Pressable
                onPress={() => setShowNotificationsModal(false)}
                className="w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 items-center justify-center cursor-pointer"
              >
                <Ionicons name="close" size={16} color="#4B5563" />
              </Pressable>
            </View>

            {adminNotifications.length > 0 ? (
              <View className="px-5 py-2.5 border-b border-gray-100 flex-row items-center shrink-0">
                <Pressable
                  onPress={markAllNotifsRead}
                  disabled={unreadCount === 0}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: unreadCount === 0 }}
                  accessibilityLabel="Mark all notifications as read"
                >
                  <Text
                    className="text-xs font-semibold text-[#EA5410]"
                    style={{ opacity: unreadCount === 0 ? 0.35 : 1 }}
                  >
                    Mark all as read
                  </Text>
                </Pressable>
              </View>
            ) : null}

            <ScrollView
              className="flex-1"
              contentContainerStyle={{ flexGrow: adminNotifications.length === 0 ? 1 : 0 }}
            >
              {adminNotifications.length === 0 ? (
                <View className="flex-1 py-10 items-center justify-center px-4">
                  <Ionicons name="notifications-off-outline" size={28} color="#9CA3AF" />
                  <Text className="text-xs font-semibold text-gray-600 mt-2">
                    No notifications right now
                  </Text>
                </View>
              ) : (
                adminNotifications.map((notif) => {
                  const isRead = !notif.isPending || Boolean(readNotifIds[notif.id]);
                  return (
                    <Pressable
                      key={notif.id}
                      onPress={() => {
                        markNotifRead(notif.id);
                        setShowNotificationsModal(false);
                        router.push(
                          notif.kind === "store"
                            ? `/(web)/system-admin/approvals/${notif.entityId}`
                            : notif.kind === "rider"
                              ? `/(web)/system-admin/approvals/rider/${notif.entityId}`
                              : notif.kind === "support"
                                ? "/(web)/system-admin/moderation?scope=support"
                                : notif.kind === "subscription"
                                  ? "/(web)/system-admin/moderation?scope=subscriptions"
                                  : notif.kind === "platform_fee"
                                    ? "/(web)/system-admin/moderation?scope=platform_fees"
                                    : "/(web)/system-admin/moderation?scope=cod"
                        );
                      }}
                      className={`w-full px-5 py-3.5 border-b border-gray-100 flex-row items-start gap-3 cursor-pointer ${
                        isRead
                          ? "bg-gray-50/70 opacity-75 hover:bg-gray-100/80"
                          : "bg-orange-50/50 hover:bg-orange-50"
                      }`}
                    >
                      <View
                        className={`w-8 h-8 rounded-lg items-center justify-center shrink-0 mt-0.5 ${
                          isRead ? "bg-gray-200/80" : "bg-orange-100"
                        }`}
                      >
                        {notif.kind === "support" ? (
                          <FontAwesome6
                            name="headset"
                            size={15}
                            color={isRead ? "#6B7280" : "#EA5410"}
                          />
                        ) : (
                          <Ionicons
                            name={
                              notif.kind === "store"
                                ? "storefront-outline"
                                : notif.kind === "rider" || notif.kind === "platform_fee"
                                  ? "bicycle-outline"
                                  : notif.kind === "subscription"
                                    ? "card-outline"
                                    : "cash-outline"
                            }
                            size={16}
                            color={isRead ? "#6B7280" : "#EA5410"}
                          />
                        )}
                      </View>
                      <View className="flex-1 min-w-0">
                        <Text className="text-xs font-bold text-gray-900">
                          {notif.title}
                        </Text>
                        <Text className="text-xs text-gray-600 mt-0.5 leading-4">
                          {notif.message}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Admin Logout Confirmation Modal */}
      <LogoutConfirmModal
        visible={showLogoutConfirm}
        isSigningOut={signingOut}
        onCancel={() => setShowLogoutConfirm(false)}
        onConfirm={handleConfirmSignOut}
      />

      {/* Admin Logout Success Modal */}
      <ActionSuccessModal
        visible={showLogoutSuccess}
        title="Signed Out"
        message="You have safely signed out of System Administration."
        buttonLabel={null}
        autoCloseMs={3000}
        centered
        onClose={handleLogoutSuccessClose}
      />

      {/* Admin Login Success Modal */}
      <ActionSuccessModal
        visible={showLoginSuccess}
        title="Admin Access Verified"
        message="Welcome to Mati FoodFinder System Administration."
        buttonLabel={null}
        autoCloseMs={3000}
        centered
        onClose={() => setShowLoginSuccess(false)}
      />
    </View>
  );
}
