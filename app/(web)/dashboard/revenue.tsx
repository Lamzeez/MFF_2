import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSession } from "../../../context/SessionContext";
import { usePrompt } from "../../../context/PromptContext";
import {
  fetchStoreById,
  fetchUserStoreId,
  type LiveStoreProfile,
} from "../../../services/catalog";
import {
  calculateCodSettlement,
  confirmCodRemittance,
  fetchStoreOrders,
  subscribeToOrders,
  type LiveOrder,
} from "../../../services/orders";
import { computeMerchantRevenueSummary } from "../../../lib/merchant-ops";

type SettlementFilter = "all" | "pending" | "remitted";
type HistoryFilter = "all" | "delivery" | "pickup";

export default function StoreRevenue() {
  const { identity } = useSession("merchant");
  const { showError, showSuccess } = usePrompt();

  const [storeId, setStoreId] = useState<string | null>(null);
  const [storeProfile, setStoreProfile] = useState<LiveStoreProfile | null>(null);
  const [orders, setOrders] = useState<LiveOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [settlementFilter, setSettlementFilter] = useState<SettlementFilter>("all");
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>("all");
  const [pendingConfirmOrderId, setPendingConfirmOrderId] = useState<string | null>(null);
  const [confirmingOrderId, setConfirmingOrderId] = useState<string | null>(null);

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
          setStoreProfile(null);
          return;
        }
        const [store, storeOrders] = await Promise.all([
          fetchStoreById(targetStoreId),
          fetchStoreOrders(targetStoreId),
        ]);
        setStoreProfile(store);
        setOrders(storeOrders || []);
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

  const handleConfirmRemittance = async (orderId: string, foodAmount: number) => {
    setConfirmingOrderId(orderId);
    try {
      const label = storeProfile?.name || "Store Cashier";
      await confirmCodRemittance(orderId, label);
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

  return (
    <View className="flex-1 p-4 lg:p-6 w-full max-w-5xl self-center">
      {/* Header */}
      <View className="flex-row items-center justify-between gap-3 mb-5">
        <View className="flex-1 min-w-0">
          <Text className="text-[10px] font-bold text-[#EA5410] uppercase tracking-wider mb-0.5">
            Financials
          </Text>
          <Text className="text-xl lg:text-2xl font-bold text-gray-900 tracking-tight">
            Revenue
          </Text>
          <Text className="text-gray-500 text-xs mt-0.5">
            Completed order sales and rider cash settlements.
          </Text>
        </View>

        <Pressable
          onPress={() => void loadRevenueData(true)}
          disabled={refreshing || loading}
          className="h-9 px-3 rounded-lg bg-white border border-gray-200 hover:bg-gray-50 flex-row items-center gap-1.5 cursor-pointer"
        >
          {refreshing ? (
            <ActivityIndicator size="small" color="#374151" />
          ) : (
            <Ionicons name="refresh" size={14} color="#374151" />
          )}
          <Text className="text-xs font-semibold text-gray-700">Refresh</Text>
        </Pressable>
      </View>

      {/* Revenue KPI Row (Completed Orders Only) */}
      <View className="flex-row flex-wrap gap-3 mb-5">
        <View className="flex-1 min-w-[180px] bg-white border border-gray-200 rounded-xl p-4">
          <Text className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">
            Today's Gross Sales
          </Text>
          <Text className="text-2xl font-bold text-gray-900 mt-1 tabular-nums">
            ₱{revenueSummary.todayGrossSales.toFixed(2)}
          </Text>
          <Text className="text-[11px] text-gray-500 mt-1">
            {revenueSummary.todayCompletedOrders} completed today
          </Text>
        </View>

        <View className="flex-1 min-w-[180px] bg-white border border-gray-200 rounded-xl p-4">
          <Text className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">
            Total Completed Sales
          </Text>
          <Text className="text-2xl font-bold text-gray-900 mt-1 tabular-nums">
            ₱{revenueSummary.allTimeGrossSales.toFixed(2)}
          </Text>
          <Text className="text-[11px] text-gray-500 mt-1">
            {revenueSummary.allTimeCompletedOrders} completed orders
          </Text>
        </View>

        <View className="flex-1 min-w-[180px] bg-white border border-gray-200 rounded-xl p-4">
          <Text className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">
            Average Order Value
          </Text>
          <Text className="text-2xl font-bold text-gray-900 mt-1 tabular-nums">
            ₱{revenueSummary.averageOrderValue.toFixed(2)}
          </Text>
          <Text className="text-[11px] text-gray-500 mt-1">
            Delivery ₱{revenueSummary.deliverySales.toFixed(0)} · Pickup ₱{revenueSummary.pickupSales.toFixed(0)}
          </Text>
        </View>

        <View className="flex-1 min-w-[180px] bg-white border border-gray-200 rounded-xl p-4">
          <Text className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">
            Pending Rider Cash
          </Text>
          <Text className="text-2xl font-bold text-[#EA5410] mt-1 tabular-nums">
            ₱{settlementData.totalPendingRemittance.toFixed(2)}
          </Text>
          <Text className="text-[11px] text-gray-500 mt-1">
            Remitted: ₱{settlementData.totalRemitted.toFixed(2)}
          </Text>
        </View>
      </View>

      {/* Rider Cash Settlement (Standardized Replacement for COD Courier Cash Settlement) */}
      <View className="bg-white rounded-2xl border border-gray-200 p-5 mb-5">
        <View className="flex-col sm:flex-row justify-between items-start sm:items-center gap-3 pb-3.5 border-b border-gray-100 mb-4">
          <View>
            <Text className="text-sm font-bold text-gray-900">Rider Cash Settlement</Text>
            <Text className="text-[11px] text-gray-500 mt-0.5">
              Completed COD deliveries reconciled with independent riders.
            </Text>
          </View>

          <View className="flex-row items-center gap-1.5">
            {(
              [
                { id: "all", label: `All (${settlementData.orders.length})` },
                {
                  id: "pending",
                  label: `Pending (${settlementData.orders.filter((o) => !o.isRemitted).length})`,
                },
                {
                  id: "remitted",
                  label: `Settled (${settlementData.orders.filter((o) => o.isRemitted).length})`,
                },
              ] as const
            ).map((tab) => {
              const active = settlementFilter === tab.id;
              return (
                <Pressable
                  key={tab.id}
                  onPress={() => setSettlementFilter(tab.id)}
                  className={`px-2.5 py-1 rounded-lg border cursor-pointer ${
                    active
                      ? "bg-[#EA5410] border-[#EA5410]"
                      : "bg-white border-gray-200 hover:bg-gray-50"
                  }`}
                >
                  <Text
                    className={`text-[11px] font-semibold ${
                      active ? "text-white" : "text-gray-600"
                    }`}
                  >
                    {tab.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {loading ? (
          <View className="py-8 items-center justify-center">
            <ActivityIndicator size="small" color="#EA5410" />
            <Text className="text-xs text-gray-400 mt-2">Loading cash settlements...</Text>
          </View>
        ) : filteredSettlementOrders.length === 0 ? (
          <View className="bg-gray-50 border border-gray-200 p-6 rounded-xl items-center">
            <Ionicons name="cash-outline" size={22} color="#9CA3AF" />
            <Text className="text-xs font-semibold text-gray-600 mt-2">No settlement records yet</Text>
            <Text className="text-[11px] text-gray-400 text-center mt-0.5">
              Completed COD deliveries will appear here once delivered.
            </Text>
          </View>
        ) : (
          <ScrollView className="max-h-[340px]" contentContainerStyle={{ gap: 10 }}>
            {filteredSettlementOrders.map((ord) => {
              const isPendingConfirm = pendingConfirmOrderId === ord.orderId;
              const isConfirming = confirmingOrderId === ord.orderId;

              return (
                <View
                  key={ord.orderId}
                  className="bg-gray-50/70 border border-gray-200 p-3.5 rounded-xl flex-col sm:flex-row justify-between items-start sm:items-center gap-2.5"
                >
                  <View className="flex-1 min-w-0">
                    <View className="flex-row items-center gap-2 flex-wrap">
                      <Text className="text-xs font-bold text-gray-900">{ord.orderNumber}</Text>
                      <Text className="text-xs text-gray-500">{ord.customerName}</Text>
                      <View
                        className={`px-2 py-0.5 rounded-full ${
                          ord.isRemitted ? "bg-emerald-50 border border-emerald-200" : "bg-amber-50 border border-amber-200"
                        }`}
                      >
                        <Text
                          className={`text-[10px] font-bold uppercase ${
                            ord.isRemitted ? "text-emerald-700" : "text-amber-700"
                          }`}
                        >
                          {ord.isRemitted ? "Settled" : "Pending"}
                        </Text>
                      </View>
                    </View>
                    <Text className="text-[11px] text-gray-500 mt-1">
                      Rider: {ord.riderName || "Independent Rider"} · Food Amount:{" "}
                      <Text className="font-bold text-gray-900">₱{ord.subtotal.toFixed(2)}</Text>
                    </Text>
                  </View>

                  {!ord.isRemitted && (
                    <View className="flex-row items-center gap-1.5 shrink-0">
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
                        <Pressable
                          onPress={() => setPendingConfirmOrderId(ord.orderId)}
                          className="h-8 px-3 rounded-lg bg-gray-900 hover:bg-black flex-row items-center gap-1.5 cursor-pointer"
                        >
                          <Ionicons name="checkmark-done" size={13} color="white" />
                          <Text className="text-[11px] font-bold text-white">Confirm Cash</Text>
                        </Pressable>
                      )}
                    </View>
                  )}
                </View>
              );
            })}
          </ScrollView>
        )}
      </View>

      {/* Completed Sales History (Fixed-Height Scrollable Container) */}
      <View className="bg-white rounded-2xl border border-gray-200 p-5 mb-6">
        <View className="flex-col sm:flex-row justify-between items-start sm:items-center gap-3 pb-3.5 border-b border-gray-100 mb-4">
          <View>
            <Text className="text-sm font-bold text-gray-900">Completed Orders</Text>
            <Text className="text-[11px] text-gray-500 mt-0.5">
              Only delivered or picked-up orders count toward gross sales.
            </Text>
          </View>

          <View className="flex-row items-center gap-1.5">
            {(
              [
                { id: "all", label: "All" },
                { id: "delivery", label: "Delivery" },
                { id: "pickup", label: "Pickup" },
              ] as const
            ).map((tab) => {
              const active = historyFilter === tab.id;
              return (
                <Pressable
                  key={tab.id}
                  onPress={() => setHistoryFilter(tab.id)}
                  className={`px-2.5 py-1 rounded-lg border cursor-pointer ${
                    active
                      ? "bg-[#EA5410] border-[#EA5410]"
                      : "bg-white border-gray-200 hover:bg-gray-50"
                  }`}
                >
                  <Text
                    className={`text-[11px] font-semibold ${
                      active ? "text-white" : "text-gray-600"
                    }`}
                  >
                    {tab.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {loading ? (
          <View className="py-8 items-center justify-center">
            <ActivityIndicator size="small" color="#EA5410" />
          </View>
        ) : completedHistory.length === 0 ? (
          <View className="bg-gray-50 border border-gray-200 p-6 rounded-xl items-center">
            <Ionicons name="receipt-outline" size={22} color="#9CA3AF" />
            <Text className="text-xs font-semibold text-gray-600 mt-2">
              No completed orders yet
            </Text>
          </View>
        ) : (
          <ScrollView className="max-h-[320px]" contentContainerStyle={{ gap: 8 }}>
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
                      <View className="px-2 py-0.5 rounded-md bg-white border border-gray-200">
                        <Text className="text-[10px] font-semibold text-gray-600 capitalize">
                          {order.fulfillmentType}
                        </Text>
                      </View>
                    </View>
                    <Text className="text-[11px] text-gray-500 mt-0.5" numberOfLines={1}>
                      {dateLabel}
                      {order.fulfillmentType === "delivery" && order.riderName
                        ? ` · Rider: ${order.riderName}`
                        : ""}
                    </Text>
                  </View>

                  <Text className="text-sm font-bold text-gray-900 tabular-nums shrink-0">
                    ₱{Number(order.total || 0).toFixed(2)}
                  </Text>
                </View>
              );
            })}
          </ScrollView>
        )}
      </View>
    </View>
  );
}
