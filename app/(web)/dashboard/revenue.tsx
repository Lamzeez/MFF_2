import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Image, Modal, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSession } from "../../../context/SessionContext";
import { usePrompt } from "../../../context/PromptContext";
import { subscribeMerchantTabRefresh } from "../../../lib/merchant-tab-refresh";
import {
  fetchStoreById,
  fetchUserStoreId,
  type LiveStoreProfile,
} from "../../../services/catalog";
import {
  calculateCodSettlement,
  confirmBatchCodRemittance,
  confirmCodRemittance,
  fetchStoreOrders,
  fetchStoreRemittanceReports,
  requestStoreRemitResubmission,
  submitRiderRemittanceReport,
  subscribeToOrders,
  type CodSettlementOrder,
  type LiveOrder,
  type StoreRemittanceReport,
} from "../../../services/orders";
import { computeMerchantRevenueSummary } from "../../../lib/merchant-ops";
import {
  calculateMarketplaceWithholdingMemo,
  getStoreTaxClassificationLabel,
  normalizeStoreTaxClassification,
} from "../../../lib/tax-policy";
import { MerchantFilterDropdown } from "../../../components/merchant/MerchantFilterDropdown";

type SettlementFilter = "all" | "pending" | "remitted";
type HistoryFilter = "all" | "delivery" | "pickup";

const REMITTANCE_REPORT_REASONS = [
  "Rider has not remitted food cash after 24 hours",
  "Partial or incorrect cash amount remitted",
  "Rider unreachable after order completion",
] as const;

const REPORT_UNLOCK_MS = 24 * 60 * 60 * 1000;

