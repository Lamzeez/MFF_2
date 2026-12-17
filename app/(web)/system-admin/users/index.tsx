import React, { useEffect, useState } from "react";
import { View, Text, Pressable, TextInput, ActivityIndicator } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import {
  fetchAdminUsersWithStatus,
  fetchAdminSuspensionReviewQueue,
  fetchPlatformMetricsWithStatus,
  subscribeToAdminStores,
  subscribeToAdminUsers,
  type AdminUserItem,
  type SuspensionReviewQueueItem,
} from "../../../../services/admin";
import { getUserAccountStatusTheme, getUserRoleTheme } from "../../../../lib/status-tokens";
import { NotificationBanner, type BannerMessage } from "../../../../components/ui/NotificationBanner";

const USER_ROLE_FILTERS = [
  { value: "All", label: "All" },
  { value: "Customer", label: "Customer" },
  { value: "Store Admin", label: "Merchant" },
  { value: "Rider", label: "Rider" },
  { value: "Superadmin", label: "Admin" },
] as const;

function displayRoleLabel(role: string, fallback: string): string {
  if (role === "Store Admin") return "Merchant";
  if (role === "Superadmin") return "Admin";
  return fallback;
}

const FAULT_DOMAIN_LABELS: Record<string, string> = {
  no_show_compensation: "No-Show Compensation",
  remittance: "Remittance",
  community: "Community",
  cod_account: "COD Account",
  rider_ops: "Rider Operations",
  merchant_ops: "Merchant Operations",
};

function formatFaultLabel(domain: string, severity: string): string {
  const domainLabel = FAULT_DOMAIN_LABELS[domain] || domain.replace(/_/g, " ");
  const severityLabel =
    severity === "minor" ? "Minor" : severity === "major" ? "Major" : severity;
  return `${domainLabel} · ${severityLabel}`;
}

