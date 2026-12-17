import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import {
  adminResetCustomerCodStrikes,
  clearAdminFault,
  completeAdminSuspensionReview,
  decrementCustomerCodStrike,
  deleteAdminUser,
  fetchAdminAccount360,
  fetchAdminUsersWithStatus,
  recordAdminFault,
  setAdminUserAccountStatus,
  setAdminUserPlatformRole,
  subscribeToAdminUsers,
  type Account360,
  type AdminUserItem,
} from "../../../../services/admin";
import { getUserAccountStatusTheme, getUserRoleTheme } from "../../../../lib/status-tokens";
import { type BannerMessage } from "../../../../components/ui/NotificationBanner";
import { AdminConfirmModal } from "../../../../components/admin/AdminConfirmModal";
import { ActionSuccessModal } from "../../../../components/ui/ActionSuccessModal";
import {
  ReviewMetaColumn,
  ReviewMetaContainer,
  ReviewPage,
} from "../../../../components/admin/ApplicationReviewShell";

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

const FAULT_DOMAIN_LABELS: Record<string, string> = {
  no_show_compensation: "No-Show Compensation",
  remittance: "Remittance",
  community: "Community",
  cod_account: "COD Account",
  rider_ops: "Rider Operations",
  merchant_ops: "Merchant Operations",
};

function formatFaultDomain(domain: string): string {
  return FAULT_DOMAIN_LABELS[domain] || domain.replace(/_/g, " ");
}

function formatFaultSeverity(severity: string): string {
  if (severity === "minor") return "Minor";
  if (severity === "major") return "Major";
  return severity;
}

function displayRoleLabel(role: string, fallback: string): string {
  if (role === "Store Admin") return "Merchant";
  if (role === "Superadmin") return "Admin";
  return fallback;
}