export default function StoreRevenue() {
  const { identity } = useSession("merchant");
  const { showError, showSuccess } = usePrompt();

  const [storeId, setStoreId] = useState<string | null>(null);
  const [storeProfile, setStoreProfile] = useState<LiveStoreProfile | null>(null);
  const [orders, setOrders] = useState<LiveOrder[]>([]);
  const [remittanceReports, setRemittanceReports] = useState<StoreRemittanceReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [settlementFilter, setSettlementFilter] = useState<SettlementFilter>("all");
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>("all");
  const [pendingConfirmOrderId, setPendingConfirmOrderId] = useState<string | null>(null);
  const [confirmingOrderId, setConfirmingOrderId] = useState<string | null>(null);
  const [pendingBatchRiderKey, setPendingBatchRiderKey] = useState<string | null>(null);
  const [confirmingBatchRiderKey, setConfirmingBatchRiderKey] = useState<string | null>(null);
  const [reviewingRiderKey, setReviewingRiderKey] = useState<string | null>(null);
  const [resubmitReasonInput, setResubmitReasonInput] = useState("");
  const [requestingResubmission, setRequestingResubmission] = useState(false);
  const [viewingReceiptUrl, setViewingReceiptUrl] = useState<string | null>(null);
  const [reportingOrder, setReportingOrder] = useState<CodSettlementOrder | null>(null);
  const [selectedReportReason, setSelectedReportReason] = useState<string>(
    REMITTANCE_REPORT_REASONS[0]
  );
  const [reportDetails, setReportDetails] = useState("");
  const [submittingReport, setSubmittingReport] = useState(false);

  const loadRevenueData = useCallback(
    async (isRefresh = false) => {
      if (!identity?.id) {
        setLoading(false);
        return;
      }
      if (isRefresh) setRefreshing(true);
      else setLoading(true);

      try {
        const targetStoreId = await fetchUserStoreId(identity.id);
        setStoreId(targetStoreId);
        if (!targetStoreId) {
          setOrders([]);
          setRemittanceReports([]);
          setStoreProfile(null);
          return;
        }
        const [store, storeOrders, storeReports] = await Promise.all([
          fetchStoreById(targetStoreId),
          fetchStoreOrders(targetStoreId),
          fetchStoreRemittanceReports(targetStoreId),
        ]);
        setStoreProfile(store);
        setOrders(storeOrders || []);
        setRemittanceReports(storeReports || []);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "Could not load revenue data.";
        showError("Revenue Error", msg);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [identity?.id, showError]
  );

  useEffect(() => {
    void loadRevenueData(false);
  }, [loadRevenueData]);

  useEffect(() => {
    return subscribeMerchantTabRefresh("revenue", () => loadRevenueData(true));
  }, [loadRevenueData]);

  useEffect(() => {
    if (!storeId) return;
    const unsub = subscribeToOrders(
      { storeId },
      () => {
        void loadRevenueData(true);
      },
      "merchant"
    );
    return () => unsub();
  }, [storeId, loadRevenueData]);

  const revenueSummary = useMemo(() => computeMerchantRevenueSummary(orders), [orders]);
  const settlementData = useMemo(() => calculateCodSettlement(orders), [orders]);

  const filteredSettlementOrders = useMemo(() => {
    if (settlementFilter === "pending") {
      return settlementData.orders.filter((item) => !item.isRemitted);
    }
    if (settlementFilter === "remitted") {
      return settlementData.orders.filter((item) => item.isRemitted);
    }
    return settlementData.orders;
  }, [settlementData.orders, settlementFilter]);

  const completedHistory = useMemo(() => {
    const completed = orders.filter((order) => order.status === "delivered");
    if (historyFilter === "delivery") {
      return completed.filter((order) => order.fulfillmentType === "delivery");
    }
    if (historyFilter === "pickup") {
      return completed.filter((order) => order.fulfillmentType === "pickup");
    }
    return completed;
  }, [orders, historyFilter]);

  const reportedOrderMap = useMemo(() => {
    const map = new Map<string, StoreRemittanceReport>();
    remittanceReports.forEach((rep) => {
      if (!map.has(rep.orderId)) map.set(rep.orderId, rep);
    });
    return map;
  }, [remittanceReports]);

  const handleOpenReportModal = (ord: CodSettlementOrder) => {
    setSelectedReportReason(REMITTANCE_REPORT_REASONS[0]);
    setReportDetails("");
    setReportingOrder(ord);
  };

  const handleSubmitRiderReport = async () => {
    if (!reportingOrder) return;
    setSubmittingReport(true);
    try {
      await submitRiderRemittanceReport(
        reportingOrder.orderId,
        selectedReportReason,
        reportDetails.trim() || undefined
      );
      setReportingOrder(null);
      await loadRevenueData(true);
      showSuccess(
        "Report Submitted",
        "Your unremitted cash report has been sent to System Administration for review."
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Could not submit rider cash report.";
      showError("Report Failed", msg);
    } finally {
      setSubmittingReport(false);
    }
  };

  const handleConfirmRemittance = async (orderId: string, foodAmount: number) => {
    setConfirmingOrderId(orderId);
    try {
      const label = storeProfile?.name || "Store Cashier";
      await confirmCodRemittance(orderId, label, identity?.id ?? null);
      setPendingConfirmOrderId(null);
      await loadRevenueData(true);
      showSuccess(
        "Cash Settlement Recorded",
        `₱${foodAmount.toFixed(2)} confirmed as received.`
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Could not confirm cash settlement.";
      showError("Settlement Failed", msg);
    } finally {
      setConfirmingOrderId(null);
    }
  };

  const pendingRiderGroups = useMemo(() => {
    const groups = new Map<
      string,
      {
        riderKey: string;
        riderName: string;
        orderIds: string[];
        orderNumbers: string[];
        totalAmount: number;
        submittedMethod?: "cash" | "instapay_qr" | null;
        submittedReference?: string | null;
        submittedProofUrl?: string | null;
        submittedAt?: string | null;
        revisionNote?: string | null;
      }
    >();
    for (const ord of settlementData.orders) {
      if (ord.isRemitted) continue;
      const matched = orders.find((o) => o.id === ord.orderId);
      const riderName = ord.riderName || "Independent Rider";
      const riderKey = matched?.riderId || riderName;
      const existing = groups.get(riderKey) || {
        riderKey,
        riderName,
        orderIds: [],
        orderNumbers: [],
        totalAmount: 0,
        submittedMethod: null,
        submittedReference: null,
        submittedProofUrl: null,
        submittedAt: null,
        revisionNote: null,
      };
      existing.orderIds.push(ord.orderId);
      existing.orderNumbers.push(ord.orderNumber);
      existing.totalAmount = Number((existing.totalAmount + ord.subtotal).toFixed(2));
      if (matched?.storeRemitMethod) {
        existing.submittedMethod = matched.storeRemitMethod;
      }
      if (matched?.storeRemitReference) {
        existing.submittedReference = matched.storeRemitReference;
      }
      if (matched?.storeRemitProofUrl) {
        existing.submittedProofUrl = matched.storeRemitProofUrl;
      }
      if (matched?.storeRemitSubmittedAt) {
        existing.submittedAt = matched.storeRemitSubmittedAt;
      }
      if (matched?.storeRemitRevisionNote && !existing.submittedMethod) {
        existing.revisionNote = matched.storeRemitRevisionNote;
      }
      groups.set(riderKey, existing);
    }
    return Array.from(groups.values());
  }, [settlementData.orders, orders]);

  const reviewingBatchGroup = useMemo(
    () => pendingRiderGroups.find((g) => g.riderKey === reviewingRiderKey) || null,
    [pendingRiderGroups, reviewingRiderKey]
  );

  const handleRequestBatchResubmission = async () => {
    if (!reviewingBatchGroup) return;
    const reason = resubmitReasonInput.trim();
    if (reason.length < 4) {
      showError(
        "Reason Required",
        "Enter a clear reason for requesting resubmission (at least 4 characters)."
      );
      return;
    }
    setRequestingResubmission(true);
    try {
      await requestStoreRemitResubmission(reviewingBatchGroup.orderIds, reason);
      const riderName = reviewingBatchGroup.riderName;
      setReviewingRiderKey(null);
      setResubmitReasonInput("");
      await loadRevenueData(true);
      showSuccess(
        "Resubmission Requested",
        `${riderName} has been asked to update and resubmit their store remittance.`
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Could not request resubmission.";
      showError("Request Failed", msg);
    } finally {
      setRequestingResubmission(false);
    }
  };

  const handleConfirmRiderBatch = async (
    riderKey: string,
    riderName: string,
    orderIds: string[],
    totalAmount: number
  ) => {
    setConfirmingBatchRiderKey(riderKey);
    try {
      const label = storeProfile?.name || "Store Cashier";
      await confirmBatchCodRemittance(orderIds, label, identity?.id ?? null);
      setPendingBatchRiderKey(null);
      await loadRevenueData(true);
      showSuccess(
        "Batch Remittance Recorded",
        `₱${totalAmount.toFixed(2)} from ${riderName} (${orderIds.length} ${orderIds.length === 1 ? "order" : "orders"}) confirmed as received.`
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Could not confirm batch remittance.";
      showError("Settlement Failed", msg);
    } finally {
      setConfirmingBatchRiderKey(null);
    }
  };

  const settlementOptions = useMemo(
    () => [
      { value: "all" as const, label: `All (${settlementData.orders.length})` },
      {
        value: "pending" as const,
        label: `Pending (${settlementData.orders.filter((o) => !o.isRemitted).length})`,
      },
      {
        value: "remitted" as const,
        label: `Settled (${settlementData.orders.filter((o) => o.isRemitted).length})`,
      },
    ],
    [settlementData.orders]
  );

  const historyOptions = useMemo(
    () => [
      { value: "all" as const, label: "All" },
      { value: "delivery" as const, label: "Delivery" },
      { value: "pickup" as const, label: "Pickup" },
    ],
    []
  );

  return (
    <View className="flex-1 p-4 lg:p-6 w-full max-w-5xl self-center">
      <View className="mb-4">
        <Text className="text-xl lg:text-2xl font-bold text-gray-900 tracking-tight">
          Revenue
        </Text>
        <Text className="text-xs text-gray-500 mt-0.5">
          Track completed sales, COD cash settlements, and order payouts.
        </Text>
      </View>

      {/* Revenue KPI Row (Completed Orders Only) */}
      <View className="flex-row flex-wrap gap-3 mb-5">
        <View className="flex-1 min-w-[180px] bg-white border border-gray-200 rounded-xl p-4">
          <Text className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">
            Today's Sales
          </Text>
          <Text className="text-2xl font-bold text-gray-900 mt-1 tabular-nums">
            ₱{revenueSummary.todayGrossSales.toFixed(2)}
          </Text>
          <Text className="text-[11px] text-gray-500 mt-1">
            {revenueSummary.todayCompletedOrders} completed
          </Text>
        </View>

        <View className="flex-1 min-w-[180px] bg-white border border-gray-200 rounded-xl p-4">
          <Text className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">
            Total Gross Sales
          </Text>
          <Text className="text-2xl font-bold text-gray-900 mt-1 tabular-nums">
            ₱{revenueSummary.allTimeGrossSales.toFixed(2)}
          </Text>
          <Text className="text-[11px] text-gray-500 mt-1">
            {revenueSummary.allTimeCompletedOrders} orders
          </Text>
        </View>

        <View className="flex-1 min-w-[180px] bg-white border border-gray-200 rounded-xl p-4">
          <Text className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">
            Average Order
          </Text>
          <Text className="text-2xl font-bold text-gray-900 mt-1 tabular-nums">
            ₱{revenueSummary.averageOrderValue.toFixed(2)}
          </Text>
          <Text className="text-[11px] text-gray-500 mt-1">
            Delivery ₱{revenueSummary.deliverySales.toFixed(0)} · Pickup ₱{revenueSummary.pickupSales.toFixed(0)}
          </Text>
        </View>

        <View className="flex-1 min-w-[180px] bg-white border border-gray-200 rounded-xl p-4">
          <Text className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">
            Pending Store Remittance
          </Text>
          <Text className="text-2xl font-bold text-[#EA5410] mt-1 tabular-nums">
            ₱{settlementData.totalPendingRemittance.toFixed(2)}
          </Text>
          <Text className="text-[11px] text-gray-500 mt-1">
            Settled: ₱{settlementData.totalRemitted.toFixed(2)}
          </Text>
        </View>

        {(() => {
          const completedOrders = orders.filter((o) => o.status === "delivered");
          const totalVatIncluded = completedOrders.reduce(
            (sum, o) => sum + (o.vatAmount ?? 0),
            0
          );
          const totalPercentTaxMemo = completedOrders.reduce(
            (sum, o) => sum + (o.percentageTaxMemo ?? 0),
            0
          );
          const netFoodBaseCentavos = completedOrders.reduce((sum, o) => {
            const foodNetPesos = Math.max(0, o.subtotal - (o.discount ?? 0) - (o.vatAmount ?? 0));
            return sum + Math.round(foodNetPesos * 100);
          }, 0);
          const cwt = calculateMarketplaceWithholdingMemo({
            cumulativeAnnualNetRemittanceCentavos: netFoodBaseCentavos,
          });
          const storeTaxClass = normalizeStoreTaxClassification(storeProfile?.tax_classification);
          const isVerifiedVat = storeTaxClass === "vat_registered" && Boolean(storeProfile?.tax_verified);

          return (
            <View className="flex-1 min-w-[200px] bg-white border border-gray-200 rounded-xl p-4">
              <Text className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">
                BIR Tax &amp; CWT Memo
              </Text>
              <Text className="text-2xl font-bold text-gray-900 mt-1 tabular-nums">
                ₱{(isVerifiedVat ? totalVatIncluded : totalPercentTaxMemo).toFixed(2)}
              </Text>
              <Text className="text-[11px] text-gray-500 mt-1" numberOfLines={2}>
                {isVerifiedVat ? "12% VAT Included" : "Est. 3% Percentage Tax"} ·{" "}
                {getStoreTaxClassificationLabel(storeTaxClass, Boolean(storeProfile?.tax_verified))}
              </Text>
              <Text className="text-[10px] text-gray-400 mt-1">
                RR 5-2025 CWT (0.5%):{" "}
                {cwt.exceedsThreshold
                  ? `₱${(cwt.cwtMemoCentavos / 100).toFixed(2)}`
                  : "Exempt (≤ ₱500k/yr)"}
              </Text>
            </View>
          );
        })()}
      </View>

      {/* Rider Cash Settlement (Fixed-Height Container + Dropdown Filter) */}
      <View className="bg-white rounded-2xl border border-gray-200 p-5 mb-5">
        <View className="flex-row justify-between items-center gap-3 pb-3.5 border-b border-gray-100 mb-3.5">
          <Text className="text-sm font-bold text-gray-900">Rider Settlement</Text>

          <MerchantFilterDropdown
            label="Status"
            value={settlementFilter}
            options={settlementOptions}
            onChange={setSettlementFilter}
            minWidth={150}
          />
        </View>

        {settlementFilter !== "remitted" && pendingRiderGroups.length > 0 ? (
          <View className="gap-3 mb-6 pb-5 border-b border-gray-200">
            {pendingRiderGroups.map((group) => {
              const isBatchPending = pendingBatchRiderKey === group.riderKey;
              const isBatchConfirming = confirmingBatchRiderKey === group.riderKey;
              return (
                <View
                  key={group.riderKey}
                  className="bg-orange-50/70 border border-orange-200 rounded-xl p-3.5 flex-col sm:flex-row justify-between items-start sm:items-center gap-2.5"
                >
                  <View className="flex-1 min-w-0">
                    <View className="flex-row items-center gap-2 flex-wrap">
                      <Text className="text-xs font-extrabold text-gray-900">
                        {group.riderName}
                      </Text>
                      <Text className="text-[11px] font-bold text-[#EA5410] tabular-nums">
                        Total Due: ₱{group.totalAmount.toFixed(2)} ({group.orderIds.length}{" "}
                        {group.orderIds.length === 1 ? "order" : "orders"})
                      </Text>
                    </View>
                    <Text className="text-[11px] text-gray-600 mt-0.5" numberOfLines={1}>
                      Orders: {group.orderNumbers.join(", ")}
                    </Text>
                    {group.submittedMethod === "instapay_qr" ? (
                      <Text className="text-[11px] font-semibold text-blue-700 mt-0.5">
                        Rider submitted InstaPay QR
                        {group.submittedReference ? ` · Ref #${group.submittedReference}` : ""}
                      </Text>
                    ) : group.submittedMethod === "cash" ? (
                      <Text className="text-[11px] font-semibold text-amber-800 mt-0.5">
                        Rider marked Cash at Store
                      </Text>
                    ) : group.revisionNote ? (
                      <Text className="text-[11px] font-semibold text-amber-700 mt-0.5">
                        Resubmission requested: {group.revisionNote}
                      </Text>
                    ) : null}
                  </View>

                  <View className="flex-row items-center gap-1.5 shrink-0 flex-wrap">
                    {isBatchPending ? (
                      <>
                        <Pressable
                          onPress={() => setPendingBatchRiderKey(null)}
                          disabled={isBatchConfirming}
                          className="h-8 px-3 rounded-lg bg-white border border-gray-200 items-center justify-center cursor-pointer"
                        >
                          <Text className="text-[11px] font-semibold text-gray-600">Cancel</Text>
                        </Pressable>
                        <Pressable
                          onPress={() =>
                            void handleConfirmRiderBatch(
                              group.riderKey,
                              group.riderName,
                              group.orderIds,
                              group.totalAmount
                            )
                          }
                          disabled={isBatchConfirming}
                          className="h-8 px-3 rounded-lg bg-[#EA5410] hover:bg-[#D04508] flex-row items-center gap-1.5 cursor-pointer"
                        >
                          {isBatchConfirming && <ActivityIndicator size="small" color="white" />}
                          <Text className="text-[11px] font-bold text-white">
                            Confirm ₱{group.totalAmount.toFixed(2)}
                          </Text>
                        </Pressable>
                      </>
                    ) : (
                      <>
                        <Pressable
                          onPress={() => {
                            setReviewingRiderKey(group.riderKey);
                            setResubmitReasonInput("");
                          }}
                          className="h-8 px-3 rounded-lg bg-white border border-gray-200 hover:bg-gray-50 flex-row items-center gap-1 cursor-pointer"
                        >
                          <Ionicons name="eye-outline" size={13} color="#374151" />
                          <Text className="text-[11px] font-bold text-gray-700">
                            View &amp; Review
                          </Text>
                        </Pressable>
                        <Pressable
                          onPress={() => setPendingBatchRiderKey(group.riderKey)}
                          className="h-8 px-3 rounded-lg bg-[#EA5410] hover:bg-[#D04508] items-center justify-center cursor-pointer"
                        >
                          <Text className="text-[11px] font-bold text-white">
                            Confirm All (₱{group.totalAmount.toFixed(2)})
                          </Text>
                        </Pressable>
                      </>
                    )}
                  </View>
                </View>
              );
            })}
          </View>
        ) : null}

        <View
          style={
            loading || filteredSettlementOrders.length === 0
              ? { height: 140 }
              : { maxHeight: 320 }
          }
        >
          {loading ? (
            <View className="flex-1 items-center justify-center">
              <ActivityIndicator size="small" color="#EA5410" />
              <Text className="text-xs text-gray-400 mt-2">Loading settlements...</Text>
            </View>
          ) : filteredSettlementOrders.length === 0 ? (
            <View className="flex-1 bg-gray-50 border border-gray-200 rounded-xl items-center justify-center px-4">
              <Ionicons name="cash-outline" size={22} color="#9CA3AF" />
              <Text className="text-xs font-semibold text-gray-600 mt-2">No settlement records</Text>
            </View>
          ) : (
            <ScrollView
              nestedScrollEnabled
              contentContainerStyle={{ gap: 10, paddingRight: 2 }}
              showsVerticalScrollIndicator
            >
              {filteredSettlementOrders.map((ord) => {
                const isPendingConfirm = pendingConfirmOrderId === ord.orderId;
                const isConfirming = confirmingOrderId === ord.orderId;
                const matchedLiveOrder = orders.find((o) => o.id === ord.orderId);
                const existingReport = reportedOrderMap.get(ord.orderId);
                const completedMs = Date.parse(ord.updatedAt || ord.createdAt);
                const elapsedMs = Number.isFinite(completedMs) ? Date.now() - completedMs : 0;
                const canReportAfter24h = elapsedMs >= REPORT_UNLOCK_MS;

                return (
                  <View
                    key={ord.orderId}
                    className="bg-gray-50/70 border border-gray-200 p-3.5 rounded-xl flex-col sm:flex-row justify-between items-start sm:items-center gap-2.5"
                  >
                    <View className="flex-1 min-w-0">
                      <View className="flex-row items-center gap-2 flex-wrap">
                        <Text className="text-xs font-bold text-gray-900">{ord.orderNumber}</Text>
                        <Text className="text-xs text-gray-500">{ord.customerName}</Text>
                        <Text
                          className={`text-[10px] font-bold uppercase ${
                            ord.isRemitted ? "text-emerald-700" : "text-amber-700"
                          }`}
                        >
                          {ord.isRemitted ? "Settled" : "Pending"}
                        </Text>
                        {existingReport ? (
                          <Text className="text-[10px] font-bold uppercase text-rose-700">
                            · {existingReport.status === "pending" ? "Reported" : `Report ${existingReport.status}`}
                          </Text>
                        ) : null}
                      </View>
                      <Text className="text-[11px] text-gray-500 mt-1">
                        Rider: {ord.riderName || "Independent Rider"} · Food Amount:{" "}
                        <Text className="font-bold text-gray-900">₱{ord.subtotal.toFixed(2)}</Text>
                      </Text>
                      {matchedLiveOrder?.storeRemitMethod === "instapay_qr" ? (
                        <View className="flex-row items-center gap-2 flex-wrap mt-0.5">
                          <Text className="text-[11px] font-semibold text-blue-700">
                            Rider submitted InstaPay QR
                            {matchedLiveOrder.storeRemitReference
                              ? ` · Ref #${matchedLiveOrder.storeRemitReference}`
                              : ""}
                          </Text>
                          {matchedLiveOrder.storeRemitProofUrl ? (
                            <Pressable
                              onPress={() =>
                                setViewingReceiptUrl(matchedLiveOrder.storeRemitProofUrl!)
                              }
                              className="px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200 cursor-pointer"
                            >
                              <Text className="text-[10px] font-bold text-blue-700">
                                View Receipt
                              </Text>
                            </Pressable>
                          ) : null}
                        </View>
                      ) : matchedLiveOrder?.storeRemitMethod === "cash" ? (
                        <Text className="text-[11px] font-semibold text-amber-700 mt-0.5">
                          Rider marked Cash at Store
                        </Text>
                      ) : null}
                      {!ord.isRemitted && !existingReport && !canReportAfter24h ? (
                        <Text className="text-[10px] text-gray-400 mt-0.5">
                          Report rider unlocks 24h after completion
                        </Text>
                      ) : null}
                    </View>

                    {!ord.isRemitted && (
                      <View className="flex-row items-center gap-1.5 flex-wrap shrink-0">
                        {isPendingConfirm ? (
                          <>
                            <Pressable
                              onPress={() => setPendingConfirmOrderId(null)}
                              disabled={isConfirming}
                              className="h-8 px-3 rounded-lg bg-white border border-gray-200 items-center justify-center cursor-pointer"
                            >
                              <Text className="text-[11px] font-semibold text-gray-600">Cancel</Text>
                            </Pressable>
                            <Pressable
                              onPress={() => void handleConfirmRemittance(ord.orderId, ord.subtotal)}
                              disabled={isConfirming}
                              className="h-8 px-3 rounded-lg bg-[#EA5410] hover:bg-[#D04508] flex-row items-center gap-1.5 cursor-pointer"
                            >
                              {isConfirming && <ActivityIndicator size="small" color="white" />}
                              <Text className="text-[11px] font-bold text-white">
                                Confirm ₱{ord.subtotal.toFixed(2)}
                              </Text>
                            </Pressable>
                          </>
                        ) : (
                          <>
                            {!existingReport && canReportAfter24h ? (
                              <Pressable
                                onPress={() => handleOpenReportModal(ord)}
                                className="h-8 px-3 rounded-lg bg-rose-50 border border-rose-200 hover:bg-rose-100 items-center justify-center cursor-pointer"
                              >
                                <Text className="text-[11px] font-bold text-rose-700">
                                  Report Rider
                                </Text>
                              </Pressable>
                            ) : null}
                            <Pressable
                              onPress={() => setPendingConfirmOrderId(ord.orderId)}
                              className="h-8 px-3 rounded-lg bg-[#EA5410] hover:bg-[#D04508] items-center justify-center cursor-pointer"
                            >
                              <Text className="text-[11px] font-bold text-white">Confirm Remittance</Text>
                            </Pressable>
                          </>
                        )}
                      </View>
                    )}
                  </View>
                );
              })}
            </ScrollView>
          )}
        </View>
      </View>

      {/* Completed Orders (Fixed-Height Container + Dropdown Filter) */}
      <View className="bg-white rounded-2xl border border-gray-200 p-5 mb-6">
        <View className="flex-row justify-between items-center gap-3 pb-3.5 border-b border-gray-100 mb-3.5">
          <Text className="text-sm font-bold text-gray-900">Completed Orders</Text>

          <MerchantFilterDropdown
            label="Type"
            value={historyFilter}
            options={historyOptions}
            onChange={setHistoryFilter}
            minWidth={135}
          />
        </View>

        <View
          style={
            loading || completedHistory.length === 0
              ? { height: 140 }
              : { maxHeight: 320 }
          }
        >
          {loading ? (
            <View className="flex-1 items-center justify-center">
              <ActivityIndicator size="small" color="#EA5410" />
            </View>
          ) : completedHistory.length === 0 ? (
            <View className="flex-1 bg-gray-50 border border-gray-200 rounded-xl items-center justify-center px-4">
              <Ionicons name="receipt-outline" size={22} color="#9CA3AF" />
              <Text className="text-xs font-semibold text-gray-600 mt-2">
                No completed orders
              </Text>
            </View>
          ) : (
            <ScrollView
              nestedScrollEnabled
              contentContainerStyle={{ gap: 8, paddingRight: 2 }}
              showsVerticalScrollIndicator
            >
              {completedHistory.map((order) => {
                const completedDate = new Date(order.updatedAt || order.createdAt);
                const dateLabel = Number.isNaN(completedDate.getTime())
                  ? "Completed"
                  : completedDate.toLocaleString("en-PH", {
                      month: "short",
                      day: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                      hour12: true,
                    });

                return (
                  <View
                    key={order.id}
                    className="bg-gray-50/70 border border-gray-200 rounded-xl px-3.5 py-3 flex-row items-center justify-between gap-3"
                  >
                    <View className="flex-1 min-w-0">
                      <View className="flex-row items-center gap-2 flex-wrap">
                        <Text className="text-xs font-bold text-gray-900">{order.orderNumber}</Text>
                        <Text className="text-xs text-gray-600">{order.customerName}</Text>
                        <Text className="text-[10px] font-semibold text-gray-500 uppercase">
                          {order.fulfillmentType}
                        </Text>
                      </View>
                      <Text className="text-[11px] text-gray-500 mt-0.5" numberOfLines={1}>
                        {dateLabel}
                        {order.fulfillmentType === "delivery" && order.riderName
                          ? ` · Rider: ${order.riderName}`
                          : ""}
                      </Text>
                    </View>

                    <Text className="text-sm font-bold text-gray-900 tabular-nums shrink-0">
                      ₱{Math.max(0, Number(order.subtotal || 0) - Number(order.discount || 0)).toFixed(2)}
                    </Text>
                  </View>
                );
              })}
            </ScrollView>
          )}
        </View>
      </View>

      {/* Report Unremitted Rider Cash Modal */}
      <Modal
        visible={Boolean(reportingOrder)}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!submittingReport) setReportingOrder(null);
        }}
      >
        <Pressable
          onPress={() => {
            if (!submittingReport) setReportingOrder(null);
          }}
          className="flex-1 bg-black/50 items-center justify-center p-4"
        >
          <Pressable
            onPress={() => {}}
            className="w-full max-w-md bg-white rounded-2xl border border-gray-200 p-5 shadow-xl"
          >
            <View className="flex-row items-center justify-between mb-3">
              <View className="flex-row items-center gap-2">
                <View className="w-8 h-8 rounded-lg bg-rose-50 border border-rose-200 items-center justify-center">
                  <Ionicons name="flag-outline" size={16} color="#BE123C" />
                </View>
                <View>
                  <Text className="text-sm font-bold text-gray-900">Report Unremitted Cash</Text>
                  <Text className="text-[11px] text-gray-500">
                    {reportingOrder?.orderNumber} · ₱{reportingOrder?.subtotal.toFixed(2)}
                  </Text>
                </View>
              </View>
              <Pressable
                onPress={() => {
                  if (!submittingReport) setReportingOrder(null);
                }}
                className="w-7 h-7 rounded-lg bg-gray-100 items-center justify-center cursor-pointer"
              >
                <Ionicons name="close" size={14} color="#6B7280" />
              </Pressable>
            </View>

            <Text className="text-[11px] font-semibold text-gray-700 mb-2">
              Reason for report
            </Text>
            <View className="gap-1.5 mb-3">
              {REMITTANCE_REPORT_REASONS.map((reason) => {
                const selected = selectedReportReason === reason;
                return (
                  <Pressable
                    key={reason}
                    onPress={() => setSelectedReportReason(reason)}
                    className={`px-3 py-2 rounded-xl border cursor-pointer ${
                      selected
                        ? "bg-rose-50 border-rose-300"
                        : "bg-gray-50 border-gray-200 hover:bg-gray-100"
                    }`}
                  >
                    <Text
                      className={`text-xs ${
                        selected ? "font-bold text-rose-800" : "font-medium text-gray-700"
                      }`}
                    >
                      {reason}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text className="text-[11px] font-semibold text-gray-700 mb-1">
              Additional Details (Optional)
            </Text>
            <TextInput
              value={reportDetails}
              onChangeText={setReportDetails}
              multiline
              numberOfLines={3}
              maxLength={300}
              placeholder="Include any notes for System Administration..."
              placeholderTextColor="#9CA3AF"
              style={{ minHeight: 72, textAlignVertical: "top" }}
              className="w-full bg-gray-50 border border-gray-200 rounded-xl p-3 text-xs text-gray-900 mb-4 outline-none"
            />

            <View className="flex-row justify-end gap-2">
              <Pressable
                disabled={submittingReport}
                onPress={() => setReportingOrder(null)}
                className="px-4 py-2 rounded-lg border border-gray-200 bg-white hover:bg-gray-100 cursor-pointer"
              >
                <Text className="text-xs font-semibold text-gray-700">Cancel</Text>
              </Pressable>
              <Pressable
                disabled={submittingReport}
                onPress={() => void handleSubmitRiderReport()}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 flex-row items-center gap-1.5 cursor-pointer"
              >
                {submittingReport && <ActivityIndicator size="small" color="white" />}
                <Text className="text-xs font-bold text-white">Submit Report</Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Store Admin Remittance Review Modal (View / Confirm / Request Resubmission) */}
      <Modal
        visible={Boolean(reviewingBatchGroup)}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!requestingResubmission && !confirmingBatchRiderKey) {
            setReviewingRiderKey(null);
            setResubmitReasonInput("");
          }
        }}
      >
        <Pressable
          onPress={() => {
            if (!requestingResubmission && !confirmingBatchRiderKey) {
              setReviewingRiderKey(null);
              setResubmitReasonInput("");
            }
          }}
          className="flex-1 bg-black/50 items-center justify-center p-4"
        >
          <Pressable
            onPress={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-2xl border border-gray-200 p-5 gap-3.5 shadow-xl"
          >
            <View className="flex-row items-center justify-between">
              <View className="flex-1 mr-2">
                <Text className="text-sm font-black text-gray-900">
                  Review Driver Remittance
                </Text>
                <Text className="text-[11px] text-gray-500 mt-0.5">
                  {reviewingBatchGroup?.riderName} · {reviewingBatchGroup?.orderIds.length || 0}{" "}
                  {(reviewingBatchGroup?.orderIds.length || 0) === 1 ? "order" : "orders"}
                </Text>
              </View>
              <Pressable
                onPress={() => {
                  setReviewingRiderKey(null);
                  setResubmitReasonInput("");
                }}
                disabled={requestingResubmission || Boolean(confirmingBatchRiderKey)}
                className="w-8 h-8 rounded-full bg-gray-100 items-center justify-center cursor-pointer"
              >
                <Ionicons name="close" size={16} color="#374151" />
              </Pressable>
            </View>

            <View className="bg-gray-50 border border-gray-200 rounded-xl p-3.5 gap-2">
              <View className="flex-row justify-between items-center">
                <Text className="text-xs text-gray-500 font-medium">Total Amount Due</Text>
                <Text className="text-base font-black text-[#EA5410] tabular-nums">
                  ₱{(reviewingBatchGroup?.totalAmount || 0).toFixed(2)}
                </Text>
              </View>
              <View className="flex-row justify-between items-center">
                <Text className="text-xs text-gray-500 font-medium">Payment Method</Text>
                <Text className="text-xs font-bold text-gray-900">
                  {reviewingBatchGroup?.submittedMethod === "instapay_qr"
                    ? "InstaPay QR"
                    : reviewingBatchGroup?.submittedMethod === "cash"
                      ? "Cash at Store"
                      : "Not submitted yet"}
                </Text>
              </View>
              {reviewingBatchGroup?.submittedMethod === "instapay_qr" ? (
                <>
                  <View className="flex-row justify-between items-center">
                    <Text className="text-xs text-gray-500 font-medium">Reference Number</Text>
                    <Text className="text-xs font-mono font-bold text-blue-700">
                      {reviewingBatchGroup.submittedReference || "N/A"}
                    </Text>
                  </View>
                  {reviewingBatchGroup.submittedProofUrl ? (
                    <View className="pt-1.5 border-t border-gray-200 gap-1.5">
                      <Text className="text-[11px] font-semibold text-gray-500">
                        Receipt Screenshot
                      </Text>
                      <Pressable
                        onPress={() =>
                          setViewingReceiptUrl(reviewingBatchGroup.submittedProofUrl!)
                        }
                        className="bg-white border border-gray-200 rounded-xl p-2 items-center gap-1 cursor-pointer"
                      >
                        <Image
                          source={{ uri: reviewingBatchGroup.submittedProofUrl }}
                          className="w-full h-36 rounded-lg bg-gray-100"
                          resizeMode="contain"
                        />
                        <Text className="text-[11px] font-bold text-blue-700">
                          Click to enlarge receipt
                        </Text>
                      </Pressable>
                    </View>
                  ) : null}
                </>
              ) : null}
              {reviewingBatchGroup?.submittedAt ? (
                <View className="flex-row justify-between items-center">
                  <Text className="text-xs text-gray-500 font-medium">Submitted At</Text>
                  <Text className="text-[11px] font-semibold text-gray-700">
                    {new Date(reviewingBatchGroup.submittedAt).toLocaleString()}
                  </Text>
                </View>
              ) : null}
              <View className="pt-1.5 border-t border-gray-200">
                <Text className="text-[11px] font-semibold text-gray-500 mb-0.5">Orders</Text>
                <Text className="text-xs text-gray-800">
                  {reviewingBatchGroup?.orderNumbers.join(", ")}
                </Text>
              </View>
            </View>

            <View>
              <Text className="text-[11px] font-bold text-gray-700 mb-1">
                Reason if requesting resubmission
              </Text>
              <TextInput
                value={resubmitReasonInput}
                onChangeText={setResubmitReasonInput}
                multiline
                numberOfLines={3}
                maxLength={240}
                placeholder="Explain what the driver should check or fix (for example, wrong reference number or cash not yet handed over)."
                placeholderTextColor="#9CA3AF"
                style={{ minHeight: 68, textAlignVertical: "top" }}
                className="w-full bg-gray-50 border border-gray-200 rounded-xl p-3 text-xs text-gray-900 outline-none"
              />
            </View>

            <View className="flex-row gap-2 flex-wrap">
              <Pressable
                disabled={
                  requestingResubmission || Boolean(confirmingBatchRiderKey) || !reviewingBatchGroup
                }
                onPress={() => void handleRequestBatchResubmission()}
                className="flex-1 py-2.5 px-3 rounded-xl bg-amber-600 hover:bg-amber-700 items-center justify-center cursor-pointer"
              >
                <Text className="text-xs font-bold text-white">
                  {requestingResubmission ? "Sending..." : "Request Resubmission"}
                </Text>
              </Pressable>
              <Pressable
                disabled={
                  requestingResubmission || Boolean(confirmingBatchRiderKey) || !reviewingBatchGroup
                }
                onPress={async () => {
                  if (!reviewingBatchGroup) return;
                  await handleConfirmRiderBatch(
                    reviewingBatchGroup.riderKey,
                    reviewingBatchGroup.riderName,
                    reviewingBatchGroup.orderIds,
                    reviewingBatchGroup.totalAmount
                  );
                  setReviewingRiderKey(null);
                  setResubmitReasonInput("");
                }}
                className="flex-1 py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 items-center justify-center cursor-pointer"
              >
                <Text className="text-xs font-bold text-white">
                  {confirmingBatchRiderKey
                    ? "Confirming..."
                    : `Confirm & Clear (₱${(reviewingBatchGroup?.totalAmount || 0).toFixed(2)})`}
                </Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Receipt Screenshot Lightbox */}
      <Modal
        visible={Boolean(viewingReceiptUrl)}
        transparent
        animationType="fade"
        onRequestClose={() => setViewingReceiptUrl(null)}
      >
        <Pressable
          onPress={() => setViewingReceiptUrl(null)}
          className="flex-1 bg-black/80 items-center justify-center p-4"
        >
          <Pressable
            onPress={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-white rounded-2xl p-4 gap-3 items-center"
          >
            <View className="w-full flex-row items-center justify-between">
              <Text className="text-sm font-black text-gray-900">
                InstaPay Receipt Screenshot
              </Text>
              <Pressable
                onPress={() => setViewingReceiptUrl(null)}
                className="w-8 h-8 rounded-full bg-gray-100 items-center justify-center cursor-pointer"
              >
                <Ionicons name="close" size={16} color="#374151" />
              </Pressable>
            </View>
            {viewingReceiptUrl ? (
              <Image
                source={{ uri: viewingReceiptUrl }}
                className="w-full h-96 rounded-xl bg-gray-50"
                resizeMode="contain"
              />
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}