export default function UsersPage() {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("All");
  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [activeStoresCount, setActiveStoresCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<BannerMessage | null>(null);
  const [suspensionReviews, setSuspensionReviews] = useState<SuspensionReviewQueueItem[]>([]);

  const loadUsers = async () => {
    setLoading(true);
    const [usersRes, metricsRes, suspensionRes] = await Promise.all([
      fetchAdminUsersWithStatus(),
      fetchPlatformMetricsWithStatus(),
      fetchAdminSuspensionReviewQueue(),
    ]);
    setUsers(usersRes.data);
    setSuspensionReviews(suspensionRes.data || []);
    setActiveStoresCount(metricsRes.data?.total_stores ?? null);
    if (usersRes.error || metricsRes.error) {
      setBanner({
        type: "error",
        message: `Could not load users: ${usersRes.error || metricsRes.error}`,
      });
    }
    setLoading(false);
  };

  useEffect(() => {
    void loadUsers();
    const unsubUsers = subscribeToAdminUsers(loadUsers);
    const unsubStores = subscribeToAdminStores(loadUsers);
    return () => {
      unsubUsers();
      unsubStores();
    };
  }, []);

  const filteredUsers = users.filter((user) => {
    const matchesSearch =
      user.display_name.toLowerCase().includes(search.toLowerCase()) ||
      user.email.toLowerCase().includes(search.toLowerCase()) ||
      user.phone_number.includes(search);
    if (roleFilter === "All") return matchesSearch;
    return matchesSearch && user.role === roleFilter;
  });

  const totalRiders = users.filter(
    (u) => u.role === "Rider" && u.account_status === "active"
  ).length;

  const openUserDetail = (userId: string) => {
    router.push(`/(web)/system-admin/users/${userId}`);
  };

  return (
    <View className="flex-1 p-4 lg:p-6 w-full max-w-6xl self-center">
      {/* Header */}
      <View className="flex-row flex-wrap items-center justify-between gap-3 mb-5">
        <View>
          <Text className="text-xl lg:text-2xl font-bold text-gray-900 tracking-tight">Users</Text>
          <Text className="text-gray-500 text-xs mt-0.5">
            Select any user to view account details, creation date, and management actions.
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh users list"
          disabled={loading}
          onPress={loadUsers}
          className="h-8 px-3 rounded-lg bg-white border border-gray-200 hover:bg-gray-50 flex-row items-center gap-1.5 shadow-2xs cursor-pointer"
        >
          <Ionicons
            name="refresh"
            size={13}
            color={loading ? "#9CA3AF" : "#4B5563"}
          />
          <Text className="text-[11px] font-semibold text-gray-700">
            {loading ? "Refreshing..." : "Refresh"}
          </Text>
        </Pressable>
      </View>

      {/* Notification Banner */}
      <NotificationBanner banner={banner} onDismiss={() => setBanner(null)} />

      {/* Summary Cards */}
      <View className="flex-row flex-wrap gap-3.5 mb-5">
        <View className="w-full sm:w-auto sm:flex-1 sm:min-w-[175px] bg-white p-4 rounded-2xl border border-gray-200/80 shadow-2xs flex-row items-start justify-between">
          <View>
            <Text className="text-[11px] font-bold text-gray-400 uppercase tracking-wider mb-1">
              Total Users
            </Text>
            <Text className="text-xl lg:text-2xl font-bold text-gray-900 tabular-nums">
              {users.length}
            </Text>
            <Text className="text-[11px] text-gray-500 mt-1">Registered accounts</Text>
          </View>
          <View className="w-8 h-8 rounded-xl bg-gray-100 items-center justify-center">
            <Ionicons name="people-outline" size={16} color="#4B5563" />
          </View>
        </View>

        <View className="w-full sm:w-auto sm:flex-1 sm:min-w-[175px] bg-white p-4 rounded-2xl border border-gray-200/80 shadow-2xs flex-row items-start justify-between">
          <View>
            <Text className="text-[11px] font-bold text-gray-400 uppercase tracking-wider mb-1">
              Active Stores
            </Text>
            <Text className="text-xl lg:text-2xl font-bold text-[#EA5410] tabular-nums">
              {activeStoresCount ?? "—"}
            </Text>
            <Text className="text-[11px] text-gray-500 mt-1">Approved stores</Text>
          </View>
          <View className="w-8 h-8 rounded-xl bg-orange-50 items-center justify-center">
            <Ionicons name="storefront-outline" size={16} color="#EA5410" />
          </View>
        </View>

        <View className="w-full sm:w-auto sm:flex-1 sm:min-w-[175px] bg-white p-4 rounded-2xl border border-gray-200/80 shadow-2xs flex-row items-start justify-between">
          <View>
            <Text className="text-[11px] font-bold text-gray-400 uppercase tracking-wider mb-1">
              Active Riders
            </Text>
            <Text className="text-xl lg:text-2xl font-bold text-blue-600 tabular-nums">
              {totalRiders}
            </Text>
            <Text className="text-[11px] text-gray-500 mt-1">Approved delivery riders</Text>
          </View>
          <View className="w-8 h-8 rounded-xl bg-blue-50 items-center justify-center">
            <Ionicons name="bicycle-outline" size={16} color="#2563EB" />
          </View>
        </View>
      </View>

      {/* Suspension Reviews Queue */}
      {suspensionReviews.length > 0 ? (
        <View className="bg-rose-50 border border-rose-200 rounded-2xl p-4 mb-5">
          <View className="flex-row items-center gap-2 mb-2">
            <Ionicons name="shield-checkmark-outline" size={16} color="#DC2626" />
            <Text className="text-sm font-bold text-rose-900">
              Suspension reviews pending ({suspensionReviews.length})
            </Text>
          </View>
          <Text className="text-[11px] text-rose-700 mb-3">
            Major faults and repeated minor faults open a review here. Nothing auto-suspends — open the account to rule.
          </Text>
          <View className="gap-2">
            {suspensionReviews.map((item) => (
              <View
                key={item.id}
                className="bg-white border border-rose-100 rounded-xl px-3.5 py-2.5 flex-row items-center justify-between gap-3 flex-wrap"
              >
                <View className="flex-1 min-w-[220px]">
                  <Text className="text-xs font-bold text-gray-900">
                    {item.display_name || "User"} · {formatFaultLabel(item.domain, item.severity)}
                  </Text>
                  <Text className="text-[11px] text-gray-500" numberOfLines={2}>
                    {item.ruling_summary}
                  </Text>
                </View>
                <Pressable
                  onPress={() => openUserDetail(item.user_id)}
                  className="px-3 py-2 bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer"
                >
                  <Text className="text-[11px] font-bold text-white">Review account</Text>
                </Pressable>
              </View>
            ))}
          </View>
        </View>
      ) : null}

      {/* Search and Filters */}
      <View className="flex-col lg:flex-row justify-between items-start lg:items-center gap-3 mb-4">
        <View className="flex-row items-center gap-3 w-full lg:w-auto">
          <View className="flex-1 lg:flex-none lg:w-80 h-9 bg-white border border-gray-200/90 rounded-xl px-3 shadow-2xs flex-row items-center gap-2">
            <Ionicons name="search" size={14} color="#9CA3AF" />
            <TextInput
              placeholder="Search name, email, or phone..."
              value={search}
              onChangeText={setSearch}
              className="flex-1 text-xs text-gray-900 outline-none"
              placeholderTextColor="#9ca3af"
            />
            {search ? (
              <Pressable onPress={() => setSearch("")}>
                <Ionicons name="close-circle" size={14} color="#9CA3AF" />
              </Pressable>
            ) : null}
          </View>
          {!loading && (
            <Text className="text-[11px] font-medium text-gray-400 hidden sm:flex tabular-nums">
              Showing {filteredUsers.length} of {users.length}
            </Text>
          )}
        </View>

        <View className="flex-row flex-wrap items-center gap-1 bg-gray-100 p-1 rounded-xl min-h-[36px] self-start lg:self-auto">
          {USER_ROLE_FILTERS.map((role) => (
            <Pressable
              key={role.value}
              onPress={() => setRoleFilter(role.value)}
              className={`h-7 px-3 rounded-lg items-center justify-center transition-colors cursor-pointer ${
                roleFilter === role.value ? "bg-white shadow-2xs" : "bg-transparent"
              }`}
            >
              <Text
                className={`text-[11px] font-semibold ${
                  roleFilter === role.value ? "text-[#EA5410]" : "text-gray-500"
                }`}
              >
                {role.label}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      {/* Users Table */}
      <View className="bg-white rounded-2xl shadow-2xs border border-gray-200/80 overflow-hidden mb-6">
        {/* Table Header */}
        <View className="hidden lg:flex flex-row items-center bg-gray-50/90 px-5 py-3 border-b border-gray-200 gap-4">
          <Text className="flex-1 min-w-[200px] font-bold text-[11px] text-gray-400 uppercase tracking-wider">
            User
          </Text>
          <Text className="w-[100px] shrink-0 font-bold text-[11px] text-gray-400 uppercase tracking-wider">
            Role
          </Text>
          <Text className="w-[122px] shrink-0 font-bold text-[11px] text-gray-400 uppercase tracking-wider">
            Phone
          </Text>
          <Text className="w-[96px] shrink-0 font-bold text-[11px] text-gray-400 uppercase tracking-wider">
            Status
          </Text>
          <Text className="w-[92px] shrink-0 font-bold text-[11px] text-gray-400 uppercase tracking-wider text-right">
            Details
          </Text>
        </View>

        {loading ? (
          <View className="py-14 items-center justify-center">
            <ActivityIndicator size="small" color="#EA5410" />
            <Text className="text-[11px] text-gray-400 mt-2">Loading users...</Text>
          </View>
        ) : filteredUsers.length === 0 ? (
          <View className="py-12 items-center justify-center">
            <Ionicons name="people-outline" size={28} color="#CBD5E1" />
            <Text className="text-gray-700 font-bold text-xs mt-2.5">No users found</Text>
            <Text className="text-gray-400 text-[11px] mt-0.5">
              Try adjusting your search or role filter.
            </Text>
          </View>
        ) : (
          <View>
            {filteredUsers.map((user, index) => {
              const hasStrikes =
                (user.cod_strikes && user.cod_strikes > 0) || user.cod_eligible === false;
              const isLast = index === filteredUsers.length - 1;

              return (
                <Pressable
                  key={user.id}
                  accessibilityRole="button"
                  accessibilityLabel={`View user ${user.display_name}`}
                  onPress={() => openUserDetail(user.id)}
                  className={`flex-col lg:flex-row px-5 py-3.5 items-start lg:items-center gap-3 lg:gap-4 hover:bg-gray-50/70 active:bg-gray-100/70 transition-colors cursor-pointer ${
                    isLast ? "" : "border-b border-gray-100"
                  }`}
                >
                  {/* User Info */}
                  <View className="w-full lg:w-auto lg:flex-1 lg:min-w-[200px] min-w-0 flex-row items-center gap-3">
                    <View className="w-9 h-9 shrink-0 rounded-xl bg-gray-100 items-center justify-center border border-gray-200/60">
                      <Ionicons
                        name={
                          user.role === "Superadmin"
                            ? "shield-checkmark"
                            : user.role === "Store Admin"
                            ? "storefront"
                            : user.role === "Rider"
                            ? "bicycle"
                            : "person"
                        }
                        size={15}
                        color={
                          user.role === "Superadmin"
                            ? "#EA5410"
                            : user.role === "Store Admin"
                            ? "#D97706"
                            : user.role === "Rider"
                            ? "#2563EB"
                            : "#4B5563"
                        }
                      />
                    </View>
                    <View className="flex-1 min-w-0">
                      <View className="flex-row items-center gap-1.5 flex-wrap">
                        <Text className="font-bold text-gray-900 text-xs" numberOfLines={1}>
                          {user.display_name}
                        </Text>
                        {hasStrikes && (
                          <View className="bg-rose-100 px-1.5 py-0.5 rounded">
                            <Text className="text-[9px] font-bold text-rose-800 uppercase">
                              {user.cod_strikes || 0} Strike
                              {user.cod_strikes && user.cod_strikes > 1 ? "s" : ""}
                            </Text>
                          </View>
                        )}
                      </View>
                      <Text className="text-[11px] text-gray-500 font-mono" numberOfLines={1}>
                        {user.email}
                      </Text>
                    </View>
                  </View>

                  {/* Role Pill */}
                  <View className="lg:w-[100px] lg:shrink-0">
                    {(() => {
                      const roleTheme = getUserRoleTheme(user.role);
                      return (
                        <View className={`self-start px-2 py-0.5 rounded ${roleTheme.badgeBg}`}>
                          <Text className={`text-[9px] font-bold uppercase tracking-wider ${roleTheme.badgeText}`}>
                            {displayRoleLabel(user.role, roleTheme.label)}
                          </Text>
                        </View>
                      );
                    })()}
                  </View>

                  {/* Contact */}
                  <View className="lg:w-[122px] lg:shrink-0">
                    {user.phone_number ? (
                      <Text className="text-gray-700 text-xs font-medium tabular-nums" numberOfLines={1}>
                        {user.phone_number}
                      </Text>
                    ) : (
                      <Text className="text-gray-400 text-[11px] italic">Not provided</Text>
                    )}
                  </View>

                  {/* Status Indicator */}
                  <View className="lg:w-[96px] lg:shrink-0">
                    {(() => {
                      const accountTheme = getUserAccountStatusTheme(user.account_status);
                      return (
                        <View className="flex-row items-center gap-1.5">
                          <View className={`w-1.5 h-1.5 rounded-full ${accountTheme.dotColor}`} />
                          <Text className={`font-semibold text-[11px] ${accountTheme.badgeText}`}>
                            {accountTheme.label}
                          </Text>
                        </View>
                      );
                    })()}
                  </View>

                  {/* View Indicator */}
                  <View className="w-full lg:w-[92px] lg:shrink-0 flex-row items-center justify-end gap-1">
                    <Text className="text-[11px] font-semibold text-[#EA5410]">View</Text>
                    <Ionicons name="chevron-forward" size={14} color="#EA5410" />
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}
      </View>
    </View>
  );
}
