import React, { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Image,
  Modal,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import MatiInteractiveMap, { type MapMarker } from "../map/MatiInteractiveMap";
import { calculateHaversineDistanceKm } from "../../lib/geo-serviceability";
import { fetchMatiRoadRoute, resolveMatiCoordinates, type MatiRouteResult } from "../../lib/mati-routing";
import type { LiveOrder } from "../../services/orders";
import { resolveUserAvatarUrl } from "../../services/community";
import {
  BISAYA_CUSTOMER_RESPONSES,
  BISAYA_RIDER_DISPATCH_CHIPS,
  fetchOrderMessages,
  sendQuickDispatchMessage,
  subscribeToQuickDispatch,
  type QuickDispatchMessage,
} from "../../services/quick-dispatch";

export type DeliveryTrackerRole = "customer" | "rider" | "merchant";

interface DeliveryTrackerModalProps {
  visible: boolean;
  order: LiveOrder | null;
  role: DeliveryTrackerRole;
  onClose: () => void;
  liveRiderOverride?: { latitude: number; longitude: number } | null;
  forceStoreToCustomer?: boolean;
  /** Rider-only actions rendered inside the tracker so no screen changes are needed. */
  riderActions?: ReactNode;
  /** Customer-only cancellation callback while order is still awaiting store acceptance ('placed'). */
  onCancelOrder?: (order: LiveOrder) => void;
  cancellingOrder?: boolean;
  /** Called when rider successfully sends contact to the customer. */
  onContactAttempt?: () => void;
  currentUserId?: string;
  currentUserName?: string;
  recipientId?: string | null;
  initialChatMessages?: QuickDispatchMessage[];
  expandedQr?: { uri: string; amountLabel?: string; orderLabel?: string } | null;
  onCloseExpandedQr?: () => void;
}

// Live remaining-route recompute thresholds: avoids hammering the public OSRM
// service on every GPS tick while keeping the blue line tight to the rider.
const ROUTE_RECOMPUTE_MIN_MOVE_KM = 0.2;
const ROUTE_RECOMPUTE_MIN_INTERVAL_MS = 20_000;

interface TrackerPoint {
  latitude: number;
  longitude: number;
}

interface CompletedDeliverySnapshot {
  orderId: string;
  store: TrackerPoint;
  customer: TrackerPoint;
  courier?: TrackerPoint;
}

type TrackerRouteLegKind = "store_to_customer" | "rider_to_customer" | "rider_to_store";

interface TrackerRouteLeg {
  kind: TrackerRouteLegKind;
  from: { latitude: number; longitude: number };
  to: { latitude: number; longitude: number };
  live: boolean;
  key: string;
}

const DELIVERY_TIMELINE_STEPS = [
  { key: "placed", label: "Order Placed", desc: "Waiting for store confirmation" },
  { key: "accepted", label: "Confirmed by Store", desc: "Store accepted your order" },
  { key: "preparing", label: "Preparing Food", desc: "Kitchen is preparing the order" },
  { key: "ready_for_pickup", label: "Ready for Pickup", desc: "Packed and ready for rider handoff" },
  { key: "out_for_delivery", label: "Out for Delivery", desc: "Rider is on the way to customer" },
  { key: "arrived", label: "Order Arrived", desc: "Rider has arrived at drop-off" },
  { key: "delivered", label: "Delivered", desc: "Order handed off to customer" },
] as const;

type TimelineStepKey = (typeof DELIVERY_TIMELINE_STEPS)[number]["key"];

function getTimelineStepDescription(
  key: TimelineStepKey,
  role: DeliveryTrackerRole
): string {
  switch (key) {
    case "placed":
      return "Waiting for store confirmation";
    case "accepted":
      if (role === "rider") return "Store accepted the order";
      if (role === "merchant") return "You accepted this order";
      return "Store accepted your order";
    case "preparing":
      return role === "merchant"
        ? "Your kitchen is preparing the order"
        : "Kitchen is preparing the order";
    case "ready_for_pickup":
      return role === "rider"
        ? "Packed and ready for pickup"
        : "Packed and ready for rider handoff";
    case "out_for_delivery":
      if (role === "rider") return "You are on the way to the customer";
      if (role === "customer") return "Rider is on the way to you";
      return "Rider is on the way to customer";
    case "arrived":
      if (role === "rider") return "You arrived at the customer's drop-off";
      if (role === "customer") return "Rider has arrived at your drop-off";
      return "Rider has arrived at drop-off";
    case "delivered":
      if (role === "rider") return "You delivered the order to the customer";
      if (role === "customer") return "Order delivered to you";
      return "Order handed off to customer";
  }
}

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

function formatDateTime(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const date = d.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return `${date} · ${time}`;
}

const NO_SHOW_REASON_TEXT: Record<string, string> = {
  no_response: "The rider waited and tried to contact the customer. The customer did not respond.",
  no_one_at_drop_off: "The rider arrived at the drop-off point. No one was there to receive the order.",
  wrong_drop_off: "The rider could not find the correct drop-off point.",
  customer_refused: "The customer refused to accept the delivery.",
};

const STORE_DECLINE_REASON_TEXT: Array<[RegExp, string]> = [
  [/ingredients out of stock/i, "The store did not have the needed ingredients."],
  [/kitchen at full capacity/i, "The kitchen cannot accept more orders now."],
  [/store closing earlier/i, "The store closed earlier than usual."],
  [/outside service area/i, "The delivery address is outside the service area."],
  [/customer requested cancellation/i, "The customer asked the store to cancel this order."],
];

/**
 * Converts the internal cancellation audit note into plain, short end-user
 * sentences (ASD-STE100 style). Raw audit data — GPS coordinates, internal
 * reason codes, and timestamps with seconds — must never reach end users.
 */
export function getOrderCancellationReason(order: Pick<LiveOrder, "notes"> | null | undefined): string | null {
  const notes = typeof order?.notes === "string" ? order.notes.trim() : "";
  if (!notes) return null;

  const declined = notes.match(/\[Store Declined:\s*([^\]]+)\]/i)?.[1]?.trim();
  if (declined) {
    const known = STORE_DECLINE_REASON_TEXT.find(([pattern]) => pattern.test(declined));
    if (known) return `The store cancelled this order. ${known[1]}`;
    if (/^other reason\.?$/i.test(declined)) {
      return "The store cancelled this order. Please contact the store if you need help.";
    }
    const cleanReason = declined
      .replace(/\(?-?\d+\.\d+°\s*[NS],?\s*-?\d+\.\d+°\s*[EW]\)?/gi, "")
      .replace(/\s{2,}/g, " ")
      .trim();
    return cleanReason
      ? `The store cancelled this order. Reason given by the store: ${cleanReason}${/[.!?]$/.test(cleanReason) ? "" : "."}`
      : "The store cancelled this order. Please contact the store if you need help.";
  }

  const cancelled = notes.match(/\[Cancelled:\s*([^\]]+)\]/i)?.[1]?.trim();
  if (cancelled) {
    if (/no-show/i.test(cancelled)) {
      const codedReason = cancelled.match(/-\s*([a-z_]+):/i)?.[1]?.toLowerCase();
      if (codedReason && NO_SHOW_REASON_TEXT[codedReason]) return NO_SHOW_REASON_TEXT[codedReason];
      const byLabel = Object.entries(NO_SHOW_REASON_TEXT).find(([, text]) =>
        cancelled.toLowerCase().includes(text.replace(/^The (rider|customer) /, "").toLowerCase().slice(0, 24))
      );
      if (byLabel) return byLabel[1];
      return "The rider arrived but could not hand over the order.";
    }
    return "This order was cancelled. Please contact the store if you need help.";
  }

  const system = notes.match(/\[System:\s*([^\]]+)\]/i)?.[1]?.trim() ?? notes;
  if (/unclaimed by rider/i.test(system)) {
    return "No rider accepted this order in time.";
  }
  if (/line items failed/i.test(system)) {
    return "This order could not be saved. Please place the order again if you still need it.";
  }
  if (/not accepted by the restaurant/i.test(notes)) {
    return "The store did not accept this order in time.";
  }
  if (/cancelled by customer/i.test(notes)) {
    return "The customer cancelled this order.";
  }
  return "This order was cancelled. Please contact the store if you need help.";
}

