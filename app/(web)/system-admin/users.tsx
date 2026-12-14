import React, { useState, useEffect } from "react";
import { View, Text, Pressable, ScrollView, TextInput, ActivityIndicator, Modal } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import {
  fetchAdminUsersWithStatus,
  fetchAdminAccount360,
  fetchAdminSuspensionReviewQueue,
  fetchPlatformMetricsWithStatus,
  setAdminUserAccountStatus,
  setAdminUserPlatformRole,
  adminResetCustomerCodStrikes,
  clearAdminFault,
  completeAdminSuspensionReview,
  decrementCustomerCodStrike,
  deleteAdminUser,
  recordAdminFault,
  subscribeToAdminStores,
  subscribeToAdminUsers,
  type Account360,
  type AdminUserItem,
  type SuspensionReviewQueueItem,
} from "../../../services/admin";
import { getUserAccountStatusTheme, getUserRoleTheme } from "../../../lib/status-tokens";
import { NotificationBanner, type BannerMessage } from "../../../components/ui/NotificationBanner";
import { AdminConfirmModal } from "../../../components/admin/AdminConfirmModal";
import { ActionSuccessModal } from "../../../components/ui/ActionSuccessModal";

type UserConfirmAction =
  | { type: "toggle_status"; user: AdminUserItem }
  | { type: "toggle_rider"; user: AdminUserItem; isRider: boolean }
  | { type: "reset_strikes"; user: AdminUserItem }
  | { type: "delete"; user: AdminUserItem };

type Account360FaultDomain =
  | "no_show_compensation"
  | "remittance"
  | "community"
  | "cod_account"
  | "rider_ops"
  | "merchant_ops";

const FAULT_DOMAIN_OPTIONS: Account360FaultDomain[] = [
  "no_show_compensation",
  "remittance",
  "community",
  "cod_account",
  "rider_ops",
  "merchant_ops",
];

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

