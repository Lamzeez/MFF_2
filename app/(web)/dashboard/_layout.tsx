import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, Redirect, usePathname, useRouter } from "expo-router";
import { ActivityIndicator, BackHandler, Image, Modal, Platform, RefreshControl, View, Text, Pressable, ScrollView } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useSession } from "../../../context/SessionContext";
import { usePrompt } from "../../../context/PromptContext";
import { fetchMerchantMembershipStatus } from "../../../services/merchant-registration";
import { fetchStoreById, fetchUserStoreId } from "../../../services/catalog";
import { fetchStoreOrders, subscribeToOrders } from "../../../services/orders";
import { fetchStoreReservations, subscribeToStoreReservations } from "../../../services/reservations";
import {
  fetchStoreSubscriptionInvoices,
  subscribeToStoreSubscriptionPayments,
} from "../../../services/paymongo";
import {
  canStoreAccessCommunity,
  normalizeSubscriptionTier,
  resolveStoreSubscriptionSummary,
} from "../../../lib/subscription-tiers";
import {
  emitMerchantNotificationFocus,
  emitMerchantUnreadNotifCount,
  emitStoreSubscriptionUpdated,
  subscribeMerchantNavigateTab,
  subscribeMerchantNotificationsSnapshot,
  subscribeMerchantOpenNotifications,
  subscribeToStoreSubscriptionChanges,
  type MerchantTabKey,
} from "../../../lib/merchant-subscription-sync";
import {
  triggerMerchantTabRefresh,
  type MerchantRefreshTab,
} from "../../../lib/merchant-tab-refresh";
import {
  buildMerchantNotifications,
  loadMerchantReadNotifIds,
  saveMerchantReadNotifIds,
} from "../../../lib/merchant-notifications";
import { playKitchenChimeAudio } from "../../../lib/kitchen-audio";
import {
  MerchantNotificationsModal,
  type MerchantNotificationItem,
} from "../../../components/merchant/MerchantNotificationsModal";
import { isAdminNavItemActive } from "../../../lib/admin-report";
import StoreDashboardOverview from "./index";
import StoreRevenue from "./revenue";
import MenuManager from "./menu";
import StoreProfile from "./profile";
import BillingView from "./billing";
import MerchantCommunityScreen from "./community";
import { LogoutConfirmModal } from "../../../components/ui/LogoutConfirmModal";
import { ActionSuccessModal } from "../../../components/ui/ActionSuccessModal";
import type { StoreSubscriptionTier } from "../../../types/restaurant";

const mffLogo = require("../../../assets/logo.jpg");

type MerchantTab = MerchantTabKey;

const BASE_MERCHANT_NAV_ITEMS = [
  {
    tab: "overview" as const,
    label: "Dashboard",
    href: "/(web)/dashboard",
    icon: "grid-outline" as const,
    activeIcon: "grid" as const,
  },
  {
    tab: "menu" as const,
    label: "Menu Manager",
    href: "/(web)/dashboard/menu",
    icon: "restaurant-outline" as const,
    activeIcon: "restaurant" as const,
  },
  {
    tab: "revenue" as const,
    label: "Revenue",
    href: "/(web)/dashboard/revenue",
    icon: "cash-outline" as const,
    activeIcon: "cash" as const,
  },
  {
    tab: "billing" as const,
    label: "Billing & Plans",
    href: "/(web)/dashboard/billing",
    icon: "card-outline" as const,
    activeIcon: "card" as const,
  },
] as const;

const COMMUNITY_NAV_ITEM = {
  tab: "community" as const,
  label: "Foodie Community",
  href: "/(web)/dashboard/community",
  icon: "chatbubbles-outline" as const,
  activeIcon: "chatbubbles" as const,
} as const;

const STORE_PROFILE_NAV_ITEM = {
  tab: "profile" as const,
  label: "Store Profile",
  href: "/(web)/dashboard/profile",
  icon: "storefront-outline" as const,
  activeIcon: "storefront" as const,
} as const;

const resolveActiveMerchantTab = (path: string): MerchantTab => {
  // 1. High priority: explicit payment query params or billing URL
  if (path.includes("payment=") || path.includes("/billing")) {
    return "billing";
  }
  // 2. High priority: explicit tab path in URL
  if (path.includes("/community")) {
    return "community";
  }
  if (path.includes("/revenue")) {
    return "revenue";
  }
  if (path.includes("/menu")) {
    return "menu";
  }
  if (path.includes("/profile")) {
    return "profile";
  }

  // 3. Fallback: retrieve last active tab from client session/local storage across page refreshes
  if (Platform.OS === "web" && typeof window !== "undefined") {
    try {
      const saved =
        window.sessionStorage.getItem("mff_merchant_active_tab") ||
        window.localStorage.getItem("mff_merchant_active_tab");
      if (
        saved === "revenue" ||
        saved === "menu" ||
        saved === "profile" ||
        saved === "billing" ||
        saved === "community" ||
        saved === "overview"
      ) {
        return saved;
      }
    } catch {}
  }

  return "overview";
};

