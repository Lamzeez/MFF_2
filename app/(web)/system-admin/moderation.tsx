import React, { useState, useEffect } from "react";
import { View, Text, Pressable, ScrollView, ActivityIndicator } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import {
  fetchAdminModerationReportsWithStatus,
  moderateReportedPost,
  ModerationReport,
} from "../../../services/community";
import {
  fetchAdminRemittanceReportsWithStatus,
  resolveAdminRemittanceReport,
  type RemittanceReportResolutionAction,
  type RiderRemittanceReportItem,
} from "../../../services/admin";
import { NotificationBanner, type BannerMessage } from "../../../components/ui/NotificationBanner";
import { AdminConfirmModal } from "../../../components/admin/AdminConfirmModal";
import { ActionSuccessModal } from "../../../components/ui/ActionSuccessModal";

type ModerationConfirmState =
  | {
      scope: "community";
      reportId: string;
      action: "hide" | "delete" | "dismiss";
    }
  | {
      scope: "remittance";
      report: RiderRemittanceReportItem;
      action: RemittanceReportResolutionAction;
    };

export default function ModerationPage() {
  const [activeScope, setActiveScope] = useState<"community" | "remittance">("community");
  const [reports, setReports] = useState<ModerationReport[]>([]);
  const [remittanceReports, setRemittanceReports] = useState<RiderRemittanceReportItem[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [actionInProgress, setActionInProgress] = useState<string | null>(null);
  const [resolvedCount, setResolvedCount] = useState<number>(0);
  const [banner, setBanner] = useState<BannerMessage | null>(null);
  const [confirmState, setConfirmState] = useState<ModerationConfirmState | null>(null);
  const [successPrompt, setSuccessPrompt] = useState<{ title: string; message: string } | null>(
    null
  );

  const loadReports = async () => {
    setIsLoading(true);
    try {
      const [communityRes, remittanceRes] = await Promise.all([
        fetchAdminModerationReportsWithStatus(),
        fetchAdminRemittanceReportsWithStatus(),
      ]);

      if (communityRes.error) {
        setReports([]);
        setResolvedCount(0);
        setBanner({
          type: "error",
          message: `Could not load moderation reports: ${communityRes.error}`,
        });
      } else {
        setReports(communityRes.reports.filter((r) => r.status === "pending"));
        setResolvedCount(
          communityRes.reports.filter((r) => r.status !== "pending").length +
            remittanceRes.data.filter((r) => r.status !== "pending").length
        );
      }

      if (remittanceRes.error) {
        setRemittanceReports([]);
        if (!communityRes.error) {
          setBanner({
            type: "error",
            message: `Could not load rider cash reports: ${remittanceRes.error}`,
          });
        }
      } else {
        setRemittanceReports(remittanceRes.data.filter((r) => r.status === "pending"));
      }
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "Could not load moderation reports.";
      setReports([]);
      setRemittanceReports([]);
      setResolvedCount(0);
      setBanner({
        type: "error",
        message,
      });
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadReports();
  }, []);

  const handleConfirmAction = async () => {
    if (!confirmState) return;

    if (confirmState.scope === "remittance") {
      const { report, action } = confirmState;
      setActionInProgress(report.id);
      try {
        const res = await resolveAdminRemittanceReport(report.id, action, {
          riderId: report.rider_id,
        });
        setConfirmState(null);
        if (!res.success) {
          setBanner({
            type: "error",
            message: res.error || "Failed to resolve rider cash report.",
          });
          return;
        }
        setRemittanceReports((prev) => prev.filter((r) => r.id !== report.id));
        setResolvedCount((c) => c + 1);
        setSuccessPrompt({
          title:
            action === "suspend_rider"
              ? "Rider Suspended"
              : action === "mark_settled"
                ? "Cash Marked Settled"
                : "Report Dismissed",
          message:
            action === "suspend_rider"
              ? `${report.rider_name}'s courier access has been suspended.`
              : action === "mark_settled"
                ? `Order ${report.order_number} has been marked as cash settled.`
                : "The rider cash report has been dismissed.",
        });
      } finally {
        setActionInProgress(null);
      }
      return;
    }

    const { reportId, action } = confirmState;
    const targetReport = reports.find((r) => r.id === reportId);
    setActionInProgress(reportId);
    try {
      await moderateReportedPost(reportId, action);
      if (action === "delete" && targetReport?.postId) {
        setReports((prev) => prev.filter((r) => r.postId !== targetReport.postId));
      } else {
        setReports((prev) => prev.filter((r) => r.id !== reportId));
        setResolvedCount((c) => c + 1);
      }
      setConfirmState(null);
      setSuccessPrompt({
        title:
          action === "delete"
            ? "Post Deleted"
            : action === "hide"
              ? "Post Hidden"
              : "Report Dismissed",
        message:
          action === "delete"
            ? "The reported post has been permanently removed."
            : action === "hide"
              ? "The reported post has been hidden from the community feed."
              : "The moderation report has been dismissed.",
      });
    } catch (err: unknown) {
      setConfirmState(null);
      const rawMessage =
        err instanceof Error ? err.message : "Failed to update moderation report.";
      const isStaleReport =
        rawMessage.toLowerCase().includes("no longer available") ||
        rawMessage.toLowerCase().includes("report not found");

      if (isStaleReport) {
        await loadReports();
        setBanner({
          type: "error",
          message:
            "This report is no longer available because the post was already deleted or the report was already resolved. The list has been refreshed.",
        });
      } else {
        setBanner({
          type: "error",
          message: rawMessage,
        });
      }
    } finally {
      setActionInProgress(null);
    }
  };

  return (
    <View className="flex-1 p-4 lg:p-6 w-full max-w-6xl self-center">
      {/* Header */}
      <View className="mb-5">
        <Text className="text-xl lg:text-2xl font-bold text-gray-900 tracking-tight">
          Moderation
        </Text>
        <Text className="text-gray-500 text-xs mt-0.5">
          Review and resolve reported community posts.
        </Text>
      </View>

      {/* Notification Banner */}
      <NotificationBanner banner={banner} onDismiss={() => setBanner(null)} />

      {/* Stats Summary */}
      <View className="flex-col sm:flex-row gap-3.5 mb-4">
        <View className="flex-1 bg-white p-4 rounded-2xl border border-gray-200/80 shadow-2xs">
          <View className="flex-row justify-between items-center mb-1">
            <Text className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">
              Pending Reports
            </Text>
            <View className="w-7 h-7 rounded-lg bg-rose-100 items-center justify-center">
              <Ionicons name="flag" size={14} color="#E11D48" />
            </View>
          </View>
          <Text className="text-xl font-bold text-rose-600">
            {reports.length + remittanceReports.length}
          </Text>
        </View>

        <View className="flex-1 bg-white p-4 rounded-2xl border border-gray-200/80 shadow-2xs">
          <View className="flex-row justify-between items-center mb-1">
            <Text className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">
              Resolved
            </Text>
            <View className="w-7 h-7 rounded-lg bg-emerald-100 items-center justify-center">
              <Ionicons name="checkmark-done" size={14} color="#047857" />
            </View>
          </View>
          <Text className="text-xl font-bold text-gray-900">{resolvedCount}</Text>
        </View>
      </View>

      {/* Moderation Scope Switcher */}
      <View className="flex-row items-center gap-1.5 bg-gray-100 p-1 rounded-xl self-start mb-4">
        <Pressable
          onPress={() => setActiveScope("community")}
          className={`px-3.5 py-2 rounded-lg flex-row items-center gap-1.5 cursor-pointer ${
            activeScope === "community" ? "bg-white shadow-2xs" : "bg-transparent"
          }`}
        >
          <Ionicons
            name="chatbubbles-outline"
            size={13}
            color={activeScope === "community" ? "#EA5410" : "#6B7280"}
          />
          <Text
            className={`text-xs font-bold ${
              activeScope === "community" ? "text-[#EA5410]" : "text-gray-600"
            }`}
          >
            Community Reports ({reports.length})
          </Text>
        </Pressable>

        <Pressable
          onPress={() => setActiveScope("remittance")}
          className={`px-3.5 py-2 rounded-lg flex-row items-center gap-1.5 cursor-pointer ${
            activeScope === "remittance" ? "bg-white shadow-2xs" : "bg-transparent"
          }`}
        >
          <Ionicons
            name="cash-outline"
            size={13}
            color={activeScope === "remittance" ? "#EA5410" : "#6B7280"}
          />
          <Text
            className={`text-xs font-bold ${
              activeScope === "remittance" ? "text-[#EA5410]" : "text-gray-600"
            }`}
          >
            Rider Cash Reports ({remittanceReports.length})
          </Text>
        </Pressable>
      </View>

      {/* Reports List */}
      <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
        {isLoading ? (
          <View className="py-14 items-center justify-center">
            <ActivityIndicator size="small" color="#EA5410" />
            <Text className="text-[11px] font-semibold text-gray-500 mt-2">Loading reports...</Text>
          </View>
        ) : activeScope === "remittance" ? (
          remittanceReports.length === 0 ? (
            <View className="bg-white p-12 rounded-2xl border border-gray-200/80 items-center justify-center shadow-2xs">
              <Ionicons name="checkmark-done-circle-outline" size={32} color="#047857" />
              <Text className="text-gray-900 font-bold text-sm mt-2.5">No Rider Cash Reports</Text>
              <Text className="text-gray-400 text-[11px] mt-1 text-center max-w-xs">
                All unremitted COD cash reports have been reviewed.
              </Text>
            </View>
          ) : (
            <View className="gap-3.5 pb-6">
              {remittanceReports.map((rep) => (
                <View
                  key={rep.id}
                  className="bg-white p-4 lg:p-5 rounded-2xl shadow-2xs border border-gray-200/80"
                >
                  <View className="flex-row items-center justify-between gap-2 flex-wrap mb-2">
                    <View className="flex-row items-center gap-2 flex-wrap">
                      <View className="px-2.5 py-0.5 rounded-full bg-rose-100 border border-rose-200">
                        <Text className="text-[10px] font-bold uppercase text-rose-800">
                          Unremitted Cash
                        </Text>
                      </View>
                      <Text className="text-xs font-bold text-gray-900">{rep.order_number}</Text>
                      <Text className="text-xs font-extrabold text-[#EA5410]">
                        ₱{(rep.amount_centavos / 100).toFixed(2)}
                      </Text>
                    </View>
                    <Text className="text-gray-400 text-[11px] font-medium">
                      {new Date(rep.created_at).toLocaleDateString()}{" "}
                      {new Date(rep.created_at).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </Text>
                  </View>

                  <Text className="text-xs font-bold text-gray-900">
                    Store: <Text className="text-[#EA5410]">{rep.store_name}</Text> · Rider:{" "}
                    <Text className="text-gray-800">{rep.rider_name}</Text>
                    {rep.rider_email ? ` (${rep.rider_email})` : ""}
                  </Text>

                  <View className="bg-gray-50 p-3 rounded-xl border border-gray-100 mt-2">
                    <Text className="text-xs font-semibold text-gray-800">{rep.reason}</Text>
                    {rep.details ? (
                      <Text className="text-xs text-gray-600 mt-1 leading-relaxed">
                        {rep.details}
                      </Text>
                    ) : null}
                  </View>

                  <View className="flex-row flex-wrap gap-2 mt-4 pt-3 border-t border-gray-100">
                    <Pressable
                      disabled={actionInProgress === rep.id || !rep.rider_id}
                      onPress={() =>
                        setConfirmState({ scope: "remittance", report: rep, action: "suspend_rider" })
                      }
                      className="px-3.5 py-2 bg-rose-600 rounded-lg hover:bg-rose-700 transition-colors cursor-pointer"
                    >
                      <Text className="text-white font-semibold text-xs">Suspend Rider</Text>
                    </Pressable>

                    <Pressable
                      disabled={actionInProgress === rep.id}
                      onPress={() =>
                        setConfirmState({ scope: "remittance", report: rep, action: "mark_settled" })
                      }
                      className="px-3.5 py-2 bg-emerald-600 rounded-lg hover:bg-emerald-700 transition-colors cursor-pointer"
                    >
                      <Text className="text-white font-semibold text-xs">Mark Cash Settled</Text>
                    </Pressable>

                    <Pressable
                      disabled={actionInProgress === rep.id}
                      onPress={() =>
                        setConfirmState({ scope: "remittance", report: rep, action: "dismiss" })
                      }
                      className="px-3.5 py-2 bg-gray-100 rounded-lg hover:bg-gray-200 border border-gray-200 transition-colors cursor-pointer"
                    >
                      <Text className="text-gray-700 font-semibold text-xs">Dismiss</Text>
                    </Pressable>
                  </View>
                </View>
              ))}
            </View>
          )
        ) : reports.length === 0 ? (
          <View className="bg-white p-12 rounded-2xl border border-gray-200/80 items-center justify-center shadow-2xs">
            <Ionicons name="checkmark-done-circle-outline" size={32} color="#047857" />
            <Text className="text-gray-900 font-bold text-sm mt-2.5">No Pending Reports</Text>
            <Text className="text-gray-400 text-[11px] mt-1 text-center max-w-xs">
              All reported community posts have been reviewed.
            </Text>
          </View>
        ) : (
          <View className="gap-3.5 pb-6">
            {reports.map((report) => (
              <View
                key={report.id}
                className="bg-white p-4 lg:p-5 rounded-2xl shadow-2xs border border-gray-200/80 flex-col lg:flex-row gap-4"
              >
                <View className="flex-1 justify-between">
                  <View>
                    <View className="flex-row items-center gap-2 mb-1.5 flex-wrap">
                      <View className="px-2.5 py-0.5 rounded-full bg-rose-100 border border-rose-200">
                        <Text className="text-[10px] font-bold uppercase text-rose-800">
                          {report.reason}
                        </Text>
                      </View>
                      <Text className="text-gray-400 text-[11px] font-medium">
                        • {new Date(report.createdAt).toLocaleDateString()}{" "}
                        {new Date(report.createdAt).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </Text>
                    </View>

                    <Text className="text-sm font-bold text-gray-900 mb-1.5">
                      Author: <Text className="text-[#EA5410]">{report.postAuthor}</Text>
                    </Text>
                    <View className="bg-gray-50 p-3 rounded-xl border border-gray-100 mb-2">
                      <Text className="text-xs text-gray-700 leading-relaxed italic">
                        "{report.postContent}"
                      </Text>
                    </View>
                    <Text className="text-[11px] text-gray-400 font-medium">
                      Reported by: {report.reporterName || "Community Member"}
                      {report.details ? ` (${report.details})` : ""}
                    </Text>
                  </View>

                  {/* Action Row */}
                  <View className="flex-row flex-wrap gap-2 mt-4 pt-3 border-t border-gray-100">
                    <Pressable
                      disabled={actionInProgress === report.id}
                      onPress={() =>
                        setConfirmState({ scope: "community", reportId: report.id, action: "delete" })
                      }
                      className="px-3.5 py-2 bg-rose-600 rounded-lg hover:bg-rose-700 active:bg-rose-800 transition-colors flex-1 md:flex-none items-center shadow-2xs"
                    >
                      <Text className="text-white font-semibold text-xs">Delete Post</Text>
                    </Pressable>

                    <Pressable
                      disabled={actionInProgress === report.id}
                      onPress={() =>
                        setConfirmState({ scope: "community", reportId: report.id, action: "hide" })
                      }
                      className="px-3.5 py-2 bg-amber-600 rounded-lg hover:bg-amber-700 active:bg-amber-800 transition-colors flex-1 md:flex-none items-center shadow-2xs"
                    >
                      <Text className="text-white font-semibold text-xs">Hide Post</Text>
                    </Pressable>

                    <Pressable
                      disabled={actionInProgress === report.id}
                      onPress={() =>
                        setConfirmState({ scope: "community", reportId: report.id, action: "dismiss" })
                      }
                      className="px-3.5 py-2 bg-gray-100 rounded-lg hover:bg-gray-200 active:bg-gray-300 transition-colors flex-1 md:flex-none items-center border border-gray-200"
                    >
                      <Text className="text-gray-700 font-semibold text-xs">Dismiss</Text>
                    </Pressable>
                  </View>
                </View>
              </View>
            ))}
          </View>
        )}
      </ScrollView>

      <AdminConfirmModal
        visible={Boolean(confirmState)}
        title={
          confirmState?.scope === "remittance"
            ? confirmState.action === "suspend_rider"
              ? "Suspend Rider"
              : confirmState.action === "mark_settled"
                ? "Mark Cash Settled"
                : "Dismiss Report"
            : confirmState?.action === "delete"
              ? "Delete Reported Post"
              : confirmState?.action === "hide"
                ? "Hide Reported Post"
                : "Dismiss Report"
        }
        message={
          confirmState?.scope === "remittance"
            ? confirmState.action === "suspend_rider"
              ? `Suspend ${confirmState.report.rider_name}'s courier access for failing to remit ₱${(
                  confirmState.report.amount_centavos / 100
                ).toFixed(2)} on ${confirmState.report.order_number}?`
              : confirmState.action === "mark_settled"
                ? `Mark order ${confirmState.report.order_number} (₱${(
                    confirmState.report.amount_centavos / 100
                  ).toFixed(2)}) as cash settled?`
                : `Dismiss this rider cash report for ${confirmState.report.order_number}?`
            : confirmState?.action === "delete"
              ? "Are you sure you want to permanently delete this community post?"
              : confirmState?.action === "hide"
                ? "Are you sure you want to hide this post from the community feed?"
                : "Are you sure you want to dismiss this moderation report?"
        }
        confirmLabel={
          confirmState?.scope === "remittance"
            ? confirmState.action === "suspend_rider"
              ? "Suspend Rider"
              : confirmState.action === "mark_settled"
                ? "Mark Settled"
                : "Dismiss"
            : confirmState?.action === "delete"
              ? "Delete Post"
              : confirmState?.action === "hide"
                ? "Hide Post"
                : "Dismiss"
        }
        tone={
          (confirmState?.scope === "remittance" && confirmState.action === "suspend_rider") ||
          (confirmState?.scope === "community" && confirmState.action === "delete")
            ? "danger"
            : confirmState?.scope === "remittance" && confirmState.action === "mark_settled"
              ? "success"
              : "primary"
        }
        icon={
          confirmState?.scope === "remittance"
            ? confirmState.action === "suspend_rider"
              ? "ban-outline"
              : confirmState.action === "mark_settled"
                ? "checkmark-circle-outline"
                : "checkmark-done-outline"
            : confirmState?.action === "delete"
              ? "trash-outline"
              : confirmState?.action === "hide"
                ? "eye-off-outline"
                : "checkmark-done-outline"
        }
        loading={Boolean(
          confirmState &&
            actionInProgress ===
              (confirmState.scope === "remittance"
                ? confirmState.report.id
                : confirmState.reportId)
        )}
        onCancel={() => setConfirmState(null)}
        onConfirm={handleConfirmAction}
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
