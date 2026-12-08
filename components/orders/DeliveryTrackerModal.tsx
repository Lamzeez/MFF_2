import React, { useEffect, useMemo, useState } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import MatiInteractiveMap, { type MapMarker } from "../map/MatiInteractiveMap";
import {
  MATI_CITY_HALL_COORDS,
  calculateHaversineDistanceKm,
  estimateDeliveryTimeFromDistance,
  estimateRoadDistanceKm,
  estimateRoadRouteMinutes,
} from "../../lib/geo-serviceability";
import type { LiveOrder } from "../../services/orders";

export type DeliveryTrackerRole = "customer" | "rider" | "merchant";

interface DeliveryTrackerModalProps {
  visible: boolean;
  order: LiveOrder | null;
  role: DeliveryTrackerRole;
  onClose: () => void;
  liveRiderOverride?: { latitude: number; longitude: number } | null;
}

const DELIVERY_TIMELINE_STEPS = [
  { key: "placed", label: "Order Placed", desc: "Waiting for store confirmation" },
  { key: "accepted", label: "Confirmed by Store", desc: "Store accepted your order" },
  { key: "preparing", label: "Preparing Food", desc: "Kitchen is preparing the order" },
  { key: "ready_for_pickup", label: "Ready for Pickup", desc: "Packed and ready for rider handoff" },
  { key: "out_for_delivery", label: "Out for Delivery", desc: "Rider is on the way to customer" },
  { key: "delivered", label: "Delivered", desc: "Order handed off to customer" },
] as const;

function getStepIndex(status: string): number {
  const normalized = status === "on_the_way" ? "out_for_delivery" : status;
  const idx = DELIVERY_TIMELINE_STEPS.findIndex((s) => s.key === normalized);
  return idx >= 0 ? idx : 0;
}