export default function UsersPage() {
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("All");
  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [activeStoresCount, setActiveStoresCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<UserConfirmAction | null>(null);
  const [confirmLoading, setConfirmLoading] = useState(false);
  const [successPrompt, setSuccessPrompt] = useState<{ title: string; message: string } | null>(
    null
  );
  const [banner, setBanner] = useState<BannerMessage | null>(null);
  // Account 360 + suspension reviews
  const [suspensionReviews, setSuspensionReviews] = useState<SuspensionReviewQueueItem[]>([]);
  const [selected360User, setSelected360User] = useState<AdminUserItem | null>(null);
  const [account360, setAccount360] = useState<Account360 | null>(null);
  const [loading360, setLoading360] = useState(false);
  const [faultDomain, setFaultDomain] = useState<Account360FaultDomain>("rider_ops");
  const [faultSeverity, setFaultSeverity] = useState<"minor" | "major">("minor");
  const [faultSummary, setFaultSummary] = useState("");
  const [faultBusy, setFaultBusy] = useState(false);
  const [faultNotes, setFaultNotes] = useState<Record<string, string>>({});
  const [faultActions, setFaultActions] = useState<Record<string, string>>({});
  const [confirmReverseStrike, setConfirmReverseStrike] = useState(false);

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
    loadUsers();
    const unsubUsers = subscribeToAdminUsers(loadUsers);
    const unsubStores = subscribeToAdminStores(loadUsers);
    return () => {
      unsubUsers();
      unsubStores();
    };
  }, []);

  const openAccount360 = async (user: AdminUserItem) => {
    setSelected360User(user);
    setAccount360(null);
    setConfirmReverseStrike(false);
    setLoading360(true);
    try {
      const res = await fetchAdminAccount360(user.id);
      if (res.error || !res.data) {
        setBanner({
          type: "error",
          message: res.error || "Could not load Account 360.",
        });
        return;
      }
      setAccount360(res.data);
    } finally {
      setLoading360(false);
    }
  };

  const reloadAccount360 = async () => {
    if (!selected360User) return;
    const res = await fetchAdminAccount360(selected360User.id);
    if (!res.error && res.data) setAccount360(res.data);
    void loadUsers();
  };

  const handleRecordFault360 = async () => {
    if (!selected360User || faultBusy) return;
    if (faultSummary.trim().length < 10) {
      setBanner({
        type: "error",
        message: "A fault summary of at least 10 characters is required.",
      });
      return;
    }
    setFaultBusy(true);
    try {
      const res = await recordAdminFault({
        userId: selected360User.id,
        domain: faultDomain,
        severity: faultSeverity,
        linkedType: "account360_manual",
        linkedId: selected360User.id,
        summary: faultSummary.trim(),
      });
      if (!res.success) {
        setBanner({ type: "error", message: res.error || "Failed to record the fault." });
        return;
      }
      setFaultSummary("");
      setSuccessPrompt({
        title: "Fault Recorded",
        message: "The fault is on this account's ledger and the user was notified.",
      });
      await reloadAccount360();
    } finally {
      setFaultBusy(false);
    }
  };

  const handleCompleteReview360 = async (faultId: string) => {
    const action = (faultActions[faultId] || "warned") as
      | "warned"
      | "restricted"
      | "suspended"
      | "no_action";
    const note = (faultNotes[faultId] || "").trim();
    if (note.length < 10) {
      setBanner({
        type: "error",
        message: "A review note of at least 10 characters is required.",
      });
      return;
    }
    const res = await completeAdminSuspensionReview(faultId, action, note);
    if (!res.success) {
      setBanner({ type: "error", message: res.error || "Failed to complete the review." });
      return;
    }
    setSuccessPrompt({
      title: "Suspension Review Completed",
      message: `Outcome recorded: ${action}. Apply any restriction/suspension with the existing user tools.`,
    });
    await reloadAccount360();
  };

  const handleClearFault360 = async (faultId: string) => {
    const note = (faultNotes[faultId] || "").trim();
    if (note.length < 10) {
      setBanner({
        type: "error",
        message: "A clear note of at least 10 characters is required.",
      });
      return;
    }
    const res = await clearAdminFault(faultId, note);
    if (!res.success) {
      setBanner({ type: "error", message: res.error || "Failed to clear the fault." });
      return;
    }
    setSuccessPrompt({
      title: "Fault Cleared",
      message: "The fault was cleared on appeal; history is retained.",
    });
    await reloadAccount360();
  };

  const handleReverseStrike360 = async () => {
    if (!selected360User) return;
    if (!confirmReverseStrike) {
      setConfirmReverseStrike(true);
      return;
    }
    setConfirmReverseStrike(false);
    const res = await decrementCustomerCodStrike(selected360User.id);
    if (!res.success) {
      setBanner({ type: "error", message: res.error || "Failed to reverse the strike." });
      return;
    }
    setSuccessPrompt({
      title: "Strike Reversed",
      message: "One COD strike was reversed for this customer.",
    });
    await reloadAccount360();
  };

  const toggleStatus = async (id: string, currentStatus: "active" | "suspended") => {
    const nextStatus = currentStatus === "active" ? "suspended" : "active";

    setUsers((prev) =>
      prev.map((u) => (u.id === id ? { ...u, account_status: nextStatus } : u))
    );

    const res = await setAdminUserAccountStatus(id, nextStatus);
    if (!res.success) {
      setBanner({
        type: "error",
        message: `Failed to update status: ${res.error || "Unknown error"}`,
      });
      setUsers((prev) =>
        prev.map((u) => (u.id === id ? { ...u, account_status: currentStatus } : u))
      );
    } else {
      setSuccessPrompt({
        title: nextStatus === "suspended" ? "Account Suspended" : "Account Restored",
        message: `Account marked as ${nextStatus}.`,
      });
    }
  };

  const handleToggleRiderRole = async (userId: string, isRider: boolean) => {
    setProcessingId(userId);
    const nextGrant = !isRider;
    try {
      const res = await setAdminUserPlatformRole(userId, "rider", nextGrant);
      if (res.success) {
        setSuccessPrompt({
          title: nextGrant ? "Rider Role Assigned" : "Rider Role Revoked",
          message: nextGrant ? "User can now access Courier Dispatch." : "Rider dispatch role removed.",
        });
        await loadUsers();
      } else {
        setBanner({
          type: "error",
          message: `Failed to update role: ${res.error || "Unknown error"}`,
        });
      }
    } catch (err: any) {
      setBanner({
        type: "error",
        message: `Role update error: ${err?.message || "Unknown error"}`,
      });
    } finally {
      setProcessingId(null);
    }
  };

  const handleResetCodStrikes = async (userId: string) => {
    setProcessingId(userId);
    try {
      const res = await adminResetCustomerCodStrikes(userId);
      if (res.success) {
        setSuccessPrompt({
          title: "COD Strikes Reset",
          message: "Customer COD strikes have been reset to 0.",
        });
        await loadUsers();
      } else {
        setBanner({
          type: "error",
          message: `Failed to reset strikes: ${res.error || "Unknown error"}`,
        });
      }
    } catch (err: any) {
      setBanner({
        type: "error",
        message: `Reset error: ${err?.message || "Unknown error"}`,
      });
    } finally {
      setProcessingId(null);
    }
  };

  const handleConfirmDeleteUser = async (target: AdminUserItem) => {
    setProcessingId(target.id);
    try {
      const res = await deleteAdminUser(target.id);
      if (res.success) {
        setUsers((prev) => prev.filter((u) => u.id !== target.id));
        const storeNote =
          res.deletedStoresCount && res.deletedStoresCount > 0
            ? ` and ${res.deletedStoresCount} owned store(s)`
            : "";
        setSuccessPrompt({
          title: "User Deleted",
          message: `Deleted ${target.display_name} (${target.email})${storeNote} permanently.`,
        });
      } else {
        setBanner({
          type: "error",
          message: `Failed to delete user: ${res.error || "Unknown error"}`,
        });
      }
    } catch (err: any) {
      setBanner({
        type: "error",
        message: `Delete user error: ${err?.message || "Unknown error"}`,
      });
    } finally {
      setProcessingId(null);
    }
  };

  const runConfirmedUserAction = async () => {
    if (!confirmAction) return;
    setConfirmLoading(true);
    try {
      if (confirmAction.type === "toggle_status") {
        await toggleStatus(confirmAction.user.id, confirmAction.user.account_status);
      } else if (confirmAction.type === "toggle_rider") {
        await handleToggleRiderRole(confirmAction.user.id, confirmAction.isRider);
      } else if (confirmAction.type === "reset_strikes") {
        await handleResetCodStrikes(confirmAction.user.id);
      } else if (confirmAction.type === "delete") {
        await handleConfirmDeleteUser(confirmAction.user);
      }
      setConfirmAction(null);
    } finally {
      setConfirmLoading(false);
    }
  };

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

  return (
    <View className="flex-1 p-4 lg:p-6 w-full max-w-6xl self-center">
      {/* Header */}
      <View className="flex-row flex-wrap items-center justify-between gap-3 mb-5">
        <View>
          <Text className="text-xl lg:text-2xl font-bold text-gray-900 tracking-tight">Users</Text>
          <Text className="text-gray-500 text-xs mt-0.5">
            Manage customer, merchant, and rider accounts.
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
                    {item.display_name || "User"} · {item.domain} · {item.severity}
                  </Text>
                  <Text className="text-[11px] text-gray-500" numberOfLines={2}>
                    {item.ruling_summary}
                  </Text>
                </View>
                <Pressable
                  onPress={() => {
                    const target = users.find((u) => u.id === item.user_id);
                    if (target) void openAccount360(target);
                  }}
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
          <Text className="w-[320px] xl:w-[380px] shrink-0 font-bold text-[11px] text-gray-400 uppercase tracking-wider text-right">
            Actions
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
              const isRider = user.role === "Rider";
              const isCustomer = user.role === "Customer";
              const hasStrikes =
                (user.cod_strikes && user.cod_strikes > 0) || user.cod_eligible === false;
              const isProcessing = processingId === user.id;
              const isLast = index === filteredUsers.length - 1;

              return (
                <View
                  key={user.id}
                  className={`flex-col lg:flex-row px-5 py-3.5 items-start lg:items-center gap-3 lg:gap-4 hover:bg-gray-50/70 transition-colors ${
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

                  {/* Actions — Single horizontal row on desktop */}
                  <View className="w-full lg:w-[320px] xl:w-[380px] lg:shrink-0 flex-row flex-wrap xl:flex-nowrap items-center gap-1.5 lg:justify-end">
                    <Pressable
                      disabled={isProcessing}
                      onPress={() => void openAccount360(user)}
                      accessibilityLabel={`Open Account 360 for ${user.display_name}`}
                      className="h-8 px-2.5 rounded-lg border border-orange-200 bg-orange-50 hover:bg-orange-100 items-center justify-center flex-row gap-1 cursor-pointer"
                    >
                      <Ionicons name="scan-outline" size={11} color="#EA5410" />
                      <Text className="text-[11px] font-semibold text-[#EA5410]">
                        Account 360
                      </Text>
                    </Pressable>

                    {hasStrikes && (
                      <Pressable
                        disabled={isProcessing}
                        onPress={() => setConfirmAction({ type: "reset_strikes", user })}
                        className="h-8 px-2.5 rounded-lg border border-amber-200 bg-amber-50 hover:bg-amber-100 items-center justify-center flex-row gap-1 cursor-pointer"
                      >
                        <Ionicons name="refresh" size={11} color="#B45309" />
                        <Text className="text-[11px] font-semibold text-amber-900">
                          Reset Strikes
                        </Text>
                      </Pressable>
                    )}

                    {(isRider || isCustomer) && (
                      <Pressable
                        disabled={isProcessing}
                        onPress={() => setConfirmAction({ type: "toggle_rider", user, isRider })}
                        className={`h-8 px-2.5 rounded-lg border items-center justify-center flex-row gap-1.5 cursor-pointer ${
                          isRider
                            ? "bg-blue-50 border-blue-200 hover:bg-blue-100"
                            : "bg-gray-50 border-gray-200 hover:bg-gray-100"
                        }`}
                      >
                        <Ionicons
                          name={isRider ? "bicycle" : "bicycle-outline"}
                          size={12}
                          color={isRider ? "#1D4ED8" : "#4B5563"}
                        />
                        <Text
                          className={`text-[11px] font-semibold ${
                            isRider ? "text-blue-800" : "text-gray-700"
                          }`}
                        >
                          {isRider ? "Revoke Rider" : "Assign Rider"}
                        </Text>
                      </Pressable>
                    )}

                    {user.role === "Superadmin" ? (
                      <View className="h-8 px-2.5 rounded-lg bg-gray-50 border border-gray-200/80 flex-row items-center gap-1.5">
                        <Ionicons name="lock-closed-outline" size={11} color="#9CA3AF" />
                        <Text className="text-[11px] font-medium text-gray-400">Protected</Text>
                      </View>
                    ) : (
                      <>
                        <Pressable
                          disabled={isProcessing}
                          onPress={() => setConfirmAction({ type: "toggle_status", user })}
                          className={`h-8 px-3 rounded-lg border transition-colors items-center justify-center cursor-pointer ${
                            user.account_status === "active"
                              ? "bg-amber-50 border-amber-200 hover:bg-amber-100"
                              : "bg-emerald-50 border-emerald-200 hover:bg-emerald-100"
                          }`}
                        >
                          <Text
                            className={`font-semibold text-[11px] ${
                              user.account_status === "active" ? "text-amber-800" : "text-emerald-700"
                            }`}
                          >
                            {user.account_status === "active" ? "Suspend" : "Restore"}
                          </Text>
                        </Pressable>

                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Delete ${user.display_name}`}
                          disabled={isProcessing}
                          onPress={() => setConfirmAction({ type: "delete", user })}
                          className="w-8 h-8 rounded-lg border border-red-200/80 bg-white hover:bg-red-50 hover:border-red-300 items-center justify-center cursor-pointer transition-colors"
                        >
                          <Ionicons name="trash-outline" size={14} color="#DC2626" />
                        </Pressable>
                      </>
                    )}
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </View>

      {/* Account 360 Modal */}
      <Modal
        visible={selected360User !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setSelected360User(null)}
      >
        <View className="flex-1 justify-end bg-black/55">
          <View className="w-full max-w-3xl self-center bg-white rounded-t-3xl px-5 pt-5 max-h-[92%]">
            <View className="flex-row justify-between items-start pb-3 border-b border-gray-100">
              <View className="flex-1 min-w-0 mr-2">
                <Text className="text-sm font-black text-gray-900">
                  Account 360 — {selected360User?.display_name}
                </Text>
                <Text className="text-[11px] text-gray-500 mt-0.5">
                  {selected360User?.email} · COD standing, fault ledger, and open Support cases in one view.
                </Text>
              </View>
              <Pressable
                onPress={() => setSelected360User(null)}
                accessibilityLabel="Close Account 360"
                className="w-8 h-8 rounded-full bg-gray-100 items-center justify-center cursor-pointer"
              >
                <Ionicons name="close" size={18} color="#4B5563" />
              </Pressable>
            </View>

            {loading360 || !account360 ? (
              <View className="py-14 items-center justify-center">
                <ActivityIndicator size="small" color="#EA5410" />
                <Text className="text-[11px] font-semibold text-gray-500 mt-2">Loading account...</Text>
              </View>
            ) : (
              <ScrollView className="mt-4" showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
                <View className="gap-3 pb-6">
                  <View className="bg-gray-50 border border-gray-200 rounded-2xl p-4 gap-1">
                    <Text className="text-[10px] font-bold uppercase tracking-wider text-gray-400">Profile &amp; COD standing</Text>
                    <Text className="text-xs text-gray-700">
                      Status: {account360.profile?.account_status || "—"} · Phone: {account360.profile?.contact_phone || "—"}
                    </Text>
                    <Text className="text-xs text-gray-700">
                      COD strikes: {account360.profile?.cod_strikes ?? 0} · Eligible:{" "}
                      {account360.profile?.cod_eligible ? "yes" : "no"}
                      {account360.profile?.cod_suspended_until
                        ? ` · Paused until ${new Date(account360.profile.cod_suspended_until).toLocaleDateString()}`
                        : ""}
                    </Text>
                    <Text className="text-xs text-gray-500">
                      Platform roles: {account360.platform_roles.length > 0 ? account360.platform_roles.join(", ") : "customer"}
                    </Text>
                    {account360.store_memberships.length > 0 ? (
                      <Text className="text-xs text-gray-500">
                        Stores: {account360.store_memberships.map((m) => `${m.store_name || m.store_id} (${m.role})`).join(" · ")}
                      </Text>
                    ) : null}
                    <Text className="text-xs text-gray-500">
                      Faults: {account360.fault_counts.minor_90d} minor (90d) · {account360.fault_counts.major_total} major ·{" "}
                      {account360.fault_counts.pending_review} review pending
                    </Text>
                    <Text className="text-xs text-gray-500">
                      Report pattern: {account360.reporter_pattern.unfounded_90d} unfounded (90d) ·{" "}
                      {account360.reporter_pattern.proven_false_90d} proven-false (90d) · {account360.reporter_pattern.resolved_total} resolved reports
                    </Text>
                    {(account360.profile?.cod_strikes ?? 0) > 0 ? (
                      <Pressable
                        onPress={() => void handleReverseStrike360()}
                        className={`self-start mt-1 px-3 py-2 rounded-lg cursor-pointer ${
                          confirmReverseStrike ? "bg-rose-600" : "bg-white border border-amber-300"
                        }`}
                      >
                        <Text className={`text-[11px] font-bold ${confirmReverseStrike ? "text-white" : "text-amber-800"}`}>
                          {confirmReverseStrike ? "Tap again to reverse 1 strike" : "Reverse one COD strike"}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>

                  {account360.open_cases.length > 0 ? (
                    <View className="bg-gray-50 border border-gray-200 rounded-2xl p-4 gap-2">
                      <Text className="text-[10px] font-bold uppercase tracking-wider text-gray-400">Open Support cases</Text>
                      {account360.open_cases.map((item, idx) => (
                        <Text key={idx} className="text-[11px] text-gray-600">
                          {String(item.case_type ?? "case")} · {String(item.status ?? "")} ·{" "}
                          {item.created_at ? new Date(String(item.created_at)).toLocaleDateString() : ""}
                        </Text>
                      ))}
                    </View>
                  ) : null}

                  <View className="bg-gray-50 border border-gray-200 rounded-2xl p-4 gap-3">
                    <Text className="text-[10px] font-bold uppercase tracking-wider text-gray-400">Fault ledger</Text>
                    {account360.faults.length === 0 ? (
                      <Text className="text-[11px] text-gray-400">No faults recorded for this account.</Text>
                    ) : (
                      account360.faults.map((fault) => (
                        <View key={fault.id} className="bg-white border border-gray-100 rounded-xl p-3 gap-1.5">
                          <Text className="text-[11px] font-bold text-gray-800">
                            {fault.domain} · {fault.severity}
                            {fault.cleared_at ? " · cleared" : ""}
                            {fault.review_status === "pending_review" ? " · REVIEW PENDING" : ""}
                          </Text>
                          <Text className="text-[11px] text-gray-600 leading-relaxed">{fault.ruling_summary}</Text>
                          <Text className="text-[10px] text-gray-400">
                            {new Date(fault.created_at).toLocaleString()}
                            {fault.review_action ? ` · outcome: ${fault.review_action}` : ""}
                          </Text>
                          {!fault.cleared_at ? (
                            <View className="gap-1.5 mt-1">
                              {fault.review_status === "pending_review" ? (
                                <View className="flex-row flex-wrap gap-1.5">
                                  {(["warned", "restricted", "suspended", "no_action"] as const).map((action) => {
                                    const selected = (faultActions[fault.id] || "warned") === action;
                                    return (
                                      <Pressable
                                        key={action}
                                        onPress={() => setFaultActions((prev) => ({ ...prev, [fault.id]: action }))}
                                        className={`px-2.5 py-1.5 rounded-lg border cursor-pointer ${
                                          selected
                                            ? "bg-[#EA5410] border-[#EA5410]"
                                            : "bg-white border-gray-200 hover:bg-gray-50"
                                        }`}
                                      >
                                        <Text className={`text-[11px] font-bold ${selected ? "text-white" : "text-gray-700"}`}>
                                          {action === "no_action" ? "No action" : action}
                                        </Text>
                                      </Pressable>
                                    );
                                  })}
                                </View>
                              ) : null}
                              <TextInput
                                value={faultNotes[fault.id] || ""}
                                onChangeText={(value) =>
                                  setFaultNotes((prev) => ({ ...prev, [fault.id]: value }))
                                }
                                placeholder="Note (required, at least 10 characters)..."
                                placeholderTextColor="#9CA3AF"
                                className="w-full bg-gray-50 border border-gray-200 rounded-xl p-2.5 text-xs text-gray-800 outline-none"
                              />
                              <View className="flex-row flex-wrap gap-2">
                                {fault.review_status === "pending_review" ? (
                                  <Pressable
                                    onPress={() => void handleCompleteReview360(fault.id)}
                                    className="px-3 py-2 bg-[#EA5410] hover:bg-[#D04508] rounded-lg cursor-pointer"
                                  >
                                    <Text className="text-[11px] font-bold text-white">Complete review</Text>
                                  </Pressable>
                                ) : null}
                                <Pressable
                                  onPress={() => void handleClearFault360(fault.id)}
                                  className="px-3 py-2 bg-white border border-gray-300 hover:bg-gray-50 rounded-lg cursor-pointer"
                                >
                                  <Text className="text-[11px] font-bold text-gray-700">Clear fault</Text>
                                </Pressable>
                              </View>
                            </View>
                          ) : null}
                        </View>
                      ))
                    )}
                  </View>

                  <View className="bg-gray-50 border border-gray-200 rounded-2xl p-4 gap-2.5">
                    <Text className="text-[10px] font-bold uppercase tracking-wider text-gray-400">Record a fault</Text>
                    <View className="flex-row flex-wrap gap-1.5">
                      {FAULT_DOMAIN_OPTIONS.map((domain) => {
                        const selected = faultDomain === domain;
                        return (
                          <Pressable
                            key={domain}
                            onPress={() => setFaultDomain(domain)}
                            className={`px-2.5 py-1.5 rounded-lg border cursor-pointer ${
                              selected ? "bg-[#EA5410] border-[#EA5410]" : "bg-white border-gray-200 hover:bg-gray-50"
                            }`}
                          >
                            <Text className={`text-[11px] font-bold ${selected ? "text-white" : "text-gray-700"}`}>
                              {domain}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                    <View className="flex-row gap-1.5">
                      {(["minor", "major"] as const).map((severity) => {
                        const selected = faultSeverity === severity;
                        return (
                          <Pressable
                            key={severity}
                            onPress={() => setFaultSeverity(severity)}
                            className={`px-2.5 py-1.5 rounded-lg border cursor-pointer ${
                              selected ? "bg-[#EA5410] border-[#EA5410]" : "bg-white border-gray-200 hover:bg-gray-50"
                            }`}
                          >
                            <Text className={`text-[11px] font-bold ${selected ? "text-white" : "text-gray-700"}`}>
                              {severity}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                    <TextInput
                      value={faultSummary}
                      onChangeText={setFaultSummary}
                      placeholder="Fault summary / ruling basis (at least 10 characters)..."
                      placeholderTextColor="#9CA3AF"
                      multiline
                      numberOfLines={3}
                      className="w-full bg-white border border-gray-200 rounded-xl p-3 text-xs text-gray-800 min-h-[72px] outline-none"
                      textAlignVertical="top"
                    />
                    <Pressable
                      disabled={faultBusy}
                      onPress={() => void handleRecordFault360()}
                      className={`self-start px-3.5 py-2 rounded-lg ${
                        faultBusy ? "bg-gray-300" : "bg-[#EA5410] hover:bg-[#D04508] cursor-pointer"
                      }`}
                    >
                      <Text className="text-[11px] font-bold text-white">
                        {faultBusy ? "Recording..." : "Record fault"}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>

      <AdminConfirmModal
        visible={Boolean(confirmAction)}
        title={
          confirmAction?.type === "delete"
            ? "Delete User"
            : confirmAction?.type === "reset_strikes"
              ? "Reset COD Strikes"
              : confirmAction?.type === "toggle_rider"
                ? confirmAction.isRider
                  ? "Revoke Rider Role"
                  : "Assign Rider Role"
                : confirmAction?.user.account_status === "active"
                  ? "Suspend Account"
                  : "Restore Account"
        }
        message={
          confirmAction?.type === "delete"
            ? `Permanently delete ${confirmAction.user.display_name} (${confirmAction.user.email})? This cannot be undone.`
            : confirmAction?.type === "reset_strikes"
              ? `Reset COD strikes to 0 for ${confirmAction.user.display_name}?`
              : confirmAction?.type === "toggle_rider"
                ? confirmAction.isRider
                  ? `Remove delivery rider access from ${confirmAction.user.display_name}?`
                  : `Grant delivery rider access to ${confirmAction.user.display_name}?`
                : confirmAction?.user.account_status === "active"
                  ? `Suspend ${confirmAction.user.display_name}'s account?`
                  : `Restore ${confirmAction?.user.display_name}'s account?`
        }
        confirmLabel={
          confirmAction?.type === "delete"
            ? "Delete User"
            : confirmAction?.type === "reset_strikes"
              ? "Reset"
              : confirmAction?.type === "toggle_rider"
                ? confirmAction.isRider
                  ? "Revoke"
                  : "Assign"
                : confirmAction?.user.account_status === "active"
                  ? "Suspend"
                  : "Restore"
        }
        tone={confirmAction?.type === "delete" ? "danger" : "primary"}
        icon={
          confirmAction?.type === "delete"
            ? "trash-outline"
            : confirmAction?.type === "reset_strikes"
              ? "refresh-outline"
              : confirmAction?.type === "toggle_rider"
                ? "bicycle-outline"
                : "person-outline"
        }
        loading={confirmLoading}
        onCancel={() => {
          if (!confirmLoading) setConfirmAction(null);
        }}
        onConfirm={runConfirmedUserAction}
      />

      <ActionSuccessModal
        visible={Boolean(successPrompt)}
        title={successPrompt?.title || "Action Completed"}
        message={successPrompt?.message}
        buttonLabel={null}
        autoCloseMs={3000}
        centered
        onClose={() => setSuccessPrompt(null)}
      />
    </View>
  );
}
