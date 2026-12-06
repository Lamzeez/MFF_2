import React, { useState, useEffect } from "react";
import { View, Text, Pressable, ScrollView, ActivityIndicator, Platform } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Link } from "expo-router";
import {
  fetchPlatformMetricsWithStatus,
  fetchAdminStoreApplicationsWithStatus,
  fetchAdminRiderApplicationsWithStatus,
  fetchAdminUsersWithStatus,
  getRiderApplicationStatus,
  setStoreApproval,
  setStoreSuspended,
  reviewRiderApplication,
  subscribeToAdminStores,
  subscribeToAdminUsers,
  type PlatformMetrics,
  type StoreApplication,
  type RiderApplicationItem,
  type RiderApplicationDecision,
  type AdminUserItem,
} from "../../../services/admin";
import { subscribeToOrders } from "../../../services/orders";
import { buildAdminCsvReport } from "../../../lib/admin-report";
import { NotificationBanner, type BannerMessage } from "../../../components/ui/NotificationBanner";
import { AdminConfirmModal } from "../../../components/admin/AdminConfirmModal";
import { ActionSuccessModal } from "../../../components/ui/ActionSuccessModal";

export default function SystemAdminDashboard() {
  const [metrics, setMetrics] = useState<PlatformMetrics | null>(null);
  const [approvals, setApprovals] = useState<StoreApplication[]>([]);
  const [riderApplications, setRiderApplications] = useState<RiderApplicationItem[]>([]);
  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<BannerMessage | null>(null);
  const [successPrompt, setSuccessPrompt] = useState<{ title: string; message: string } | null>(null);
  const [confirmAction, setConfirmAction] = useState<
    | { scope: "export" }
    | { scope: "store"; kind: "approve" | "reject" | "suspend" | "reinstate"; app: StoreApplication }
    | { scope: "rider"; kind: RiderApplicationDecision; rider: RiderApplicationItem; isRestore?: boolean }
    | null
  >(null);
  const [actionLoading, setActionLoading] = useState(false);

  const loadData = async () => {
    setLoading(true);
    const [metricsRes, appsRes, ridersRes, usersRes] = await Promise.all([
      fetchPlatformMetricsWithStatus(),
      fetchAdminStoreApplicationsWithStatus(),
      fetchAdminRiderApplicationsWithStatus(),
      fetchAdminUsersWithStatus(),
    ]);
    setMetrics(metricsRes.data);
    setApprovals(appsRes.data);
    setRiderApplications(ridersRes.data);
    setUsers(usersRes.data);
    const loadError = metricsRes.error || appsRes.error || ridersRes.error || usersRes.error;
    if (loadError) {
      setBanner({
        type: "error",
        message: `Could not load dashboard data: ${loadError}`,
      });
    }
    setLoading(false);
  };

  useEffect(() => {
    loadData();
    const unsubStores = subscribeToAdminStores(loadData);
    const unsubUsers = subscribeToAdminUsers(loadData);
    const unsubOrders = subscribeToOrders(null, loadData, "admin");
    return () => {
      unsubStores();
      unsubUsers();
      unsubOrders();
    };
  }, []);

  const handleExportCsv = () => {
    const csv = buildAdminCsvReport(metrics, approvals);
    if (Platform.OS === "web" && typeof document !== "undefined" && typeof URL !== "undefined") {
      try {
        const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        const dateStamp = new Date().toISOString().slice(0, 10);
        link.href = url;
        link.setAttribute("download", `mff-admin-report-${dateStamp}.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
        setSuccessPrompt({
          title: "Report Downloaded",
          message: "CSV report downloaded.",
        });
        return;
      } catch {
        setBanner({ type: "error", message: "Could not download the CSV report." });
        return;
      }
    }
    setBanner({ type: "info", message: "CSV export is supported on desktop browsers." });
  };

  const handleApprove = async (id: string, name: string) => {
    const res = await setStoreApproval(id, "approved");
    if (res.success) {
      setApprovals((prev) =>
        prev.map((a) => (a.id === id ? { ...a, approval_status: "approved", archived_at: null } : a))
      );
      setSuccessPrompt({
        title: "Store Approved",
        message: `${name} has been approved.`,
      });
      loadData();
    } else {
      setBanner({
        type: "error",
        message: `Failed to approve store: ${res.error || "Unknown error"}`,
      });
    }
  };

  const handleReject = async (id: string, name: string) => {
    const res = await setStoreApproval(id, "rejected");
    if (res.success) {
      setApprovals((prev) =>
        prev.map((a) => (a.id === id ? { ...a, approval_status: "rejected" } : a))
      );
      setSuccessPrompt({
        title: "Store Rejected",
        message: `${name} has been rejected.`,
      });
      loadData();
    } else {
      setBanner({
        type: "error",
        message: `Failed to reject store: ${res.error || "Unknown error"}`,
      });
    }
  };

  const handleSuspension = async (app: StoreApplication, suspend: boolean) => {
    const res = await setStoreSuspended(app.id, suspend);
    if (res.success) {
      const nextArchivedAt = suspend ? new Date().toISOString() : null;
      setApprovals((prev) =>
        prev.map((a) => (a.id === app.id ? { ...a, archived_at: nextArchivedAt } : a))
      );
      setSuccessPrompt({
        title: suspend ? "Store Suspended" : "Store Restored",
        message: suspend
          ? `${app.name} has been suspended.`
          : `${app.name} has been restored.`,
      });
      loadData();
    } else {
      setBanner({
        type: "error",
        message: `Failed to ${suspend ? "suspend" : "restore"} store: ${res.error || "Unknown error"}`,
      });
    }
  };

  const handleRiderAction = async (
    rider: RiderApplicationItem,
    decision: RiderApplicationDecision,
    isRestore = false
  ) => {
    const res = await reviewRiderApplication(rider.id, decision, { isRestore });
    if (res.success) {
      setRiderApplications((prev) =>
        prev.map((r) =>
          r.id === rider.id
            ? {
                ...r,
                account_status: decision === "approved" ? "active" : "suspended",
                is_approved_rider: decision === "approved",
                rider_application_status: decision,
              }
            : r
        )
      );
      const name = rider.display_name || "Courier";
      setSuccessPrompt({
        title:
          decision === "approved"
            ? isRestore
              ? "Courier Restored"
              : "Courier Approved"
            : decision === "rejected"
              ? "Courier Rejected"
              : "Courier Suspended",
        message:
          decision === "approved"
            ? isRestore
              ? `${name}'s courier account has been restored.`
              : `${name} has been approved as a courier.`
            : decision === "rejected"
              ? `${name}'s courier application was rejected.`
              : `${name}'s courier account was suspended.`,
      });
      loadData();
    } else {
      setBanner({
        type: "error",
        message: `Failed to update courier: ${res.error || "Unknown error"}`,
      });
    }
  };

  const runConfirmedAction = async () => {
    if (!confirmAction) return;
    setActionLoading(true);
    try {
      if (confirmAction.scope === "export") {
        handleExportCsv();
      } else if (confirmAction.scope === "store") {
        const { kind, app } = confirmAction;
        if (kind === "approve") await handleApprove(app.id, app.name);
        else if (kind === "reject") await handleReject(app.id, app.name);
        else if (kind === "suspend") await handleSuspension(app, true);
        else if (kind === "reinstate") await handleSuspension(app, false);
      } else {
        await handleRiderAction(confirmAction.rider, confirmAction.kind, confirmAction.isRestore);
      }
    } finally {
      setActionLoading(false);
      setConfirmAction(null);
    }
  };

  const pendingRiderApps = riderApplications.filter(
    (r) => getRiderApplicationStatus(r) === "pending"
  );
  const pendingApprovalsCount = (metrics?.pending_stores ?? 0) + pendingRiderApps.length;

  type ApplicationListItem =
    | { kind: "store"; createdAt: string; app: StoreApplication }
    | { kind: "rider"; createdAt: string; rider: RiderApplicationItem };

  const applicationItems: ApplicationListItem[] = [
    ...approvals.map((app) => ({ kind: "store" as const, createdAt: app.created_at, app })),
    ...riderApplications.map((rider) => ({ kind: "rider" as const, createdAt: rider.created_at, rider })),
  ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  return (
    <View className="flex-1 p-4 lg:p-6 w-full max-w-6xl self-center">
      {/* Header */}
      <View className="mb-5 flex-col md:flex-row justify-between items-start md:items-end gap-3">
        <View>
          <Text className="text-xl lg:text-2xl font-bold text-gray-900 tracking-tight">
            Dashboard
          </Text>
          <Text className="text-gray-500 text-xs mt-0.5">
            Store applications, user activity, and delivery summary.
          </Text>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Export CSV report"
          onPress={() => setConfirmAction({ scope: "export" })}
          className="bg-[#111827] px-3.5 py-2 rounded-xl hover:bg-black transition-colors shadow-2xs flex-row items-center gap-1.5"
        >
          <Ionicons name="download-outline" size={14} color="white" />
          <Text className="text-white font-semibold text-xs">Export CSV</Text>
        </Pressable>
      </View>

      {/* Inline Notification Banner */}
      <NotificationBanner banner={banner} onDismiss={() => setBanner(null)} />

      {/* KPI Stats Grid */}
      <View className="flex-row flex-wrap gap-3.5 mb-5">
        <View className="w-full sm:w-auto sm:flex-1 sm:min-w-[175px] bg-white p-4 rounded-2xl shadow-2xs border border-gray-200/80">
          <View className="flex-row justify-between items-center mb-2">
            <Text className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">
              Total Users
            </Text>
            <View className="w-7 h-7 rounded-lg bg-blue-100 items-center justify-center">
              <Ionicons name="people" size={14} color="#2563EB" />
            </View>
          </View>
          <Text className="text-xl lg:text-2xl font-bold text-gray-900 tracking-tight">
            {loading ? <ActivityIndicator size="small" color="#2563EB" /> : metrics ? metrics.total_users : "—"}
          </Text>
          <Text className="text-gray-500 font-medium text-[11px] mt-1">Registered accounts</Text>
        </View>

        <View className="w-full sm:w-auto sm:flex-1 sm:min-w-[175px] bg-white p-4 rounded-2xl shadow-2xs border border-gray-200/80">
          <View className="flex-row justify-between items-center mb-2">
            <Text className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">
              Pending Approvals
            </Text>
            <View className="w-7 h-7 rounded-lg bg-amber-100 items-center justify-center">
              <Ionicons name="hourglass" size={14} color="#D97706" />
            </View>
          </View>
          <Text className="text-xl lg:text-2xl font-bold text-gray-900 tracking-tight">
            {loading ? <ActivityIndicator size="small" color="#D97706" /> : metrics ? pendingApprovalsCount : "—"}
          </Text>
          <Text className="text-gray-500 font-medium text-[11px] mt-1">
            {pendingApprovalsCount > 0
              ? `${metrics?.pending_stores ?? 0} store · ${pendingRiderApps.length} courier`
              : "All caught up"}
          </Text>
        </View>

        <View className="w-full sm:w-auto sm:flex-1 sm:min-w-[175px] bg-white p-4 rounded-2xl shadow-2xs border border-gray-200/80">
          <View className="flex-row justify-between items-center mb-2">
            <Text className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">
              Flagged Accounts
            </Text>
            <View className="w-7 h-7 rounded-lg bg-amber-100 items-center justify-center">
              <Ionicons name="alert-circle" size={14} color="#D97706" />
            </View>
          </View>
          <Text className="text-xl lg:text-2xl font-bold text-amber-600 tracking-tight">
            {loading
              ? <ActivityIndicator size="small" color="#D97706" />
              : users.filter((u) => (u.cod_strikes && u.cod_strikes > 0) || u.cod_eligible === false).length}
          </Text>
          <Text className="text-gray-500 font-medium text-[11px] mt-1">
            Cash on delivery restrictions
          </Text>
        </View>

        <View className="w-full sm:w-auto sm:flex-1 sm:min-w-[175px] bg-white p-4 rounded-2xl shadow-2xs border border-gray-200/80">
          <View className="flex-row justify-between items-center mb-2">
            <Text className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">
              Order Volume
            </Text>
            <View className="w-7 h-7 rounded-lg bg-emerald-100 items-center justify-center">
              <Ionicons name="cash" size={14} color="#047857" />
            </View>
          </View>
          <Text className="text-xl lg:text-2xl font-bold text-gray-900 tracking-tight">
            {loading
              ? <ActivityIndicator size="small" color="#047857" />
              : metrics
              ? `₱${(metrics.gross_sales_centavos / 100).toLocaleString("en-PH", {
                  minimumFractionDigits: 2,
                })}`
              : "—"}
          </Text>
          <Text className="text-gray-500 font-medium text-[11px] mt-1">
            {metrics ? `${metrics.total_orders} total orders` : "Total sales"}
          </Text>
        </View>
      </View>

      {/* Main Content Split */}
      <View className="flex-col xl:flex-row gap-5 w-full">
        {/* Applications List */}
        <View className="flex-[2] bg-white rounded-2xl shadow-2xs border border-gray-200/80 overflow-hidden">
          <View className="px-5 py-3.5 border-b border-gray-100 flex-row justify-between items-center gap-2">
            <View>
              <Text className="text-sm font-bold text-gray-900">Applications</Text>
              <Text className="text-[11px] text-gray-400">
                Recent store and courier applications, newest first
              </Text>
            </View>
            <Link href="/(web)/system-admin/approvals" asChild>
              <Pressable>
                <Text className="text-[11px] font-bold text-[#EA5410] hover:underline">View All</Text>
              </Pressable>
            </Link>
          </View>

          {loading ? (
            <View className="py-12 items-center justify-center">
              <ActivityIndicator size="small" color="#EA5410" />
              <Text className="text-[11px] text-gray-400 mt-2">Loading applications...</Text>
            </View>
          ) : applicationItems.length === 0 ? (
            <View className="py-12 items-center justify-center">
              <Ionicons name="checkmark-done-circle" size={32} color="#047857" />
              <Text className="text-gray-800 font-bold text-xs mt-2.5">No applications</Text>
              <Text className="text-gray-400 text-[11px] mt-0.5">
                New store and courier applications will appear here.
              </Text>
            </View>
          ) : (
            <ScrollView className="max-h-[380px]">
              {applicationItems.map((item) => {
                if (item.kind === "store") {
                  const app = item.app;
                  const statusLabel = app.archived_at ? "suspended" : app.approval_status;
                  const badgeBg = statusLabel === "approved"
                    ? "bg-emerald-100"
                    : statusLabel === "rejected"
                      ? "bg-red-100"
                      : "bg-amber-100";
                  const badgeText = statusLabel === "approved"
                    ? "text-emerald-800"
                    : statusLabel === "rejected"
                      ? "text-red-800"
                      : "text-amber-800";
                  const isSuspended = Boolean(app.archived_at);
                  const isApproved = app.approval_status === "approved" && !isSuspended;
                  const isPending = app.approval_status === "pending" && !isSuspended;
                  const isRejected = app.approval_status === "rejected" && !isSuspended;

                  return (
                    <View
                      key={`store-${app.id}`}
                      className="px-5 py-3.5 border-b border-gray-100 flex-col lg:flex-row items-start lg:items-center justify-between hover:bg-gray-50/70 transition-colors gap-2.5"
                    >
                      <View className="flex-1 pr-2">
                        <View className="flex-row items-center gap-2 mb-0.5 flex-wrap">
                          <Text className="font-bold text-gray-900 text-sm">{app.name}</Text>
                          <View className="px-2 py-0.5 rounded-full bg-blue-50 border border-blue-100">
                            <Text className="text-[9px] font-bold uppercase text-blue-700">Store</Text>
                          </View>
                          <View className={`px-2 py-0.5 rounded-full ${badgeBg}`}>
                            <Text className={`text-[9px] font-bold uppercase ${badgeText}`}>{statusLabel}</Text>
                          </View>
                        </View>
                        <Text className="text-[11px] text-gray-500 font-medium">
                          {app.barangay ? `${app.barangay} · ` : ""}
                          {app.address_text}
                        </Text>
                        <Text className="text-[11px] text-gray-400 mt-0.5">
                          Phone: {app.public_phone || "Not provided"} · {new Date(app.created_at).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })}
                        </Text>
                      </View>

                      <View className="flex-row items-center gap-2">
                        {isApproved ? (
                          <Pressable
                            onPress={() => setConfirmAction({ scope: "store", kind: "suspend", app })}
                            className="px-3 py-1.5 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition-colors"
                          >
                            <Text className="text-amber-800 font-bold text-[11px]">Suspend</Text>
                          </Pressable>
                        ) : isSuspended ? (
                          <Pressable
                            onPress={() => setConfirmAction({ scope: "store", kind: "reinstate", app })}
                            className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors shadow-2xs"
                          >
                            <Text className="text-white font-bold text-[11px]">Restore</Text>
                          </Pressable>
                        ) : (
                          <>
                            {(isPending || isRejected) && (
                              <Pressable
                                onPress={() => setConfirmAction({ scope: "store", kind: "approve", app })}
                                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors shadow-2xs"
                              >
                                <Text className="text-white font-bold text-[11px]">Approve</Text>
                              </Pressable>
                            )}
                            {isPending && (
                              <Pressable
                                onPress={() => setConfirmAction({ scope: "store", kind: "reject", app })}
                                className="px-3 py-1.5 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg transition-colors"
                              >
                                <Text className="text-red-700 font-bold text-[11px]">Reject</Text>
                              </Pressable>
                            )}
                          </>
                        )}
                      </View>
                    </View>
                  );
                }

                const rider = item.rider;
                const riderStatus = getRiderApplicationStatus(rider);
                const badgeBg = riderStatus === "approved"
                  ? "bg-emerald-100"
                  : riderStatus === "rejected"
                    ? "bg-red-100"
                    : "bg-amber-100";
                const badgeText = riderStatus === "approved"
                  ? "text-emerald-800"
                  : riderStatus === "rejected"
                    ? "text-red-800"
                    : "text-amber-800";

                return (
                  <View
                    key={`rider-${rider.id}`}
                    className="px-5 py-3.5 border-b border-gray-100 flex-col lg:flex-row items-start lg:items-center justify-between hover:bg-gray-50/70 transition-colors gap-2.5"
                  >
                    <View className="flex-1 pr-2">
                      <View className="flex-row items-center gap-2 mb-0.5 flex-wrap">
                        <Text className="font-bold text-gray-900 text-sm">{rider.display_name}</Text>
                        <View className="px-2 py-0.5 rounded-full bg-orange-50 border border-orange-100">
                          <Text className="text-[9px] font-bold uppercase text-[#EA5410]">Courier</Text>
                        </View>
                        <View className={`px-2 py-0.5 rounded-full ${badgeBg}`}>
                          <Text className={`text-[9px] font-bold uppercase ${badgeText}`}>{riderStatus}</Text>
                        </View>
                      </View>
                      <Text className="text-[11px] text-gray-500 font-medium">
                        {rider.vehicle_info || "Motorcycle"} · {rider.barangay || "Mati City"}
                      </Text>
                      <Text className="text-[11px] text-gray-400 mt-0.5">
                        {rider.phone_number || rider.email || "No contact"} · {new Date(rider.created_at).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })}
                      </Text>
                    </View>

                    <View className="flex-row items-center gap-2">
                      {riderStatus === "approved" ? (
                        <Pressable
                          onPress={() => setConfirmAction({ scope: "rider", kind: "suspended", rider })}
                          className="px-3 py-1.5 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition-colors"
                        >
                          <Text className="text-amber-800 font-bold text-[11px]">Suspend</Text>
                        </Pressable>
                      ) : (
                        <>
                          <Pressable
                            onPress={() =>
                              setConfirmAction({
                                scope: "rider",
                                kind: "approved",
                                rider,
                                isRestore: riderStatus === "suspended",
                              })
                            }
                            className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors shadow-2xs"
                          >
                            <Text className="text-white font-bold text-[11px]">
                              {riderStatus === "suspended" ? "Restore" : "Approve"}
                            </Text>
                          </Pressable>
                          {riderStatus === "pending" && (
                            <Pressable
                              onPress={() => setConfirmAction({ scope: "rider", kind: "rejected", rider })}
                              className="px-3 py-1.5 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg transition-colors"
                            >
                              <Text className="text-red-700 font-bold text-[11px]">Reject</Text>
                            </Pressable>
                          )}
                        </>
                      )}
                    </View>
                  </View>
                );
              })}
            </ScrollView>
          )}
        </View>
        {/* Platform Operations Summary */}
        <View className="flex-1 bg-white rounded-2xl shadow-2xs border border-gray-200/80 p-5 flex-col justify-between">
          <View>
            <View className="flex-row items-center gap-2 mb-0.5">
              <Ionicons name="stats-chart-outline" size={15} color="#EA5410" />
              <Text className="text-sm font-bold text-gray-900">Summary</Text>
            </View>
            <Text className="text-[11px] text-gray-400 mb-4">Current marketplace totals</Text>

            <View className="gap-3">
              <View className="pb-2.5 border-b border-gray-100 flex-row justify-between items-center">
                <Text className="text-xs font-medium text-gray-600">Approved Stores</Text>
                <Text className="text-xs font-bold text-gray-900">
                  {metrics?.total_stores ?? 0}
                </Text>
              </View>

              <View className="pb-2.5 border-b border-gray-100 flex-row justify-between items-center">
                <Text className="text-xs font-medium text-gray-600">Pending Approvals</Text>
                <Text className="text-xs font-bold text-amber-700">
                  {pendingApprovalsCount}
                </Text>
              </View>

              <View className="pb-2.5 border-b border-gray-100 flex-row justify-between items-center">
                <Text className="text-xs font-medium text-gray-600">Active Riders</Text>
                <Text className="text-xs font-bold text-blue-700">
                  {metrics?.active_riders ?? 0}
                </Text>
              </View>

              <View className="flex-row justify-between items-center">
                <Text className="text-xs font-medium text-gray-600">Total Orders</Text>
                <Text className="text-xs font-bold text-emerald-700">
                  {metrics?.total_orders ?? 0}
                </Text>
              </View>
            </View>
          </View>

          <Link href="/(web)/system-admin/metrics" asChild>
            <Pressable className="mt-5 py-2.5 bg-gray-50 border border-gray-200 rounded-xl items-center hover:bg-gray-100 transition-colors">
              <Text className="text-xs font-bold text-gray-700">View Analytics</Text>
            </Pressable>
          </Link>
        </View>
      </View>

      {/* Confirm Application / Export Action Modal */}
      {(() => {
        if (!confirmAction) return null;
        if (confirmAction.scope === "export") {
          return (
            <AdminConfirmModal
              visible
              title="Export CSV Report"
              message="Are you sure you want to download the platform metrics and applications CSV report?"
              confirmLabel="Export CSV"
              tone="primary"
              icon="download-outline"
              loading={actionLoading}
              onCancel={() => {
                if (!actionLoading) setConfirmAction(null);
              }}
              onConfirm={() => void runConfirmedAction()}
            />
          );
        }

        const isStore = confirmAction.scope === "store";
        const kind = confirmAction.kind;
        const isSuspend = kind === "suspend" || kind === "suspended";
        const isRestore =
          kind === "reinstate" ||
          (confirmAction.scope === "rider" && Boolean(confirmAction.isRestore));
        const isApprove = (kind === "approve" || kind === "approved") && !isRestore;
        const isReject = kind === "reject" || kind === "rejected";
        const subject = isStore ? "Store" : "Courier";
        const name = isStore ? confirmAction.app.name : confirmAction.rider.display_name || "this courier";

        const title = isRestore
          ? `Restore ${subject}`
          : isApprove
            ? `Approve ${subject}`
            : isReject
              ? `Reject ${subject}`
              : `Suspend ${subject}`;

        const message = isStore
          ? isApprove
            ? `Approve ${name} so the merchant can access the dashboard and operate on Mati FoodFinder?`
            : isReject
              ? `Reject ${name}'s application? It will remain out of public discovery.`
              : isSuspend
                ? `Suspend ${name}? This removes it from public discovery and blocks merchant access until restored.`
                : `Restore ${name} to active operations and public discovery?`
          : isRestore
            ? `Restore ${name}'s courier account and grant dispatch access again?`
            : isApprove
              ? `Approve ${name} as a courier and grant dispatch access?`
              : isReject
                ? `Reject ${name}'s courier application?`
                : `Suspend ${name}'s courier account and remove dispatch access?`;

        const confirmLabel = isRestore
          ? "Restore"
          : isApprove
            ? "Approve"
            : isReject
              ? "Reject"
              : "Suspend";

        const tone = isApprove || isRestore ? "success" : "danger";
        const icon = isApprove || isRestore
          ? "checkmark-circle-outline"
          : isSuspend
            ? "ban-outline"
            : "close-circle-outline";

        return (
          <AdminConfirmModal
            visible
            title={title}
            message={message}
            confirmLabel={confirmLabel}
            tone={tone}
            icon={icon}
            loading={actionLoading}
            onCancel={() => {
              if (!actionLoading) setConfirmAction(null);
            }}
            onConfirm={() => void runConfirmedAction()}
          />
        );
      })()}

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