function formatTimeShort(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatDistanceLabel(km: number): string {
  if (km < 1) return `${Math.max(10, Math.round(km * 1000))} m`;
  return `${km.toFixed(1)} km`;
}

export function DeliveryTrackerModal({
  visible,
  order,
  role,
  onClose,
  liveRiderOverride,
}: DeliveryTrackerModalProps) {
  const { width } = useWindowDimensions();
  const isWide = width >= 768;
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!visible) return;
    setNowMs(Date.now());
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [visible]);

  const storeCoords = useMemo(() => {
    if (
      order &&
      typeof order.storeLatitude === "number" &&
      typeof order.storeLongitude === "number"
    ) {
      return { latitude: order.storeLatitude, longitude: order.storeLongitude };
    }
    return MATI_CITY_HALL_COORDS;
  }, [order]);

  const custCoords = useMemo(() => {
    if (
      order &&
      typeof order.customerLatitude === "number" &&
      typeof order.customerLongitude === "number"
    ) {
      return { latitude: order.customerLatitude, longitude: order.customerLongitude };
    }
    return MATI_CITY_HALL_COORDS;
  }, [order]);

  const courierCoords = useMemo(() => {
    if (
      liveRiderOverride &&
      typeof liveRiderOverride.latitude === "number" &&
      typeof liveRiderOverride.longitude === "number"
    ) {
      return liveRiderOverride;
    }
    if (
      order &&
      typeof order.courierLatitude === "number" &&
      typeof order.courierLongitude === "number"
    ) {
      return { latitude: order.courierLatitude, longitude: order.courierLongitude };
    }
    return undefined;
  }, [liveRiderOverride, order]);

  const etaInfo = useMemo(() => {
    if (!order) return null;
    const isOut = order.status === "out_for_delivery" || (order.status as string) === "on_the_way";
    const origin = isOut && courierCoords ? courierCoords : storeCoords;
    const straightKm = calculateHaversineDistanceKm(
      origin.latitude,
      origin.longitude,
      custCoords.latitude,
      custCoords.longitude
    );
    const roadKm = estimateRoadDistanceKm(straightKm);
    const transitMins = estimateRoadRouteMinutes(straightKm);
    const fullEstimate = estimateDeliveryTimeFromDistance(storeCoords, custCoords);

    const estMinutes = isOut ? transitMins : fullEstimate.maxMinutes;
    const anchorIso = isOut
      ? order.courierUpdatedAt || order.updatedAt || order.createdAt
      : order.updatedAt || order.createdAt;
    const anchorMs = new Date(anchorIso).getTime();
    const targetArrivalMs = Number.isFinite(anchorMs)
      ? anchorMs + estMinutes * 60 * 1000
      : nowMs + estMinutes * 60 * 1000;
    const remainingSec = Math.max(0, Math.floor((targetArrivalMs - nowMs) / 1000));
    const mins = Math.floor(remainingSec / 60);
    const secs = remainingSec % 60;

    return {
      roadKm,
      distanceLabel: formatDistanceLabel(roadKm),
      estMinutes,
      remainingSec,
      countdownLabel:
        remainingSec > 0
          ? `${mins}m ${String(secs).padStart(2, "0")}s`
          : isOut
            ? "Arriving soon"
            : `~${estMinutes} min`,
      isNearby: roadKm <= 0.5,
    };
  }, [order, courierCoords, storeCoords, custCoords, nowMs]);

  if (!visible || !order) return null;

  const isCancelled = order.status === "cancelled";
  const isDelivered = order.status === "delivered";
  const currentStepIdx = getStepIndex(order.status);

  const markers: MapMarker[] = [
    {
      id: "store",
      latitude: storeCoords.latitude,
      longitude: storeCoords.longitude,
      title: order.storeName || "Store",
      subtitle: order.storeAddress || "Pickup Location",
      type: "store",
    },
    {
      id: "customer",
      latitude: custCoords.latitude,
      longitude: custCoords.longitude,
      title: order.customerName || "Customer",
      subtitle: `${order.deliveryAddress}${order.barangay ? `, Brgy. ${order.barangay}` : ""}`,
      type: "customer",
    },
  ];

  return (
    <Modal
      visible={visible}
      animationType="slide"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <SafeAreaView className="flex-1 bg-[#F8FAFC]">
        {/* Top Bar */}
        <View className="bg-white border-b border-gray-200 px-4 py-3 flex-row items-center justify-between gap-3">
          <View className="flex-row items-center gap-2.5 flex-1 min-w-0">
            <View className="w-9 h-9 rounded-xl bg-orange-50 border border-orange-200 items-center justify-center shrink-0">
              <Ionicons name="navigate" size={18} color="#EA5410" />
            </View>
            <View className="flex-1 min-w-0">
              <Text className="text-sm font-black text-gray-900" numberOfLines={1}>
                Live Delivery Tracker · #{order.orderNumber || order.id.slice(0, 8)}
              </Text>
              <Text className="text-[11px] text-gray-500 font-medium" numberOfLines={1}>
                {order.storeName}
              </Text>
            </View>
          </View>

          <View className="flex-row items-center gap-2 shrink-0">
            <View
              className={`px-2.5 py-1 rounded-full border ${
                courierCoords
                  ? "bg-emerald-50 border-emerald-200"
                  : "bg-gray-100 border-gray-200"
              }`}
            >
              <Text
                className={`text-[10px] font-bold ${
                  courierCoords ? "text-emerald-700" : "text-gray-600"
                }`}
              >
                {courierCoords ? "GPS Live" : "Awaiting GPS"}
              </Text>
            </View>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close delivery tracker"
              className="w-9 h-9 rounded-full bg-gray-100 items-center justify-center active:bg-gray-200 cursor-pointer"
            >
              <Ionicons name="close" size={20} color="#374151" />
            </Pressable>
          </View>
        </View>

        <ScrollView
          className="flex-1"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 14 }}
          showsVerticalScrollIndicator={false}
        >
          <View className="w-full max-w-4xl self-center gap-3.5">
            {/* Live Arrival Timer Banner */}
            <View
              className={`rounded-2xl p-4 border flex-row items-center justify-between gap-3 ${
                isDelivered
                  ? "bg-emerald-50 border-emerald-200"
                  : isCancelled
                    ? "bg-rose-50 border-rose-200"
                    : "bg-gray-900 border-gray-800"
              }`}
            >
              <View className="flex-row items-center gap-3 flex-1">
                <View
                  className={`w-10 h-10 rounded-xl items-center justify-center ${
                    isDelivered
                      ? "bg-emerald-100"
                      : isCancelled
                        ? "bg-rose-100"
                        : "bg-white/10"
                  }`}
                >
                  <Ionicons
                    name={
                      isDelivered
                        ? "checkmark-circle"
                        : isCancelled
                          ? "close-circle"
                          : "time-outline"
                    }
                    size={22}
                    color={isDelivered ? "#059669" : isCancelled ? "#DC2626" : "#FB923C"}
                  />
                </View>
                <View className="flex-1">
                  <Text
                    className={`text-[11px] font-bold uppercase tracking-wider ${
                      isDelivered
                        ? "text-emerald-700"
                        : isCancelled
                          ? "text-rose-700"
                          : "text-gray-400"
                    }`}
                  >
                    {isDelivered
                      ? "Delivery Completed"
                      : isCancelled
                        ? "Order Cancelled"
                        : "Estimated Arrival"}
                  </Text>
                  <Text
                    className={`text-lg font-black tabular-nums ${
                      isDelivered
                        ? "text-emerald-900"
                        : isCancelled
                          ? "text-rose-900"
                          : "text-white"
                    }`}
                  >
                    {isDelivered
                      ? `Delivered at ${formatTimeShort(order.updatedAt || order.createdAt)}`
                      : isCancelled
                        ? "Delivery stopped"
                        : etaInfo?.countdownLabel || "Calculating..."}
                  </Text>
                </View>
              </View>

              {!isDelivered && !isCancelled && etaInfo ? (
                <View className="items-end">
                  <Text className="text-[10px] font-semibold text-gray-400 uppercase">
                    Distance
                  </Text>
                  <Text className="text-sm font-black text-white tabular-nums">
                    {etaInfo.distanceLabel}
                  </Text>
                </View>
              ) : null}
            </View>

            {/* Full-Width Interactive Map */}
            <View className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-2xs">
              <MatiInteractiveMap
                markers={markers}
                liveRider={courierCoords}
                showLandmarks
                interactive
                borderless
                height={isWide ? 400 : 320}
              />
            </View>

            {/* Exact Status Timeline */}
            <View className="bg-white rounded-2xl border border-gray-200 p-4">
              <Text className="text-xs font-black text-gray-900 uppercase tracking-wider mb-3">
                Delivery Status Timeline
              </Text>
              {isCancelled ? (
                <View className="p-3 rounded-xl bg-rose-50 border border-rose-200 flex-row items-center gap-2">
                  <Ionicons name="alert-circle" size={18} color="#DC2626" />
                  <Text className="text-xs font-semibold text-rose-800 flex-1">
                    This order was cancelled ({formatTimeShort(order.updatedAt || order.createdAt)}).
                  </Text>
                </View>
              ) : (
                <View className="gap-3">
                  {DELIVERY_TIMELINE_STEPS.map((step, idx) => {
                    const isDone = idx < currentStepIdx || isDelivered;
                    const isCurrent = idx === currentStepIdx && !isDelivered;
                    const timeText =
                      idx === 0
                        ? formatTimeShort(order.createdAt)
                        : isCurrent || (isDelivered && idx === DELIVERY_TIMELINE_STEPS.length - 1)
                          ? formatTimeShort(order.updatedAt || order.createdAt)
                          : "";
                    return (
                      <View key={step.key} className="flex-row items-start gap-3">
                        <View className="items-center">
                          <View
                            className={`w-6 h-6 rounded-full items-center justify-center ${
                              isDone
                                ? "bg-emerald-600"
                                : isCurrent
                                  ? "bg-[#EA5410]"
                                  : "bg-gray-200"
                            }`}
                          >
                            {isDone ? (
                              <Ionicons name="checkmark" size={13} color="white" />
                            ) : (
                              <View
                                className={`w-2 h-2 rounded-full ${
                                  isCurrent ? "bg-white" : "bg-gray-400"
                                }`}
                              />
                            )}
                          </View>
                          {idx < DELIVERY_TIMELINE_STEPS.length - 1 ? (
                            <View
                              className={`w-0.5 h-5 mt-1 ${
                                isDone ? "bg-emerald-300" : "bg-gray-200"
                              }`}
                            />
                          ) : null}
                        </View>
                        <View className="flex-1 pb-1">
                          <View className="flex-row items-center justify-between gap-2">
                            <Text
                              className={`text-xs font-bold ${
                                isDone || isCurrent ? "text-gray-900" : "text-gray-400"
                              }`}
                            >
                              {step.label}
                            </Text>
                            {timeText ? (
                              <Text className="text-[10px] font-semibold text-gray-400 tabular-nums">
                                {timeText}
                              </Text>
                            ) : null}
                          </View>
                          <Text
                            className={`text-[11px] ${
                              isDone || isCurrent ? "text-gray-500" : "text-gray-400"
                            }`}
                          >
                            {step.desc}
                          </Text>
                        </View>
                      </View>
                    );
                  })}
                </View>
              )}
            </View>

            {/* Delivery & Order Details (PIN hidden for Driver role) */}
            <View className="bg-white rounded-2xl border border-gray-200 p-4 gap-3">
              <Text className="text-xs font-black text-gray-900 uppercase tracking-wider">
                Delivery Details
              </Text>

              {role !== "rider" && order.handshakePin ? (
                <View className="bg-orange-50 border border-orange-200 rounded-xl px-3.5 py-2.5 flex-row items-center justify-between">
                  <View>
                    <Text className="text-[10px] font-bold uppercase tracking-wider text-[#EA5410]">
                      Delivery Handshake PIN
                    </Text>
                    <Text className="text-[11px] text-gray-600 mt-0.5">
                      Customer provides this PIN to the rider on arrival
                    </Text>
                  </View>
                  <Text className="text-lg font-black text-gray-900 tracking-widest tabular-nums">
                    {order.handshakePin}
                  </Text>
                </View>
              ) : null}

              <View className="gap-1.5">
                <Text className="text-[11px] text-gray-500">
                  Courier:{" "}
                  <Text className="font-bold text-gray-900">
                    {order.riderName || (order.isStoreSelfDelivery ? "Store Staff" : "Awaiting Rider")}
                  </Text>
                </Text>
                <Text className="text-[11px] text-gray-500">
                  Drop-off:{" "}
                  <Text className="font-semibold text-gray-800">
                    {order.deliveryAddress}
                    {order.barangay ? `, Brgy. ${order.barangay}` : ""}
                  </Text>
                </Text>
                <Text className="text-[11px] text-gray-500">
                  Payment:{" "}
                  <Text className="font-bold text-gray-900">
                    {order.paymentMethod === "gcash" ? "GCash" : "Cash on Delivery"} · ₱
                    {order.total.toFixed(2)}
                  </Text>
                </Text>
              </View>

              <View className="pt-2.5 border-t border-gray-100 gap-1">
                {order.items.map((item, idx) => (
                  <View key={`${item.name}-${idx}`} className="flex-row justify-between">
                    <Text className="text-xs text-gray-700">
                      {item.quantity}x {item.name}
                    </Text>
                    <Text className="text-xs font-semibold text-gray-900 tabular-nums">
                      ₱{(item.price * item.quantity).toFixed(2)}
                    </Text>
                  </View>
                ))}
              </View>
            </View>
          </View>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}