export function getDeliveryTrackerStatusLabel(status: string): string {
  if (status === "cancelled") return "Order Cancelled";
  const normalized = status === "on_the_way" ? "out_for_delivery" : status;
  const idx = DELIVERY_TIMELINE_STEPS.findIndex((step) => step.key === normalized);
  if (idx >= 0) return DELIVERY_TIMELINE_STEPS[idx].label;
  return getStepIndex(status) === 0 ? DELIVERY_TIMELINE_STEPS[0].label : String(status).replace(/_/g, " ");
}

function formatMessageTimestamp(msg: QuickDispatchMessage): string {
  if (typeof msg.createdAtMs === "number" && Number.isFinite(msg.createdAtMs)) {
    const created = new Date(msg.createdAtMs);
    if (!Number.isNaN(created.getTime())) {
      return created.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    }
  }
  return msg.timestamp || "";
}

function TrackerAvatar({
  uri,
  size = 32,
  fallbackIcon = "person",
  tone = "neutral",
}: {
  uri?: string | null;
  size?: number;
  fallbackIcon?: "person" | "bicycle";
  tone?: "neutral" | "brand" | "blue";
}) {
  const bgClass =
    tone === "brand"
      ? "bg-orange-50 border-orange-200"
      : tone === "blue"
        ? "bg-blue-50 border-blue-200"
        : "bg-gray-100 border-gray-200";
  const iconColor =
    tone === "brand" ? "#EA5410" : tone === "blue" ? "#1D4ED8" : "#6B7280";

  if (uri) {
    return (
      <Image
        source={{ uri }}
        style={{ width: size, height: size, borderRadius: size / 2 }}
        className="border border-gray-200 bg-gray-100 shrink-0"
      />
    );
  }

  return (
    <View
      style={{ width: size, height: size, borderRadius: size / 2 }}
      className={`items-center justify-center border shrink-0 ${bgClass}`}
    >
      <Ionicons name={fallbackIcon} size={Math.round(size * 0.48)} color={iconColor} />
    </View>
  );
}

