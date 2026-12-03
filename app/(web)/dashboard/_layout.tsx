import { useEffect, useMemo, useRef, useState } from "react";
import { Link, Redirect, usePathname, useRouter } from "expo-router";
import { ActivityIndicator, Image, Platform, View, Text, Pressable, ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useSession } from "../../../context/SessionContext";
import { fetchMerchantMembershipStatus } from "../../../services/merchant-registration";
import { fetchStoreById, fetchUserStoreId } from "../../../services/catalog";
import { canStoreAccessCommunity, normalizeSubscriptionTier } from "../../../lib/subscription-tiers";
import {
  subscribeMerchantNavigateTab,
  subscribeToStoreSubscriptionChanges,
  type MerchantTabKey,
} from "../../../lib/merchant-subscription-sync";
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
    label: "Overview",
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
    tab: "profile" as const,
    label: "Store Profile",
    href: "/(web)/dashboard/profile",
    icon: "storefront-outline" as const,
    activeIcon: "storefront" as const,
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
  const [merchantStoreId, setMerchantStoreId] = useState<string | null>(null);
  const [subscriptionTier, setSubscriptionTier] = useState<StoreSubscriptionTier>("basic");

  const currentPath =
    Platform.OS === "web" && typeof window !== "undefined"
      ? window.location.pathname + window.location.search
      : pathname;

  const [activeTab, setActiveTab] = useState<MerchantTab>(() =>
    resolveActiveMerchantTab(currentPath)
  );

  useEffect(() => {
    const resolved = resolveActiveMerchantTab(currentPath);
    setActiveTab(resolved);
  }, [currentPath]);

  // Allow child merchant views (e.g. Overview notifications / Billing links / Reviews lock)
  // to switch persistent tabs cleanly on BOTH Web and Native (Android/iOS)
  useEffect(() => {
    return subscribeMerchantNavigateTab((target) => {
      handleSelectTab(target);
    });
  }, []);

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

  const handleSelectTab = (tab: MerchantTab) => {
    setActiveTab(tab);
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
    });
  }, [merchantStoreId]);

  const hasCommunityAccess = canStoreAccessCommunity(subscriptionTier);
  const merchantNavItems = useMemo(
    () => (hasCommunityAccess ? [...BASE_MERCHANT_NAV_ITEMS, COMMUNITY_NAV_ITEM] : [...BASE_MERCHANT_NAV_ITEMS]),
    [hasCommunityAccess]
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
    return <Redirect href="/(web)/auth/store-login" />;
  }

  if (approvalGate === "pending" || approvalGate === "suspended") {
    return <Redirect href="/(web)/auth/verification" />;
  }

  return (
    <View
      className={`flex-1 flex-row bg-[#F8FAFC] w-full ${Platform.OS === "web" ? "h-screen" : "h-full"}`}
    >
      {/* Sidebar Navigation (Desktop) — Lively Light Theme matching System Admin scale & pill highlight */}
      <View className="w-56 bg-white border-r border-gray-200/90 h-full flex-col justify-between hidden md:flex shadow-2xs">
        <View>
          {/* Logo & Store Branding */}
          <View className="p-4 border-b border-gray-100 flex-row items-center gap-2.5">
            <View className="w-8 h-8 bg-white rounded-xl items-center justify-center border border-gray-200 p-0.5 overflow-hidden shadow-2xs">
              <Image
                source={mffLogo}
                style={{ width: 26, height: 26, borderRadius: 6 }}
                resizeMode="contain"
                accessibilityLabel="Mati FoodFinder logo"
              />
            </View>
            <View className="flex-1 min-w-0">
              <Text className="text-gray-900 text-sm font-bold tracking-tight leading-tight">
                Mati FoodFinder
              </Text>
              <Text className="text-gray-400 text-[11px] font-medium mt-0.5">
                Merchant Portal
              </Text>
            </View>
          </View>

          {/* Navigation Links */}
          <ScrollView className="px-3 py-4">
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
                    accessibilityState={{ selected: isActive }}
                    className={`px-3 py-2.5 rounded-lg flex-row items-center gap-2.5 border transition-colors ${
                      isActive
                        ? "bg-orange-50/90 border-orange-200/90"
                        : "border-transparent hover:bg-gray-100/70 active:bg-gray-100"
                    }`}
                  >
                    <Ionicons
                      name={isActive ? item.activeIcon : item.icon}
                      size={15}
                      color={isActive ? "#EA5410" : "#6B7280"}
                    />
                    <Text
                      className={`text-xs ${
                        isActive ? "text-gray-900 font-semibold" : "text-gray-500 font-medium"
                      }`}
                    >
                      {item.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </ScrollView>
        </View>

        {/* Footer Account Card */}
        <View className="p-3 border-t border-gray-100 bg-gray-50/60">
          <View className="flex-row items-center gap-2.5 mb-2 p-2 rounded-lg bg-white border border-gray-200/80 shadow-2xs">
            <View className="w-7 h-7 rounded-md bg-orange-50 border border-orange-100 items-center justify-center">
              <Ionicons name="person-outline" size={13} color="#EA5410" />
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

          <Pressable
            onPress={() => setShowLogoutConfirm(true)}
            className="px-3 py-2 rounded-lg hover:bg-red-50 flex-row items-center justify-center gap-1.5 border border-transparent hover:border-red-100 transition-colors cursor-pointer"
          >
            <Ionicons name="log-out-outline" size={14} color="#DC2626" />
            <Text className="text-red-600 font-semibold text-xs">Sign Out</Text>
          </Pressable>
        </View>
      </View>

      {/* Main Content Area */}
      <View
        className={`flex-1 min-w-0 overflow-hidden flex-col ${Platform.OS === "web" ? "h-screen" : "h-full"}`}
      >
        {/* Mobile Header (Only visible on small screens / Android APK) */}
        <SafeAreaView edges={["top"]} className="md:hidden bg-white z-20 border-b border-gray-200 shadow-2xs">
          <View className="px-4 py-2.5 flex-row justify-between items-center">
            <View className="flex-row items-center gap-2">
              <View className="w-7 h-7 rounded-lg bg-white border border-gray-200 p-0.5 items-center justify-center overflow-hidden shadow-2xs">
                <Image
                  source={mffLogo}
                  style={{ width: 22, height: 22, borderRadius: 4 }}
                  resizeMode="contain"
                  accessibilityLabel="Mati FoodFinder logo"
                />
              </View>
              <Text className="text-gray-900 font-bold text-sm">Mati FoodFinder</Text>
            </View>
            <Pressable onPress={() => setShowLogoutConfirm(true)} className="px-2.5 py-1 bg-gray-100 rounded-lg active:bg-gray-200">
              <Text className="text-gray-700 text-[11px] font-bold">Sign Out</Text>
            </Pressable>
          </View>

          {/* Mobile Sub-Navigation Pills */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 10, gap: 6 }}
          >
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
                  accessibilityState={{ selected: isActive }}
                  className={`px-3 py-1.5 rounded-lg flex-row items-center gap-1.5 border ${
                    isActive
                      ? "bg-orange-50 border-orange-200"
                      : "bg-gray-50 border-gray-200"
                  }`}
                >
                  <Ionicons
                    name={isActive ? item.activeIcon : item.icon}
                    size={13}
                    color={isActive ? "#EA5410" : "#6B7280"}
                  />
                  <Text
                    className={`text-[11px] ${
                      isActive ? "text-gray-900 font-semibold" : "text-gray-600 font-medium"
                    }`}
                  >
                    {item.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </SafeAreaView>

        {/* Tab Container — Web keeps all 6 tabs warm; Native Android/iOS mounts only the active tab to prevent OOM on mobile devices */}
        <View className="flex-1 relative">
          {(Platform.OS === "web" || activeTab === "overview") && (
            <View style={{ display: activeTab === "overview" ? "flex" : "none", flex: 1 }}>
              <ScrollView
                ref={overviewScrollRef}
                contentContainerStyle={{ flexGrow: 1 }}
                className="flex-1"
              >
                <SafeAreaView className="flex-1" edges={Platform.OS === "web" ? ["top"] : ["bottom"]}>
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
              >
                <SafeAreaView className="flex-1" edges={Platform.OS === "web" ? ["top"] : ["bottom"]}>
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
              >
                <SafeAreaView className="flex-1" edges={Platform.OS === "web" ? ["top"] : ["bottom"]}>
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
              >
                <SafeAreaView className="flex-1" edges={Platform.OS === "web" ? ["top"] : ["bottom"]}>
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
              >
                <SafeAreaView className="flex-1" edges={Platform.OS === "web" ? ["top"] : ["bottom"]}>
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
              >
                <SafeAreaView className="flex-1" edges={Platform.OS === "web" ? ["top"] : ["bottom"]}>
                  <MerchantCommunityScreen />
                </SafeAreaView>
              </ScrollView>
            </View>
          )}
        </View>
      </View>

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
    </View>
  );
}