export default function StoreAdminLayout() {
  const pathname = usePathname();
  const router = useRouter();
  const { showError } = usePrompt();
  const [subUpdatePrompt, setSubUpdatePrompt] = useState<{ title: string; message: string } | null>(
    null
  );
  const lastSubEventKeyRef = useRef<string | null>(null);
  const { status, identity, logoutToGuest } = useSession("merchant");
  const checkedUserIdRef = useRef<string | null>(null);
  const [approvalGate, setApprovalGate] = useState<
    "checking" | "approved" | "pending" | "rejected" | "suspended"
  >("checking");
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [showLogoutSuccess, setShowLogoutSuccess] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const handleConfirmSignOut = () => {
    setShowLogoutConfirm(false);
    setShowLogoutSuccess(true);
  };

  const handleLogoutSuccessClose = async () => {
    setShowLogoutSuccess(false);
    setSigningOut(true);
    try {
      await logoutToGuest();
      if (Platform.OS !== "web") {
        await new Promise((resolve) => setTimeout(resolve, 120));
      }
    } finally {
      setSigningOut(false);
      router.replace("/");
    }
  };

  const overviewScrollRef = useRef<ScrollView>(null);
  const revenueScrollRef = useRef<ScrollView>(null);
  const menuScrollRef = useRef<ScrollView>(null);
  const profileScrollRef = useRef<ScrollView>(null);
  const billingScrollRef = useRef<ScrollView>(null);
  const communityScrollRef = useRef<ScrollView>(null);
  const insets = useSafeAreaInsets();
  const [merchantStoreId, setMerchantStoreId] = useState<string | null>(null);
  const [merchantStoreName, setMerchantStoreName] = useState<string | null>(null);
  const [merchantStoreLogoUrl, setMerchantStoreLogoUrl] = useState<string | null>(null);
  const [subscriptionTier, setSubscriptionTier] = useState<StoreSubscriptionTier>("basic");
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [desktopSidebarCollapsed, setDesktopSidebarCollapsed] = useState(false);
  const [showNotificationsModal, setShowNotificationsModal] = useState(false);
  const [merchantNotifications, setMerchantNotifications] = useState<MerchantNotificationItem[]>([]);
  const [readNotifIds, setReadNotifIds] = useState<Record<string, boolean>>({});
  const [notifSoundEnabled, setNotifSoundEnabled] = useState(true);
  const [refreshingTab, setRefreshingTab] = useState<MerchantRefreshTab | null>(null);

  const handlePullRefresh = useCallback(async (tab: MerchantRefreshTab) => {
    setRefreshingTab(tab);
    try {
      await triggerMerchantTabRefresh(tab);
    } finally {
      setRefreshingTab((cur) => (cur === tab ? null : cur));
    }
  }, []);

  const currentPath =
    Platform.OS === "web" && typeof window !== "undefined"
      ? window.location.pathname + window.location.search
      : pathname;

  const [activeTab, setActiveTab] = useState<MerchantTab>(() =>
    resolveActiveMerchantTab(currentPath)
  );
  const activeTabRef = useRef<MerchantTab>(activeTab);
  const mobileSidebarOpenRef = useRef(false);
  const tabHistoryRef = useRef<MerchantTab[]>([]);

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  useEffect(() => {
    mobileSidebarOpenRef.current = mobileSidebarOpen;
  }, [mobileSidebarOpen]);

  useEffect(() => {
    const resolved = resolveActiveMerchantTab(currentPath);
    setActiveTab(resolved);
  }, [currentPath]);

  // Keep layout-level notifications synced with live updates from Overview
  useEffect(() => {
    return subscribeMerchantNotificationsSnapshot((items) => {
      setMerchantNotifications(items);
    });
  }, []);

  // Open layout-level notifications modal when triggered from Desktop Overview button
  useEffect(() => {
    return subscribeMerchantOpenNotifications(() => {
      setShowNotificationsModal(true);
    });
  }, []);

  // Load persisted read notification IDs from cross-platform persistent storage (Expo SQLite on native, localStorage on web)
  useEffect(() => {
    if (!merchantStoreId) {
      setReadNotifIds({});
      return;
    }
    setReadNotifIds(loadMerchantReadNotifIds(merchantStoreId));
  }, [merchantStoreId]);

  // Layout-owned notification loading + realtime reload, mirroring System Admin:
  // the layout itself (not only the Overview tab) stays subscribed, so the bell
  // badge and Dashboard badge update on any tab the moment an order/booking arrives.
  const loadMerchantNotifications = useCallback(async () => {
    if (!merchantStoreId) {
      setMerchantNotifications([]);
      return;
    }
    try {
      const [storeData, ordersData, reservationsData, invoicesData] = await Promise.all([
        fetchStoreById(merchantStoreId).catch(() => null),
        fetchStoreOrders(merchantStoreId).catch(() => []),
        fetchStoreReservations(merchantStoreId).catch(() => []),
        fetchStoreSubscriptionInvoices(merchantStoreId).catch(() => []),
      ]);
      const latestPaid = invoicesData.find((inv) => inv.status === "paid") ?? null;
      const subscriptionSummary = resolveStoreSubscriptionSummary({
        subscriptionTier: storeData?.subscription_tier,
        subscriptionStatus: storeData?.subscription_status,
        trialStartedAt: storeData?.trial_started_at,
        trialEndsAt: storeData?.trial_ends_at,
        subscribedAt: storeData?.subscribed_at,
        billingCycleStart: latestPaid?.billing_cycle_start ?? null,
        billingCycleEnd: latestPaid?.billing_cycle_end ?? null,
      });
      const pendingRemittanceOrders = ordersData.filter(
        (o) =>
          o.status === "delivered" &&
          o.fulfillmentType !== "pickup" &&
          (o.paymentMethod === "cod" || !o.paymentMethod) &&
          !o.isRemitted
      );
      const pendingRemittanceTotal = pendingRemittanceOrders.reduce(
        (sum, o) => sum + (o.subtotal || Math.max(0, o.total - (o.deliveryFee || 35))),
        0
      );
      setMerchantNotifications(
        buildMerchantNotifications({
          orders: ordersData,
          reservations: reservationsData,
          pendingRemittanceOrders,
          pendingRemittanceTotal,
          subscriptionSummary,
          subscriptionInvoices: invoicesData,
        })
      );
    } catch {
      // Non-blocking background notification refresh
    }
  }, [merchantStoreId]);

  // Hydrate notifications on initial login so bell badge & modal work even if user lands on a non-Overview tab
  useEffect(() => {
    void loadMerchantNotifications();
  }, [loadMerchantNotifications]);

  useEffect(() => {
    if (!merchantStoreId) return;
    const unsubOrders = subscribeToOrders({ storeId: merchantStoreId }, () => {
      void loadMerchantNotifications();
    });
    const unsubReservations = subscribeToStoreReservations(merchantStoreId, () => {
      void loadMerchantNotifications();
    });
    const unsubSubscriptionPayments = subscribeToStoreSubscriptionPayments(
      merchantStoreId,
      (event) => {
        void loadMerchantNotifications();
        triggerMerchantTabRefresh("billing");

        const row = event.newRow;
        if (event.eventType !== "UPDATE" || !row || !row.payment_reference_number) return;
        const eventKey = `${row.id}:${row.status}:${row.updated_at}`;
        if (lastSubEventKeyRef.current === eventKey) return;
        lastSubEventKeyRef.current = eventKey;

        const tierLabel = row.tier.toUpperCase();
        const refLabel = `Ref #${row.payment_reference_number}`;

        if (row.status === "paid") {
          const normalizedTier = normalizeSubscriptionTier(row.tier);
          emitStoreSubscriptionUpdated({
            storeId: merchantStoreId,
            subscriptionTier: normalizedTier,
            subscriptionStatus: "active",
            subscribedAt: row.reviewed_at || new Date().toISOString(),
          });
          setSubUpdatePrompt({
            title: "Subscription Approved",
            message: `Your ${tierLabel} Plan payment (${refLabel}) is approved. Your plan is now active.`,
          });
        } else if (row.status === "resubmission_requested") {
          showError(
            "Resubmission Requested",
            `Your ${tierLabel} Plan payment (${refLabel}) needs an update: ${
              row.rejection_reason || "Fix your Reference Number or Receipt Screenshot."
            }`
          );
        } else if (row.status === "rejected") {
          showError(
            "Subscription Payment Rejected",
            `Your ${tierLabel} Plan payment (${refLabel}) was rejected: ${
              row.rejection_reason || "Payment could not be verified."
            }`
          );
        }
      }
    );
    return () => {
      unsubOrders();
      unsubReservations();
      unsubSubscriptionPayments();
    };
  }, [merchantStoreId, loadMerchantNotifications, showError]);

  const unreadNotifCount = useMemo(
    () => merchantNotifications.filter((n) => !readNotifIds[n.id]).length,
    [merchantNotifications, readNotifIds]
  );

  useEffect(() => {
    emitMerchantUnreadNotifCount(unreadNotifCount);
  }, [unreadNotifCount]);

  const handleMarkNotificationRead = (id: string) => {
    if (!merchantStoreId) return;
    setReadNotifIds((prev) => {
      if (prev[id]) return prev;
      const next = { ...prev, [id]: true };
      saveMerchantReadNotifIds(merchantStoreId, next);
      return next;
    });
  };

  const handleMarkAllNotificationsRead = () => {
    if (!merchantStoreId) return;
    setReadNotifIds((prev) => {
      const next = { ...prev };
      for (const item of merchantNotifications) {
        next[item.id] = true;
      }
      saveMerchantReadNotifIds(merchantStoreId, next);
      return next;
    });
  };

  // System Admin-style click-through: go to the tab owning the concern, then
  // focus the exact order/booking there (Overview subscribes to the focus bus).
  const handleFocusNotification = (item: MerchantNotificationItem) => {
    setShowNotificationsModal(false);
    if (item.actionTab) {
      handleSelectTab(item.actionTab);
    }
    if (item.entityId && item.category === "orders") {
      emitMerchantNotificationFocus({ kind: "order", id: item.entityId });
    } else if (item.entityId && item.category === "bookings") {
      emitMerchantNotificationFocus({ kind: "reservation", id: item.entityId });
    }
  };

  // Allow child merchant views (e.g. Overview notifications / Billing links / Reviews lock)
  // to switch persistent tabs cleanly on BOTH Web and Native (Android/iOS)
  useEffect(() => {
    return subscribeMerchantNavigateTab((target) => {
      handleSelectTab(target);
    });
  }, []);

  // Intercept Android hardware back button so pressing Back navigates to the previous portal screen instead of closing the app
  useEffect(() => {
    if (Platform.OS === "web") return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (mobileSidebarOpenRef.current) {
        setMobileSidebarOpen(false);
        return true;
      }
      if (tabHistoryRef.current.length > 0) {
        const previousTab = tabHistoryRef.current.pop();
        if (previousTab) {
          handleSelectTab(previousTab, { pushHistory: false });
          return true;
        }
      }
      if (activeTabRef.current !== "overview") {
        handleSelectTab("overview", { pushHistory: false });
        return true;
      }
      if (router.canGoBack()) {
        router.back();
        return true;
      }
      return true;
    });
    return () => subscription.remove();
  }, [router]);

  // Synchronize browser address bar with the authoritative active tab
  useEffect(() => {
    if (Platform.OS === "web" && typeof window !== "undefined") {
      const syncAddressBar = () => {
        try {
          const expectedPath = activeTab === "overview" ? "/dashboard" : `/dashboard/${activeTab}`;
          if (window.location.pathname !== expectedPath) {
            window.history.replaceState(null, "", expectedPath + window.location.search);
          }
        } catch {}
      };

      syncAddressBar();
      const timer = setTimeout(syncAddressBar, 80);
      return () => clearTimeout(timer);
    }
  }, [activeTab, pathname]);

  const handleSelectTab = (tab: MerchantTab, options?: { pushHistory?: boolean }) => {
    const current = activeTabRef.current;
    if (options?.pushHistory !== false && current !== tab) {
      const history = tabHistoryRef.current;
      if (history[history.length - 1] !== current) {
        history.push(current);
        if (history.length > 20) {
          history.shift();
        }
      }
    }
    activeTabRef.current = tab;
    setActiveTab(tab);
    setMobileSidebarOpen(false);
    if (Platform.OS === "web" && typeof window !== "undefined") {
      try {
        window.sessionStorage.setItem("mff_merchant_active_tab", tab);
        window.localStorage.setItem("mff_merchant_active_tab", tab);
        const urlPath = tab === "overview" ? "/dashboard" : `/dashboard/${tab}`;
        if (window.location.pathname !== urlPath) {
          window.history.pushState(null, "", urlPath);
        }
      } catch {}
    }
    scrollToTabTop(tab);
  };

  const scrollToTabTop = (tab: MerchantTab) => {
    const scrollRef =
      tab === "overview"
        ? overviewScrollRef
        : tab === "revenue"
          ? revenueScrollRef
          : tab === "menu"
            ? menuScrollRef
            : tab === "profile"
              ? profileScrollRef
              : tab === "community"
                ? communityScrollRef
                : billingScrollRef;

    try {
      scrollRef.current?.scrollTo({ x: 0, y: 0, animated: false });
    } catch {}

    if (Platform.OS === "web") {
      try {
        const node =
          (scrollRef.current as any)?.getScrollableNode?.() ||
          (scrollRef.current as any)?.getScrollResponder?.()?.getScrollableNode?.() ||
          (scrollRef.current as any);
        if (node && typeof node.scrollTop === "number") {
          node.scrollTop = 0;
        }
      } catch {}

      try {
        if (typeof window !== "undefined") {
          window.scrollTo({ top: 0, left: 0, behavior: "instant" as ScrollBehavior });
        }
      } catch {}
    }
  };

  useEffect(() => {
    scrollToTabTop(activeTab);
    const timer = setTimeout(() => {
      scrollToTabTop(activeTab);
    }, 20);
    return () => clearTimeout(timer);
  }, [activeTab]);

  const hasMerchantRole = Boolean(identity?.roles.includes("merchant"));
  const identityId = identity?.id ?? null;

  useEffect(() => {
    let active = true;
    if (status !== "authenticated" || !identityId || !hasMerchantRole) {
      checkedUserIdRef.current = null;
      return;
    }

    // Only show blocking check spinner on initial user resolution, not on background refreshes.
    if (checkedUserIdRef.current !== identityId) {
      setApprovalGate("checking");
    }

    fetchMerchantMembershipStatus(identityId)
      .then((membership) => {
        if (!active) return;
        checkedUserIdRef.current = identityId;
        if (membership.isSuspended) {
          setApprovalGate("suspended");
        } else if (!membership.hasMembership || membership.approvalStatus === "rejected") {
          setApprovalGate("rejected");
        } else if (membership.approvalStatus === "pending") {
          setApprovalGate("pending");
        } else {
          setApprovalGate("approved");
        }
      })
      .catch(() => {
        if (active) {
          checkedUserIdRef.current = identityId;
          setApprovalGate("approved");
        }
      });

    return () => {
      active = false;
    };
  }, [status, identityId, hasMerchantRole]);

  // Resolve store ID + live subscription tier so Commercial Foodie Community unlocks instantly without reload
  useEffect(() => {
    let active = true;
    if (status !== "authenticated" || !identityId || !hasMerchantRole) {
      setMerchantStoreId(null);
      setMerchantStoreName(null);
      setMerchantStoreLogoUrl(null);
      setSubscriptionTier("basic");
      return;
    }

    fetchUserStoreId(identityId)
      .then(async (id) => {
        if (!active) return;
        setMerchantStoreId(id);
        if (!id) return;
        const store = await fetchStoreById(id);
        if (active && store) {
          setMerchantStoreName(store.name || null);
          setMerchantStoreLogoUrl(store.logo_url || store.logoUrl || null);
          setSubscriptionTier(normalizeSubscriptionTier(store.subscription_tier));
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [status, identityId, hasMerchantRole]);

  useEffect(() => {
    if (!merchantStoreId) return;
    return subscribeToStoreSubscriptionChanges(merchantStoreId, (update) => {
      setSubscriptionTier(normalizeSubscriptionTier(update.subscriptionTier));
      // Any stores-row update (including a Store Profile logo change) refreshes
      // the account avatar above Sign Out.
      void fetchStoreById(merchantStoreId)
        .then((store) => {
          if (store) {
            setMerchantStoreName(store.name || null);
            setMerchantStoreLogoUrl(store.logo_url || store.logoUrl || null);
          }
        })
        .catch(() => {});
    });
  }, [merchantStoreId]);

  const hasCommunityAccess = canStoreAccessCommunity(subscriptionTier);
  const merchantNavItems = useMemo(
    () =>
      hasCommunityAccess
        ? [...BASE_MERCHANT_NAV_ITEMS, COMMUNITY_NAV_ITEM, STORE_PROFILE_NAV_ITEM]
        : [...BASE_MERCHANT_NAV_ITEMS, STORE_PROFILE_NAV_ITEM],
    [hasCommunityAccess]
  );
  const activeNavItem = useMemo(
    () => merchantNavItems.find((item) => item.tab === activeTab) ?? merchantNavItems[0],
    [merchantNavItems, activeTab]
  );

  if (
    status === "loading" ||
    (status === "authenticated" &&
      hasMerchantRole &&
      approvalGate === "checking" &&
      checkedUserIdRef.current !== identityId)
  ) {
    return (
      <View className="flex-1 bg-[#F8FAFC] items-center justify-center">
        <ActivityIndicator size="large" color="#EA5410" />
      </View>
    );
  }

  if (status !== "authenticated" || !identity || !hasMerchantRole || approvalGate === "rejected") {
    return <Redirect href="/login" />;
  }

  if (approvalGate === "pending" || approvalGate === "suspended") {
    return <Redirect href="/(web)/auth/verification" />;
  }

  return (
    <View
      className={`flex-1 flex-row bg-[#F8FAFC] w-full ${Platform.OS === "web" ? "h-screen" : "h-full"}`}
    >
      {/* Collapsible Sidebar Navigation (Desktop) */}
      <View
        className={`${
          desktopSidebarCollapsed ? "w-[72px] bg-white" : "w-56 bg-white"
        } border-r border-gray-200/90 h-full flex-col justify-between hidden md:flex shadow-2xs`}
      >
        <View>
          {/* Logo & Store Branding + Collapse Toggle */}
          <View
            className={`p-3.5 border-b border-gray-100 ${
              desktopSidebarCollapsed
                ? "flex-col items-center gap-2.5"
                : "flex-row items-center justify-between gap-2"
            }`}
          >
            <View
              className={`flex-row items-center ${
                desktopSidebarCollapsed ? "justify-center" : "gap-2.5 flex-1 min-w-0"
              }`}
            >
              <View className="w-8 h-8 bg-white rounded-xl items-center justify-center border border-gray-200 p-0.5 overflow-hidden shadow-2xs shrink-0">
                <Image
                  source={mffLogo}
                  style={{ width: 26, height: 26, borderRadius: 6 }}
                  resizeMode="contain"
                  accessibilityLabel="Mati FoodFinder logo"
                />
              </View>
              {!desktopSidebarCollapsed ? (
                <View className="flex-1 min-w-0">
                  <Text className="text-gray-900 text-sm font-bold tracking-tight leading-tight" numberOfLines={1}>
                    Mati FoodFinder
                  </Text>
                  <Text className="text-gray-400 text-[11px] font-medium mt-0.5" numberOfLines={1}>
                    Merchant Portal
                  </Text>
                </View>
              ) : null}
            </View>
            <Pressable
              onPress={() => setDesktopSidebarCollapsed((prev) => !prev)}
              accessibilityRole="button"
              accessibilityLabel={desktopSidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              className="w-7 h-7 rounded-lg bg-gray-50 border border-gray-200 items-center justify-center hover:bg-gray-100 cursor-pointer shrink-0"
            >
              <Ionicons
                name={desktopSidebarCollapsed ? "chevron-forward" : "chevron-back"}
                size={14}
                color="#4B5563"
              />
            </Pressable>
          </View>

          {/* Navigation Links */}
          <ScrollView className="px-2.5 py-3.5">
            {!desktopSidebarCollapsed ? (
              <Text className="px-2.5 mb-2 text-[10px] font-bold uppercase tracking-widest text-gray-400">
                Workspace
              </Text>
            ) : null}
            <View className="gap-1">
              {merchantNavItems.map((item) => {
                const targetTab: MerchantTab = item.tab;
                // Single authoritative active tab check to prevent dual highlights on reload
                const isActive = targetTab === activeTab;
                void isAdminNavItemActive;
                return (
                  <Pressable
                    key={item.label}
                    onPress={() => handleSelectTab(targetTab)}
                    accessibilityRole="tab"
                    accessibilityLabel={item.label}
                    accessibilityState={{ selected: isActive }}
                    className={`${
                      desktopSidebarCollapsed ? "px-0 justify-center" : "px-3"
                    } py-2.5 rounded-xl flex-row items-center gap-2.5 border transition-colors cursor-pointer ${
                      isActive
                        ? "bg-orange-50/90 border-orange-200/90"
                        : "border-transparent hover:bg-gray-100/70 active:bg-gray-100"
                    }`}
                  >
                    <Ionicons
                      name={isActive ? item.activeIcon : item.icon}
                      size={16}
                      color={isActive ? "#EA5410" : "#6B7280"}
                    />
                    {!desktopSidebarCollapsed ? (
                      <Text
                        className={`text-xs flex-1 ${
                          isActive ? "text-gray-900 font-semibold" : "text-gray-500 font-medium"
                        }`}
                        numberOfLines={1}
                      >
                        {item.label}
                      </Text>
                    ) : null}
                    {targetTab === "overview" && unreadNotifCount > 0 ? (
                      <View className="px-1.5 py-0.5 rounded-full bg-[#EA5410]">
                        <Text className="text-[9px] font-bold text-white tabular-nums">
                          {unreadNotifCount > 99 ? "99+" : unreadNotifCount}
                        </Text>
                      </View>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          </ScrollView>
        </View>

        {/* Footer Account Card */}
        <View className="p-3 border-t border-gray-100 bg-gray-50/60">
          {!desktopSidebarCollapsed ? (
            <View className="flex-row items-center gap-2.5 mb-2 p-2 rounded-xl bg-white border border-gray-200/80 shadow-2xs">
              <View className="w-7 h-7 rounded-lg bg-orange-50 border border-orange-100 items-center justify-center shrink-0 overflow-hidden">
                {merchantStoreLogoUrl ? (
                  <Image
                    source={{ uri: merchantStoreLogoUrl }}
                    style={{ width: "100%", height: "100%" }}
                    resizeMode="cover"
                    accessibilityLabel="Store profile picture"
                  />
                ) : (
                  <Ionicons name="person-outline" size={13} color="#EA5410" />
                )}
              </View>
              <View className="flex-1 min-w-0">
                <Text className="text-[11px] font-bold text-gray-900" numberOfLines={1}>
                  {identity?.profile.display_name || "Store Owner"}
                </Text>
                {identity?.email ? (
                  <Text className="text-[10px] text-gray-400 font-medium" numberOfLines={1}>
                    {identity.email}
                  </Text>
                ) : null}
              </View>
            </View>
          ) : null}

          <Pressable
            onPress={() => setShowLogoutConfirm(true)}
            accessibilityRole="button"
            accessibilityLabel="Sign Out"
            className="px-3 py-2 rounded-xl hover:bg-red-50 flex-row items-center justify-center gap-1.5 border border-transparent hover:border-red-100 transition-colors cursor-pointer"
          >
            <Ionicons name="log-out-outline" size={15} color="#DC2626" />
            {!desktopSidebarCollapsed ? (
              <Text className="text-red-600 font-semibold text-xs">Sign Out</Text>
            ) : null}
          </Pressable>
        </View>
      </View>

      {/* Main Content Area */}
      <View
        className={`flex-1 min-w-0 overflow-hidden flex-col ${Platform.OS === "web" ? "h-screen" : "h-full"}`}
      >
        {/* Mobile Top App Bar (Clean single row — navigation lives in collapsible left sidebar) */}
        <SafeAreaView edges={["top"]} className="md:hidden bg-white z-20 border-b border-gray-200/90">
          <View className="px-3.5 py-2.5 flex-row items-center justify-between gap-2.5">
            <View className="flex-row items-center gap-2.5 flex-1 min-w-0">
              <Pressable
                onPress={() => setMobileSidebarOpen(true)}
                accessibilityRole="button"
                accessibilityLabel="Open navigation menu"
                className="w-9 h-9 rounded-xl bg-white border border-gray-200/90 items-center justify-center active:bg-gray-50 shrink-0"
              >
                <View className="gap-[4.5px] items-center justify-center">
                  <View style={{ width: 16, height: 1.8, borderRadius: 999, backgroundColor: "#374151" }} />
                  <View style={{ width: 16, height: 1.8, borderRadius: 999, backgroundColor: "#374151" }} />
                  <View style={{ width: 16, height: 1.8, borderRadius: 999, backgroundColor: "#374151" }} />
                </View>
              </Pressable>

              <View className="w-8 h-8 rounded-xl bg-white border border-gray-200 p-0.5 items-center justify-center overflow-hidden shrink-0">
                <Image
                  source={mffLogo}
                  style={{ width: 26, height: 26, borderRadius: 6 }}
                  resizeMode="contain"
                  accessibilityLabel="Mati FoodFinder logo"
                />
              </View>

              <View className="flex-1 min-w-0">
                <Text className="text-[14px] font-bold text-gray-900 leading-tight" numberOfLines={1}>
                  {activeNavItem?.label || "Dashboard"}
                </Text>
                <Text className="text-[11px] font-medium text-gray-500 leading-tight mt-0.5" numberOfLines={1}>
                  {merchantStoreName || "Mati FoodFinder · Store Admin"}
                </Text>
              </View>
            </View>

          </View>
        </SafeAreaView>

        {/* Collapsible Left Sidebar Drawer (Mobile / Compact Screens) */}
        <Modal
          visible={mobileSidebarOpen}
          transparent
          animationType="fade"
          onRequestClose={() => setMobileSidebarOpen(false)}
        >
          <View className="flex-1 flex-row">
            {/* Sidebar Panel */}
            <View
              className="w-[276px] max-w-[82%] bg-white h-full border-r border-gray-200 flex-col justify-between"
              style={{
                paddingTop: Platform.OS !== "web" ? Math.max(insets.top, 12) : 0,
                paddingBottom: Platform.OS !== "web" ? Math.max(insets.bottom, 12) : 0,
                shadowColor: "#0F172A",
                shadowOffset: { width: 6, height: 0 },
                shadowOpacity: 0.14,
                shadowRadius: 18,
                elevation: 16,
              }}
            >
              <View className="flex-1">
                {/* Drawer Brand Header + Collapse Button */}
                <View className="px-4 py-3.5 border-b border-gray-100 flex-row items-center justify-between gap-2.5">
                  <View className="flex-row items-center gap-2.5 flex-1 min-w-0">
                    <View className="w-9 h-9 bg-white rounded-xl items-center justify-center border border-gray-200 p-0.5 overflow-hidden shrink-0">
                      <Image
                        source={mffLogo}
                        style={{ width: 28, height: 28, borderRadius: 6 }}
                        resizeMode="contain"
                        accessibilityLabel="Mati FoodFinder logo"
                      />
                    </View>
                    <View className="flex-1 min-w-0">
                      <Text className="text-gray-900 text-sm font-bold tracking-tight" numberOfLines={1}>
                        Mati FoodFinder
                      </Text>
                      <Text className="text-gray-500 text-[11px] font-medium mt-0.5" numberOfLines={1}>
                        {merchantStoreName || "Store Admin"}
                      </Text>
                    </View>
                  </View>

                  <Pressable
                    onPress={() => setMobileSidebarOpen(false)}
                    accessibilityRole="button"
                    accessibilityLabel="Collapse sidebar"
                    className="w-8 h-8 rounded-xl bg-gray-50 border border-gray-200 items-center justify-center active:bg-gray-100 shrink-0"
                  >
                    <Ionicons name="chevron-back" size={17} color="#374151" />
                  </Pressable>
                </View>

                {/* Navigation List */}
                <ScrollView className="flex-1 px-3 py-4" showsVerticalScrollIndicator={false}>
                  <Text className="px-3 mb-2 text-[10px] font-bold uppercase tracking-widest text-gray-400">
                    Store Workspace
                  </Text>
                  <View className="gap-1.5">
                    {merchantNavItems.map((item) => {
                      const targetTab: MerchantTab = item.tab;
                      const isActive = targetTab === activeTab;
                      void isAdminNavItemActive;
                      return (
                        <Pressable
                          key={item.label}
                          onPress={() => handleSelectTab(targetTab)}
                          accessibilityRole="tab"
                          accessibilityState={{ selected: isActive }}
                          className={`px-3 py-3 rounded-xl flex-row items-center justify-between border ${
                            isActive
                              ? "bg-orange-50/90 border-orange-200/90"
                              : "border-transparent active:bg-gray-100"
                          }`}
                        >
                          <View className="flex-row items-center gap-3 flex-1 min-w-0">
                            <View
                              className={`w-8 h-8 rounded-lg items-center justify-center ${
                                isActive ? "bg-white border border-orange-200/80" : "bg-gray-50"
                              }`}
                            >
                              <Ionicons
                                name={isActive ? item.activeIcon : item.icon}
                                size={16}
                                color={isActive ? "#EA5410" : "#6B7280"}
                              />
                            </View>
                            <Text
                              className={`text-[13px] ${
                                isActive ? "text-gray-900 font-bold" : "text-gray-700 font-medium"
                              }`}
                              numberOfLines={1}
                            >
                              {item.label}
                            </Text>
                            {targetTab === "overview" && unreadNotifCount > 0 ? (
                              <View className="px-1.5 py-0.5 rounded-full bg-[#EA5410]">
                                <Text className="text-[9px] font-bold text-white tabular-nums">
                                  {unreadNotifCount > 99 ? "99+" : unreadNotifCount}
                                </Text>
                              </View>
                            ) : null}
                          </View>
                          {isActive ? (
                            <View className="w-1.5 h-5 rounded-full bg-[#EA5410]" />
                          ) : (
                            <Ionicons name="chevron-forward" size={14} color="#CBD5E1" />
                          )}
                        </Pressable>
                      );
                    })}
                  </View>
                </ScrollView>
              </View>

              {/* Drawer Footer: Account & Sign Out (Anchored Flush to Very Bottom) */}
              <View className="px-3.5 py-3 border-t border-gray-100 bg-gray-50/70">
                <View className="flex-row items-center gap-2.5 mb-2.5 p-2.5 rounded-xl bg-white border border-gray-200/80">
                  <View className="w-8 h-8 rounded-lg bg-orange-50 border border-orange-100 items-center justify-center shrink-0 overflow-hidden">
                    {merchantStoreLogoUrl ? (
                      <Image
                        source={{ uri: merchantStoreLogoUrl }}
                        style={{ width: "100%", height: "100%" }}
                        resizeMode="cover"
                        accessibilityLabel="Store profile picture"
                      />
                    ) : (
                      <Ionicons name="storefront-outline" size={15} color="#EA5410" />
                    )}
                  </View>
                  <View className="flex-1 min-w-0">
                    <Text className="text-xs font-bold text-gray-900" numberOfLines={1}>
                      {identity?.profile.display_name || "Store Owner"}
                    </Text>
                    {identity?.email ? (
                      <Text className="text-[11px] text-gray-500 font-medium mt-0.5" numberOfLines={1}>
                        {identity.email}
                      </Text>
                    ) : null}
                  </View>
                </View>

                <Pressable
                  onPress={() => {
                    setMobileSidebarOpen(false);
                    setShowLogoutConfirm(true);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Sign Out"
                  className="h-10 rounded-xl bg-white border border-rose-200 flex-row items-center justify-center gap-2 active:bg-rose-50"
                >
                  <Ionicons name="log-out-outline" size={16} color="#DC2626" />
                  <Text className="text-rose-600 font-bold text-xs">Sign Out</Text>
                </Pressable>
              </View>
            </View>

            {/* Tap Outside Backdrop to Collapse Sidebar */}
            <Pressable
              onPress={() => setMobileSidebarOpen(false)}
              accessibilityRole="button"
              accessibilityLabel="Close navigation menu"
              className="flex-1 bg-slate-900/45"
            />
          </View>
        </Modal>

        {/* Tab Container — Web keeps all 6 tabs warm; Native Android/iOS mounts only the active tab to prevent OOM on mobile devices */}
        <View
          className="flex-1 relative"
          style={Platform.OS === "android" ? { paddingBottom: insets.bottom } : undefined}
        >
          {(Platform.OS === "web" || activeTab === "overview") && (
            <View style={{ display: activeTab === "overview" ? "flex" : "none", flex: 1 }}>
              <ScrollView
                ref={overviewScrollRef}
                contentContainerStyle={{ flexGrow: 1 }}
                className="flex-1"
                refreshControl={
                  <RefreshControl
                    refreshing={refreshingTab === "overview"}
                    onRefresh={() => void handlePullRefresh("overview")}
                    tintColor="#EA5410"
                    colors={["#EA5410"]}
                  />
                }
              >
                <SafeAreaView className="flex-1" edges={Platform.OS === "web" ? ["top"] : Platform.OS === "ios" ? ["bottom"] : []}>
                  <StoreDashboardOverview />
                </SafeAreaView>
              </ScrollView>
            </View>
          )}

          {(Platform.OS === "web" || activeTab === "revenue") && (
            <View style={{ display: activeTab === "revenue" ? "flex" : "none", flex: 1 }}>
              <ScrollView
                ref={revenueScrollRef}
                contentContainerStyle={{ flexGrow: 1 }}
                className="flex-1"
                refreshControl={
                  <RefreshControl
                    refreshing={refreshingTab === "revenue"}
                    onRefresh={() => void handlePullRefresh("revenue")}
                    tintColor="#EA5410"
                    colors={["#EA5410"]}
                  />
                }
              >
                <SafeAreaView className="flex-1" edges={Platform.OS === "web" ? ["top"] : Platform.OS === "ios" ? ["bottom"] : []}>
                  <StoreRevenue />
                </SafeAreaView>
              </ScrollView>
            </View>
          )}

          {(Platform.OS === "web" || activeTab === "menu") && (
            <View style={{ display: activeTab === "menu" ? "flex" : "none", flex: 1 }}>
              <ScrollView
                ref={menuScrollRef}
                contentContainerStyle={{ flexGrow: 1 }}
                className="flex-1"
                refreshControl={
                  <RefreshControl
                    refreshing={refreshingTab === "menu"}
                    onRefresh={() => void handlePullRefresh("menu")}
                    tintColor="#EA5410"
                    colors={["#EA5410"]}
                  />
                }
              >
                <SafeAreaView className="flex-1" edges={Platform.OS === "web" ? ["top"] : Platform.OS === "ios" ? ["bottom"] : []}>
                  <MenuManager />
                </SafeAreaView>
              </ScrollView>
            </View>
          )}

          {(Platform.OS === "web" || activeTab === "profile") && (
            <View style={{ display: activeTab === "profile" ? "flex" : "none", flex: 1 }}>
              <ScrollView
                ref={profileScrollRef}
                contentContainerStyle={{ flexGrow: 1 }}
                className="flex-1"
                refreshControl={
                  <RefreshControl
                    refreshing={refreshingTab === "profile"}
                    onRefresh={() => void handlePullRefresh("profile")}
                    tintColor="#EA5410"
                    colors={["#EA5410"]}
                  />
                }
              >
                <SafeAreaView className="flex-1" edges={Platform.OS === "web" ? ["top"] : Platform.OS === "ios" ? ["bottom"] : []}>
                  <StoreProfile />
                </SafeAreaView>
              </ScrollView>
            </View>
          )}

          {(Platform.OS === "web" || activeTab === "billing") && (
            <View style={{ display: activeTab === "billing" ? "flex" : "none", flex: 1 }}>
              <ScrollView
                ref={billingScrollRef}
                contentContainerStyle={{ flexGrow: 1 }}
                className="flex-1"
                refreshControl={
                  <RefreshControl
                    refreshing={refreshingTab === "billing"}
                    onRefresh={() => void handlePullRefresh("billing")}
                    tintColor="#EA5410"
                    colors={["#EA5410"]}
                  />
                }
              >
                <SafeAreaView className="flex-1" edges={Platform.OS === "web" ? ["top"] : Platform.OS === "ios" ? ["bottom"] : []}>
                  <BillingView />
                </SafeAreaView>
              </ScrollView>
            </View>
          )}

          {(Platform.OS === "web" || activeTab === "community") && (
            <View style={{ display: activeTab === "community" ? "flex" : "none", flex: 1 }}>
              <ScrollView
                ref={communityScrollRef}
                contentContainerStyle={{ flexGrow: 1 }}
                className="flex-1"
                refreshControl={
                  <RefreshControl
                    refreshing={refreshingTab === "community"}
                    onRefresh={() => void handlePullRefresh("community")}
                    tintColor="#EA5410"
                    colors={["#EA5410"]}
                  />
                }
              >
                <SafeAreaView className="flex-1" edges={Platform.OS === "web" ? ["top"] : Platform.OS === "ios" ? ["bottom"] : []}>
                  <MerchantCommunityScreen />
                </SafeAreaView>
              </ScrollView>
            </View>
          )}
        </View>
      </View>

      {/* Shared Cross-Tab Merchant Notifications Modal (Opens in-place on any tab without redirecting) */}
      <MerchantNotificationsModal
        visible={showNotificationsModal}
        notifications={merchantNotifications}
        readIds={readNotifIds}
        soundEnabled={notifSoundEnabled}
        onToggleSound={() => {
          const next = !notifSoundEnabled;
          setNotifSoundEnabled(next);
          if (next) playKitchenChimeAudio();
        }}
        onMarkRead={handleMarkNotificationRead}
        onMarkAllRead={handleMarkAllNotificationsRead}
        onNavigateTab={(tab) => handleSelectTab(tab)}
        onFocusNotification={handleFocusNotification}
        onClose={() => setShowNotificationsModal(false)}
      />

      {/* Merchant Logout Confirmation Modal */}
      <LogoutConfirmModal
        visible={showLogoutConfirm}
        isSigningOut={signingOut}
        onCancel={() => setShowLogoutConfirm(false)}
        onConfirm={handleConfirmSignOut}
      />

      {/* Merchant Logout Success Modal */}
      <ActionSuccessModal
        visible={showLogoutSuccess}
        title="Signed Out"
        message="You have safely signed out of your Merchant Portal."
        buttonLabel="Continue"
        autoCloseMs={1500}
        onClose={handleLogoutSuccessClose}
      />

      {/* Subscription Approval Success Modal */}
      <ActionSuccessModal
        visible={Boolean(subUpdatePrompt)}
        title={subUpdatePrompt?.title || "Subscription Updated"}
        message={subUpdatePrompt?.message}
        buttonLabel="OK"
        icon="checkmark-circle"
        iconColor="#059669"
        iconBgColor="#ECFDF5"
        onClose={() => setSubUpdatePrompt(null)}
      />
    </View>
  );
}
