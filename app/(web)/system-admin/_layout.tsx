import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Slot, Link, usePathname, useRouter } from "expo-router";
import { ActivityIndicator, Image, Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import SystemAdminGate from "../../../components/admin/SystemAdminGate";
import { useSession } from "../../../context/SessionContext";
import { hasAdminApplicationRole } from "../../../services/auth";
import {
  fetchAdminRiderApplicationsWithStatus,
  fetchAdminStoreApplicationsWithStatus,
  getRiderApplicationStatus,
  subscribeToAdminStores,
  subscribeToAdminUsers,
  type RiderApplicationItem,
  type StoreApplication,
} from "../../../services/admin";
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

  const isAdminUnlocked =
    status === "authenticated" && !!identity && hasAdminApplicationRole(identity.roles);

  const loadPendingApplications = useCallback(async () => {
    if (!isAdminUnlocked) {
      setPendingStores([]);
      setPendingRiders([]);
      return;
    }
    try {
      const [storesRes, ridersRes] = await Promise.all([
        fetchAdminStoreApplicationsWithStatus(),
        fetchAdminRiderApplicationsWithStatus(),
      ]);
      setPendingStores(
        (storesRes.data || []).filter((s) => s.approval_status === "pending")
      );
      setPendingRiders(
        (ridersRes.data || []).filter((r) => getRiderApplicationStatus(r) === "pending")
      );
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
    return () => {
      unsubStores();
      unsubUsers();
    };
  }, [isAdminUnlocked, loadPendingApplications]);

  const adminNotifications = useMemo(() => {
    const storeNotifs = pendingStores.map((s) => ({
      id: `store-${s.id}`,
      kind: "store" as const,
      title: "New Store Application",
      message: `${s.name} (${s.owner_name || "Merchant"}) is ready for review.`,
      createdAt: s.created_at,
    }));
    const riderNotifs = pendingRiders.map((r) => ({
      id: `rider-${r.id}`,
      kind: "rider" as const,
      title: "New Rider Application",
      message: `${r.display_name || r.email || "Courier applicant"} is ready for review.`,
      createdAt: r.created_at,
    }));
    return [...storeNotifs, ...riderNotifs].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }, [pendingStores, pendingRiders]);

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
    return (
      <SystemAdminGate
        onLoginSuccess={() => {
          setShowLoginSuccess(true);
        }}
      />
    );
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
              {adminNotifications.length > 0 ? (
                <View className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#EA5410] items-center justify-center">
                  <Text className="text-[9px] font-bold text-white tabular-nums">
                    {adminNotifications.length > 9 ? "9+" : adminNotifications.length}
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
                const isApplications = item.href === "/(web)/system-admin/approvals";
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
                      {isApplications && adminNotifications.length > 0 ? (
                        <View className="px-1.5 py-0.5 rounded-full bg-[#EA5410]">
                          <Text className="text-[9px] font-bold text-white tabular-nums">
                            {adminNotifications.length}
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
          <View className="bg-white rounded-2xl w-full max-w-md border border-gray-200 shadow-2xl overflow-hidden max-h-[80vh]">
            <View className="px-5 py-4 border-b border-gray-100 flex-row items-center justify-between">
              <View>
                <Text className="text-base font-bold text-gray-900">
                  Admin Notifications
                </Text>
                <Text className="text-xs text-gray-500 mt-0.5">
                  Applications ready for review
                </Text>
              </View>
              <Pressable
                onPress={() => setShowNotificationsModal(false)}
                className="w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 items-center justify-center cursor-pointer"
              >
                <Ionicons name="close" size={16} color="#4B5563" />
              </Pressable>
            </View>

            <ScrollView className="p-4" contentContainerStyle={{ gap: 10 }}>
              {adminNotifications.length === 0 ? (
                <View className="py-10 items-center justify-center">
                  <Ionicons name="notifications-off-outline" size={28} color="#9CA3AF" />
                  <Text className="text-xs font-semibold text-gray-600 mt-2">
                    No pending applications right now
                  </Text>
                </View>
              ) : (
                adminNotifications.map((notif) => (
                  <Pressable
                    key={notif.id}
                    onPress={() => {
                      setShowNotificationsModal(false);
                      router.push("/(web)/system-admin/approvals");
                    }}
                    className="p-3.5 rounded-xl bg-orange-50/50 border border-orange-200/80 hover:border-[#EA5410] flex-row items-start gap-3 cursor-pointer"
                  >
                    <View className="w-8 h-8 rounded-lg bg-orange-100 items-center justify-center shrink-0 mt-0.5">
                      <Ionicons
                        name={notif.kind === "store" ? "storefront-outline" : "bicycle-outline"}
                        size={16}
                        color="#EA5410"
                      />
                    </View>
                    <View className="flex-1 min-w-0">
                      <Text className="text-xs font-bold text-gray-900">
                        {notif.title}
                      </Text>
                      <Text className="text-xs text-gray-600 mt-0.5 leading-4">
                        {notif.message}
                      </Text>
                      <Text className="text-[10px] text-[#EA5410] font-semibold mt-1.5">
                        Tap to review in Applications →
                      </Text>
                    </View>
                  </Pressable>
                ))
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