function formatCreatedAt(iso?: string | null): string {
  if (!iso) return "—";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "—";
  return parsed.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function UserDetailPage() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const userId = Array.isArray(id) ? id[0] : id;

  const [user, setUser] = useState<AdminUserItem | null>(null);
  const [account360, setAccount360] = useState<Account360 | null>(null);
  const [loading, setLoading] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [confirmAction, setConfirmAction] = useState<UserConfirmAction | null>(null);
  const [confirmLoading, setConfirmLoading] = useState(false);
  const [successPrompt, setSuccessPrompt] = useState<{
    title: string;
    message: string;
    navigateBack?: boolean;
  } | null>(null);
  const [banner, setBanner] = useState<BannerMessage | null>(null);

  const [faultDomain, setFaultDomain] = useState<Account360FaultDomain>("rider_ops");
  const [faultSeverity, setFaultSeverity] = useState<"minor" | "major">("minor");
  const [faultSummary, setFaultSummary] = useState("");
  const [faultBusy, setFaultBusy] = useState(false);
  const [faultNotes, setFaultNotes] = useState<Record<string, string>>({});
  const [faultActions, setFaultActions] = useState<Record<string, string>>({});
  const [confirmReverseStrike, setConfirmReverseStrike] = useState(false);

  const loadUserDetail = useCallback(async () => {
    if (!userId) return;
    setLoading(true);
    try {
      const [usersRes, accountRes] = await Promise.all([
        fetchAdminUsersWithStatus(),
        fetchAdminAccount360(userId),
      ]);
      const matched = usersRes.data.find((u) => u.id === userId) || null;
      setUser(matched);
      if (accountRes.error) {
        setBanner({ type: "error", message: accountRes.error });
      } else {
        setAccount360(accountRes.data);
      }
      if (!matched && !usersRes.error) {
        setBanner({ type: "error", message: "User account could not be found." });
      } else if (usersRes.error) {
        setBanner({ type: "error", message: `Could not load user: ${usersRes.error}` });
      }
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    void loadUserDetail();
    const unsubUsers = subscribeToAdminUsers(() => {
      void loadUserDetail();
    });
    return () => {
      unsubUsers();
    };
  }, [loadUserDetail]);

  const handleBack = () => {
    router.replace("/(web)/system-admin/users");
  };

  const handleRecordFault360 = async () => {
    if (!user || faultBusy) return;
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
        userId: user.id,
        domain: faultDomain,
        severity: faultSeverity,
        linkedType: "account360_manual",
        linkedId: user.id,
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
      await loadUserDetail();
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
      message: `Outcome recorded: ${action}. Apply any restriction/suspension with the user actions above.`,
    });
    await loadUserDetail();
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
    await loadUserDetail();
  };

  const handleReverseStrike360 = async () => {
    if (!user) return;
    if (!confirmReverseStrike) {
      setConfirmReverseStrike(true);
      return;
    }
    setConfirmReverseStrike(false);
    const res = await decrementCustomerCodStrike(user.id);
    if (!res.success) {
      setBanner({ type: "error", message: res.error || "Failed to reverse the strike." });
      return;
    }
    setSuccessPrompt({
      title: "Strike Reversed",
      message: "One COD strike was reversed for this customer.",
    });
    await loadUserDetail();
  };

  const toggleStatus = async (target: AdminUserItem) => {
    const nextStatus = target.account_status === "active" ? "suspended" : "active";
    setProcessing(true);
    try {
      const res = await setAdminUserAccountStatus(target.id, nextStatus);
      if (!res.success) {
        setBanner({
          type: "error",
          message: `Failed to update status: ${res.error || "Unknown error"}`,
        });
      } else {
        setUser((prev) => (prev ? { ...prev, account_status: nextStatus } : prev));
        setSuccessPrompt({
          title: nextStatus === "suspended" ? "Account Suspended" : "Account Restored",
          message: `Account marked as ${nextStatus}.`,
        });
        await loadUserDetail();
      }
    } finally {
      setProcessing(false);
    }
  };

  const handleToggleRiderRole = async (targetId: string, isRider: boolean) => {
    setProcessing(true);
    const nextGrant = !isRider;
    try {
      const res = await setAdminUserPlatformRole(targetId, "rider", nextGrant);
      if (res.success) {
        setSuccessPrompt({
          title: nextGrant ? "Rider Role Assigned" : "Rider Role Revoked",
          message: nextGrant
            ? "User can now access Courier Dispatch."
            : "Rider dispatch role removed.",
        });
        await loadUserDetail();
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
      setProcessing(false);
    }
  };

  const handleResetCodStrikes = async (targetId: string) => {
    setProcessing(true);
    try {
      const res = await adminResetCustomerCodStrikes(targetId);
      if (res.success) {
        setSuccessPrompt({
          title: "COD Strikes Reset",
          message: "Customer COD strikes have been reset to 0.",
        });
        await loadUserDetail();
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
      setProcessing(false);
    }
  };

  const handleConfirmDeleteUser = async (target: AdminUserItem) => {
    setProcessing(true);
    try {
      const res = await deleteAdminUser(target.id);
      if (res.success) {
        const storeNote =
          res.deletedStoresCount && res.deletedStoresCount > 0
            ? ` and ${res.deletedStoresCount} owned store(s)`
            : "";
        setSuccessPrompt({
          title: "User Deleted",
          message: `Deleted ${target.display_name} (${target.email})${storeNote} permanently.`,
          navigateBack: true,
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
      setProcessing(false);
    }
  };

  const runConfirmedUserAction = async () => {
    if (!confirmAction) return;
    setConfirmLoading(true);
    try {
      if (confirmAction.type === "toggle_status") {
        await toggleStatus(confirmAction.user);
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

  if (loading && !user) {
    return (
      <ReviewPage
        onBack={handleBack}
        backLabel="Back to Users"
        banner={banner}
        onDismissBanner={() => setBanner(null)}
        header={{
          title: "Loading User...",
          subtitle: "Fetching account details",
          status: getUserAccountStatusTheme("active"),
        }}
      >
        <View className="py-16 items-center justify-center">
          <ActivityIndicator size="small" color="#EA5410" />
          <Text className="text-[11px] font-semibold text-gray-500 mt-2">
            Loading user account...
          </Text>
        </View>
      </ReviewPage>
    );
  }

  if (!user) {
    return (
      <ReviewPage
        onBack={handleBack}
        backLabel="Back to Users"
        banner={banner}
        onDismissBanner={() => setBanner(null)}
        header={{
          title: "User Not Found",
          subtitle: "This user may have been deleted or is unavailable.",
          status: getUserAccountStatusTheme("suspended"),
        }}
      >
        <View className="bg-white border border-gray-200 rounded-2xl p-8 items-center justify-center">
          <Ionicons name="person-outline" size={28} color="#9CA3AF" />
          <Text className="text-xs font-bold text-gray-700 mt-2">User not found</Text>
          <Pressable
            onPress={handleBack}
            className="mt-3 px-4 py-2 rounded-lg bg-[#EA5410] hover:bg-[#D04508] cursor-pointer"
          >
            <Text className="text-xs font-bold text-white">Back to Users</Text>
          </Pressable>
        </View>
      </ReviewPage>
    );
  }

  const isRider = user.role === "Rider";
  const isCustomer = user.role === "Customer";
  const hasStrikes =
    (user.cod_strikes && user.cod_strikes > 0) ||
    user.cod_eligible === false ||
    (account360?.profile?.cod_strikes ?? 0) > 0;
  const roleTheme = getUserRoleTheme(user.role);
  const accountTheme = getUserAccountStatusTheme(user.account_status);
  const createdAtText = formatCreatedAt(
    account360?.profile?.created_at ?? user.created_at
  );

  return (
    <ReviewPage
      onBack={handleBack}
      backLabel="Back to Users"
      banner={banner}
      onDismissBanner={() => setBanner(null)}
      header={{
        title: user.display_name,
        subtitle: `${user.email} · ${displayRoleLabel(user.role, roleTheme.label)} · Created ${createdAtText}`,
        status: accountTheme,
        actions: (
          <View className="flex-row flex-wrap items-center gap-2">
            {hasStrikes && (
              <Pressable
                disabled={processing}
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
                disabled={processing}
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
                  disabled={processing}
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
                  disabled={processing}
                  onPress={() => setConfirmAction({ type: "delete", user })}
                  className="w-8 h-8 rounded-lg border border-red-200/80 bg-white hover:bg-red-50 hover:border-red-300 items-center justify-center cursor-pointer transition-colors"
                >
                  <Ionicons name="trash-outline" size={14} color="#DC2626" />
                </Pressable>
              </>
            )}
          </View>
        ),
      }}
    >
      {/* Account Overview & Creation Date */}
      <ReviewMetaContainer>
        <ReviewMetaColumn title="Account Information">
          <View className="gap-2">
            <View className="flex-row items-center justify-between gap-2">
              <Text className="text-[11px] text-gray-500">Account Created</Text>
              <Text className="text-xs font-bold text-gray-900">{createdAtText}</Text>
            </View>
            <View className="flex-row items-center justify-between gap-2">
              <Text className="text-[11px] text-gray-500">Email</Text>
              <Text className="text-xs font-mono text-gray-800">{user.email}</Text>
            </View>
            <View className="flex-row items-center justify-between gap-2">
              <Text className="text-[11px] text-gray-500">Phone</Text>
              <Text className="text-xs font-medium text-gray-800">
                {account360?.profile?.contact_phone || user.phone_number || "Not provided"}
              </Text>
            </View>
            <View className="flex-row items-center justify-between gap-2">
              <Text className="text-[11px] text-gray-500">Role</Text>
              <View className={`px-2 py-0.5 rounded ${roleTheme.badgeBg}`}>
                <Text className={`text-[9px] font-bold uppercase tracking-wider ${roleTheme.badgeText}`}>
                  {displayRoleLabel(user.role, roleTheme.label)}
                </Text>
              </View>
            </View>
          </View>
        </ReviewMetaColumn>

        <ReviewMetaColumn title="Standing & Roles">
          <View className="gap-2">
            <Text className="text-xs text-gray-700">
              COD strikes: {account360?.profile?.cod_strikes ?? user.cod_strikes ?? 0} · Eligible:{" "}
              {(account360?.profile?.cod_eligible ?? user.cod_eligible ?? true) ? "yes" : "no"}
              {account360?.profile?.cod_suspended_until
                ? ` · Paused until ${new Date(account360.profile.cod_suspended_until).toLocaleDateString()}`
                : ""}
            </Text>
            <Text className="text-xs text-gray-600">
              Platform roles:{" "}
              {account360?.platform_roles?.length
                ? account360.platform_roles.join(", ")
                : "customer"}
            </Text>
            {account360?.store_memberships?.length ? (
              <Text className="text-xs text-gray-600">
                Stores:{" "}
                {account360.store_memberships
                  .map((m) => `${m.store_name || m.store_id} (${m.role})`)
                  .join(" · ")}
              </Text>
            ) : null}
            {account360 ? (
              <>
                <Text className="text-xs text-gray-500">
                  Faults: {account360.fault_counts.minor_90d} minor (90d) ·{" "}
                  {account360.fault_counts.major_total} major ·{" "}
                  {account360.fault_counts.pending_review} review pending
                </Text>
                <Text className="text-xs text-gray-500">
                  Report pattern: {account360.reporter_pattern.unfounded_90d} unfounded (90d) ·{" "}
                  {account360.reporter_pattern.proven_false_90d} proven-false (90d) ·{" "}
                  {account360.reporter_pattern.resolved_total} resolved reports
                </Text>
              </>
            ) : null}
            {(account360?.profile?.cod_strikes ?? 0) > 0 ? (
              <Pressable
                onPress={() => void handleReverseStrike360()}
                className={`self-start mt-1 px-3 py-2 rounded-lg cursor-pointer ${
                  confirmReverseStrike ? "bg-rose-600" : "bg-white border border-amber-300"
                }`}
              >
                <Text
                  className={`text-[11px] font-bold ${
                    confirmReverseStrike ? "text-white" : "text-amber-800"
                  }`}
                >
                  {confirmReverseStrike
                    ? "Tap again to reverse 1 strike"
                    : "Reverse one COD strike"}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </ReviewMetaColumn>
      </ReviewMetaContainer>

      {account360 && account360.open_cases.length > 0 ? (
        <View className="bg-white border border-gray-200 rounded-2xl p-5 gap-2 mb-5 shadow-2xs">
          <Text className="text-[11px] font-bold uppercase tracking-wider text-gray-400">
            Open Support Cases
          </Text>
          {account360.open_cases.map((item, idx) => (
            <Text key={idx} className="text-xs text-gray-600">
              {String(item.case_type ?? "case")} · {String(item.status ?? "")} ·{" "}
              {item.created_at ? new Date(String(item.created_at)).toLocaleDateString() : ""}
            </Text>
          ))}
        </View>
      ) : null}

      {/* Fault Ledger */}
      <View className="bg-white border border-gray-200 rounded-2xl p-5 gap-3 mb-5 shadow-2xs">
        <Text className="text-[11px] font-bold uppercase tracking-wider text-gray-400">
          Fault Ledger
        </Text>
        {!account360 || account360.faults.length === 0 ? (
          <Text className="text-xs text-gray-400">No faults recorded for this account.</Text>
        ) : (
          account360.faults.map((fault) => (
            <View
              key={fault.id}
              className="bg-gray-50/70 border border-gray-200/80 rounded-xl p-3.5 gap-1.5"
            >
              <Text className="text-xs font-bold text-gray-800">
                {formatFaultDomain(fault.domain)} · {formatFaultSeverity(fault.severity)}
                {fault.cleared_at ? " · Cleared" : ""}
                {fault.review_status === "pending_review" ? " · Review Pending" : ""}
              </Text>
              <Text className="text-xs text-gray-600 leading-relaxed">
                {fault.ruling_summary}
              </Text>
              <Text className="text-[11px] text-gray-400">
                {new Date(fault.created_at).toLocaleString()}
                {fault.review_action ? ` · outcome: ${fault.review_action}` : ""}
              </Text>
              {!fault.cleared_at ? (
                <View className="gap-2 mt-1.5">
                  {fault.review_status === "pending_review" ? (
                    <View className="flex-row flex-wrap gap-1.5">
                      {(["warned", "restricted", "suspended", "no_action"] as const).map(
                        (action) => {
                          const selected = (faultActions[fault.id] || "warned") === action;
                          return (
                            <Pressable
                              key={action}
                              onPress={() =>
                                setFaultActions((prev) => ({ ...prev, [fault.id]: action }))
                              }
                              className={`px-2.5 py-1.5 rounded-lg border cursor-pointer ${
                                selected
                                  ? "bg-[#EA5410] border-[#EA5410]"
                                  : "bg-white border-gray-200 hover:bg-gray-50"
                              }`}
                            >
                              <Text
                                className={`text-[11px] font-bold ${
                                  selected ? "text-white" : "text-gray-700"
                                }`}
                              >
                                {action === "no_action" ? "No action" : action}
                              </Text>
                            </Pressable>
                          );
                        }
                      )}
                    </View>
                  ) : null}
                  <TextInput
                    value={faultNotes[fault.id] || ""}
                    onChangeText={(value) =>
                      setFaultNotes((prev) => ({ ...prev, [fault.id]: value }))
                    }
                    placeholder="Note (required, at least 10 characters)..."
                    placeholderTextColor="#9CA3AF"
                    className="w-full bg-white border border-gray-200 rounded-xl p-2.5 text-xs text-gray-800 outline-none"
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

      {/* Record a Fault */}
      <View className="bg-white border border-gray-200 rounded-2xl p-5 gap-3 shadow-2xs">
        <Text className="text-[11px] font-bold uppercase tracking-wider text-gray-400">
          Record a Fault
        </Text>
        <View className="flex-row flex-wrap gap-1.5">
          {FAULT_DOMAIN_OPTIONS.map((domain) => {
            const selected = faultDomain === domain;
            return (
              <Pressable
                key={domain}
                onPress={() => setFaultDomain(domain)}
                className={`px-2.5 py-1.5 rounded-lg border cursor-pointer ${
                  selected
                    ? "bg-[#EA5410] border-[#EA5410]"
                    : "bg-gray-50 border-gray-200 hover:bg-gray-100"
                }`}
              >
                <Text
                  className={`text-[11px] font-bold ${
                    selected ? "text-white" : "text-gray-700"
                  }`}
                >
                  {formatFaultDomain(domain)}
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
                  selected
                    ? "bg-[#EA5410] border-[#EA5410]"
                    : "bg-gray-50 border-gray-200 hover:bg-gray-100"
                }`}
              >
                <Text
                  className={`text-[11px] font-bold ${
                    selected ? "text-white" : "text-gray-700"
                  }`}
                >
                  {formatFaultSeverity(severity)}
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
          className="w-full bg-gray-50 border border-gray-200 rounded-xl p-3 text-xs text-gray-800 min-h-[72px] outline-none"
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
        autoCloseMs={successPrompt?.navigateBack ? 1800 : 3000}
        centered
        onClose={() => {
          const shouldGoBack = successPrompt?.navigateBack;
          setSuccessPrompt(null);
          if (shouldGoBack) handleBack();
        }}
      />
    </ReviewPage>
  );
}
