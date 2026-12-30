import React, { useState, useEffect } from "react";
import { View, Text, Pressable, ScrollView, ActivityIndicator, Image, TextInput, Modal } from "react-native";
import { FontAwesome6, Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams } from "expo-router";
import { usePrompt } from "../../../context/PromptContext";
import {
  fetchAdminModerationReportsWithStatus,
  moderateReportedPost,
  ModerationReport,
} from "../../../services/community";
import {
  fetchAdminSubscriptionPayments,
  reviewManualSubscriptionPayment,
  subscribeToAdminSubscriptionPayments,
  type AdminSubscriptionPaymentItem,
} from "../../../services/paymongo";
import {
  fetchAdminRiderPlatformFeeRemittances,
  reviewAdminRiderPlatformFeeRemittance,
  subscribeToAdminRiderPlatformFeeRemittances,
  type AdminRiderPlatformFeeRemittanceItem,
} from "../../../services/rider-remittance";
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

type ModerationScope =
  | "community"
  | "remittance"
  | "cod"
  | "support"
  | "subscriptions"
  | "platform_fees";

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
    }
  | {
      scope: "subscriptions";
      payment: AdminSubscriptionPaymentItem;
      action: "approve";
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

function renderModerationTableHeader(primaryLabel: string, secondaryLabel: string) {
  return (
    <View className="hidden lg:flex flex-row items-center bg-gray-50/90 px-5 py-3 border-b border-gray-200 gap-4">
      <Text className="flex-1 min-w-[220px] font-bold text-[11px] text-gray-400 uppercase tracking-wider">
        {primaryLabel}
      </Text>
      <Text className="w-[240px] shrink-0 font-bold text-[11px] text-gray-400 uppercase tracking-wider">
        {secondaryLabel}
      </Text>
      <Text className="w-[110px] shrink-0 font-bold text-[11px] text-gray-400 uppercase tracking-wider">
        Status
      </Text>
      <Text className="w-[100px] shrink-0 font-bold text-[11px] text-gray-400 uppercase tracking-wider">
        Submitted
      </Text>
      <Text className="w-[115px] shrink-0 font-bold text-[11px] text-gray-400 uppercase tracking-wider text-right">
        Actions
      </Text>
    </View>
  );
}

function renderModerationReviewCell(
  accessibilityLabel: string,
  onPress: () => void,
  disabled?: boolean
) {
  return (
    <View className="w-full lg:w-[115px] lg:shrink-0 flex-row items-center gap-1.5 lg:justify-end">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        disabled={disabled}
        onPress={(e) => {
          e.stopPropagation?.();
          onPress();
        }}
        className="h-8 px-2.5 rounded-lg border border-gray-200 bg-white hover:bg-gray-100 flex-row items-center justify-center gap-1 cursor-pointer"
      >
        <Ionicons name="eye-outline" size={12} color="#374151" />
        <Text className="text-[11px] font-semibold text-gray-700">Review</Text>
      </Pressable>
    </View>
  );
}

export default function ModerationPage() {
  const { scope: scopeParam } = useLocalSearchParams<{ scope?: string }>();
  const { showError } = usePrompt();
  const [activeScope, setActiveScope] = useState<ModerationScope>(
    scopeParam === "remittance" ||
      scopeParam === "cod" ||
      scopeParam === "support" ||
      scopeParam === "subscriptions" ||
      scopeParam === "platform_fees"
      ? scopeParam
      : "community"
  );
  const [supportCases, setSupportCases] = useState<SupportQueueItem[]>([]);
  const [selectedCase, setSelectedCase] = useState<SupportCaseDetail | null>(null);
  const [selectedCommunityReport, setSelectedCommunityReport] = useState<ModerationReport | null>(null);
  const [selectedCodRequest, setSelectedCodRequest] = useState<CodReinstatementRequest | null>(null);
  const [selectedRemittanceReport, setSelectedRemittanceReport] =
    useState<RiderRemittanceReportItem | null>(null);
  const [selectedSubscriptionPayment, setSelectedSubscriptionPayment] =
    useState<AdminSubscriptionPaymentItem | null>(null);
  const [riderPlatformFeeRemittances, setRiderPlatformFeeRemittances] = useState<
    AdminRiderPlatformFeeRemittanceItem[]
  >([]);
  const [selectedPlatformFeeRemittance, setSelectedPlatformFeeRemittance] =
    useState<AdminRiderPlatformFeeRemittanceItem | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const clearAllSelections = () => {
    setSelectedCase(null);
    setSelectedCommunityReport(null);
    setSelectedCodRequest(null);
    setSelectedRemittanceReport(null);
    setSelectedSubscriptionPayment(null);
    setSelectedPlatformFeeRemittance(null);
  };

  const hasActiveDetail = Boolean(
    selectedCase ||
      selectedCommunityReport ||
      selectedCodRequest ||
      selectedRemittanceReport ||
      selectedSubscriptionPayment ||
      selectedPlatformFeeRemittance
  );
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
  const [subscriptionPayments, setSubscriptionPayments] = useState<AdminSubscriptionPaymentItem[]>([]);
  const [previewProofUrl, setPreviewProofUrl] = useState<string | null>(null);
  const [rejectSubTarget, setRejectSubTarget] = useState<AdminSubscriptionPaymentItem | null>(null);
  const [rejectSubMode, setRejectSubMode] = useState<"reject" | "request_resubmission">("reject");
  const [rejectSubReason, setRejectSubReason] = useState("");
  const [scopeFilters, setScopeFilters] = useState<Record<ModerationScope, "pending" | "history">>({
    community: "pending",
    remittance: "pending",
    cod: "pending",
    support: "pending",
    subscriptions: "pending",
    platform_fees: "pending",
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
      const [
        communityRes,
        remittanceRes,
        codRes,
        supportRes,
        supportHistoryRes,
        subPaymentsRes,
        riderFeeRemitRes,
      ] =
        await Promise.all([
          fetchAdminModerationReportsWithStatus(),
          fetchAdminRemittanceReportsWithStatus(),
          fetchCodReinstatementRequests(),
          fetchAdminSupportQueue(100),
          fetchAdminSupportHistory(100),
          fetchAdminSubscriptionPayments().catch(() => [] as AdminSubscriptionPaymentItem[]),
          fetchAdminRiderPlatformFeeRemittances().catch(
            () => [] as AdminRiderPlatformFeeRemittanceItem[]
          ),
        ]);

      setSubscriptionPayments(subPaymentsRes || []);
      setRiderPlatformFeeRemittances(riderFeeRemitRes || []);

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
      scopeParam === "support" ||
      scopeParam === "subscriptions"
    ) {
      setActiveScope(scopeParam);
      clearAllSelections();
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
    const unsubscribeSubscriptions = subscribeToAdminSubscriptionPayments(() => {
      void loadReports(false);
    });
    const unsubscribePlatformFees = subscribeToAdminRiderPlatformFeeRemittances(() => {
      void loadReports(false);
    });
    return () => {
      unsubscribe();
      unsubscribeSupport();
      unsubscribeSubscriptions();
      unsubscribePlatformFees();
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

    if (confirmState.scope === "subscriptions") {
      const { payment } = confirmState;
      setActionInProgress(payment.id);
      try {
        const res = await reviewManualSubscriptionPayment({
          paymentId: payment.id,
          decision: "approve",
        });
        setConfirmState(null);
        if (!res.success) {
          setBanner({
            type: "error",
            message: res.error || "Failed to approve subscription payment.",
          });
          return;
        }
        await loadReports(false);
        setSelectedSubscriptionPayment(null);
        setSuccessPrompt({
          title: "Subscription Activated",
          message: `${payment.store_name} is now active on the ${payment.tier.toUpperCase()} Plan.`,
        });
      } finally {
        setActionInProgress(null);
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
        setSelectedCodRequest(null);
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
        setSelectedRemittanceReport(null);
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
      setSelectedCommunityReport(null);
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

  const pendingSubscriptions = subscriptionPayments.filter((p) => p.status === "pending");
  const visibleSubscriptions =
    scopeFilters.subscriptions === "pending"
      ? pendingSubscriptions
      : subscriptionPayments.filter((p) => p.status !== "pending");

  const pendingPlatformFeeRemittances = riderPlatformFeeRemittances.filter(
    (p) => p.status === "pending"
  );
  const visiblePlatformFeeRemittances =
    scopeFilters.platform_fees === "pending"
      ? pendingPlatformFeeRemittances
      : riderPlatformFeeRemittances.filter((p) => p.status !== "pending");

  const activeScopeFilter = scopeFilters[activeScope];
  const activeScopePendingCount =
    activeScope === "community"
      ? pendingCommunityReports.length
      : activeScope === "remittance"
        ? pendingRemittanceReports.length
        : activeScope === "cod"
          ? pendingCodRequests.length
          : activeScope === "subscriptions"
            ? pendingSubscriptions.length
            : activeScope === "platform_fees"
              ? pendingPlatformFeeRemittances.length
              : supportCases.length;
  const activeScopeHistoryCount =
    activeScope === "community"
      ? reports.length - pendingCommunityReports.length
      : activeScope === "remittance"
        ? remittanceReports.length - pendingRemittanceReports.length
        : activeScope === "cod"
          ? codRequests.length - pendingCodRequests.length
          : activeScope === "subscriptions"
            ? subscriptionPayments.length - pendingSubscriptions.length
            : activeScope === "platform_fees"
              ? riderPlatformFeeRemittances.length - pendingPlatformFeeRemittances.length
              : supportHistory.length;

  const handleRejectSubscription = async () => {
    if (!rejectSubTarget) return;
    const reason = rejectSubReason.trim();
    if (reason.length < 5) {
      showError(
        "Reason Required",
        "Enter at least 5 characters explaining what to fix or reupload."
      );
      return;
    }
    setActionInProgress(rejectSubTarget.id);
    try {
      const res = await reviewManualSubscriptionPayment({
        paymentId: rejectSubTarget.id,
        decision: rejectSubMode,
        rejectionReason: reason,
      });
      if (!res.success) {
        showError(
          rejectSubMode === "request_resubmission" ? "Request Failed" : "Rejection Failed",
          res.error || "Cannot complete the subscription review."
        );
        return;
      }
      const targetName = rejectSubTarget.store_name;
      const wasResubmission = rejectSubMode === "request_resubmission";
      setRejectSubTarget(null);
      setRejectSubReason("");
      setSelectedSubscriptionPayment(null);
      await loadReports(false);
      setSuccessPrompt({
        title: wasResubmission ? "Resubmission Requested" : "Payment Rejected",
        message: wasResubmission
          ? `${targetName} was notified to fix and resubmit their payment proof.`
          : `Rejected InstaPay QR payment submission for ${targetName}.`,
      });
    } finally {
      setActionInProgress(null);
    }
  };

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

  const renderCommunityDetail = () => {
    if (!selectedCommunityReport) return null;
    const report = selectedCommunityReport;
    const isPending = report.status === "pending";
    return (
      <View className="gap-4 pb-8">
        <Pressable
          onPress={() => setSelectedCommunityReport(null)}
          className="self-start flex-row items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-gray-200 cursor-pointer"
        >
          <Ionicons name="arrow-back" size={14} color="#374151" />
          <Text className="text-xs font-bold text-gray-700">Back to Moderation</Text>
        </Pressable>

        <View className="bg-white p-5 rounded-2xl border border-gray-200/80 gap-4">
          <View className="flex-row items-center justify-between gap-2 flex-wrap">
            <View className="flex-row items-center gap-2 flex-wrap">
              <View className="px-2.5 py-0.5 rounded-full bg-rose-100 border border-rose-200">
                <Text className="text-[10px] font-bold uppercase text-rose-800">{report.reason}</Text>
              </View>
              <View
                className={`px-2 py-0.5 rounded-full border ${
                  isPending
                    ? "bg-amber-50 border-amber-200"
                    : report.status === "resolved"
                      ? "bg-emerald-50 border-emerald-200"
                      : "bg-gray-100 border-gray-200"
                }`}
              >
                <Text
                  className={`text-[10px] font-bold uppercase ${
                    isPending
                      ? "text-amber-700"
                      : report.status === "resolved"
                        ? "text-emerald-700"
                        : "text-gray-700"
                  }`}
                >
                  {report.status}
                </Text>
              </View>
            </View>
            <Text className="text-gray-400 text-[11px] font-medium">
              {new Date(report.createdAt).toLocaleString()}
            </Text>
          </View>

          <View className="gap-1.5">
            <Text className="text-sm font-bold text-gray-900">
              Author: <Text className="text-[#EA5410]">{report.postAuthor}</Text>
            </Text>
            <View className="bg-gray-50 p-3.5 rounded-xl border border-gray-100">
              <Text className="text-xs text-gray-700 leading-relaxed italic">
                "{report.postContent}"
              </Text>
            </View>
            <Text className="text-[11px] text-gray-500 mt-1">
              Reported by: {report.reporterName || "Community Member"}
              {report.details ? ` — ${report.details}` : ""}
            </Text>
          </View>

          {isPending ? (
            <View className="flex-row flex-wrap gap-2 pt-3 border-t border-gray-100">
              <Pressable
                disabled={actionInProgress === report.id}
                onPress={() =>
                  setConfirmState({ scope: "community", reportId: report.id, action: "delete" })
                }
                className="px-4 py-2.5 bg-rose-600 rounded-xl hover:bg-rose-700 cursor-pointer"
              >
                <Text className="text-white font-semibold text-xs">Delete Post</Text>
              </Pressable>
              <Pressable
                disabled={actionInProgress === report.id}
                onPress={() =>
                  setConfirmState({ scope: "community", reportId: report.id, action: "hide" })
                }
                className="px-4 py-2.5 bg-amber-600 rounded-xl hover:bg-amber-700 cursor-pointer"
              >
                <Text className="text-white font-semibold text-xs">Hide Post</Text>
              </Pressable>
              <Pressable
                disabled={actionInProgress === report.id}
                onPress={() =>
                  setConfirmState({ scope: "community", reportId: report.id, action: "dismiss" })
                }
                className="px-4 py-2.5 bg-gray-100 rounded-xl hover:bg-gray-200 border border-gray-200 cursor-pointer"
              >
                <Text className="text-gray-700 font-semibold text-xs">Dismiss</Text>
              </Pressable>
            </View>
          ) : (
            <View className="pt-3 border-t border-gray-100">
              <Text className="text-xs text-gray-600">
                Status: <Text className="font-bold text-gray-900">{report.status}</Text>
                {report.actionTaken ? ` · Action: ${report.actionTaken}` : ""}
              </Text>
            </View>
          )}
        </View>
      </View>
    );
  };

  const renderCodDetail = () => {
    if (!selectedCodRequest) return null;
    const request = selectedCodRequest;
    const pausedUntilLabel = formatCodPauseDate(request.cod_suspended_until);
    const isPending = request.status === "pending";
    return (
      <View className="gap-4 pb-8">
        <Pressable
          onPress={() => setSelectedCodRequest(null)}
          className="self-start flex-row items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-gray-200 cursor-pointer"
        >
          <Ionicons name="arrow-back" size={14} color="#374151" />
          <Text className="text-xs font-bold text-gray-700">Back to Moderation</Text>
        </Pressable>

        <View className="bg-white p-5 rounded-2xl border border-gray-200/80 gap-3.5">
          <View className="flex-row items-center justify-between gap-2 flex-wrap">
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
              <Text className="text-sm font-bold text-gray-900">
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

          <View className="bg-gray-50 p-3.5 rounded-xl border border-gray-100">
            <Text className="text-xs text-gray-700 leading-relaxed italic">"{request.message}"</Text>
          </View>

          {request.admin_note ? (
            <Text className="text-xs text-gray-600">Admin note: {request.admin_note}</Text>
          ) : null}

          {isPending ? (
            <View className="flex-row flex-wrap gap-2 pt-3 border-t border-gray-100">
              <Pressable
                disabled={actionInProgress === request.id}
                onPress={() => setConfirmState({ scope: "cod", request, action: "approve" })}
                className="px-4 py-2.5 bg-emerald-600 rounded-xl hover:bg-emerald-700 cursor-pointer"
              >
                <Text className="text-white font-semibold text-xs">Approve &amp; Restore</Text>
              </Pressable>
              <Pressable
                disabled={actionInProgress === request.id}
                onPress={() => setConfirmState({ scope: "cod", request, action: "reject" })}
                className="px-4 py-2.5 bg-white rounded-xl hover:bg-rose-50 border border-rose-200 cursor-pointer"
              >
                <Text className="text-rose-700 font-semibold text-xs">Decline</Text>
              </Pressable>
            </View>
          ) : (
            <Text className="text-xs text-gray-500 pt-2 border-t border-gray-100">
              {request.resolved_at
                ? `Resolved ${formatCodSubmittedAt(request.resolved_at)}`
                : "Resolved"}
            </Text>
          )}
        </View>
      </View>
    );
  };

  const renderRemittanceDetail = () => {
    if (!selectedRemittanceReport) return null;
    const rep = selectedRemittanceReport;
    const isPending = rep.status === "pending";
    return (
      <View className="gap-4 pb-8">
        <Pressable
          onPress={() => setSelectedRemittanceReport(null)}
          className="self-start flex-row items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-gray-200 cursor-pointer"
        >
          <Ionicons name="arrow-back" size={14} color="#374151" />
          <Text className="text-xs font-bold text-gray-700">Back to Moderation</Text>
        </Pressable>

        <View className="bg-white p-5 rounded-2xl border border-gray-200/80 gap-3.5">
          <View className="flex-row items-center justify-between gap-2 flex-wrap">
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
              <Text className="text-sm font-bold text-gray-900">{rep.order_number}</Text>
              <Text className="text-sm font-extrabold text-[#EA5410]">
                ₱{(rep.amount_centavos / 100).toFixed(2)}
              </Text>
            </View>
            <Text className="text-gray-400 text-[11px] font-medium">
              {new Date(rep.created_at).toLocaleString()}
            </Text>
          </View>

          <Text className="text-xs font-bold text-gray-900">
            Store: <Text className="text-[#EA5410]">{rep.store_name}</Text> · Rider:{" "}
            <Text className="text-gray-800">{rep.rider_name}</Text>
            {rep.rider_email ? ` (${rep.rider_email})` : ""}
          </Text>

          <View className="bg-gray-50 p-3.5 rounded-xl border border-gray-100">
            <Text className="text-xs font-semibold text-gray-800">{rep.reason}</Text>
            {rep.details ? (
              <Text className="text-xs text-gray-600 mt-1.5 leading-relaxed">{rep.details}</Text>
            ) : null}
          </View>

          {isPending ? (
            <View className="flex-row flex-wrap gap-2 pt-3 border-t border-gray-100">
              <Pressable
                disabled={actionInProgress === rep.id || !rep.rider_id}
                onPress={() =>
                  setConfirmState({ scope: "remittance", report: rep, action: "suspend_rider" })
                }
                className="px-4 py-2.5 bg-rose-600 rounded-xl hover:bg-rose-700 cursor-pointer"
              >
                <Text className="text-white font-semibold text-xs">Suspend Rider</Text>
              </Pressable>
              <Pressable
                disabled={actionInProgress === rep.id}
                onPress={() =>
                  setConfirmState({ scope: "remittance", report: rep, action: "mark_settled" })
                }
                className="px-4 py-2.5 bg-emerald-600 rounded-xl hover:bg-emerald-700 cursor-pointer"
              >
                <Text className="text-white font-semibold text-xs">Mark Cash Settled</Text>
              </Pressable>
              <Pressable
                disabled={actionInProgress === rep.id}
                onPress={() =>
                  setConfirmState({ scope: "remittance", report: rep, action: "dismiss" })
                }
                className="px-4 py-2.5 bg-gray-100 rounded-xl hover:bg-gray-200 border border-gray-200 cursor-pointer"
              >
                <Text className="text-gray-700 font-semibold text-xs">Dismiss</Text>
              </Pressable>
            </View>
          ) : (
            <View className="pt-3 border-t border-gray-100">
              <Text className="text-xs text-gray-600">
                Status: <Text className="font-bold text-gray-900">{rep.status}</Text>
                {rep.admin_action ? ` · Action: ${rep.admin_action.replace(/_/g, " ")}` : ""}
                {rep.resolved_at ? ` · ${new Date(rep.resolved_at).toLocaleDateString()}` : ""}
              </Text>
              {rep.admin_notes ? (
                <Text className="text-xs text-gray-600 mt-1">Note: {rep.admin_notes}</Text>
              ) : null}
            </View>
          )}
        </View>
      </View>
    );
  };

  const renderSubscriptionDetail = () => {
    if (!selectedSubscriptionPayment) return null;
    const payment = selectedSubscriptionPayment;
    const isPending = payment.status === "pending";
    const isPaid = payment.status === "paid";
    const isRejected = payment.status === "rejected";
    const isResubmission = payment.status === "resubmission_requested";
    const isBusy = actionInProgress === payment.id;

    return (
      <View className="gap-4 pb-8">
        <Pressable
          onPress={() => setSelectedSubscriptionPayment(null)}
          className="self-start flex-row items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-gray-200 cursor-pointer"
        >
          <Ionicons name="arrow-back" size={14} color="#374151" />
          <Text className="text-xs font-bold text-gray-700">Back to Moderation</Text>
        </Pressable>

        <View className="bg-white p-5 rounded-2xl border border-gray-200/80 gap-4">
          <View className="flex-row items-start justify-between gap-3 flex-wrap">
            <View className="flex-1 min-w-[200px]">
              <View className="flex-row items-center gap-2 flex-wrap">
                <Text className="text-base font-extrabold text-gray-900">
                  {payment.store_name}
                </Text>
                <View
                  className={`px-2 py-0.5 rounded-full ${
                    isPaid
                      ? "bg-emerald-50 border border-emerald-200"
                      : isPending
                        ? "bg-amber-50 border border-amber-200"
                        : isResubmission
                          ? "bg-indigo-50 border border-indigo-200"
                          : isRejected
                            ? "bg-red-50 border border-red-200"
                            : "bg-gray-100 border border-gray-200"
                  }`}
                >
                  <Text
                    className={`text-[10px] font-bold uppercase ${
                      isPaid
                        ? "text-emerald-700"
                        : isPending
                          ? "text-amber-700"
                          : isResubmission
                            ? "text-indigo-700"
                            : isRejected
                              ? "text-red-700"
                              : "text-gray-600"
                    }`}
                  >
                    {isResubmission ? "Resubmission Requested" : payment.status}
                  </Text>
                </View>
              </View>
              <Text className="text-xs text-gray-500 mt-1">
                {payment.tier.toUpperCase()} Plan · ₱{Number(payment.amount).toFixed(2)} ·{" "}
                {payment.store_barangay || "Mati City"}
              </Text>
              <Text className="text-xs font-bold text-gray-800 mt-2">
                Ref #:{" "}
                <Text className="text-[#007DFE]">
                  {payment.payment_reference_number || "N/A"}
                </Text>
              </Text>
              <Text className="text-[11px] text-gray-400 mt-1">
                Submitted {formatCodSubmittedAt(payment.created_at)}
              </Text>
              {(isRejected || isResubmission) && payment.rejection_reason ? (
                <Text
                  className={`text-xs font-semibold mt-2 ${
                    isResubmission ? "text-amber-700" : "text-red-600"
                  }`}
                >
                  {isResubmission ? "Requested changes: " : "Rejection reason: "}
                  {payment.rejection_reason}
                </Text>
              ) : null}
            </View>
          </View>

          {payment.proof_image_url ? (
            <Pressable
              onPress={() => setPreviewProofUrl(payment.proof_image_url)}
              className="border border-gray-200 rounded-xl overflow-hidden bg-gray-50 items-center p-2"
            >
              <Image
                source={{ uri: payment.proof_image_url }}
                style={{ width: "100%", height: 320, borderRadius: 8 }}
                resizeMode="contain"
              />
              <Text className="text-xs font-bold text-[#007DFE] py-1.5">View Receipt</Text>
            </Pressable>
          ) : null}

          {isPending ? (
            <View className="flex-row flex-wrap items-center gap-2.5 pt-3 border-t border-gray-100">
              <Pressable
                disabled={isBusy}
                onPress={() =>
                  setConfirmState({
                    scope: "subscriptions",
                    payment,
                    action: "approve",
                  })
                }
                className="px-4 py-2.5 rounded-xl bg-emerald-600 flex-row items-center gap-1.5 cursor-pointer"
              >
                {isBusy ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Ionicons name="checkmark-circle-outline" size={14} color="#FFFFFF" />
                )}
                <Text className="text-xs font-bold text-white">Approve &amp; Activate</Text>
              </Pressable>

              <Pressable
                disabled={isBusy}
                onPress={() => {
                  setRejectSubMode("request_resubmission");
                  setRejectSubTarget(payment);
                  setRejectSubReason("");
                }}
                className="px-4 py-2.5 rounded-xl bg-amber-50 border border-amber-200 hover:bg-amber-100 flex-row items-center gap-1.5 cursor-pointer"
              >
                <Ionicons name="refresh-outline" size={14} color="#92400E" />
                <Text className="text-xs font-bold text-amber-800">Request Resubmission</Text>
              </Pressable>

              <Pressable
                disabled={isBusy}
                onPress={() => {
                  setRejectSubMode("reject");
                  setRejectSubTarget(payment);
                  setRejectSubReason("");
                }}
                className="px-4 py-2.5 rounded-xl bg-red-50 border border-red-200 flex-row items-center gap-1.5 cursor-pointer"
              >
                <Ionicons name="close-circle-outline" size={14} color="#DC2626" />
                <Text className="text-xs font-bold text-red-700">Reject</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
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
            {reports.length +
              remittanceReports.length +
              pendingCodRequests.length +
              supportCases.length +
              pendingSubscriptions.length +
              pendingPlatformFeeRemittances.length}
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
      <View className="flex-row flex-wrap items-center gap-1.5 bg-gray-100 p-1.5 rounded-xl w-full lg:w-auto lg:self-start mb-4">
        <Pressable
          onPress={() => {
            setActiveScope("community");
            clearAllSelections();
          }}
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
          onPress={() => {
            setActiveScope("remittance");
            clearAllSelections();
          }}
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
          onPress={() => {
            setActiveScope("cod");
            clearAllSelections();
          }}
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
            clearAllSelections();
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

        <Pressable
          onPress={() => {
            setActiveScope("subscriptions");
            clearAllSelections();
          }}
          className={`px-3.5 py-2 rounded-lg flex-row items-center gap-1.5 cursor-pointer ${
            activeScope === "subscriptions" ? "bg-white shadow-2xs" : "bg-transparent"
          }`}
        >
          <Ionicons
            name="card-outline"
            size={13}
            color={activeScope === "subscriptions" ? "#EA5410" : "#6B7280"}
          />
          <Text
            className={`text-xs font-bold ${
              activeScope === "subscriptions" ? "text-[#EA5410]" : "text-gray-600"
            }`}
          >
            Subscriptions ({pendingSubscriptions.length})
          </Text>
        </Pressable>

        <Pressable
          onPress={() => {
            setActiveScope("platform_fees");
            clearAllSelections();
          }}
          className={`px-3.5 py-2 rounded-lg flex-row items-center gap-1.5 cursor-pointer ${
            activeScope === "platform_fees" ? "bg-white shadow-2xs" : "bg-transparent"
          }`}
        >
          <Ionicons
            name="bicycle-outline"
            size={13}
            color={activeScope === "platform_fees" ? "#EA5410" : "#6B7280"}
          />
          <Text
            className={`text-xs font-bold ${
              activeScope === "platform_fees" ? "text-[#EA5410]" : "text-gray-600"
            }`}
          >
            Rider Service Fees ({pendingPlatformFeeRemittances.length})
          </Text>
        </Pressable>
      </View>

      {/* Unified Pending/History Sub-Filter across all tabs */}
      {!hasActiveDetail ? (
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

      {/* Reports List / Detail View */}
      {selectedCase ? (
        renderSupportDetail()
      ) : selectedCommunityReport ? (
        renderCommunityDetail()
      ) : selectedCodRequest ? (
        renderCodDetail()
      ) : selectedRemittanceReport ? (
        renderRemittanceDetail()
      ) : selectedSubscriptionPayment ? (
        renderSubscriptionDetail()
      ) : selectedPlatformFeeRemittance ? (
        <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
          <Pressable
            onPress={() => setSelectedPlatformFeeRemittance(null)}
            className="flex-row items-center gap-1.5 self-start mb-4 px-3 py-1.5 rounded-lg bg-white border border-gray-200 cursor-pointer"
          >
            <Ionicons name="arrow-back" size={14} color="#374151" />
            <Text className="text-xs font-semibold text-gray-700">Back to Rider Platform Fees</Text>
          </Pressable>

          <View className="bg-white rounded-2xl border border-gray-200 p-5 gap-4 mb-6">
            <View className="flex-row items-center justify-between flex-wrap gap-2">
              <View>
                <Text className="text-base font-extrabold text-gray-900">
                  {selectedPlatformFeeRemittance.rider_name}
                </Text>
                <Text className="text-xs text-gray-500 mt-0.5">
                  Ref #: {selectedPlatformFeeRemittance.payment_reference_number} ·{" "}
                  {selectedPlatformFeeRemittance.order_ids.length} order(s)
                </Text>
              </View>
              <Text className="text-lg font-black text-[#007DFE]">
                ₱{(selectedPlatformFeeRemittance.amount_centavos / 100).toFixed(2)}
              </Text>
            </View>

            <View className="bg-gray-50 rounded-xl border border-gray-200 p-3 items-center">
              <Image
                source={{ uri: selectedPlatformFeeRemittance.proof_url }}
                style={{ width: "100%", height: 280 }}
                resizeMode="contain"
              />
            </View>

            {selectedPlatformFeeRemittance.status === "pending" ? (
              <View className="flex-row flex-wrap gap-2 pt-2 border-t border-gray-100">
                <Pressable
                  disabled={Boolean(actionInProgress)}
                  onPress={async () => {
                    setActionInProgress(selectedPlatformFeeRemittance.id);
                    const res = await reviewAdminRiderPlatformFeeRemittance({
                      remittanceId: selectedPlatformFeeRemittance.id,
                      decision: "approved",
                    });
                    setActionInProgress(null);
                    if (!res.success) {
                      showError("Review Failed", res.error || "Cannot approve remittance.");
                      return;
                    }
                    setSelectedPlatformFeeRemittance(null);
                    setSuccessPrompt({
                      title: "Remittance Approved",
                      message: "Rider MFF Platform Fee balance has been cleared.",
                    });
                    void loadReports(false);
                  }}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 cursor-pointer"
                >
                  <Text className="text-xs font-bold text-white">Approve &amp; Clear</Text>
                </Pressable>
                <Pressable
                  disabled={Boolean(actionInProgress)}
                  onPress={async () => {
                    setActionInProgress(selectedPlatformFeeRemittance.id);
                    const res = await reviewAdminRiderPlatformFeeRemittance({
                      remittanceId: selectedPlatformFeeRemittance.id,
                      decision: "resubmission_requested",
                      adminNotes: "Please reupload a clearer InstaPay QR receipt.",
                    });
                    setActionInProgress(null);
                    if (!res.success) {
                      showError("Review Failed", res.error || "Cannot request resubmission.");
                      return;
                    }
                    setSelectedPlatformFeeRemittance(null);
                    setSuccessPrompt({
                      title: "Resubmission Requested",
                      message: "Rider has been asked to reupload the receipt.",
                    });
                    void loadReports(false);
                  }}
                  className="px-4 py-2.5 rounded-xl bg-amber-600 cursor-pointer"
                >
                  <Text className="text-xs font-bold text-white">Request Resubmission</Text>
                </Pressable>
                <Pressable
                  disabled={Boolean(actionInProgress)}
                  onPress={async () => {
                    setActionInProgress(selectedPlatformFeeRemittance.id);
                    const res = await reviewAdminRiderPlatformFeeRemittance({
                      remittanceId: selectedPlatformFeeRemittance.id,
                      decision: "rejected",
                      adminNotes: "Payment reference or amount did not match records.",
                    });
                    setActionInProgress(null);
                    if (!res.success) {
                      showError("Review Failed", res.error || "Cannot reject remittance.");
                      return;
                    }
                    setSelectedPlatformFeeRemittance(null);
                    setSuccessPrompt({
                      title: "Remittance Rejected",
                      message: "Rider remittance was rejected.",
                    });
                    void loadReports(false);
                  }}
                  className="px-4 py-2.5 rounded-xl bg-red-600 cursor-pointer"
                >
                  <Text className="text-xs font-bold text-white">Reject</Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        </ScrollView>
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
            <View className="bg-white rounded-2xl border border-gray-200/80 shadow-2xs overflow-hidden mb-6">
              {renderModerationTableHeader("Customer & Contact", "Strikes & Message")}
              {visibleCodRequests.map((request, index) => {
                const isLast = index === visibleCodRequests.length - 1;
                const pausedUntilLabel = formatCodPauseDate(request.cod_suspended_until);
                const isPending = request.status === "pending";
                const isApproved = request.status === "approved";
                return (
                  <Pressable
                    key={request.id}
                    accessibilityLabel={`View ${request.display_name || "Customer"} COD request`}
                    onPress={() => setSelectedCodRequest(request)}
                    className={`flex-col lg:flex-row px-5 py-3.5 items-start lg:items-center gap-3 lg:gap-4 hover:bg-gray-50/70 transition-colors cursor-pointer ${
                      isLast ? "" : "border-b border-gray-100"
                    }`}
                  >
                    <View className="w-full lg:w-auto lg:flex-1 min-w-0 flex-row items-center gap-3">
                      <View className="w-10 h-10 rounded-xl bg-orange-50 border border-orange-100 items-center justify-center shrink-0">
                        <Ionicons name="shield-checkmark-outline" size={18} color="#EA5410" />
                      </View>
                      <View className="flex-1 min-w-0">
                        <Text className="text-sm font-bold text-gray-900" numberOfLines={1}>
                          {request.display_name || "Customer"}
                        </Text>
                        <Text className="text-[11px] text-gray-500 mt-0.5" numberOfLines={1}>
                          {request.contact_phone || "No phone"}
                        </Text>
                      </View>
                    </View>

                    <View className="w-full lg:w-[240px] lg:shrink-0">
                      <Text className="text-xs font-semibold text-gray-800" numberOfLines={1}>
                        {request.cod_strikes} strike{request.cod_strikes === 1 ? "" : "s"}
                        {pausedUntilLabel ? ` · Paused until ${pausedUntilLabel}` : ""}
                      </Text>
                      <Text className="text-[11px] text-gray-500 mt-0.5 italic" numberOfLines={1}>
                        "{request.message}"
                      </Text>
                    </View>

                    <View className="lg:w-[110px] lg:shrink-0">
                      <View
                        className={`self-start px-2.5 py-0.5 rounded-full ${
                          isPending ? "bg-amber-50" : isApproved ? "bg-emerald-50" : "bg-rose-50"
                        }`}
                      >
                        <Text
                          className={`text-[9px] font-bold uppercase tracking-wider ${
                            isPending ? "text-amber-700" : isApproved ? "text-emerald-700" : "text-rose-700"
                          }`}
                        >
                          {isPending ? "Pending" : request.status}
                        </Text>
                      </View>
                    </View>

                    <Text className="lg:w-[100px] lg:shrink-0 text-gray-500 text-[11px] tabular-nums">
                      {formatCodSubmittedAt(request.created_at)}
                    </Text>

                    {renderModerationReviewCell(
                      `Review ${request.display_name || "Customer"} COD request`,
                      () => setSelectedCodRequest(request)
                    )}
                  </Pressable>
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
            <View className="bg-white rounded-2xl border border-gray-200/80 shadow-2xs overflow-hidden mb-6">
              {renderModerationTableHeader("Order & Store", "Rider & Reason")}
              {visibleRemittanceReports.map((rep, index) => {
                const isLast = index === visibleRemittanceReports.length - 1;
                const isPending = rep.status === "pending";
                const isResolved = rep.status === "resolved";
                return (
                  <Pressable
                    key={rep.id}
                    accessibilityLabel={`View ${rep.order_number} cash report`}
                    onPress={() => setSelectedRemittanceReport(rep)}
                    className={`flex-col lg:flex-row px-5 py-3.5 items-start lg:items-center gap-3 lg:gap-4 hover:bg-gray-50/70 transition-colors cursor-pointer ${
                      isLast ? "" : "border-b border-gray-100"
                    }`}
                  >
                    <View className="w-full lg:w-auto lg:flex-1 min-w-0 flex-row items-center gap-3">
                      <View className="w-10 h-10 rounded-xl bg-rose-50 border border-rose-100 items-center justify-center shrink-0">
                        <Ionicons name="wallet-outline" size={18} color="#BE123C" />
                      </View>
                      <View className="flex-1 min-w-0">
                        <Text className="text-sm font-bold text-gray-900" numberOfLines={1}>
                          {rep.order_number} · ₱{(rep.amount_centavos / 100).toFixed(2)}
                        </Text>
                        <Text className="text-[11px] text-gray-500 mt-0.5" numberOfLines={1}>
                          Store: {rep.store_name}
                        </Text>
                      </View>
                    </View>

                    <View className="w-full lg:w-[240px] lg:shrink-0">
                      <Text className="text-xs font-semibold text-gray-800" numberOfLines={1}>
                        Rider: {rep.rider_name}
                      </Text>
                      <Text className="text-[11px] text-gray-500 mt-0.5" numberOfLines={1}>
                        {rep.reason}
                      </Text>
                    </View>

                    <View className="lg:w-[110px] lg:shrink-0">
                      <View
                        className={`self-start px-2.5 py-0.5 rounded-full ${
                          isPending ? "bg-rose-50" : isResolved ? "bg-emerald-50" : "bg-gray-100"
                        }`}
                      >
                        <Text
                          className={`text-[9px] font-bold uppercase tracking-wider ${
                            isPending ? "text-rose-700" : isResolved ? "text-emerald-700" : "text-gray-700"
                          }`}
                        >
                          {isPending ? "Unremitted" : rep.status}
                        </Text>
                      </View>
                    </View>

                    <Text className="lg:w-[100px] lg:shrink-0 text-gray-500 text-[11px] tabular-nums">
                      {formatCodSubmittedAt(rep.created_at)}
                    </Text>

                    {renderModerationReviewCell(
                      `Review ${rep.order_number} cash report`,
                      () => setSelectedRemittanceReport(rep)
                    )}
                  </Pressable>
                );
              })}
            </View>
          )
        ) : activeScope === "subscriptions" ? (
          visibleSubscriptions.length === 0 ? (
            <View className="bg-white p-12 rounded-2xl border border-gray-200/80 items-center justify-center shadow-2xs">
              <Ionicons
                name={scopeFilters.subscriptions === "pending" ? "checkmark-done-circle-outline" : "time-outline"}
                size={32}
                color="#047857"
              />
              <Text className="text-gray-900 font-bold text-sm mt-2.5">
                {scopeFilters.subscriptions === "pending"
                  ? "No Pending Subscription Payments"
                  : "No Past Subscription Payments"}
              </Text>
              <Text className="text-gray-400 text-[11px] mt-1 text-center max-w-xs">
                {scopeFilters.subscriptions === "pending"
                  ? "Store Admin InstaPay QR receipt submissions appear here for verification."
                  : "Approved and rejected subscription payments appear here."}
              </Text>
            </View>
          ) : (
            <View className="bg-white rounded-2xl border border-gray-200/80 shadow-2xs overflow-hidden mb-6">
              {renderModerationTableHeader("Store & Plan", "Reference")}
              {visibleSubscriptions.map((payment, index) => {
                const isLast = index === visibleSubscriptions.length - 1;
                const isPending = payment.status === "pending";
                const isPaid = payment.status === "paid";
                const isRejected = payment.status === "rejected";
                const isResubmission = payment.status === "resubmission_requested";

                return (
                  <Pressable
                    key={payment.id}
                    accessibilityLabel={`View ${payment.store_name} subscription`}
                    onPress={() => setSelectedSubscriptionPayment(payment)}
                    className={`flex-col lg:flex-row px-5 py-3.5 items-start lg:items-center gap-3 lg:gap-4 hover:bg-gray-50/70 transition-colors cursor-pointer ${
                      isLast ? "" : "border-b border-gray-100"
                    }`}
                  >
                    <View className="w-full lg:w-auto lg:flex-1 min-w-0 flex-row items-center gap-3">
                      <View className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-100 items-center justify-center shrink-0">
                        <Ionicons name="card-outline" size={18} color="#007DFE" />
                      </View>
                      <View className="flex-1 min-w-0">
                        <Text className="text-sm font-bold text-gray-900" numberOfLines={1}>
                          {payment.store_name}
                        </Text>
                        <Text className="text-[11px] text-gray-500 mt-0.5" numberOfLines={1}>
                          {payment.tier.toUpperCase()} Plan · ₱{Number(payment.amount).toFixed(2)}
                        </Text>
                      </View>
                    </View>

                    <View className="w-full lg:w-[240px] lg:shrink-0">
                      <Text className="text-xs font-semibold text-[#007DFE]" numberOfLines={1}>
                        Ref #: {payment.payment_reference_number || "N/A"}
                      </Text>
                      <Text className="text-[11px] text-gray-500 mt-0.5" numberOfLines={1}>
                        InstaPay QR
                      </Text>
                    </View>

                    <View className="lg:w-[110px] lg:shrink-0">
                      <View
                        className={`self-start px-2.5 py-0.5 rounded-full ${
                          isPaid
                            ? "bg-emerald-50"
                            : isPending || isResubmission
                              ? "bg-amber-50"
                              : isRejected
                                ? "bg-red-50"
                                : "bg-gray-100"
                        }`}
                      >
                        <Text
                          className={`text-[9px] font-bold uppercase tracking-wider ${
                            isPaid
                              ? "text-emerald-700"
                              : isPending || isResubmission
                                ? "text-amber-700"
                                : isRejected
                                  ? "text-red-700"
                                  : "text-gray-600"
                          }`}
                        >
                          {payment.status.replace(/_/g, " ")}
                        </Text>
                      </View>
                    </View>

                    <Text className="lg:w-[100px] lg:shrink-0 text-gray-500 text-[11px] tabular-nums">
                      {formatCodSubmittedAt(payment.created_at)}
                    </Text>

                    {renderModerationReviewCell(
                      `Review ${payment.store_name} subscription`,
                      () => setSelectedSubscriptionPayment(payment)
                    )}
                  </Pressable>
                );
              })}
            </View>
          )
        ) : activeScope === "platform_fees" ? (
          visiblePlatformFeeRemittances.length === 0 ? (
            <View className="bg-white p-12 rounded-2xl border border-gray-200/80 items-center justify-center shadow-2xs">
              <Ionicons
                name={scopeFilters.platform_fees === "pending" ? "checkmark-done-circle-outline" : "time-outline"}
                size={32}
                color="#047857"
              />
              <Text className="text-gray-900 font-bold text-sm mt-2.5">
                {scopeFilters.platform_fees === "pending"
                  ? "No Pending Rider Platform Fees"
                  : "No Past Rider Platform Fees"}
              </Text>
              <Text className="text-gray-400 text-[11px] mt-1 text-center max-w-xs">
                {scopeFilters.platform_fees === "pending"
                  ? "Rider InstaPay QR platform fee remittances appear here for review."
                  : "Approved and rejected rider platform fee remittances appear here."}
              </Text>
            </View>
          ) : (
            <View className="bg-white rounded-2xl border border-gray-200/80 shadow-2xs overflow-hidden mb-6">
              {renderModerationTableHeader("Rider & Amount", "Reference")}
              {visiblePlatformFeeRemittances.map((item, index) => {
                const isLast = index === visiblePlatformFeeRemittances.length - 1;
                const isPending = item.status === "pending";
                const isApproved = item.status === "approved";
                const isRejected = item.status === "rejected";
                return (
                  <Pressable
                    key={item.id}
                    accessibilityLabel={`View ${item.rider_name} platform fee remittance`}
                    onPress={() => setSelectedPlatformFeeRemittance(item)}
                    className={`flex-col lg:flex-row px-5 py-3.5 items-start lg:items-center gap-3 lg:gap-4 hover:bg-gray-50/70 transition-colors cursor-pointer ${
                      isLast ? "" : "border-b border-gray-100"
                    }`}
                  >
                    <View className="w-full lg:w-auto lg:flex-1 min-w-0 flex-row items-center gap-3">
                      <View className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-100 items-center justify-center shrink-0">
                        <Ionicons name="bicycle-outline" size={18} color="#007DFE" />
                      </View>
                      <View className="flex-1 min-w-0">
                        <Text className="text-sm font-bold text-gray-900" numberOfLines={1}>
                          {item.rider_name}
                        </Text>
                        <Text className="text-[11px] text-gray-500 mt-0.5" numberOfLines={1}>
                          ₱{(item.amount_centavos / 100).toFixed(2)} · {item.order_ids.length} order(s)
                        </Text>
                      </View>
                    </View>

                    <View className="w-full lg:w-[240px] lg:shrink-0">
                      <Text className="text-xs font-semibold text-[#007DFE]" numberOfLines={1}>
                        Ref #: {item.payment_reference_number}
                      </Text>
                      <Text className="text-[11px] text-gray-500 mt-0.5" numberOfLines={1}>
                        InstaPay QR
                      </Text>
                    </View>

                    <View className="lg:w-[110px] lg:shrink-0">
                      <View
                        className={`self-start px-2.5 py-0.5 rounded-full ${
                          isApproved
                            ? "bg-emerald-50"
                            : isPending || item.status === "resubmission_requested"
                              ? "bg-amber-50"
                              : isRejected
                                ? "bg-red-50"
                                : "bg-gray-100"
                        }`}
                      >
                        <Text
                          className={`text-[9px] font-bold uppercase tracking-wider ${
                            isApproved
                              ? "text-emerald-700"
                              : isPending || item.status === "resubmission_requested"
                                ? "text-amber-700"
                                : isRejected
                                  ? "text-red-700"
                                  : "text-gray-600"
                          }`}
                        >
                          {item.status.replace(/_/g, " ")}
                        </Text>
                      </View>
                    </View>

                    <Text className="lg:w-[100px] lg:shrink-0 text-gray-500 text-[11px] tabular-nums">
                      {formatCodSubmittedAt(item.created_at)}
                    </Text>

                    {renderModerationReviewCell(
                      `Review ${item.rider_name} platform fee remittance`,
                      () => setSelectedPlatformFeeRemittance(item)
                    )}
                  </Pressable>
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
            <View className="bg-white rounded-2xl border border-gray-200/80 shadow-2xs overflow-hidden mb-6">
              {renderModerationTableHeader("Case & Parties", "Reason & Details")}
              {visibleSupportCases.map((item, index) => {
                const isLast = index === visibleSupportCases.length - 1;
                const refSummary =
                  item.order_number ||
                  (item.reservation_number
                    ? `${item.reservation_number} · Party of ${item.party_size ?? "—"}`
                    : "No order");
                return (
                  <Pressable
                    key={item.id}
                    accessibilityLabel={`View support case ${refSummary}`}
                    disabled={loadingDetail}
                    onPress={() => void openSupportCaseDetail(item)}
                    className={`flex-col lg:flex-row px-5 py-3.5 items-start lg:items-center gap-3 lg:gap-4 hover:bg-gray-50/70 transition-colors cursor-pointer ${
                      isLast ? "" : "border-b border-gray-100"
                    }`}
                  >
                    <View className="w-full lg:w-auto lg:flex-1 min-w-0 flex-row items-center gap-3">
                      <View className="w-10 h-10 rounded-xl bg-orange-50 border border-orange-100 items-center justify-center shrink-0">
                        <Ionicons name="headset-outline" size={18} color="#EA5410" />
                      </View>
                      <View className="flex-1 min-w-0">
                        <Text className="text-sm font-bold text-gray-900" numberOfLines={1}>
                          {item.opened_by_name || "Reporter"} →{" "}
                          {item.against_user_name || item.store_name || "Reported party"}
                        </Text>
                        <Text className="text-[11px] text-gray-500 mt-0.5" numberOfLines={1}>
                          {refSummary}
                          {item.amount_centavos !== null ? ` · ${formatSupportPesos(item.amount_centavos)}` : ""}
                          {item.compensation_status
                            ? ` · ${(NO_SHOW_COMPENSATION_STATUS_LABELS as Record<string, string>)[item.compensation_status] || item.compensation_status}`
                            : ""}
                        </Text>
                      </View>
                    </View>

                    <View className="w-full lg:w-[240px] lg:shrink-0">
                      <Text className="text-xs font-semibold text-gray-800" numberOfLines={1}>
                        {item.reason_category}
                      </Text>
                      <Text className="text-[11px] text-gray-500 mt-0.5" numberOfLines={1}>
                        {item.details}
                      </Text>
                    </View>

                    <View className="lg:w-[110px] lg:shrink-0">
                      <View className="self-start px-2.5 py-0.5 rounded-full bg-orange-50">
                        <Text className="text-[9px] font-bold uppercase tracking-wider text-orange-700" numberOfLines={1}>
                          {SUPPORT_CASE_TYPE_LABELS[item.case_type] || item.case_type}
                        </Text>
                      </View>
                    </View>

                    <Text className="lg:w-[100px] lg:shrink-0 text-gray-500 text-[11px] tabular-nums">
                      {formatCodSubmittedAt(item.created_at)}
                    </Text>

                    {renderModerationReviewCell(
                      `Review support case ${refSummary}`,
                      () => void openSupportCaseDetail(item),
                      loadingDetail
                    )}
                  </Pressable>
                );
              })}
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
          <View className="bg-white rounded-2xl border border-gray-200/80 shadow-2xs overflow-hidden mb-6">
            {renderModerationTableHeader("Author & Content", "Reason & Reporter")}
            {visibleCommunityReports.map((report, index) => {
              const isLast = index === visibleCommunityReports.length - 1;
              const isPending = report.status === "pending";
              const isResolved = report.status === "resolved";
              return (
                <Pressable
                  key={report.id}
                  accessibilityLabel={`View report on ${report.postAuthor}`}
                  onPress={() => setSelectedCommunityReport(report)}
                  className={`flex-col lg:flex-row px-5 py-3.5 items-start lg:items-center gap-3 lg:gap-4 hover:bg-gray-50/70 transition-colors cursor-pointer ${
                    isLast ? "" : "border-b border-gray-100"
                  }`}
                >
                  <View className="flex-1 min-w-[220px] flex-row items-center gap-3">
                    <View className="w-10 h-10 rounded-xl bg-rose-50 border border-rose-100 items-center justify-center shrink-0">
                      <Ionicons name="flag-outline" size={18} color="#BE123C" />
                    </View>
                    <View className="flex-1 min-w-0">
                      <Text className="text-sm font-bold text-gray-900" numberOfLines={1}>
                        {report.postAuthor}
                      </Text>
                      <Text className="text-[11px] text-gray-500 mt-0.5 italic" numberOfLines={1}>
                        "{report.postContent}"
                      </Text>
                    </View>
                  </View>

                  <View className="w-full lg:w-[240px] lg:shrink-0">
                    <Text className="text-xs font-semibold text-gray-800" numberOfLines={1}>
                      {report.reason}
                    </Text>
                    <Text className="text-[11px] text-gray-500 mt-0.5" numberOfLines={1}>
                      By {report.reporterName || "Community Member"}
                      {report.details ? ` · ${report.details}` : ""}
                    </Text>
                  </View>

                  <View className="lg:w-[110px] lg:shrink-0">
                    <View
                      className={`self-start px-2.5 py-0.5 rounded-full ${
                        isPending ? "bg-amber-50" : isResolved ? "bg-emerald-50" : "bg-gray-100"
                      }`}
                    >
                      <Text
                        className={`text-[9px] font-bold uppercase tracking-wider ${
                          isPending ? "text-amber-700" : isResolved ? "text-emerald-700" : "text-gray-700"
                        }`}
                      >
                        {isPending ? "Pending" : report.status}
                      </Text>
                    </View>
                  </View>

                  <Text className="lg:w-[100px] lg:shrink-0 text-gray-500 text-[11px] tabular-nums">
                    {formatCodSubmittedAt(report.createdAt)}
                  </Text>

                  {renderModerationReviewCell(
                    `Review report on ${report.postAuthor}`,
                    () => setSelectedCommunityReport(report)
                  )}
                </Pressable>
              );
            })}
          </View>
        )}
      </ScrollView>
      )}

      <AdminConfirmModal
        visible={Boolean(confirmState)}
        title={
          confirmState?.scope === "subscriptions"
            ? "Approve & Activate Subscription"
            : confirmState?.scope === "support"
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
          confirmState?.scope === "subscriptions"
            ? `Confirm that you received ₱${Number(confirmState.payment.amount).toFixed(2)} (Ref #${confirmState.payment.payment_reference_number || "N/A"}) via InstaPay QR. This activates ${confirmState.payment.store_name} on the ${confirmState.payment.tier.toUpperCase()} Plan.`
            : confirmState?.scope === "support"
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
          confirmState?.scope === "subscriptions"
            ? "Approve & Activate"
            : confirmState?.scope === "support"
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
                (confirmState?.scope === "cod" && confirmState.action === "approve") ||
                confirmState?.scope === "subscriptions"
              ? "success"
              : "primary"
        }
        iconFont={confirmState?.scope === "support" ? "fa6" : "ionicons"}
        icon={
          confirmState?.scope === "subscriptions"
            ? "checkmark-circle-outline"
            : confirmState?.scope === "support"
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
              (confirmState.scope === "subscriptions"
                ? confirmState.payment.id
                : confirmState.scope === "support"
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

      {/* Receipt Screenshot Zoom Modal */}
      <Modal
        visible={Boolean(previewProofUrl)}
        transparent
        animationType="fade"
        onRequestClose={() => setPreviewProofUrl(null)}
      >
        <View className="flex-1 bg-black/80 items-center justify-center p-4">
          <View className="w-full max-w-lg bg-white rounded-2xl overflow-hidden">
            <View className="px-4 py-3 border-b border-gray-100 flex-row items-center justify-between">
              <Text className="text-sm font-bold text-gray-900">Receipt Screenshot</Text>
              <Pressable onPress={() => setPreviewProofUrl(null)} className="p-1">
                <Ionicons name="close" size={20} color="#374151" />
              </Pressable>
            </View>
            {previewProofUrl ? (
              <Image
                source={{ uri: previewProofUrl }}
                style={{ width: "100%", height: 480, backgroundColor: "#F8FAFC" }}
                resizeMode="contain"
              />
            ) : null}
          </View>
        </View>
      </Modal>

      {/* Reject / Request Resubmission Subscription Payment Modal */}
      <Modal
        visible={Boolean(rejectSubTarget)}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!actionInProgress) setRejectSubTarget(null);
        }}
      >
        <View className="flex-1 bg-black/60 items-center justify-center p-4">
          <View className="w-full max-w-md bg-white rounded-2xl p-5 border border-gray-200">
            <Text className="text-base font-extrabold text-gray-900">
              {rejectSubMode === "request_resubmission"
                ? "Request Resubmission"
                : "Reject Subscription Payment"}
            </Text>
            <Text className="text-xs text-gray-500 mt-1">
              {rejectSubTarget
                ? rejectSubMode === "request_resubmission"
                  ? `Explain what ${rejectSubTarget.store_name} must fix or reupload (Ref #${rejectSubTarget.payment_reference_number || "N/A"}).`
                  : `Provide a reason for rejecting ${rejectSubTarget.store_name}'s submission (Ref #${rejectSubTarget.payment_reference_number || "N/A"}).`
                : ""}
            </Text>
            <TextInput
              value={rejectSubReason}
              onChangeText={setRejectSubReason}
              placeholder={
                rejectSubMode === "request_resubmission"
                  ? "e.g. Reference Number has a typo / Receipt Screenshot is blurry"
                  : "e.g. Reference number not found in InstaPay / wrong amount"
              }
              placeholderTextColor="#94A3B8"
              multiline
              numberOfLines={3}
              className="mt-3 bg-gray-50 border border-gray-300 rounded-xl p-3 text-xs text-gray-900 min-h-[84px]"
              textAlignVertical="top"
            />
            <View className="flex-row justify-end gap-2 mt-4">
              <Pressable
                disabled={Boolean(actionInProgress)}
                onPress={() => setRejectSubTarget(null)}
                className="px-4 py-2 rounded-xl border border-gray-300 bg-white"
              >
                <Text className="text-xs font-bold text-gray-700">Cancel</Text>
              </Pressable>
              <Pressable
                disabled={Boolean(actionInProgress)}
                onPress={() => void handleRejectSubscription()}
                className={`px-4 py-2 rounded-xl flex-row items-center gap-1.5 ${
                  rejectSubMode === "request_resubmission" ? "bg-amber-600" : "bg-red-600"
                }`}
              >
                {actionInProgress ? <ActivityIndicator size="small" color="#FFFFFF" /> : null}
                <Text className="text-xs font-bold text-white">
                  {rejectSubMode === "request_resubmission"
                    ? "Send Resubmission Request"
                    : "Reject Payment"}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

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
