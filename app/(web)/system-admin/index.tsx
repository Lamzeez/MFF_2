import React, { useState, useEffect } from "react";
import { View, Text, Pressable, ScrollView, ActivityIndicator, Platform, Modal } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Link } from "expo-router";
import {
  fetchPlatformMetricsWithStatus,
  fetchAdminStoreApplicationsWithStatus,
  fetchAdminRiderApplicationsWithStatus,
  getRiderApplicationStatus,
  setStoreApproval,
  setStoreSuspended,
  subscribeToAdminStores,
  subscribeToAdminUsers,
  type PlatformMetrics,
  type StoreApplication,
  type RiderApplicationItem,
} from "../../../services/admin";
import { subscribeToOrders } from "../../../services/orders";
import { buildAdminCsvReport } from "../../../lib/admin-report";
import { NotificationBanner, type BannerMessage } from "../../../components/ui/NotificationBanner";

export default function SystemAdminDashboard() {
  const [metrics, setMetrics] = useState<PlatformMetrics | null>(null);
  const [approvals, setApprovals] = useState<StoreApplication[]>([]);
  const [riderApplications, setRiderApplications] = useState<RiderApplicationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<BannerMessage | null>(null);
  const [confirmAction, setConfirmAction] = useState<{
    kind: "approve" | "reject" | "suspend" | "reinstate";
    app: StoreApplication;
  } | null>(null);
  const [actionLoading, setActionLoading] = useState(false);

  const loadData = async () => {
    setLoading(true);
    const [metricsRes, appsRes, ridersRes] = await Promise.all([
      fetchPlatformMetricsWithStatus(),
      fetchAdminStoreApplicationsWithStatus(),
      fetchAdminRiderApplicationsWithStatus(),
    ]);
    setMetrics(metricsRes.data);
    setApprovals(appsRes.data);
    setRiderApplications(ridersRes.data);
    const loadError = metricsRes.error || appsRes.error || ridersRes.error;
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
        setBanner({ type: "success", message: "CSV report downloaded." });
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
      setBanner({ type: "success", message: `${name} has been approved.` });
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
      setBanner({ type: "info", message: `${name} has been rejected.` });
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
      setBanner({
        type: suspend ? "info" : "success",
        message: suspend
          ? `${app.name} has been suspended.`
          : `${app.name} has been reinstated.`,
      });
      loadData();
    } else {
      setBanner({
        type: "error",
        message: `Failed to ${suspend ? "suspend" : "reinstate"} store: ${res.error || "Unknown error"}`,
      });
    }
  };

  const runConfirmedAction = async () => {
    if (!confirmAction) return;
    const { kind, app } = confirmAction;
    setActionLoading(true);
    try {
      if (kind === "approve") await handleApprove(app.id, app.name);
      else if (kind === "reject") await handleReject(app.id, app.name);
      else if (kind === "suspend") await handleSuspension(app, true);
      else if (kind === "reinstate") await handleSuspension(app, false);
    } finally {
      setActionLoading(false);
      setConfirmAction(null);
    }
  };

  const pendingRiderApps = riderApplications.filter(
    (r) => getRiderApplicationStatus(r) === "pending"
  );
  const pendingApprovalsCount = (metrics?.pending_stores ?? 0) + pendingRiderApps.length;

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
          onPress={handleExportCsv}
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
              Active Stores
            </Text>
            <View className="w-7 h-7 rounded-lg bg-orange-100 items-center justify-center">
              <Ionicons name="storefront" size={14} color="#EA5410" />
            </View>
          </View>
          <Text className="text-xl lg:text-2xl font-bold text-gray-900 tracking-tight">
            {loading ? <ActivityIndicator size="small" color="#EA5410" /> : metrics ? metrics.total_stores : "—"}
          </Text>
          <Text className="text-gray-500 font-medium text-[11px] mt-1">Approved stores</Text>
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
        {/* Store Applications List */}
        <View className="flex-[2] bg-white rounded-2xl shadow-2xs border border-gray-200/80 overflow-hidden">
          <View className="px-5 py-3.5 border-b border-gray-100 flex-row justify-between items-center gap-2">
            <View>
              <Text className="text-sm font-bold text-gray-900">Store Applications</Text>
              <Text className="text-[11px] text-gray-400">
                Recent restaurant registrations and approval status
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
          ) : approvals.length === 0 ? (
            <View className="py-12 items-center justify-center">
              <Ionicons name="checkmark-done-circle" size={32} color="#047857" />
              <Text className="text-gray-800 font-bold text-xs mt-2.5">No store applications</Text>
              <Text className="text-gray-400 text-[11px] mt-0.5">
                New merchant applications will appear here.
              </Text>
            </View>
          ) : (
            <ScrollView className="max-h-[380px]">
              {approvals.slice(0, 5).map((app) => (
                <View
                  key={app.id}
                  className="px-5 py-3.5 border-b border-gray-100 flex-col lg:flex-row items-start lg:items-center justify-between hover:bg-gray-50/70 transition-colors gap-2.5"
                >
                  <View className="flex-1 pr-2">
                    <View className="flex-row items-center gap-2 mb-0.5">
                      <Text className="font-bold text-gray-900 text-sm">{app.name}</Text>
                      {(() => {
                        const statusLabel = app.archived_at ? "suspended" : app.approval_status;
                        const badgeBg = statusLabel === "approved"
                          ? "bg-emerald-100"
                          : statusLabel === "rejected"
                            ? "bg-red-100"
                            : statusLabel === "suspended"
                              ? "bg-amber-100"
                              : "bg-amber-100";
                        const badgeText = statusLabel === "approved"
                          ? "text-emerald-800"
                          : statusLabel === "rejected"
                            ? "text-red-800"
                            : "text-amber-800";
                        return (
                          <View className={`px-2 py-0.5 rounded-full ${badgeBg}`}>
                            <Text className={`text-[9px] font-bold uppercase ${badgeText}`}>
                              {statusLabel}
                            </Text>
                          </View>
                        );
                      })()}
                    </View>
                    <Text className="text-[11px] text-gray-500 font-medium">
                      {app.barangay ? `${app.barangay} • ` : ""}
                      {app.address_text}
                    </Text>
                    <Text className="text-[11px] text-gray-400 mt-0.5">
                      Phone: {app.public_phone || "Not provided"}
                    </Text>
                  </View>

                  <View className="flex-row items-center gap-2">
                    {(() => {
                      const isSuspended = Boolean(app.archived_at);
                      const isApproved = app.approval_status === "approved" && !isSuspended;
                      const isPending = app.approval_status === "pending" && !isSuspended;
                      const isRejected = app.approval_status === "rejected" && !isSuspended;

                      if (isApproved) {
                        return (
                          <Pressable
                            onPress={() => setConfirmAction({ kind: "suspend", app })}
                            className="px-3 py-1.5 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition-colors"
                          >
                            <Text className="text-amber-800 font-bold text-[11px]">Suspend</Text>
                          </Pressable>
                        );
                      }

                      if (isSuspended) {
                        return (
                          <Pressable
                            onPress={() => setConfirmAction({ kind: "reinstate", app })}
                            className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors shadow-2xs"
                          >
                            <Text className="text-white font-bold text-[11px]">Reinstate</Text>
                          </Pressable>
                        );
                      }

                      return (
                        <>
                          {(isPending || isRejected) && (
                            <Pressable
                              onPress={() => setConfirmAction({ kind: "approve", app })}
                              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors shadow-2xs"
                            >
                              <Text className="text-white font-bold text-[11px]">Approve</Text>
                            </Pressable>
                          )}
                          {isPending && (
                            <Pressable
                              onPress={() => setConfirmAction({ kind: "reject", app })}
                              className="px-3 py-1.5 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg transition-colors"
                            >
                              <Text className="text-red-700 font-bold text-[11px]">Reject</Text>
                            </Pressable>
                          )}
                        </>
                      );
                    })()}
                  </View>
                </View>
              ))}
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

      {/* Confirm Store Action Modal */}
      <Modal
        visible={Boolean(confirmAction)}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!actionLoading) setConfirmAction(null);
        }}
      >
        <Pressable
          onPress={() => {
            if (!actionLoading) setConfirmAction(null);
          }}
          className="flex-1 bg-black/50 items-center justify-center p-4"
        >
          <Pressable onPress={() => {}} className="w-full max-w-md bg-white rounded-2xl border border-gray-200 p-6 shadow-xl">
            {confirmAction ? (() => {
              const isSuspend = confirmAction.kind === "suspend";
              const isReinstate = confirmAction.kind === "reinstate";
              const isApprove = confirmAction.kind === "approve";
              const title = isApprove
                ? "Approve Store Application"
                : confirmAction.kind === "reject"
                  ? "Reject Store Application"
                  : isSuspend
                    ? "Suspend Approved Store"
                    : "Reinstate Store";
              const subtitle = isApprove
                ? "Store will gain merchant dashboard access"
                : confirmAction.kind === "reject"
                  ? "Applicant will be marked as rejected"
                  : isSuspend
                    ? "Store can be reinstated at any time"
                    : "Store returns to active operations";
              const body = isApprove
                ? "Approving this store allows the merchant to access the dashboard and operate on Mati FoodFinder."
                : confirmAction.kind === "reject"
                  ? "Rejecting this application keeps the store out of public discovery. You can approve it later if needed."
                  : isSuspend
                    ? "Suspending this store immediately removes it from public discovery and blocks merchant dashboard access until reinstated."
                    : "Reinstating this store restores it to active operations and public discovery (subject to approval status).";
              const confirmLabel = isApprove
                ? "Approve Store"
                : confirmAction.kind === "reject"
                  ? "Reject Application"
                  : isSuspend
                    ? "Suspend Store"
                    : "Reinstate Store";
              const icon = isApprove || isReinstate ? "checkmark-circle-outline" : isSuspend ? "ban-outline" : "close-circle-outline";
              const iconColor = isApprove || isReinstate ? "#047857" : isSuspend ? "#B45309" : "#B91C1C";
              const iconWrap = isApprove || isReinstate ? "bg-emerald-50 border-emerald-200" : isSuspend ? "bg-amber-50 border-amber-200" : "bg-red-50 border-red-200";
              const confirmBtn = isApprove || isReinstate ? "bg-emerald-600 hover:bg-emerald-700" : isSuspend ? "bg-amber-600 hover:bg-amber-700" : "bg-red-600 hover:bg-red-700";
              return (
                <>
                  <View className="flex-row items-center gap-3 mb-3">
                    <View className={`w-10 h-10 rounded-xl border items-center justify-center ${iconWrap}`}>
                      <Ionicons name={icon as any} size={20} color={iconColor} />
                    </View>
                    <View className="flex-1">
                      <Text className="text-base font-bold text-gray-900">{title}</Text>
                      <Text className="text-xs text-gray-500">{subtitle}</Text>
                    </View>
                  </View>

                  <View className="bg-gray-50 border border-gray-200 rounded-xl p-3.5 mb-4">
                    <Text className="text-xs font-bold text-gray-900">{confirmAction.app.name}</Text>
                    <Text className="text-[11px] text-gray-500 mt-0.5">
                      {confirmAction.app.owner_name || "Store Owner"} · {confirmAction.app.barangay || "Mati City"}
                    </Text>
                  </View>

                  <Text className="text-xs text-gray-600 leading-relaxed mb-5">{body}</Text>

                  <View className="flex-row justify-end gap-2.5">
                    <Pressable
                      disabled={actionLoading}
                      onPress={() => setConfirmAction(null)}
                      className="px-4 py-2 rounded-lg border border-gray-200 bg-white hover:bg-gray-100 cursor-pointer"
                    >
                      <Text className="text-xs font-semibold text-gray-700">Cancel</Text>
                    </Pressable>
                    <Pressable
                      disabled={actionLoading}
                      onPress={() => void runConfirmedAction()}
                      className={`px-4 py-2 rounded-lg flex-row items-center gap-1.5 cursor-pointer ${confirmBtn}`}
                    >
                      {actionLoading ? <ActivityIndicator size="small" color="white" /> : <Ionicons name={icon as any} size={13} color="white" />}
                      <Text className="text-xs font-bold text-white">{actionLoading ? "Please wait..." : confirmLabel}</Text>
                    </Pressable>
                  </View>
                </>
              );
            })() : null}
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}