export function DeliveryTrackerModal({
  visible,
  order,
  role,
  onClose,
  liveRiderOverride,
  forceStoreToCustomer = false,
  riderActions,
  onCancelOrder,
  cancellingOrder = false,
  onContactAttempt,
  currentUserId,
  currentUserName,
  recipientId,
  initialChatMessages = [],
  expandedQr = null,
  onCloseExpandedQr,
}: DeliveryTrackerModalProps) {
  const { width } = useWindowDimensions();
  const isWide = width >= 768;

  const liveStoreCoords = useMemo<TrackerPoint>(() => {
    if (
      order &&
      typeof order.storeLatitude === "number" &&
      typeof order.storeLongitude === "number"
    ) {
      return { latitude: order.storeLatitude, longitude: order.storeLongitude };
    }
    // Fall back to the store address so the pin, route, and ETA all agree.
    return resolveMatiCoordinates(order?.storeAddress || order?.storeName);
  }, [order]);

  const liveCustCoords = useMemo<TrackerPoint>(() => {
    if (
      order &&
      typeof order.customerLatitude === "number" &&
      typeof order.customerLongitude === "number"
    ) {
      return { latitude: order.customerLatitude, longitude: order.customerLongitude };
    }
    // Fall back to the barangay centroid when drop-off GPS was not captured.
    return resolveMatiCoordinates(order?.barangay || order?.deliveryAddress);
  }, [order]);

  const liveCourierCoords = useMemo<TrackerPoint | undefined>(() => {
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

  const isCancelled = order?.status === "cancelled";
  const isDelivered = order?.status === "delivered";
  const isTerminalStatus = Boolean(isCancelled || isDelivered);
  const trackerScrollRef = useRef<ScrollView | null>(null);

  useEffect(() => {
    if (!visible || !isDelivered) return;
    const rafId = requestAnimationFrame(() => {
      trackerScrollRef.current?.scrollTo({ y: 0, animated: true });
    });
    const timer = setTimeout(() => {
      trackerScrollRef.current?.scrollTo({ y: 0, animated: true });
    }, 120);
    return () => {
      cancelAnimationFrame(rafId);
      clearTimeout(timer);
    };
  }, [visible, isDelivered, order?.id]);

  // Once an order is delivered, keep every plotted participant frozen at the
  // last captured position. Live GPS updates must not alter completed snapshots.
  const completedSnapshotRef = useRef<CompletedDeliverySnapshot | null>(null);
  if (isDelivered && order?.id) {
    if (completedSnapshotRef.current?.orderId !== order.id) {
      completedSnapshotRef.current = {
        orderId: order.id,
        store: { ...liveStoreCoords },
        customer: { ...liveCustCoords },
        courier: liveCourierCoords ? { ...liveCourierCoords } : undefined,
      };
    }
  }
  const completedSnapshot =
    isDelivered && order?.id && completedSnapshotRef.current?.orderId === order.id
      ? completedSnapshotRef.current
      : null;
  const storeCoords = completedSnapshot?.store ?? liveStoreCoords;
  const custCoords = completedSnapshot?.customer ?? liveCustCoords;
  const courierCoords = isDelivered ? completedSnapshot?.courier : liveCourierCoords;

  const isOutForDelivery = Boolean(
    order && (order.status === "out_for_delivery" || (order.status as string) === "on_the_way")
  );

  // Leg selection:
  // - customer/merchant: planned store -> customer until pickup, then live rider -> customer
  // - rider: rider -> store until pickup, then rider -> customer
  // - delivered/cancelled: keep the last/planned route frozen
  const routeLeg = useMemo<TrackerRouteLeg | null>(() => {
    if (!order) return null;
    const store = storeCoords;
    const customer = custCoords;

    if (forceStoreToCustomer) {
      return {
        kind: "store_to_customer",
        from: store,
        to: customer,
        live: false,
        key: `${order.id}:store_to_customer_preview`,
      };
    }

    if (isTerminalStatus) {
      return {
        kind: "store_to_customer",
        from: store,
        to: customer,
        live: false,
        key: `${order.id}:completed`,
      };
    }

    if (role === "rider") {
      if (isOutForDelivery) {
        if (courierCoords) {
          return {
            kind: "rider_to_customer",
            from: courierCoords,
            to: customer,
            live: true,
            key: `${order.id}:rider_to_customer`,
          };
        }
      } else if (courierCoords) {
        return {
          kind: "rider_to_store",
          from: courierCoords,
          to: store,
          live: true,
          key: `${order.id}:rider_to_store`,
        };
      }
    } else if (isOutForDelivery && courierCoords) {
      return {
        kind: "rider_to_customer",
        from: courierCoords,
        to: customer,
        live: true,
        key: `${order.id}:rider_to_customer`,
      };
    }

    return {
      kind: "store_to_customer",
      from: store,
      to: customer,
      live: false,
      key: `${order.id}:store_to_customer`,
    };
  }, [order, role, isTerminalStatus, isOutForDelivery, courierCoords, storeCoords, custCoords, forceStoreToCustomer]);

  const [roadRoute, setRoadRoute] = useState<MatiRouteResult | null>(null);
  const [riderTrail, setRiderTrail] = useState<TrackerPoint[]>([]);
  const [fitRouteKey, setFitRouteKey] = useState(0);
  const [customerAvatarUrl, setCustomerAvatarUrl] = useState<string | null>(null);
  const [riderAvatarUrl, setRiderAvatarUrl] = useState<string | null>(null);
  const [expandedPodPhoto, setExpandedPodPhoto] = useState(false);
  const [chatMessages, setChatMessages] = useState<QuickDispatchMessage[]>([]);
  const [chatDraft, setChatDraft] = useState("");
  const [chatSending, setChatSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const chatScrollRef = useRef<ScrollView | null>(null);
  // Only auto-scroll to the newest message while the user is at (or near) the
  // bottom of the chat; once they scroll up to read history, stay out of the way.
  const chatNearBottomRef = useRef(true);
  const hasFramedCourierRef = useRef(false);
  const hasFramedOutForDeliveryRef = useRef(false);

  const chatEnabled = (role === "customer" || role === "rider") && !forceStoreToCustomer;
  const chatSenderRole = role === "rider" ? "rider" : "customer";
  const canSendChat = Boolean(chatEnabled && isOutForDelivery);
  const predefinedChatMessages =
    chatSenderRole === "rider" ? BISAYA_RIDER_DISPATCH_CHIPS : BISAYA_CUSTOMER_RESPONSES;
  const orderId = order?.id || "";

  const appendChatMessage = useCallback((msg: QuickDispatchMessage) => {
    setChatMessages((prev) => {
      if (prev.some((item) => item.id === msg.id)) return prev;
      return [...prev, msg].sort((a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0));
    });
  }, []);

  const lastChatMessageId = chatMessages[chatMessages.length - 1]?.id;
  useEffect(() => {
    if (!lastChatMessageId || !chatNearBottomRef.current) return;
    chatScrollRef.current?.scrollToEnd({ animated: true });
  }, [lastChatMessageId, chatMessages.length]);

  useEffect(() => {
    setChatMessages(initialChatMessages.length > 0 ? [...initialChatMessages] : []);
    chatNearBottomRef.current = true;
    setChatDraft("");
    setChatError(null);
    // Reset only when switching orders; incoming updates should not clear chat.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId]);

  useEffect(() => {
    if (!visible || !order) {
      setCustomerAvatarUrl(null);
      setRiderAvatarUrl(null);
      return;
    }
    let active = true;
    void Promise.all([
      resolveUserAvatarUrl(order.customerId),
      order.riderId ? resolveUserAvatarUrl(order.riderId) : Promise.resolve(null),
    ]).then(([custUrl, courierUrl]) => {
      if (!active) return;
      setCustomerAvatarUrl(custUrl);
      setRiderAvatarUrl(courierUrl);
    });
    return () => {
      active = false;
    };
  }, [visible, order?.id, order?.customerId, order?.riderId]);

  useEffect(() => {
    if (!visible || !orderId || !chatEnabled) return;

    let active = true;
    void fetchOrderMessages(orderId, chatSenderRole, order?.orderNumber)
      .then((messages) => {
        if (!active) return;
        messages.forEach(appendChatMessage);
      })
      .catch((err: unknown) => {
        if (!active) return;
        const message = err instanceof Error ? err.message : "Could not load chat history.";
        setChatError(message || "Could not load chat history.");
      });

    return () => {
      active = false;
    };
  }, [visible, orderId, chatEnabled, chatSenderRole, appendChatMessage, order?.orderNumber]);

  useEffect(() => {
    if (!visible || !orderId || !chatEnabled) return;
    return subscribeToQuickDispatch(orderId, appendChatMessage, chatSenderRole);
  }, [visible, orderId, chatEnabled, chatSenderRole, appendChatMessage]);

  const sendChatMessage = async (messageText?: string) => {
    const trimmed = (messageText ?? chatDraft).trim();
    if (!order || !orderId || !trimmed || chatSending || !canSendChat) return;

    setChatSending(true);
    setChatError(null);
    try {
      const sentMsg = await sendQuickDispatchMessage({
        orderId,
        orderNumber: order.orderNumber,
        senderId: currentUserId || "",
        senderName:
          currentUserName ||
          (chatSenderRole === "rider" ? order.riderName || "Rider" : order.customerName || "Customer"),
        senderRole: chatSenderRole,
        recipientId:
          recipientId ?? (chatSenderRole === "rider" ? order.customerId : order.riderId || null),
        message: trimmed,
      });
      appendChatMessage(sentMsg);
      if (chatSenderRole === "rider") onContactAttempt?.();
      if (messageText === undefined) setChatDraft("");
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Could not send message. Please try again.";
      setChatError(message || "Could not send message. Please try again.");
    } finally {
      setChatSending(false);
    }
  };
  // Frame store+customer pre-pickup, or rider+customer only once out_for_delivery
  // (excluding store so the map focuses on the active delivery leg).
  const fitRoutePoints = useMemo(() => {
    const points: TrackerPoint[] =
      isOutForDelivery && !forceStoreToCustomer ? [custCoords] : [storeCoords, custCoords];
    if (!forceStoreToCustomer && courierCoords) points.push(courierCoords);
    if (roadRoute) points.push(...roadRoute.polyline);
    return points;
  }, [storeCoords, custCoords, roadRoute, courierCoords, forceStoreToCustomer, isOutForDelivery]);
  const fitRouteSignature = useMemo(
    () =>
      [
        isOutForDelivery && !forceStoreToCustomer ? "no-store" : `${storeCoords.latitude},${storeCoords.longitude}`,
        custCoords.latitude,
        custCoords.longitude,
        forceStoreToCustomer ? "store-preview" : "delivery",
        isOutForDelivery ? "out-for-delivery" : isDelivered ? "completed" : "live",
      ].join("|"),
    [storeCoords, custCoords, forceStoreToCustomer, isOutForDelivery, isDelivered]
  );
  const routeRequestIdRef = useRef(0);
  const routeFetchRef = useRef<{
    orderId: string;
    legKey: string;
    origin: { latitude: number; longitude: number };
    at: number;
  } | null>(null);

  useEffect(() => {
    routeRequestIdRef.current += 1;
    routeFetchRef.current = null;
    hasFramedCourierRef.current = false;
    hasFramedOutForDeliveryRef.current = false;
    setRoadRoute(null);
    setRiderTrail([]);
    setFitRouteKey(0);
  }, [order?.id]);

  // Trace the driver's traveled path from past locations to current location
  // while out for delivery without clearing the route or auto-adjusting the view.
  useEffect(() => {
    if (!visible || forceStoreToCustomer) return;
    if (!isOutForDelivery) {
      if (!isTerminalStatus) {
        setRiderTrail((prev) => (prev.length > 0 ? [] : prev));
      }
      return;
    }
    if (!courierCoords) return;

    setRiderTrail((prev) => {
      const last = prev[prev.length - 1];
      if (!last) return [{ ...courierCoords }];
      const movedKm = calculateHaversineDistanceKm(
        last.latitude,
        last.longitude,
        courierCoords.latitude,
        courierCoords.longitude
      );
      if (movedKm < 0.012) return prev;
      return [...prev, { ...courierCoords }];
    });
  }, [visible, forceStoreToCustomer, isOutForDelivery, isTerminalStatus, courierCoords]);

  useEffect(() => {
    if (!visible || !order || !routeLeg) return;
    // Completed/cancelled: keep the last drawn line, or fetch the planned one once.
    if (isTerminalStatus && roadRoute) return;

    const previous = routeFetchRef.current;
    const legChanged =
      !previous || previous.orderId !== order.id || previous.legKey !== routeLeg.key;
    const elapsedMs = previous ? Date.now() - previous.at : Number.POSITIVE_INFINITY;
    const movedKm = previous
      ? calculateHaversineDistanceKm(
          previous.origin.latitude,
          previous.origin.longitude,
          routeLeg.from.latitude,
          routeLeg.from.longitude
        )
      : Number.POSITIVE_INFINITY;
    const shouldFetch =
      legChanged ||
      (routeLeg.live &&
        (elapsedMs >= ROUTE_RECOMPUTE_MIN_INTERVAL_MS ||
          movedKm >= ROUTE_RECOMPUTE_MIN_MOVE_KM));
    if (!shouldFetch) return;

    const requestId = routeRequestIdRef.current + 1;
    routeRequestIdRef.current = requestId;
    routeFetchRef.current = {
      orderId: order.id,
      legKey: routeLeg.key,
      origin: { ...routeLeg.from },
      at: Date.now(),
    };

    void fetchMatiRoadRoute(routeLeg.from, routeLeg.to)
      .then((result) => {
        if (requestId !== routeRequestIdRef.current) return;
        setRoadRoute(result);
        if (isOutForDelivery) {
          if (!hasFramedOutForDeliveryRef.current) {
            hasFramedOutForDeliveryRef.current = true;
            setFitRouteKey((key) => key + 1);
          }
        } else if (legChanged) {
          setFitRouteKey((key) => key + 1);
        }
      })
      .catch(() => {
        // fetchMatiRoadRoute already falls back to a local polyline on failure.
      });
  }, [visible, order, routeLeg, isTerminalStatus, roadRoute, isOutForDelivery]);

  // Pre-pickup: refit once when courier GPS arrives.
  useEffect(() => {
    if (forceStoreToCustomer || isOutForDelivery || !roadRoute || !courierCoords || hasFramedCourierRef.current) {
      return;
    }
    hasFramedCourierRef.current = true;
    setFitRouteKey((key) => key + 1);
  }, [roadRoute, courierCoords, forceStoreToCustomer, isOutForDelivery]);

  const progressInfo = useMemo(() => {
    if (!order) return null;
    const minutes = roadRoute ? Math.max(1, Math.ceil(roadRoute.estMinutes)) : null;

    if (forceStoreToCustomer) {
      return {
        label: !roadRoute
          ? "Store → Customer"
          : roadRoute.isRealRoad
          ? "Road Route · Store → Customer"
          : "Estimated Route · Store → Customer",
        value: minutes !== null ? `~${minutes} min` : "Calculating...",
      };
    }

    if (isDelivered) {
      return {
        label: "Delivery Completed",
        value: `Delivered at ${formatDateTime(
          order.deliveredAt || order.podTimestamp || order.updatedAt || order.createdAt
        )}`,
      };
    }
    if (isCancelled) {
      return { label: "Order Cancelled", value: "Delivery stopped" };
    }
    if (isOutForDelivery) {
      return {
        label: "Estimated Arrival",
        value: minutes !== null ? `~${minutes} min` : "Calculating...",
      };
    }

    const statusText =
      order.status === "ready_for_pickup"
        ? "Awaiting Rider Pickup"
        : order.status === "preparing"
          ? "Preparing"
          : order.status === "accepted"
            ? "Confirmed by Store"
            : "Order Placed";

    return { label: "Order Status", value: statusText };
  }, [order, roadRoute, isDelivered, isCancelled, isOutForDelivery, forceStoreToCustomer]);

  if (!visible || !order) return null;

  const currentStepIdx = getStepIndex(order.status);

  // Per-step timestamps: status-history columns when present, otherwise only
  // provable times (creation, current status via updated_at, POD/delivery).
  const stepTimestamps: Array<string | null | undefined> = [
    order.createdAt,
    order.acceptedAt ?? (order.status === "accepted" ? order.updatedAt : null),
    order.preparingAt ?? (order.status === "preparing" ? order.updatedAt : null),
    order.readyForPickupAt ?? (order.status === "ready_for_pickup" ? order.updatedAt : null),
    order.outForDeliveryAt ?? (order.status === "out_for_delivery" ? order.updatedAt : null),
    order.arrivedAt ?? null,
    order.deliveredAt || order.podTimestamp || (order.status === "delivered" ? order.updatedAt : null),
  ];
  const lastTimestampedIdx = stepTimestamps.reduce(
    (acc, ts, idx) => (ts ? Math.max(acc, idx) : acc),
    0
  );
  const timelineCurrentIdx = isCancelled
    ? lastTimestampedIdx
    : Math.max(currentStepIdx, lastTimestampedIdx);
  const cancellationReason = getOrderCancellationReason(order);

  const chatCustomerName = chatMessages.find((msg) => msg.senderRole === "customer")?.senderName;
  const chatRiderName = chatMessages.find((msg) => msg.senderRole === "rider")?.senderName;
  const customerDetailName =
    (order.customerName && order.customerName !== "Mati Foodie" ? order.customerName : chatCustomerName) ||
    order.customerName ||
    "Customer";
  const riderDetailName =
    order.riderName ||
    chatRiderName ||
    (order.isStoreSelfDelivery ? "Store Staff" : "Awaiting Rider");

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
              <View className="flex-row items-center gap-2 min-w-0">
                <Text className="text-[11px] text-gray-500 font-medium shrink" numberOfLines={1}>
                  {order.storeName}
                </Text>
                {order.storePhone ? (
                  <Text className="text-[11px] text-gray-500 font-semibold shrink-0" numberOfLines={1}>
                    {order.storePhone}
                  </Text>
                ) : null}
              </View>
            </View>
          </View>

          <View className="flex-row items-center gap-2 shrink-0">
            {forceStoreToCustomer ? (
              <View className="px-2.5 py-1 rounded-full border bg-orange-50 border-orange-200">
                <Text className="text-[10px] font-bold text-[#EA5410]">
                  Route Preview
                </Text>
              </View>
            ) : null}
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
          ref={trackerScrollRef}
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
                    {progressInfo?.label || "Estimated Arrival"}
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
                    {progressInfo?.value || "Calculating..."}
                  </Text>
                </View>
              </View>

            </View>

            {role === "customer" &&
            !forceStoreToCustomer &&
            order.status === "placed" &&
            onCancelOrder ? (
              <Pressable
                disabled={cancellingOrder}
                onPress={() => onCancelOrder(order)}
                accessibilityRole="button"
                accessibilityLabel={`Cancel order ${order.orderNumber || order.id}`}
                className="w-full py-3 px-4 rounded-2xl flex-row items-center justify-center gap-2 bg-rose-50 border border-rose-200 active:bg-rose-100 cursor-pointer"
              >
                <Ionicons name="close-circle-outline" size={16} color="#DC2626" />
                <Text className="text-xs font-bold text-rose-700">
                  {cancellingOrder ? "Cancelling..." : "Cancel Order"}
                </Text>
              </Pressable>
            ) : null}

            {forceStoreToCustomer && riderActions ? (
              <View>{riderActions}</View>
            ) : null}

            {/* Full-Width Interactive Map */}
            <View className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-2xs relative">
              <MatiInteractiveMap
                markers={markers}
                liveRider={forceStoreToCustomer ? undefined : courierCoords}
                routePolyline={roadRoute?.polyline ?? []}
                riderTrail={forceStoreToCustomer ? [] : riderTrail}
                emphasizedRoute={Boolean(roadRoute)}
                fitRouteKey={fitRouteKey}
                fitRouteBounds={{ key: `${fitRouteKey}:${fitRouteSignature}`, points: fitRoutePoints }}
                showLandmarks
                interactive
                borderless
                height={isWide ? 400 : 320}
              />
              {roadRoute ? (
                <Pressable
                  onPress={() => setFitRouteKey((key) => key + 1)}
                  accessibilityRole="button"
                  accessibilityLabel="Fit route on map"
                  className="absolute top-3 right-3 flex-row items-center gap-1.5 rounded-full bg-white/95 border border-gray-200 px-3 py-1.5 active:bg-gray-100 cursor-pointer"
                >
                  <Ionicons name="scan-outline" size={14} color="#374151" />
                  <Text className="text-[11px] font-bold text-gray-700">Fit route</Text>
                </Pressable>
              ) : null}
            </View>

            {/* Exact Status Timeline */}
            <View className="bg-white rounded-2xl border border-gray-200 p-4">
              <Text className="text-xs font-black text-gray-900 uppercase tracking-wider mb-3">
                Delivery Status Timeline
              </Text>
              <View className="gap-3">
                  {DELIVERY_TIMELINE_STEPS.map((step, idx) => {
                    const stepTs = stepTimestamps[idx];
                    const isDone =
                      idx < timelineCurrentIdx ||
                      isDelivered ||
                      (isCancelled && idx === timelineCurrentIdx && Boolean(stepTs));
                    const isCurrent = idx === timelineCurrentIdx && !isDelivered && !isCancelled;
                    const timeText = stepTs ? formatTimeShort(stepTs) : "";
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
                            {getTimelineStepDescription(step.key, role)}
                          </Text>
                        </View>
                      </View>
                    );
                  })}
                  {isCancelled ? (
                    <View className="flex-row items-start gap-3">
                      <View className="items-center">
                        <View className="w-6 h-6 rounded-full items-center justify-center bg-red-600">
                          <Ionicons name="close" size={13} color="white" />
                        </View>
                      </View>
                      <View className="flex-1 pb-1">
                        <View className="flex-row items-center justify-between gap-2">
                          <Text className="text-xs font-bold text-red-700">Cancelled</Text>
                          <Text className="text-[10px] font-semibold text-gray-400 tabular-nums">
                            {formatTimeShort(order.cancelledAt || order.updatedAt || order.createdAt)}
                          </Text>
                        </View>
                        <Text className="text-[11px] text-rose-700 mt-0.5">
                          {cancellationReason || "This order was cancelled."}
                        </Text>
                      </View>
                    </View>
                  ) : null}
              </View>
            </View>

            {role === "rider" && !forceStoreToCustomer && riderActions ? (
              <View className="bg-white rounded-2xl border border-gray-200 p-4 gap-3">
                <Text className="text-xs font-black text-gray-900 uppercase tracking-wider">
                  Driver Actions
                </Text>
                <View className="gap-2">{riderActions}</View>
              </View>
            ) : null}

            {chatEnabled ? (
              <View className="bg-white rounded-2xl border border-gray-200 p-4 gap-3">
                <View className="flex-row items-center justify-between gap-2">
                  <View className="flex-1">
                    <Text className="text-xs font-black text-gray-900 uppercase tracking-wider">
                      Courier & Customer Chat
                    </Text>
                    <Text className="text-[11px] text-gray-500 mt-0.5">
                      Messages for this order · timestamps shown for tracking
                    </Text>
                  </View>
                  <Ionicons name="chatbubble-ellipses-outline" size={18} color="#EA5410" />
                </View>

                <ScrollView
                  ref={chatScrollRef}
                  className="h-48 shrink-0"
                  contentContainerStyle={{ gap: 8, paddingVertical: 4 }}
                  showsVerticalScrollIndicator={false}
                  nestedScrollEnabled
                  scrollEventThrottle={16}
                  onScroll={(event) => {
                    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
                    chatNearBottomRef.current =
                      contentSize.height - contentOffset.y - layoutMeasurement.height <= 24;
                  }}
                  onContentSizeChange={() => {
                    if (chatNearBottomRef.current) {
                      chatScrollRef.current?.scrollToEnd({ animated: true });
                    }
                  }}
                >
                  {chatMessages.length === 0 ? (
                    <View className="rounded-xl bg-gray-50 border border-gray-200 p-3">
                      <Text className="text-xs text-gray-500">
                        {role === "rider"
                          ? "No messages yet. Send an update to the customer."
                          : "No messages yet. Send a message to your courier."}
                      </Text>
                    </View>
                  ) : (
                    chatMessages.map((msg, idx) => {
                      const isMine = currentUserId
                        ? msg.senderId === currentUserId
                        : msg.senderRole === chatSenderRole;
                      const nextMsg = chatMessages[idx + 1];
                      const nextIsMine = nextMsg
                        ? currentUserId
                          ? nextMsg.senderId === currentUserId
                          : nextMsg.senderRole === chatSenderRole
                        : null;
                      const isLastInGroup = nextIsMine !== isMine;
                      const timestamp = formatMessageTimestamp(msg);
                      const incomingAvatarUri =
                        msg.senderRole === "rider" ? riderAvatarUrl : customerAvatarUrl;

                      if (isMine) {
                        return (
                          <View key={msg.id} className="self-end max-w-[78%] items-end">
                            <View className="rounded-2xl rounded-br-sm bg-[#FDECE4] border border-orange-200/80 px-3.5 py-2">
                              <Text className="text-xs text-gray-900 leading-5">{msg.message}</Text>
                            </View>
                            {isLastInGroup && timestamp ? (
                              <Text className="text-[10px] font-medium text-gray-400 tabular-nums mt-1 mr-1">
                                You · {timestamp}
                              </Text>
                            ) : null}
                          </View>
                        );
                      }

                      return (
                        <View key={msg.id} className="self-start max-w-[82%] flex-row items-end gap-2">
                          <View className="w-7 shrink-0 items-center justify-end">
                            {isLastInGroup ? (
                              <TrackerAvatar
                                uri={incomingAvatarUri}
                                size={28}
                                fallbackIcon={msg.senderRole === "rider" ? "bicycle" : "person"}
                                tone={msg.senderRole === "rider" ? "blue" : "neutral"}
                              />
                            ) : null}
                          </View>
                          <View className="flex-1 min-w-0 items-start">
                            <View className="rounded-2xl rounded-bl-sm bg-gray-100 border border-gray-200/80 px-3.5 py-2">
                              <Text className="text-xs text-gray-900 leading-5">{msg.message}</Text>
                            </View>
                            {isLastInGroup && timestamp ? (
                              <Text className="text-[10px] font-medium text-gray-400 tabular-nums mt-1 ml-1">
                                {msg.senderName || (msg.senderRole === "rider" ? "Courier" : "Customer")} · {timestamp}
                              </Text>
                            ) : null}
                          </View>
                        </View>
                      );
                    })
                  )}
                </ScrollView>

                {!canSendChat ? (
                  order.status === "delivered" ? (
                    <View className="rounded-xl bg-gray-50 border border-gray-200 p-3">
                      <Text className="text-[11px] font-semibold text-gray-600 text-center">
                        Chat history
                      </Text>
                    </View>
                  ) : (
                    <View className="rounded-xl bg-amber-50 border border-amber-200 p-3">
                      <Text className="text-[11px] font-semibold text-amber-800">
                        Messages can only be sent while food is out for delivery.
                      </Text>
                    </View>
                  )
                ) : (
                  <>
                    <View className="gap-1.5">
                      <Text className="text-[11px] font-bold text-gray-700">Quick Messages</Text>
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={{ gap: 8, paddingBottom: 4 }}
                      >
                        {predefinedChatMessages.map((messageText) => (
                          <Pressable
                            key={messageText}
                            onPress={() => void sendChatMessage(messageText)}
                            disabled={chatSending || !canSendChat}
                            className="rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-1.5 active:bg-orange-50 disabled:opacity-50"
                          >
                            <Text className="text-[11px] font-semibold text-gray-700">{messageText}</Text>
                          </Pressable>
                        ))}
                      </ScrollView>
                    </View>

                    <View className="flex-row items-end gap-2">
                      <TextInput
                        value={chatDraft}
                        onChangeText={setChatDraft}
                        placeholder={chatSenderRole === "rider" ? "Message customer..." : "Message courier..."}
                        placeholderTextColor="#9CA3AF"
                        maxLength={500}
                        className="flex-1 min-h-[42px] max-h-24 rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 text-xs text-gray-900"
                        onSubmitEditing={() => void sendChatMessage()}
                        onKeyPress={(event) => {
                          const nativeEvent = event.nativeEvent as { key?: string; shiftKey?: boolean };
                          if (nativeEvent.key === "Enter" && !nativeEvent.shiftKey) {
                            (event as { preventDefault?: () => void }).preventDefault?.();
                            if (chatDraft.trim() && !chatSending && canSendChat) {
                              void sendChatMessage();
                            }
                          }
                        }}
                        returnKeyType="send"
                        blurOnSubmit={false}
                        editable={!chatSending && canSendChat}
                      />
                      <Pressable
                        onPress={() => void sendChatMessage()}
                        disabled={!canSendChat || !chatDraft.trim() || chatSending}
                        accessibilityRole="button"
                        accessibilityLabel="Send chat message"
                        className={`w-11 h-11 rounded-xl items-center justify-center ${
                          !canSendChat || !chatDraft.trim() || chatSending
                            ? "bg-gray-200"
                            : "bg-[#EA5410] active:bg-[#D04508]"
                        }`}
                      >
                        <Ionicons
                          name="paper-plane"
                          size={16}
                          color={!canSendChat || !chatDraft.trim() || chatSending ? "#6B7280" : "#FFFFFF"}
                        />
                      </Pressable>
                    </View>
                  </>
                )}
                {chatError ? <Text className="text-[11px] text-red-700">{chatError}</Text> : null}
              </View>
            ) : null}

            {/* Delivery & Order Details (PIN hidden for Driver role and route previews) */}
            <View className="bg-white rounded-2xl border border-gray-200 p-4 gap-3">
              <Text className="text-xs font-black text-gray-900 uppercase tracking-wider">
                Delivery Details
              </Text>

              {!forceStoreToCustomer && role !== "rider" && order.handshakePin ? (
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

              <View className="gap-2.5">
                <Text className="text-[11px] text-gray-500">
                  Date:{" "}
                  <Text className="font-semibold text-gray-800">{formatDateTime(order.createdAt)}</Text>
                </Text>
                <View className="flex-row items-center justify-between gap-3 bg-gray-50/70 border border-gray-100 rounded-xl px-3 py-2">
                  <View className="flex-row items-center gap-2.5 flex-1 min-w-0">
                    <TrackerAvatar
                      uri={customerAvatarUrl}
                      size={32}
                      fallbackIcon="person"
                      tone="brand"
                    />
                    <View className="flex-1 min-w-0">
                      <Text className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                        Customer
                      </Text>
                      <Text className="text-xs font-bold text-gray-900" numberOfLines={1}>
                        {customerDetailName}
                      </Text>
                    </View>
                  </View>
                  <Text className="text-[11px] font-semibold text-gray-800 shrink-0 text-right" numberOfLines={1}>
                    {order.customerPhone || "No phone provided"}
                  </Text>
                </View>
                <View className="flex-row items-center justify-between gap-3 bg-gray-50/70 border border-gray-100 rounded-xl px-3 py-2">
                  <View className="flex-row items-center gap-2.5 flex-1 min-w-0">
                    <TrackerAvatar
                      uri={riderAvatarUrl}
                      size={32}
                      fallbackIcon="bicycle"
                      tone="blue"
                    />
                    <View className="flex-1 min-w-0">
                      <Text className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                        Courier
                      </Text>
                      <Text className="text-xs font-bold text-gray-900" numberOfLines={1}>
                        {riderDetailName}
                      </Text>
                    </View>
                  </View>
                  <Text className="text-[11px] font-semibold text-gray-800 shrink-0 text-right" numberOfLines={1}>
                    {order.riderPhone ||
                      (order.isStoreSelfDelivery ? order.storePhone || "No phone provided" : "No phone provided")}
                  </Text>
                </View>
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
                    {order.paymentMethod === "instapay_qr"
                      ? `InstaPay QR${order.paymentReferenceNumber ? ` (Ref #: ${order.paymentReferenceNumber})` : ""}`
                      : order.paymentMethod === "gcash"
                        ? "GCash"
                        : role === "customer" && !isDelivered && !isCancelled
                          ? "Cash on Delivery (or ask your rider for their InstaPay QR on arrival)"
                          : "Cash on Delivery"}
                  </Text>
                </Text>

                {order.podImageUrl ? (
                  <Pressable
                    onPress={() => setExpandedPodPhoto(true)}
                    accessibilityRole="button"
                    accessibilityLabel="Enlarge delivery photo"
                    className="mt-2 bg-gray-50 border border-gray-200 rounded-xl p-3 gap-2 active:opacity-90 cursor-pointer"
                  >
                    <View className="flex-row items-center justify-between gap-2">
                      <View className="flex-row items-center gap-1.5">
                        <Ionicons name="camera-outline" size={14} color="#EA5410" />
                        <Text className="text-[11px] font-bold text-gray-900">
                          Delivery Photo
                        </Text>
                      </View>
                      {order.podTimestamp ? (
                        <Text className="text-[10px] font-semibold text-gray-500 tabular-nums">
                          {formatDateTime(order.podTimestamp)}
                        </Text>
                      ) : null}
                    </View>
                    <Image
                      source={{ uri: order.podImageUrl }}
                      className="w-full h-44 rounded-lg bg-white border border-gray-200"
                      resizeMode="cover"
                    />
                    <View className="flex-row items-center justify-center gap-1">
                      <Ionicons name="expand-outline" size={13} color="#EA5410" />
                      <Text className="text-[11px] font-bold text-[#EA5410]">
                        Tap photo to enlarge
                      </Text>
                    </View>
                  </Pressable>
                ) : null}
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

                <View className="mt-1.5 pt-2 border-t border-gray-200 gap-1">
                  <View className="flex-row justify-between">
                    <Text className="text-xs font-semibold text-gray-500">Subtotal</Text>
                    <Text className="text-xs font-semibold text-gray-700 tabular-nums">
                      ₱{order.subtotal.toFixed(2)}
                    </Text>
                  </View>
                  <View className="flex-row justify-between">
                    <Text className="text-xs font-semibold text-gray-500">
                      {order.taxClassification === "vat_registered"
                        ? "Tax (12% VAT Included)"
                        : "Tax (Non-VAT Store)"}
                    </Text>
                    <Text className="text-xs font-semibold text-gray-700 tabular-nums">
                      {order.taxClassification === "vat_registered"
                        ? `₱${(order.vatAmount ?? 0).toFixed(2)}`
                        : "₱0.00"}
                    </Text>
                  </View>
                  <View className="flex-row justify-between">
                    <Text className="text-xs font-semibold text-gray-500">
                      Service Fee
                    </Text>
                    <Text className="text-xs font-semibold text-gray-700 tabular-nums">
                      ₱{(
                        (order.platformFee ?? 0) > 0
                          ? order.platformFee ?? 0
                          : Math.max(
                              0,
                              Number(
                                (
                                  order.total -
                                  (order.subtotal + order.deliveryFee - (order.discount ?? 0))
                                ).toFixed(2)
                              )
                            )
                      ).toFixed(2)}
                    </Text>
                  </View>
                  <View className="flex-row justify-between">
                    <Text className="text-xs font-semibold text-gray-500">
                      Delivery Fee
                      {(order.largeOrderFee ?? 0) > 0
                        ? ` (incl. ₱${(order.largeOrderFee ?? 0).toFixed(2)} large-order)`
                        : ""}
                    </Text>
                    <Text className="text-xs font-semibold text-gray-700 tabular-nums">
                      ₱{order.deliveryFee.toFixed(2)}
                    </Text>
                  </View>
                  <View className="flex-row justify-between">
                    <Text className="text-xs font-semibold text-gray-500">Discount</Text>
                    <Text className="text-xs font-semibold text-emerald-700 tabular-nums">
                      -₱{(order.discount ?? 0).toFixed(2)}
                    </Text>
                  </View>
                </View>

                <View className="mt-1.5 pt-2 border-t border-gray-200 flex-row justify-between">
                  <Text className="text-xs font-black text-gray-900">Total</Text>
                  <Text className="text-sm font-black text-gray-900 tabular-nums">
                    ₱{order.total.toFixed(2)}
                  </Text>
                </View>
              </View>
            </View>
          </View>
        </ScrollView>
        {expandedQr ? (
          <View
            style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, zIndex: 100 }}
            className="bg-black/75 items-center justify-center p-5"
          >
            <View className="w-full max-w-sm bg-white rounded-2xl p-5 items-center gap-3">
              <View className="w-full flex-row items-center justify-between">
                <View className="flex-row items-center gap-2">
                  <Ionicons name="qr-code-outline" size={18} color="#1D4ED8" />
                  <Text className="text-sm font-black text-gray-900">
                    {expandedQr.orderLabel
                      ? `InstaPay QR · ${expandedQr.orderLabel}`
                      : "My InstaPay QR Code"}
                  </Text>
                </View>
                <Pressable
                  onPress={onCloseExpandedQr}
                  accessibilityRole="button"
                  accessibilityLabel="Close enlarged QR"
                  className="w-8 h-8 rounded-full bg-gray-100 items-center justify-center cursor-pointer"
                >
                  <Ionicons name="close" size={16} color="#374151" />
                </Pressable>
              </View>

              {expandedQr.amountLabel ? (
                <View className="w-full bg-blue-50 border border-blue-200 rounded-xl py-2 px-3 items-center">
                  <Text className="text-[11px] font-semibold text-blue-800">Amount to Pay</Text>
                  <Text className="text-lg font-black text-blue-950 tabular-nums">
                    {expandedQr.amountLabel}
                  </Text>
                </View>
              ) : null}

              <View className="w-full items-center py-2 bg-white rounded-xl border border-gray-200">
                <Image
                  source={{ uri: expandedQr.uri }}
                  className="w-72 h-72 bg-white"
                  resizeMode="contain"
                />
              </View>

              <Text className="text-[11px] text-gray-500 text-center">
                Ask the customer to scan this code, then confirm the payment in your e-wallet or bank app.
              </Text>

              <Pressable
                onPress={onCloseExpandedQr}
                accessibilityRole="button"
                className="w-full py-3 rounded-xl bg-gray-900 items-center cursor-pointer"
              >
                <Text className="text-xs font-bold text-white">Close</Text>
              </Pressable>
            </View>
          </View>
        ) : null}
        {expandedPodPhoto && order.podImageUrl ? (
          <View
            style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, zIndex: 100 }}
            className="bg-black/80 items-center justify-center p-5"
          >
            <View className="w-full max-w-md bg-white rounded-2xl p-4 gap-3">
              <View className="flex-row items-center justify-between">
                <View className="flex-row items-center gap-2">
                  <Ionicons name="camera-outline" size={18} color="#EA5410" />
                  <Text className="text-sm font-black text-gray-900">
                    Delivery Photo · {order.orderNumber || `#${order.id}`}
                  </Text>
                </View>
                <Pressable
                  onPress={() => setExpandedPodPhoto(false)}
                  accessibilityRole="button"
                  accessibilityLabel="Close enlarged delivery photo"
                  className="w-8 h-8 rounded-full bg-gray-100 items-center justify-center cursor-pointer"
                >
                  <Ionicons name="close" size={16} color="#374151" />
                </Pressable>
              </View>

              {order.podTimestamp ? (
                <Text className="text-[11px] font-semibold text-gray-500 tabular-nums">
                  Captured: {formatDateTime(order.podTimestamp)}
                </Text>
              ) : null}

              <View className="w-full items-center bg-gray-50 rounded-xl border border-gray-200 overflow-hidden">
                <Image
                  source={{ uri: order.podImageUrl }}
                  className="w-full h-80 bg-white"
                  resizeMode="contain"
                />
              </View>

              <Pressable
                onPress={() => setExpandedPodPhoto(false)}
                accessibilityRole="button"
                className="w-full py-3 rounded-xl bg-gray-900 items-center cursor-pointer"
              >
                <Text className="text-xs font-bold text-white">Close</Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </SafeAreaView>
    </Modal>
  );
}
