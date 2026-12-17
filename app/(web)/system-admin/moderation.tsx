import React, { useState, useEffect } from "react";
import { View, Text, Pressable, ScrollView, ActivityIndicator, Image, TextInput } from "react-native";
import { FontAwesome6, Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams } from "expo-router";
import {
  fetchAdminModerationReportsWithStatus,
  moderateReportedPost,
  ModerationReport,
} from "../../../services/community";
import {
  fetchAdminRemittanceReportsWithStatus,
  fetchAdminSupportCaseDetail,
  fetchAdminSupportHistory,
  fetchAdminSupportQueue,
  fetchCodReinstatementRequests,
  resolveAdminNoShowDispute,
  resolveAdminRemittanceReport,
  resolveAdminSupportCase,
  resolveCodReinstatementRequest,
  subscribeToAdminCodReviews,
  subscribeToAdminSupportCases,
  type CodReinstatementRequest,
  type RemittanceReportResolutionAction,
  type RiderRemittanceReportItem,
  type SupportCaseDetail,
  type SupportQueueItem,
} from "../../../services/admin";
import { formatCodPauseDate } from "../../../lib/cod-policy";
import { NO_SHOW_COMPENSATION_STATUS_LABELS } from "../../../lib/no-show-compensation-policy";
import { NotificationBanner, type BannerMessage } from "../../../components/ui/NotificationBanner";
import { AdminConfirmModal } from "../../../components/admin/AdminConfirmModal";
import { ActionSuccessModal } from "../../../components/ui/ActionSuccessModal";

type ModerationScope = "community" | "remittance" | "cod" | "support";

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
    }
  | {
      scope: "cod";
      request: CodReinstatementRequest;
      action: "approve" | "reject";
    }
  | {
      scope: "support";
      caseId: string;
      compId: string | null;
    };

const SUPPORT_CASE_TYPE_LABELS: Record<string, string> = {
  no_show_report: "No-show dispute",
  no_show_compensation: "No-show fee dispute",
  rider_conduct: "Driver conduct",
  store_conduct: "Store conduct",
  delivery_issue: "Delivery issue",
  remittance: "Remittance",
  community: "Community",
  cod_reinstatement: "COD reinstatement",
  reservation_no_show: "Reservation No-Show",
  reservation_issue: "Reservation Issue",
  other: "Other",
};

function formatSupportPesos(centavos: number | null | undefined): string {
  if (typeof centavos !== "number") return "—";
  return `₱${(centavos / 100).toFixed(2)}`;
}

function formatCodSubmittedAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-PH", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export default function ModerationPage() {
  const { scope: scopeParam } = useLocalSearchParams<{ scope?: string }>();
  const [activeScope, setActiveScope] = useState<ModerationScope>(
    scopeParam === "remittance" || scopeParam === "cod" || scopeParam === "support"
      ? scopeParam
      : "community"
  );
  const [supportCases, setSupportCases] = useState<SupportQueueItem[]>([]);
  const [selectedCase, setSelectedCase] = useState<SupportCaseDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [rulingNote, setRulingNote] = useState("");
  const [reportedFinding, setReportedFinding] = useState<"no_violation" | "minor" | "major">(
    "no_violation"
  );
  const [reporterFinding, setReporterFinding] = useState<
    "valid" | "unfounded_good_faith" | "proven_false"
  >("valid");
  const [reporterSeverity, setReporterSeverity] = useState<"minor" | "major">("minor");
  const [reverseStrike, setReverseStrike] = useState(false);
  const [compDecision, setCompDecision] = useState<"pay_rider" | "deny" | "inconclusive_pay">(
    "pay_rider"
  );
  const [rulingBusy, setRulingBusy] = useState(false);
  const [reports, setReports] = useState<ModerationReport[]>([]);
  const [remittanceReports, setRemittanceReports] = useState<RiderRemittanceReportItem[]>([]);
  const [codRequests, setCodRequests] = useState<CodReinstatementRequest[]>([]);
  const [supportHistory, setSupportHistory] = useState<SupportQueueItem[]>([]);
  const [scopeFilters, setScopeFilters] = useState<Record<ModerationScope, "pending" | "history">>({
    community: "pending",
    remittance: "pending",
    cod: "pending",
    support: "pending",
  });
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [actionInProgress, setActionInProgress] = useState<string | null>(null);
  const [resolvedCount, setResolvedCount] = useState<number>(0);
  const [banner, setBanner] = useState<BannerMessage | null>(null);
  const [confirmState, setConfirmState] = useState<ModerationConfirmState | null>(null);
  const [successPrompt, setSuccessPrompt] = useState<{ title: string; message: string } | null>(
    null
  );

  const loadReports = async (showLoading = true) => {
    if (showLoading) setIsLoading(true);
    try {
      const [communityRes, remittanceRes, codRes, supportRes, supportHistoryRes] = await Promise.all([
        fetchAdminModerationReportsWithStatus(),
        fetchAdminRemittanceReportsWithStatus(),
        fetchCodReinstatementRequests(),
        fetchAdminSupportQueue(100),
        fetchAdminSupportHistory(100),
      ]);

      if (communityRes.error) {
        setReports([]);
      } else {
        setReports(communityRes.reports);
      }

      if (remittanceRes.error) {
        setRemittanceReports([]);
      } else {
        setRemittanceReports(remittanceRes.data);
      }

      if (codRes.error) {
        setCodRequests([]);
      } else {
        setCodRequests(codRes.data);
      }

      if (supportRes.error) {
        setSupportCases([]);
      } else {
        setSupportCases(supportRes.data);
      }

      if (supportHistoryRes.error) {
        setSupportHistory([]);
      } else {
        setSupportHistory(supportHistoryRes.data);
      }

      setResolvedCount(
        (communityRes.error
          ? 0
          : communityRes.reports.filter((r) => r.status !== "pending").length) +
          remittanceRes.data.filter((r) => r.status !== "pending").length +
          codRes.data.filter((r) => r.status !== "pending").length +
          supportHistoryRes.data.length
      );

      if (communityRes.error) {
        setBanner({
          type: "error",
          message: `Could not load moderation reports: ${communityRes.error}`,
        });
      } else if (remittanceRes.error) {
        setBanner({
          type: "error",
          message: `Could not load rider cash reports: ${remittanceRes.error}`,
        });
      } else if (codRes.error) {
        setBanner({
          type: "error",
          message: `Could not load COD reviews: ${codRes.error}`,
        });
      } else if (supportRes.error) {
        setBanner({
          type: "error",
          message: `Could not load Support cases: ${supportRes.error}`,
        });
      }
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "Could not load moderation reports.";
      setReports([]);
      setRemittanceReports([]);
      setCodRequests([]);
      setSupportCases([]);
      setSupportHistory([]);
      setResolvedCount(0);
      setBanner({
        type: "error",
        message,
      });
    } finally {
      if (showLoading) setIsLoading(false);
    }
  };

  useEffect(() => {
    if (
      scopeParam === "remittance" ||
      scopeParam === "cod" ||
      scopeParam === "community" ||
      scopeParam === "support"
    ) {
      setActiveScope(scopeParam);
      setSelectedCase(null);
    }
  }, [scopeParam]);

  useEffect(() => {
    void loadReports();
    const unsubscribe = subscribeToAdminCodReviews(() => {
      void loadReports(false);
    });
    const unsubscribeSupport = subscribeToAdminSupportCases(() => {
      void loadReports(false);
    });
    return () => {
      unsubscribe();
      unsubscribeSupport();
    };
  }, []);

  const openSupportCaseDetail = async (item: SupportQueueItem) => {
    setLoadingDetail(true);
    try {
      const res = await fetchAdminSupportCaseDetail(item.id);
      if (res.error || !res.data) {
        setBanner({
          type: "error",
          message: res.error || "Could not load the Support case evidence.",
        });
        return;
      }
      setSelectedCase(res.data);
      setRulingNote("");
      setReportedFinding("no_violation");
      setReporterFinding("valid");
      setReporterSeverity("minor");
      setReverseStrike(false);
      setCompDecision("pay_rider");
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleConfirmAction = async () => {
    if (!confirmState) return;

    if (confirmState.scope === "support") {
      const { caseId, compId } = confirmState;
      setActionInProgress(caseId);
      setRulingBusy(true);
      try {
        const reportedSeverity =
          reportedFinding === "no_violation" ? null : reportedFinding;
        const reporterFaultSeverity =
          reporterFinding === "proven_false" ? reporterSeverity : null;
        const res =
          compId !== null
            ? await resolveAdminNoShowDispute(compId, {
                decision: compDecision,
                faultSeverity: reportedSeverity,
                reporterFinding,
                reporterFaultSeverity,
                note: rulingNote.trim(),
                reverseStrike,
              })
            : await resolveAdminSupportCase(caseId, {
                reportedFinding,
                reporterFinding,
                reportedFaultSeverity: reportedSeverity,
                reporterFaultSeverity,
                reverseStrike,
                note: rulingNote.trim(),
              });
        setConfirmState(null);
        if (!res.success) {
          setBanner({
            type: "error",
            message: res.error || "Failed to resolve the Support case.",
          });
          return;
        }
        setSelectedCase(null);
        setRulingNote("");
        void loadReports(false);
        setSuccessPrompt({
          title: "Support Case Ruled",
          message:
            "The ruling was recorded and each party was notified of their own outcome.",
        });
      } finally {
        setActionInProgress(null);
        setRulingBusy(false);
      }
      return;
    }

    if (confirmState.scope === "cod") {
      const { request, action } = confirmState;
      setActionInProgress(request.id);
      try {
        const res = await resolveCodReinstatementRequest(request.id, action === "approve");
        setConfirmState(null);
        if (!res.success) {
          setBanner({
            type: "error",
            message: res.error || "Failed to resolve the COD review.",
          });
          return;
        }
        setCodRequests((prev) =>
          prev.map((r) =>
            r.id === request.id
              ? {
                  ...r,
                  status: action === "approve" ? "approved" : "rejected",
                  resolved_at: new Date().toISOString(),
                }
              : r
          )
        );
        setResolvedCount((c) => c + 1);
        setSuccessPrompt({
          title: action === "approve" ? "COD Delivery Restored" : "Review Declined",
          message:
            action === "approve"
              ? `${request.display_name || "This customer"} can use COD delivery again. The strike record is now clear.`
              : `${request.display_name || "This customer"} keeps the pause until its end date. The customer was notified.`,
        });
      } finally {
        setActionInProgress(null);
      }
      return;
    }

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
        setRemittanceReports((prev) =>
          prev.map((r) =>
            r.id === report.id
              ? {
                  ...r,
                  status: action === "dismiss" ? "dismissed" : "resolved",
                  admin_action: action,
                  resolved_at: new Date().toISOString(),
                }
              : r
          )
        );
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
        setReports((prev) =>
          prev.map((r) =>
            r.postId === targetReport.postId
              ? { ...r, status: "resolved", actionTaken: action }
              : r
          )
        );
      } else {
        setReports((prev) =>
          prev.map((r) =>
            r.id === reportId
              ? {
                  ...r,
                  status: action === "dismiss" ? "dismissed" : "resolved",
                  actionTaken: action,
                }
              : r
          )
        );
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

  const pendingCommunityReports = reports.filter((r) => r.status === "pending");
  const visibleCommunityReports =
    scopeFilters.community === "pending"
      ? pendingCommunityReports
      : reports.filter((r) => r.status !== "pending");

  const pendingRemittanceReports = remittanceReports.filter((r) => r.status === "pending");
  const visibleRemittanceReports =
    scopeFilters.remittance === "pending"
      ? pendingRemittanceReports
      : remittanceReports.filter((r) => r.status !== "pending");

  const pendingCodRequests = codRequests.filter((r) => r.status === "pending");
  const visibleCodRequests =
    scopeFilters.cod === "pending"
      ? pendingCodRequests
      : codRequests.filter((r) => r.status !== "pending");

  const visibleSupportCases =
    scopeFilters.support === "pending" ? supportCases : supportHistory;

  const activeScopeFilter = scopeFilters[activeScope];
  const activeScopePendingCount =
    activeScope === "community"
      ? pendingCommunityReports.length
      : activeScope === "remittance"
        ? pendingRemittanceReports.length
        : activeScope === "cod"
          ? pendingCodRequests.length
          : supportCases.length;
  const activeScopeHistoryCount =
    activeScope === "community"
      ? reports.length - pendingCommunityReports.length
      : activeScope === "remittance"
        ? remittanceReports.length - pendingRemittanceReports.length
        : activeScope === "cod"
          ? codRequests.length - pendingCodRequests.length
          : supportHistory.length;

  const renderSupportDetail = () => {
    if (!selectedCase) return null;
    const caseRow = selectedCase.case;
    const comp = selectedCase.compensation;
    const order = selectedCase.order;
    const reservation = selectedCase.reservation ?? null;
    const store = selectedCase.store;
    const isCompDispute = caseRow.case_type === "no_show_compensation" && comp !== null;
    const isResolved = caseRow.status === "resolved";
    const fmtTs = (value: unknown): string =>
      typeof value === "string" && value
        ? new Date(value).toLocaleString()
        : "—";

    const segmented = (
      options: Array<{ value: string; label: string }>,
      current: string,
      onSelect: (value: string) => void
    ) => (
      <View className="flex-row flex-wrap gap-1.5">
        {options.map((option) => {
          const selected = current === option.value;
          return (
            <Pressable
              key={option.value}
              onPress={() => onSelect(option.value)}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              className={`px-2.5 py-1.5 rounded-lg border ${
                selected
                  ? "bg-[#EA5410] border-[#EA5410] cursor-pointer"
                  : "bg-white border-gray-200 hover:bg-gray-50 cursor-pointer"
              }`}
            >
              <Text className={`text-[11px] font-bold ${selected ? "text-white" : "text-gray-700"}`}>
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    );

    const partyCard = (
      title: string,
      party: SupportCaseDetail["reporter"],
      faults: SupportCaseDetail["reporter_faults"],
      extraLine: string | null
    ) => (
      <View className="flex-1 min-w-[260px] bg-white p-4 rounded-2xl border border-gray-200/80">
        <Text className="text-[10px] font-bold uppercase tracking-wider text-gray-400">{title}</Text>
        {party ? (
          <View className="mt-1.5 gap-0.5">
            <Text className="text-sm font-bold text-gray-900">{party.display_name || "—"}</Text>
            <Text className="text-[11px] text-gray-500">
              {party.contact_phone || "No phone"} · Account: {party.account_status || "—"}
            </Text>
            <Text className="text-[11px] text-gray-500">
              COD strikes: {party.cod_strikes} · COD eligible: {party.cod_eligible ? "yes" : "no"}
              {formatCodPauseDate(party.cod_suspended_until)
                ? ` · Paused until ${formatCodPauseDate(party.cod_suspended_until)}`
                : ""}
            </Text>
          </View>
        ) : (
          <Text className="text-xs text-gray-500 mt-1.5">{extraLine || "—"}</Text>
        )}
        {extraLine && party ? (
          <Text className="text-[11px] text-gray-500 mt-0.5">{extraLine}</Text>
        ) : null}
        <Text className="text-[10px] font-bold uppercase tracking-wider text-gray-400 mt-3 mb-1.5">
          Fault history
        </Text>
        {faults.length === 0 ? (
          <Text className="text-[11px] text-gray-400">No faults recorded.</Text>
        ) : (
          <View className="gap-1.5">
            {faults.map((fault) => (
              <View key={fault.id} className="bg-gray-50 border border-gray-100 rounded-lg px-2.5 py-2">
                <Text className="text-[11px] font-bold text-gray-800">
                  {fault.domain} · {fault.severity}
                  {fault.cleared_at ? " · cleared" : ""}
                  {fault.review_status === "pending_review" ? " · review pending" : ""}
                </Text>
                <Text className="text-[11px] text-gray-600 leading-relaxed">{fault.ruling_summary}</Text>
                <Text className="text-[10px] text-gray-400">{fmtTs(fault.created_at)}</Text>
              </View>
            ))}
          </View>
        )}
      </View>
    );

    return (
      <View className="pb-6 gap-3.5">
        <Pressable
          onPress={() => setSelectedCase(null)}
          className="flex-row items-center gap-1 self-start px-3 py-2 bg-white border border-gray-200 rounded-lg hover:bg-gray-50 cursor-pointer"
        >
          <Ionicons name="chevron-back" size={14} color="#374151" />
          <Text className="text-xs font-bold text-gray-700">Back to Support queue</Text>
        </Pressable>

        <View className="bg-white p-4 lg:p-5 rounded-2xl border border-gray-200/80">
          <View className="flex-row items-center gap-2 flex-wrap mb-2">
            <View className="px-2.5 py-0.5 rounded-full bg-orange-100 border border-orange-200">
              <Text className="text-[10px] font-bold uppercase text-orange-800">
                {SUPPORT_CASE_TYPE_LABELS[caseRow.case_type] || caseRow.case_type}
              </Text>
            </View>
            <Text className="text-xs font-bold text-gray-900">
              Case #{caseRow.id.slice(0, 8).toUpperCase()} · {caseRow.status}
            </Text>
            <Text className="text-gray-400 text-[11px] font-medium">{fmtTs(caseRow.created_at)}</Text>
          </View>
          <Text className="text-xs font-bold text-gray-900">{caseRow.reason_category}</Text>
          <View className="bg-gray-50 p-3 rounded-xl border border-gray-100 mt-2">
            <Text className="text-xs text-gray-700 leading-relaxed">{caseRow.details}</Text>
          </View>
          {caseRow.evidence_url ? (
            <Text className="text-[11px] text-gray-500 mt-2">Evidence: {caseRow.evidence_url}</Text>
          ) : null}
        </View>

        <View className="flex-row flex-wrap gap-3.5">
          {partyCard(
            "Reporter",
            selectedCase.reporter,
            selectedCase.reporter_faults,
            selectedCase.reporter_pattern
              ? `Report pattern: ${selectedCase.reporter_pattern.unfounded_90d} unfounded (90d) · ${selectedCase.reporter_pattern.proven_false_90d} proven-false (90d) · ${selectedCase.reporter_pattern.resolved_total} resolved total`
              : null
          )}
          {partyCard(
            "Reported party",
            selectedCase.against,
            selectedCase.against_faults,
            selectedCase.against
              ? selectedCase.against_pattern
                ? `Fault pattern: ${selectedCase.against_pattern.minor_90d} minor (90d) · ${selectedCase.against_pattern.major_total} major · ${selectedCase.against_pattern.pending_review} review pending`
                : null
              : store
                ? `Store: ${store.name || "—"}${store.no_show_food_policy ? ` · food policy: ${store.no_show_food_policy}` : ""}`
                : null
          )}
        </View>

        {order ? (
          <View className="bg-white p-4 lg:p-5 rounded-2xl border border-gray-200/80 gap-2">
            <Text className="text-[10px] font-bold uppercase tracking-wider text-gray-400">Order evidence</Text>
            <Text className="text-xs font-bold text-gray-900">
              {order.order_number || "Order"} · {order.status || "—"} · {formatSupportPesos(order.total_centavos)}
            </Text>
            <Text className="text-[11px] text-gray-500">
              {"Food subtotal: "}{formatSupportPesos(order.subtotal_centavos)}
              {" · Delivery fee: "}{formatSupportPesos(order.delivery_fee_centavos)}
              {store?.name ? ` · Store: ${store.name}` : ""}
            </Text>
            {[
              ["Placed", order.created_at],
              ["Accepted", order.accepted_at],
              ["Preparing", order.preparing_at],
              ["Ready for pickup", order.ready_for_pickup_at],
              ["Out for delivery", order.out_for_delivery_at],
              ["Delivered", order.delivered_at],
              ["Cancelled", order.cancelled_at],
            ]
              .filter(([, value]) => typeof value === "string" && value)
              .map(([label, value]) => (
                <Text key={label as string} className="text-[11px] text-gray-500">
                  {String(label)}: {fmtTs(value)}
                </Text>
              ))}
            {typeof order.customer_latitude === "number" ? (
              <Text className="text-[11px] text-gray-500">
                Customer pinpoint: {order.customer_latitude.toFixed(5)}, {order.customer_longitude?.toFixed(5)}
                {typeof order.courier_latitude === "number"
                  ? ` · Rider last location: ${order.courier_latitude.toFixed(5)}, ${order.courier_longitude?.toFixed(5)}`
                  : ""}
              </Text>
            ) : null}
            {order.notes ? (
              <View className="bg-gray-50 p-3 rounded-xl border border-gray-100">
                <Text className="text-[11px] text-gray-600 leading-relaxed">{order.notes}</Text>
              </View>
            ) : null}
          </View>
        ) : null}

        {reservation ? (
          <View className="bg-white p-4 lg:p-5 rounded-2xl border border-gray-200/80 gap-2">
            <Text className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
              Reservation evidence
            </Text>
            <Text className="text-xs font-bold text-gray-900">
              {reservation.reservation_number || "Reservation"} · {reservation.status || "—"} ·{" "}
              {reservation.reservation_date || ""} {reservation.reservation_time || ""} · Party of{" "}
              {reservation.party_size ?? "—"}
            </Text>
            <Text className="text-[11px] text-gray-500">
              Guest: {reservation.customer_name || "—"}
              {reservation.customer_phone ? ` · ${reservation.customer_phone}` : ""}
              {reservation.seating_preference ? ` · Seating: ${reservation.seating_preference}` : ""}
              {store?.name ? ` · Store: ${store.name}` : ""}
            </Text>
            {reservation.special_notes ? (
              <Text className="text-[11px] text-gray-600 leading-relaxed">
                Customer notes: {reservation.special_notes}
              </Text>
            ) : null}
            {reservation.store_notes ? (
              <View className="bg-gray-50 p-3 rounded-xl border border-gray-100">
                <Text className="text-[11px] text-gray-600 leading-relaxed">{reservation.store_notes}</Text>
              </View>
            ) : null}
          </View>
        ) : null}

        {comp ? (
          <View className="bg-white p-4 lg:p-5 rounded-2xl border border-gray-200/80 gap-2">
            <View className="flex-row items-center gap-2 flex-wrap">
              <Text className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                No-show trip fee evidence
              </Text>
              <View className="px-2 py-0.5 rounded-full bg-orange-100 border border-orange-200">
                <Text className="text-[10px] font-bold text-orange-800">
                  {(NO_SHOW_COMPENSATION_STATUS_LABELS as Record<string, string>)[comp.status] ||
                    comp.status}
                </Text>
              </View>
            </View>
            <Text className="text-[11px] text-gray-500">
              {"Trip fee: "}{formatSupportPesos(comp.amount_centavos)}
              {" · Food total: "}{formatSupportPesos(comp.food_total_centavos)}
              {comp.disposition_action ? ` · Disposition: ${comp.disposition_action}` : ""}
              {comp.disposition_source ? ` (${comp.disposition_source})` : ""}
            </Text>
            {comp.return_checkin_at ? (
              <Text className="text-[11px] text-gray-500">
                Return check-in: {fmtTs(comp.return_checkin_at)}
                {typeof comp.return_lat === "number"
                  ? ` · GPS ${comp.return_lat.toFixed(5)}, ${comp.return_lng?.toFixed(5)}`
                  : ""}
                {comp.return_photo_sha256 ? ` · photo hash ${comp.return_photo_sha256.slice(0, 12)}…` : ""}
              </Text>
            ) : null}
            {comp.return_photo_url ? (
              <Image
                source={{ uri: comp.return_photo_url }}
                style={{ width: "100%", maxWidth: 480, height: 180, borderRadius: 12 }}
                resizeMode="cover"
              />
            ) : null}
            {comp.payout_checkin_at ? (
              <Text className="text-[11px] text-gray-500">
                Payout check-in: {fmtTs(comp.payout_checkin_at)}
                {comp.rider_paid_at ? ` · Paid: ${fmtTs(comp.rider_paid_at)}` : ""}
              </Text>
            ) : null}
            {comp.expires_at ? (
              <Text className="text-[11px] text-gray-500">Payable expires: {fmtTs(comp.expires_at)}</Text>
            ) : null}
            {comp.dispute_details ? (
              <View className="bg-rose-50 p-3 rounded-xl border border-rose-100">
                <Text className="text-[11px] text-rose-800 leading-relaxed">
                  Dispute{comp.dispute_reason ? ` (${comp.dispute_reason})` : ""}: {comp.dispute_details}
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}

        {!isResolved ? (
          <View className="bg-white p-4 lg:p-5 rounded-2xl border border-gray-200/80 gap-3.5">
            <Text className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
              Bilateral ruling
            </Text>

            {isCompDispute ? (
              <View className="gap-1.5">
                <Text className="text-xs font-bold text-gray-800">Trip fee decision</Text>
                {segmented(
                  [
                    { value: "pay_rider", label: "Pay rider" },
                    { value: "deny", label: "Deny" },
                    { value: "inconclusive_pay", label: "Inconclusive — pay rider" },
                  ],
                  compDecision,
                  (value) => setCompDecision(value as typeof compDecision)
                )}
              </View>
            ) : null}

            <View className="gap-1.5">
              <Text className="text-xs font-bold text-gray-800">Reported party finding</Text>
              {segmented(
                [
                  { value: "no_violation", label: "No violation" },
                  { value: "minor", label: "Minor fault" },
                  { value: "major", label: "Major fault" },
                ],
                reportedFinding,
                (value) => setReportedFinding(value as typeof reportedFinding)
              )}
            </View>

            <View className="gap-1.5">
              <Text className="text-xs font-bold text-gray-800">Reporter finding</Text>
              {segmented(
                [
                  { value: "valid", label: "Valid report" },
                  { value: "unfounded_good_faith", label: "Unfounded but good faith" },
                  { value: "proven_false", label: "Proven false" },
                ],
                reporterFinding,
                (value) => setReporterFinding(value as typeof reporterFinding)
              )}
              {reporterFinding === "proven_false" ? (
                <View className="gap-1.5 mt-1">
                  <Text className="text-[11px] font-bold text-gray-700">Reporter fault severity</Text>
                  {segmented(
                    [
                      { value: "minor", label: "Minor" },
                      { value: "major", label: "Major" },
                    ],
                    reporterSeverity,
                    (value) => setReporterSeverity(value as typeof reporterSeverity)
                  )}
                </View>
              ) : null}
            </View>

            {caseRow.case_type === "no_show_report" ||
            (isCompDispute && compDecision === "deny") ? (
              <Pressable
                onPress={() => setReverseStrike((prev) => !prev)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: reverseStrike }}
                className="flex-row items-center gap-2 cursor-pointer"
              >
                <View
                  className={`w-5 h-5 rounded border items-center justify-center ${
                    reverseStrike ? "bg-[#EA5410] border-[#EA5410]" : "bg-white border-gray-300"
                  }`}
                >
                  {reverseStrike ? <Ionicons name="checkmark" size={13} color="#FFFFFF" /> : null}
                </View>
                <Text className="text-xs font-semibold text-gray-700">
                  Reverse one COD strike on the customer (only if the no-show itself was proven fake)
                </Text>
              </Pressable>
            ) : null}

            <View className="gap-1.5">
              <Text className="text-xs font-bold text-gray-800">Decision note (required)</Text>
              <TextInput
                value={rulingNote}
                onChangeText={setRulingNote}
                placeholder="Explain the ruling based on the evidence above (at least 10 characters)..."
                placeholderTextColor="#9CA3AF"
                multiline
                numberOfLines={4}
                className="w-full bg-gray-50 border border-gray-200 rounded-xl p-3 text-xs text-gray-800 min-h-[96px] outline-none"
                textAlignVertical="top"
              />
              <Text className="text-[10px] text-gray-400">{rulingNote.trim().length}/1000 characters</Text>
            </View>

            <Pressable
              disabled={rulingBusy || loadingDetail}
              onPress={() => {
                if (rulingNote.trim().length < 10) {
                  setBanner({
                    type: "error",
                    message: "A decision note of at least 10 characters is required to rule.",
                  });
                  return;
                }
                setConfirmState({
                  scope: "support",
                  caseId: caseRow.id,
                  compId: isCompDispute ? comp.id : null,
                });
              }}
              className={`self-start px-4 py-2.5 rounded-lg ${
                rulingBusy ? "bg-gray-300" : "bg-[#EA5410] hover:bg-[#D04508] cursor-pointer"
              }`}
            >
              <Text className="text-xs font-bold text-white">
                {rulingBusy ? "Ruling..." : "Rule on this case"}
              </Text>
            </Pressable>
          </View>
        ) : (
          <View className="bg-white p-4 rounded-2xl border border-gray-200/80">
            <Text className="text-xs font-bold text-gray-800">
              Resolved — reported: {String(caseRow.reported_finding || "—")} · reporter:{" "}
              {String(caseRow.reporter_finding || "—")}
            </Text>
            {caseRow.resolution_summary ? (
              <Text className="text-[11px] text-gray-500 mt-1">{String(caseRow.resolution_summary)}</Text>
            ) : null}
          </View>
        )}
      </View>
    );
  };

  return (
    <View className="flex-1 p-4 lg:p-6 w-full max-w-6xl self-center">
      {/* Header */}
      <View className="mb-5">
        <Text className="text-xl lg:text-2xl font-bold text-gray-900 tracking-tight">
          Moderation
        </Text>
        <Text className="text-gray-500 text-xs mt-0.5">
          Review and resolve community reports, rider cash reports, COD reinstatement requests, and Support cases from customers, riders, and stores.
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
            {reports.length + remittanceReports.length + pendingCodRequests.length + supportCases.length}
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
            Community Reports ({pendingCommunityReports.length})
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
            Rider Cash Reports ({pendingRemittanceReports.length})
          </Text>
        </Pressable>

        <Pressable
          onPress={() => setActiveScope("cod")}
          className={`px-3.5 py-2 rounded-lg flex-row items-center gap-1.5 cursor-pointer ${
            activeScope === "cod" ? "bg-white shadow-2xs" : "bg-transparent"
          }`}
        >
          <Ionicons
            name="wallet-outline"
            size={13}
            color={activeScope === "cod" ? "#EA5410" : "#6B7280"}
          />
          <Text
            className={`text-xs font-bold ${
              activeScope === "cod" ? "text-[#EA5410]" : "text-gray-600"
            }`}
          >
            COD Reviews ({pendingCodRequests.length})
          </Text>
        </Pressable>

        <Pressable
          onPress={() => {
            setActiveScope("support");
            setSelectedCase(null);
          }}
          className={`px-3.5 py-2 rounded-lg flex-row items-center gap-1.5 cursor-pointer ${
            activeScope === "support" ? "bg-white shadow-2xs" : "bg-transparent"
          }`}
        >
          <FontAwesome6
            name="headset"
            size={12}
            color={activeScope === "support" ? "#EA5410" : "#6B7280"}
          />
          <Text
            className={`text-xs font-bold ${
              activeScope === "support" ? "text-[#EA5410]" : "text-gray-600"
            }`}
          >
            Support Cases ({supportCases.length})
          </Text>
        </Pressable>
      </View>

      {/* Unified Pending/History Sub-Filter across all tabs */}
      {!selectedCase ? (
        <View className="flex-row items-center gap-1 bg-gray-100 p-1 rounded-xl self-start mb-4">
          <Pressable
            onPress={() =>
              setScopeFilters((prev) => ({ ...prev, [activeScope]: "pending" }))
            }
            className={`h-7 px-3 rounded-lg items-center justify-center cursor-pointer ${
              activeScopeFilter === "pending" ? "bg-white shadow-2xs" : "bg-transparent"
            }`}
          >
            <Text
              className={`text-[11px] font-semibold ${
                activeScopeFilter === "pending" ? "text-[#EA5410]" : "text-gray-500"
              }`}
            >
              Pending{activeScopePendingCount > 0 ? ` (${activeScopePendingCount})` : ""}
            </Text>
          </Pressable>
          <Pressable
            onPress={() =>
              setScopeFilters((prev) => ({ ...prev, [activeScope]: "history" }))
            }
            className={`h-7 px-3 rounded-lg items-center justify-center cursor-pointer ${
              activeScopeFilter === "history" ? "bg-white shadow-2xs" : "bg-transparent"
            }`}
          >
            <Text
              className={`text-[11px] font-semibold ${
                activeScopeFilter === "history" ? "text-[#EA5410]" : "text-gray-500"
              }`}
            >
              History{activeScopeHistoryCount > 0 ? ` (${activeScopeHistoryCount})` : ""}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {/* Reports List */}
      {selectedCase ? (
        renderSupportDetail()
      ) : loadingDetail ? (
        <View className="py-14 items-center justify-center">
          <ActivityIndicator size="small" color="#EA5410" />
          <Text className="text-[11px] font-semibold text-gray-500 mt-2">Loading case evidence...</Text>
        </View>
      ) : (
      <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
        {isLoading ? (
          <View className="py-14 items-center justify-center">
            <ActivityIndicator size="small" color="#EA5410" />
            <Text className="text-[11px] font-semibold text-gray-500 mt-2">Loading reports...</Text>
          </View>
        ) : activeScope === "cod" ? (
          visibleCodRequests.length === 0 ? (
            <View className="bg-white p-12 rounded-2xl border border-gray-200/80 items-center justify-center shadow-2xs">
              <Ionicons
                name={scopeFilters.cod === "pending" ? "checkmark-done-circle-outline" : "time-outline"}
                size={32}
                color="#047857"
              />
              <Text className="text-gray-900 font-bold text-sm mt-2.5">
                {scopeFilters.cod === "pending" ? "No Pending COD Reviews" : "No Past COD Reviews"}
              </Text>
              <Text className="text-gray-400 text-[11px] mt-1 text-center max-w-xs">
                {scopeFilters.cod === "pending"
                  ? "Customer COD reinstatement requests appear here."
                  : "Resolved COD requests appear here."}
              </Text>
            </View>
          ) : (
            <View className="gap-3.5 pb-6">
              {visibleCodRequests.map((request) => {
                const pausedUntilLabel = formatCodPauseDate(request.cod_suspended_until);
                const isPending = request.status === "pending";
                return (
                  <View
                    key={request.id}
                    className="bg-white p-4 lg:p-5 rounded-2xl shadow-2xs border border-gray-200/80"
                  >
                    <View className="flex-row items-center justify-between gap-2 flex-wrap mb-2">
                      <View className="flex-row items-center gap-2 flex-wrap">
                        <View
                          className={`px-2.5 py-0.5 rounded-full border ${
                            isPending
                              ? "bg-orange-100 border-orange-200"
                              : request.status === "approved"
                                ? "bg-emerald-100 border-emerald-200"
                                : "bg-rose-100 border-rose-200"
                          }`}
                        >
                          <Text
                            className={`text-[10px] font-bold uppercase ${
                              isPending
                                ? "text-orange-800"
                                : request.status === "approved"
                                  ? "text-emerald-800"
                                  : "text-rose-800"
                            }`}
                          >
                            {isPending ? "Pending" : request.status}
                          </Text>
                        </View>
                        <Text className="text-xs font-bold text-gray-900">
                          {request.display_name || "Customer"}
                        </Text>
                      </View>
                      <Text className="text-gray-400 text-[11px] font-medium">
                        {formatCodSubmittedAt(request.created_at)}
                      </Text>
                    </View>

                    <Text className="text-xs text-gray-600">
                      {request.contact_phone || "No phone"} · {request.cod_strikes} strike
                      {request.cod_strikes === 1 ? "" : "s"}
                      {pausedUntilLabel ? ` · Paused until ${pausedUntilLabel}` : ""}
                    </Text>

                    <View className="bg-gray-50 p-3 rounded-xl border border-gray-100 mt-2">
                      <Text className="text-xs text-gray-700 leading-relaxed italic">
                        "{request.message}"
                      </Text>
                    </View>

                    {request.admin_note ? (
                      <Text className="text-[11px] text-gray-500 mt-2">
                        Admin note: {request.admin_note}
                      </Text>
                    ) : null}

                    {isPending ? (
                      <View className="flex-row flex-wrap gap-2 mt-4 pt-3 border-t border-gray-100">
                        <Pressable
                          disabled={actionInProgress === request.id}
                          onPress={() =>
                            setConfirmState({ scope: "cod", request, action: "approve" })
                          }
                          className="px-3.5 py-2 bg-emerald-600 rounded-lg hover:bg-emerald-700 transition-colors cursor-pointer"
                        >
                          <Text className="text-white font-semibold text-xs">
                            Approve & Restore
                          </Text>
                        </Pressable>

                        <Pressable
                          disabled={actionInProgress === request.id}
                          onPress={() =>
                            setConfirmState({ scope: "cod", request, action: "reject" })
                          }
                          className="px-3.5 py-2 bg-white rounded-lg hover:bg-rose-50 border border-rose-200 transition-colors cursor-pointer"
                        >
                          <Text className="text-rose-700 font-semibold text-xs">Decline</Text>
                        </Pressable>
                      </View>
                    ) : (
                      <Text className="text-[11px] text-gray-400 font-medium mt-3">
                        {request.resolved_at
                          ? `Resolved ${formatCodSubmittedAt(request.resolved_at)}`
                          : "Resolved"}
                      </Text>
                    )}
                  </View>
                );
              })}
            </View>
          )
        ) : activeScope === "remittance" ? (
          visibleRemittanceReports.length === 0 ? (
            <View className="bg-white p-12 rounded-2xl border border-gray-200/80 items-center justify-center shadow-2xs">
              <Ionicons
                name={scopeFilters.remittance === "pending" ? "checkmark-done-circle-outline" : "time-outline"}
                size={32}
                color="#047857"
              />
              <Text className="text-gray-900 font-bold text-sm mt-2.5">
                {scopeFilters.remittance === "pending"
                  ? "No Pending Rider Cash Reports"
                  : "No Past Rider Cash Reports"}
              </Text>
              <Text className="text-gray-400 text-[11px] mt-1 text-center max-w-xs">
                {scopeFilters.remittance === "pending"
                  ? "All unremitted COD cash reports have been reviewed."
                  : "Resolved and dismissed rider cash reports appear here."}
              </Text>
            </View>
          ) : (
            <View className="gap-3.5 pb-6">
              {visibleRemittanceReports.map((rep) => {
                const isPending = rep.status === "pending";
                return (
                <View
                  key={rep.id}
                  className="bg-white p-4 lg:p-5 rounded-2xl shadow-2xs border border-gray-200/80"
                >
                  <View className="flex-row items-center justify-between gap-2 flex-wrap mb-2">
                    <View className="flex-row items-center gap-2 flex-wrap">
                      <View
                        className={`px-2.5 py-0.5 rounded-full border ${
                          isPending
                            ? "bg-rose-100 border-rose-200"
                            : rep.status === "resolved"
                              ? "bg-emerald-100 border-emerald-200"
                              : "bg-gray-100 border-gray-200"
                        }`}
                      >
                        <Text
                          className={`text-[10px] font-bold uppercase ${
                            isPending
                              ? "text-rose-800"
                              : rep.status === "resolved"
                                ? "text-emerald-800"
                                : "text-gray-700"
                          }`}
                        >
                          {isPending ? "Unremitted Cash" : rep.status}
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

                  {isPending ? (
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
                  ) : (
                  <View className="mt-3 pt-3 border-t border-gray-100">
                    <Text className="text-[11px] text-gray-500">
                      Status: <Text className="font-semibold text-gray-700">{rep.status}</Text>
                      {rep.admin_action ? ` · Action: ${rep.admin_action.replace(/_/g, " ")}` : ""}
                      {rep.resolved_at ? ` · ${new Date(rep.resolved_at).toLocaleDateString()}` : ""}
                    </Text>
                    {rep.admin_notes ? (
                      <Text className="text-[11px] text-gray-600 mt-1">Note: {rep.admin_notes}</Text>
                    ) : null}
                  </View>
                  )}
                </View>
                );
              })}
            </View>
          )
        ) : activeScope === "support" ? (
          visibleSupportCases.length === 0 ? (
            <View className="bg-white p-12 rounded-2xl border border-gray-200/80 items-center justify-center shadow-2xs">
              <Ionicons
                name={scopeFilters.support === "pending" ? "checkmark-done-circle-outline" : "time-outline"}
                size={32}
                color="#047857"
              />
              <Text className="text-gray-900 font-bold text-sm mt-2.5">
                {scopeFilters.support === "pending" ? "No Open Support Cases" : "No Past Support Cases"}
              </Text>
              <Text className="text-gray-400 text-[11px] mt-1 text-center max-w-xs">
                {scopeFilters.support === "pending"
                  ? "Customer disputes and driver/store reports appear here for review."
                  : "Resolved Support cases appear here for audit."}
              </Text>
            </View>
          ) : (
            <View className="gap-3.5 pb-6">
              {visibleSupportCases.map((item) => (
                <View
                  key={item.id}
                  className="bg-white p-4 lg:p-5 rounded-2xl shadow-2xs border border-gray-200/80"
                >
                  <View className="flex-row items-center justify-between gap-2 flex-wrap mb-2">
                    <View className="flex-row items-center gap-2 flex-wrap">
                      <View className="px-2.5 py-0.5 rounded-full bg-orange-100 border border-orange-200">
                        <Text className="text-[10px] font-bold uppercase text-orange-800">
                          {SUPPORT_CASE_TYPE_LABELS[item.case_type] || item.case_type}
                        </Text>
                      </View>
                      <Text className="text-xs font-bold text-gray-900">
                        {item.order_number ||
                          (item.reservation_number
                            ? `${item.reservation_number} · ${item.reservation_date || ""} ${item.reservation_time || ""} · Party of ${item.party_size ?? "—"}`
                            : "No order")}
                      </Text>
                      {item.amount_centavos !== null ? (
                        <Text className="text-xs font-extrabold text-[#EA5410]">
                          {formatSupportPesos(item.amount_centavos)}
                        </Text>
                      ) : null}
                      {item.compensation_status ? (
                        <Text className="text-[11px] text-gray-500">
                          Fee: {(NO_SHOW_COMPENSATION_STATUS_LABELS as Record<string, string>)[item.compensation_status] || item.compensation_status}
                        </Text>
                      ) : null}
                    </View>
                    <Text className="text-gray-400 text-[11px] font-medium">
                      {new Date(item.created_at).toLocaleDateString()}
                    </Text>
                  </View>

                  <Text className="text-xs font-bold text-gray-900">
                    {item.opened_by_name || "Reporter"}
                    <Text className="font-semibold text-gray-500">
                      {" → "}
                      {item.against_user_name || item.store_name || "Reported party"}
                    </Text>
                  </Text>
                  <Text className="text-[11px] font-semibold text-gray-600 mt-0.5">
                    {item.reason_category}
                  </Text>
                  <View className="bg-gray-50 p-3 rounded-xl border border-gray-100 mt-2">
                    <Text className="text-xs text-gray-600 leading-relaxed" numberOfLines={3}>
                      {item.details}
                    </Text>
                  </View>

                  <View className="mt-3 pt-3 border-t border-gray-100">
                    <Pressable
                      disabled={loadingDetail}
                      onPress={() => void openSupportCaseDetail(item)}
                      className="self-start px-3.5 py-2 bg-[#EA5410] hover:bg-[#D04508] rounded-lg flex-row items-center gap-1.5 cursor-pointer"
                    >
                      <Ionicons name="search-outline" size={13} color="#FFFFFF" />
                      <Text className="text-xs font-bold text-white">View evidence &amp; rule</Text>
                    </Pressable>
                  </View>
                </View>
              ))}
            </View>
          )
        ) : visibleCommunityReports.length === 0 ? (
          <View className="bg-white p-12 rounded-2xl border border-gray-200/80 items-center justify-center shadow-2xs">
            <Ionicons
              name={scopeFilters.community === "pending" ? "checkmark-done-circle-outline" : "time-outline"}
              size={32}
              color="#047857"
            />
            <Text className="text-gray-900 font-bold text-sm mt-2.5">
              {scopeFilters.community === "pending" ? "No Pending Reports" : "No Past Reports"}
            </Text>
            <Text className="text-gray-400 text-[11px] mt-1 text-center max-w-xs">
              {scopeFilters.community === "pending"
                ? "All reported community posts have been reviewed."
                : "Resolved and dismissed community reports appear here."}
            </Text>
          </View>
        ) : (
          <View className="gap-3.5 pb-6">
            {visibleCommunityReports.map((report) => {
              const isPending = report.status === "pending";
              return (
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
                      {!isPending ? (
                        <View
                          className={`px-2 py-0.5 rounded-full border ${
                            report.status === "resolved"
                              ? "bg-emerald-50 border-emerald-200"
                              : "bg-gray-100 border-gray-200"
                          }`}
                        >
                          <Text
                            className={`text-[10px] font-bold uppercase ${
                              report.status === "resolved" ? "text-emerald-700" : "text-gray-700"
                            }`}
                          >
                            {report.status}
                          </Text>
                        </View>
                      ) : null}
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

                  {isPending ? (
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
                  ) : (
                  <View className="mt-3 pt-3 border-t border-gray-100">
                    <Text className="text-[11px] text-gray-500">
                      Status: <Text className="font-semibold text-gray-700">{report.status}</Text>
                      {report.actionTaken ? ` · Action: ${report.actionTaken}` : ""}
                    </Text>
                  </View>
                  )}
                </View>
              </View>
              );
            })}
          </View>
        )}
      </ScrollView>
      )}

      <AdminConfirmModal
        visible={Boolean(confirmState)}
        title={
          confirmState?.scope === "support"
            ? "Rule on Support Case"
            : confirmState?.scope === "cod"
            ? confirmState.action === "approve"
              ? "Restore COD Delivery"
              : "Decline COD Review"
            : confirmState?.scope === "remittance"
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
          confirmState?.scope === "support"
            ? `Record this ruling? Reported: ${reportedFinding} · Reporter: ${reporterFinding}${confirmState.compId ? ` · Trip fee: ${compDecision}` : ""}${reverseStrike ? " · COD strike reversed" : ""}. Each party is notified only of their own outcome.`
            : confirmState?.scope === "cod"
            ? confirmState.action === "approve"
              ? `Restore COD delivery for ${confirmState.request.display_name || "this customer"}? Their no-show strike record will be cleared.`
              : (() => {
                  const pausedUntilLabel = formatCodPauseDate(
                    confirmState.request.cod_suspended_until
                  );
                  return `${confirmState.request.display_name || "This customer"} keeps the COD pause${
                    pausedUntilLabel ? ` until ${pausedUntilLabel}` : ""
                  }. Decline this review?`;
                })()
            : confirmState?.scope === "remittance"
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
          confirmState?.scope === "support"
            ? "Confirm Ruling"
            : confirmState?.scope === "cod"
            ? confirmState.action === "approve"
              ? "Approve & Restore"
              : "Decline"
            : confirmState?.scope === "remittance"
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
          (confirmState?.scope === "community" && confirmState.action === "delete") ||
          (confirmState?.scope === "cod" && confirmState.action === "reject")
            ? "danger"
            : (confirmState?.scope === "remittance" && confirmState.action === "mark_settled") ||
                (confirmState?.scope === "cod" && confirmState.action === "approve")
              ? "success"
              : "primary"
        }
        iconFont={confirmState?.scope === "support" ? "fa6" : "ionicons"}
        icon={
          confirmState?.scope === "support"
            ? "headset"
            : confirmState?.scope === "cod"
            ? confirmState.action === "approve"
              ? "checkmark-circle-outline"
              : "close-circle-outline"
            : confirmState?.scope === "remittance"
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
              (confirmState.scope === "support"
                ? confirmState.caseId
                : confirmState.scope === "remittance"
                  ? confirmState.report.id
                  : confirmState.scope === "cod"
                    ? confirmState.request.id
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
