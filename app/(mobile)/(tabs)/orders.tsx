import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  SectionList,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useAuth } from "../../../context/AuthContext";
import { usePrompt } from "../../../context/PromptContext";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import {
  createOrder,
  fetchCustomerOrders,
  isDeliveryUnclaimedEscalated,
  LiveOrder,
  subscribeToOrders,
  switchOrderToPickup,
  updateOrderStatus,
} from "../../../services/orders";
import {
  CustomerReservation,
  fetchCustomerReservations,
  subscribeToCustomerReservations,
  updateReservationStatus,
} from "../../../services/reservations";
import { callPhoneNumber } from "../../../lib/phone";
import { QuickDispatchModal } from "../../../components/orders/QuickDispatchModal";
import {
  QuickDispatchMessage,
  subscribeToQuickDispatch,
} from "../../../services/quick-dispatch";
import {
  getOrderStatusNotificationCopy,
  sendSystemNotification,
} from "../../../services/device-notifications";
import { PostDeliveryRatingModal } from "../../../components/orders/PostDeliveryRatingModal";
import { DeliveryTrackerModal } from "../../../components/orders/DeliveryTrackerModal";
import { fetchOrderReviewsBatch, OrderReview } from "../../../services/reviews";
import { getOrderStatusTheme, getReservationStatusTheme } from "../../../lib/status-tokens";
import {
  evaluateReservationLifecycle,
  formatRemainingGraceLabel,
  getCustomerCancelPolicy,
  getLiveOrderEtaLabel,
  getReservationCancelPolicy,
  getReservationFilterCounts,
  isOrderActiveStatus,
  isOrderStaleUnaccepted,
  matchesReservationFilter,
  ReservationFilterKey,
} from "../../../lib/orders-lifecycle";
import {
  MAX_CANCELLATIONS_PER_HOUR,
  evaluateCancellationRateLimit,
  loadActorCancellationTimestamps,
  recordActorCancellationTimestamp,
} from "../../../lib/merchant-ops";
import MatiInteractiveMap, { MapMarker } from "../../../components/map/MatiInteractiveMap";
import { resolveMatiCoordinates } from "../../../lib/mati-routing";
import { calculateHaversineDistanceKm } from "../../../lib/geo-serviceability";

const mffLogo = require("../../../assets/logo.jpg");

const isUuid = (val?: string | null): val is string =>
  typeof val === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);

export default function MobileOrdersScreen() {
  const { isLoggedIn, user } = useAuth();
  const { showError, showSuccess, showPrompt } = usePrompt();
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: string; from?: string; ts?: string }>();

  const [activeTab, setActiveTab] = useState<"deliveries" | "reservations">(
    params.tab === "reservations" ? "reservations" : "deliveries"
  );
  const [bookingFilter, setBookingFilter] = useState<ReservationFilterKey>("all");
  const [liveOrders, setLiveOrders] = useState<LiveOrder[]>([]);
  const [trackingOrderId, setTrackingOrderId] = useState<string | null>(null);
  const trackingOrder = useMemo(
    () => liveOrders.find((o) => o.id === trackingOrderId) || null,
    [liveOrders, trackingOrderId]
  );
  const [liveReservations, setLiveReservations] = useState<CustomerReservation[]>([]);
  const [isLoadingInitial, setIsLoadingInitial] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [cancellingOrderId, setCancellingOrderId] = useState<string | null>(null);
  const [cancellingReservationId, setCancellingReservationId] = useState<string | null>(null);
  const [reorderingOrderId, setReorderingOrderId] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());

  const [activeMessageOrder, setActiveMessageOrder] = useState<LiveOrder | null>(null);
  const [showQuickMessageModal, setShowQuickMessageModal] = useState(false);
  const [latestMessages, setLatestMessages] = useState<Record<string, QuickDispatchMessage>>({});
  const [selectedRatingOrder, setSelectedRatingOrder] = useState<LiveOrder | null>(null);
  const [showRatingModal, setShowRatingModal] = useState(false);
  const [orderReviews, setOrderReviews] = useState<Record<string, OrderReview>>({});
  const autoPromptedOrdersRef = useRef<Set<string>>(new Set());
  const previousStatusesRef = useRef<Record<string, string>>({});

  useEffect(() => {
    if (params.tab === "reservations") {
      setActiveTab("reservations");
    } else if (params.tab === "deliveries") {
      setActiveTab("deliveries");
    }
  }, [params.tab, params.ts]);

  // Tick every 1 second when any accepted order or approved booking is inside its 5-minute cancel grace window;
  // otherwise refresh every minute for expiration and stale-order timers.
  const hasActiveCancelGraceWindow = useMemo(() => {
    const orderInGrace = liveOrders.some(
      (o) => getCustomerCancelPolicy(o.status, o.updatedAt, nowTick).mode === "pre_prep"
    );
    if (orderInGrace) return true;
    return liveReservations.some(
      (r) => getReservationCancelPolicy(r, nowTick).mode === "approved_grace"
    );
  }, [liveOrders, liveReservations, nowTick]);

  useEffect(() => {
    const intervalMs = hasActiveCancelGraceWindow ? 1000 : 60000;
    const interval = setInterval(() => setNowTick(Date.now()), intervalMs);
    return () => clearInterval(interval);
  }, [hasActiveCancelGraceWindow]);

  const loadLiveOrders = useCallback(async () => {
    try {
      const data = await fetchCustomerOrders();
      data.forEach((order) => {
        const prevStatus = previousStatusesRef.current[order.id];
        if (prevStatus && prevStatus !== order.status) {
          const copy = getOrderStatusNotificationCopy(
            order.status,
            order.storeName,
            order.handshakePin,
            order.orderNumber
          );
          if (copy) {
            sendSystemNotification(copy.title, copy.body, {
              orderId: order.id,
              screen: "orders",
              status: order.status,
            });
          }
        }
        previousStatusesRef.current[order.id] = order.status;
      });
      setLiveOrders(data);

      // Fetch reviews for delivered orders in a single batched query (zero N+1)
      const deliveredOrders = data.filter((o) => o.status === "delivered");
      if (deliveredOrders.length > 0) {
        fetchOrderReviewsBatch(deliveredOrders.map((d) => d.id))
          .then((batchedReviews) => {
            if (Object.keys(batchedReviews).length > 0) {
              setOrderReviews((prev) => ({ ...prev, ...batchedReviews }));
            }
            for (const d of deliveredOrders) {
              if (!batchedReviews[d.id] && !autoPromptedOrdersRef.current.has(d.id)) {
                autoPromptedOrdersRef.current.add(d.id);
                setSelectedRatingOrder(d);
                setShowRatingModal(true);
                break;
              }
            }
          })
          .catch(() => {});
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Could not load your orders right now.";
      showError("Orders Error", message);
    }
  }, [showError]);

  const loadLiveReservations = useCallback(async () => {
    try {
      const data = await fetchCustomerReservations();
      setLiveReservations(data);
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "Could not load your table bookings right now.";
      showError("Bookings Error", message);
    }
  }, [showError]);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    setNowTick(Date.now());
    await Promise.all([loadLiveOrders(), loadLiveReservations()]);
    setIsRefreshing(false);
  };

  useEffect(() => {
    if (!isLoggedIn) return;
    let active = true;

    Promise.all([loadLiveOrders(), loadLiveReservations()]).finally(() => {
      if (active) setIsLoadingInitial(false);
    });

    const unsubOrders = subscribeToOrders(
      user?.id ? { customerId: user.id } : null,
      () => void loadLiveOrders(),
      "customer"
    );
    const unsubReservations = user?.id
      ? subscribeToCustomerReservations(user.id, () => void loadLiveReservations())
      : () => {};

    return () => {
      active = false;
      unsubOrders();
      unsubReservations();
    };
  }, [isLoggedIn, user?.id, loadLiveOrders, loadLiveReservations]);

  // Real-time Rider <-> Customer quick-dispatch messaging for active assigned deliveries
  useEffect(() => {
    const unsubs: (() => void)[] = [];
    const activeDelivs = liveOrders.filter(
      (o) => isOrderActiveStatus(o.status) && Boolean(o.riderId)
    );
    activeDelivs.forEach((order) => {
      const unsub = subscribeToQuickDispatch(order.id, (msg) => {
        setLatestMessages((prev) => ({ ...prev, [order.id]: msg }));
      });
      unsubs.push(unsub);
    });
    return () => {
      unsubs.forEach((u) => u());
    };
  }, [liveOrders]);

  // Split orders into Active vs Past cleanly
  const orderSections = useMemo(() => {
    const active = liveOrders.filter((o) => isOrderActiveStatus(o.status));
    const past = liveOrders.filter((o) => !isOrderActiveStatus(o.status));
    const sections: Array<{ title: string; data: LiveOrder[] }> = [];
    if (active.length > 0) {
      sections.push({ title: `Active Orders (${active.length})`, data: active });
    }
    if (past.length > 0) {
      sections.push({ title: `Past Orders (${past.length})`, data: past });
    }
    return sections;
  }, [liveOrders]);

  const activeOrderCount = useMemo(
    () => liveOrders.filter((o) => isOrderActiveStatus(o.status)).length,
    [liveOrders]
  );

  // Live per-filter counts for Table Bookings
  const reservationFilterCounts = useMemo(
    () => getReservationFilterCounts(liveReservations, new Date(nowTick)),
    [liveReservations, nowTick]
  );

  // Split reservations into Upcoming vs Past / Expired cleanly (and respect active filter chip)
  const { reservationSections, activeReservationCount } = useMemo(() => {
    const nowDate = new Date(nowTick);
    let activeCount = 0;

    for (const res of liveReservations) {
      if (evaluateReservationLifecycle(res, nowDate).isActiveBooking) {
        activeCount += 1;
      }
    }

    const filtered = liveReservations.filter((res) =>
      matchesReservationFilter(res, bookingFilter, nowDate)
    );

    if (bookingFilter !== "all") {
      const filterTitleMap: Record<Exclude<ReservationFilterKey, "all">, string> = {
        pending: "Pending Bookings",
        approved: "Approved Bookings",
        declined: "Declined Bookings",
        expired: "Expired Bookings",
        cancelled: "Cancelled Bookings",
      };
      const sections: Array<{ title: string; data: CustomerReservation[] }> =
        filtered.length > 0
          ? [{ title: `${filterTitleMap[bookingFilter]} (${filtered.length})`, data: filtered }]
          : [];
      return {
        reservationSections: sections,
        activeReservationCount: activeCount,
      };
    }

    const upcoming: CustomerReservation[] = [];
    const past: CustomerReservation[] = [];

    for (const res of filtered) {
      const lifecycle = evaluateReservationLifecycle(res, nowDate);
      if (lifecycle.isActiveBooking) {
        upcoming.push(res);
      } else {
        past.push(res);
      }
    }

    const sections: Array<{ title: string; data: CustomerReservation[] }> = [];
    if (upcoming.length > 0) {
      sections.push({ title: `Upcoming Bookings (${upcoming.length})`, data: upcoming });
    }
    if (past.length > 0) {
      sections.push({ title: `Past & Expired Bookings (${past.length})`, data: past });
    }
    return {
      reservationSections: sections,
      activeReservationCount: activeCount,
    };
  }, [liveReservations, bookingFilter, nowTick]);

  // 1-Tap Re-order with strict store UUID validation and floating prompt confirmation
  const handleReorder = (order: LiveOrder) => {
    if (!isUuid(order.storeId)) {
      showError("Store Unavailable", "Could not identify the restaurant for this past order.");
      return;
    }
    if (!order.items || order.items.length === 0) {
      showError("Re-order Unavailable", "This past order has no line items available to repeat.");
      return;
    }

    const itemsSummary = order.items.map((i) => `${i.quantity}x ${i.name}`).join(", ");
    showPrompt({
      title: `Re-order from ${order.storeName}?`,
      message: `${itemsSummary} · Total ₱${order.total.toFixed(2)} (COD) to ${order.deliveryAddress}, Brgy. ${order.barangay}.`,
      tone: "success",
      actionLabel: "Place Order",
      onAction: async () => {
        setReorderingOrderId(order.id);
        try {
          const newOrder = await createOrder({
            storeId: order.storeId,
            items: order.items.map((i) => ({
              menuItemId: i.menuItemId || undefined,
              name: i.name,
              price: i.price,
              quantity: i.quantity,
            })),
            fulfillmentType: order.fulfillmentType || "delivery",
            paymentMethod: "cod",
            deliveryAddress: order.deliveryAddress,
            barangay: order.barangay,
            notes: order.notes,
            customerCoordinates:
              typeof order.customerLatitude === "number" &&
              typeof order.customerLongitude === "number"
                ? { latitude: order.customerLatitude, longitude: order.customerLongitude }
                : undefined,
          });
          await loadLiveOrders();
          showSuccess(
            "Re-order Placed",
            `Order #${newOrder.orderNumber} has been sent to ${order.storeName}. Handshake PIN: ${newOrder.handshakePin}.`
          );
        } catch (err: unknown) {
          const message =
            err instanceof Error ? err.message : "Could not place your re-order right now.";
          showError("Re-order Failed", message);
        } finally {
          setReorderingOrderId(null);
        }
      },
    });
  };

  // Customer cancels a pre-prep order (placed anytime; accepted within 5-minute grace window)
  const handleCancelOrder = (order: LiveOrder) => {
    const actorKey = `customer:${user?.id || "customer"}`;
    const rateLimit = evaluateCancellationRateLimit(
      loadActorCancellationTimestamps(actorKey),
      Date.now()
    );
    if (!rateLimit.allowed) {
      showError(
        "Cancellation Limit Reached",
        `You can only cancel up to ${MAX_CANCELLATIONS_PER_HOUR} orders or bookings per hour. Please wait ${rateLimit.retryAfterLabel} before cancelling again.`
      );
      return;
    }

    const livePolicy = getCustomerCancelPolicy(order.status, order.updatedAt, Date.now());
    if (!livePolicy.canDirectCancel) {
      if (order.storePhone) {
        showPrompt({
          title: "Cancel Window Ended",
          message: `The 5-minute cancellation window after ${order.storeName} accepted your order has passed. Please call the store directly to request changes.`,
          tone: "error",
          actionLabel: "Call Store",
          onAction: () => callPhoneNumber(order.storePhone, order.storeName),
        });
      } else {
        showError(
          "Cancel Window Ended",
          "The 5-minute cancellation window has passed. Please contact the store directly."
        );
      }
      return;
    }

    const isPrePrepAccepted = order.status === "accepted";
    const graceCopy =
      livePolicy.remainingMs !== null
        ? ` (${formatRemainingGraceLabel(livePolicy.remainingMs)} remaining in your 5-minute window)`
        : "";

    showPrompt({
      title: `Cancel Order #${order.orderNumber}?`,
      message: isPrePrepAccepted
        ? `${order.storeName} has accepted this order, but you are still within your 5-minute grace period${graceCopy}. Cancel now?`
        : `Your pending order at ${order.storeName} will be cancelled immediately.`,
      tone: "error",
      actionLabel: "Cancel Order",
      onAction: async () => {
        const recheck = getCustomerCancelPolicy(order.status, order.updatedAt, Date.now());
        if (!recheck.canDirectCancel) {
          if (order.storePhone) {
            showPrompt({
              title: "Cancel Window Ended",
              message: `The 5-minute cancellation window just ended for Order #${order.orderNumber}. Please call ${order.storeName} directly.`,
              tone: "error",
              actionLabel: "Call Store",
              onAction: () => callPhoneNumber(order.storePhone, order.storeName),
            });
          } else {
            showError(
              "Cancel Window Ended",
              "The 5-minute cancellation window just ended. Please contact the store directly."
            );
          }
          return;
        }

        const recheckLimit = evaluateCancellationRateLimit(
          loadActorCancellationTimestamps(actorKey),
          Date.now()
        );
        if (!recheckLimit.allowed) {
          showError(
            "Cancellation Limit Reached",
            `You can only cancel up to ${MAX_CANCELLATIONS_PER_HOUR} orders or bookings per hour. Please wait ${recheckLimit.retryAfterLabel} before cancelling again.`
          );
          return;
        }

        setCancellingOrderId(order.id);
        try {
          await updateOrderStatus(order.id, "cancelled", "customer", "Cancelled by customer");
          recordActorCancellationTimestamp(actorKey, Date.now());
          await loadLiveOrders();
          showSuccess("Order Cancelled", `Order #${order.orderNumber} has been cancelled.`);
        } catch (err: unknown) {
          const message =
            err instanceof Error ? err.message : "Failed to cancel order. Please try again.";
          if (isPrePrepAccepted && order.storePhone) {
            showPrompt({
              title: "Call Store to Cancel",
              message: `This order can no longer be cancelled directly (the 5-minute window ended or the kitchen started preparing). Please call ${order.storeName} directly.`,
              tone: "error",
              actionLabel: "Call Store",
              onAction: () => callPhoneNumber(order.storePhone, order.storeName),
            });
          } else {
            showError("Cancellation Failed", message);
          }
        } finally {
          setCancellingOrderId(null);
        }
      },
    });
  };

  const [switchingPickupOrderId, setSwitchingPickupOrderId] = useState<string | null>(null);

  const handleSwitchOrderToPickup = (order: LiveOrder) => {
    showPrompt({
      title: "Switch to Self-Pickup?",
      message: `Pick up order #${order.orderNumber} directly at ${order.storeName}. The ₱${order.deliveryFee.toFixed(0)} delivery fee will be waived.`,
      tone: "success",
      actionLabel: "Switch to Self-Pickup",
      onAction: async () => {
        setSwitchingPickupOrderId(order.id);
        try {
          await switchOrderToPickup(order.id);
          showSuccess("Switched to Self-Pickup", "Delivery fee waived. Pick up at the store counter.");
          void loadLiveOrders();
        } catch (err: any) {
          showError(
            "Switch Failed",
            err?.message || "Could not switch this order to Self-Pickup."
          );
        } finally {
          setSwitchingPickupOrderId(null);
        }
      },
    });
  };

  // Customer cancels a pending booking anytime, or an approved booking within 5 minutes of approval
  const handleCancelReservation = (res: CustomerReservation, restoName: string) => {
    const actorKey = `customer:${user?.id || "customer"}`;
    const rateLimit = evaluateCancellationRateLimit(
      loadActorCancellationTimestamps(actorKey),
      Date.now()
    );
    if (!rateLimit.allowed) {
      showError(
        "Cancellation Limit Reached",
        `You can only cancel up to ${MAX_CANCELLATIONS_PER_HOUR} orders or bookings per hour. Please wait ${rateLimit.retryAfterLabel} before cancelling again.`
      );
      return;
    }

    const livePolicy = getReservationCancelPolicy(res, Date.now());
    if (!livePolicy.canDirectCancel) {
      if (res.storePhone) {
        showPrompt({
          title: "Cancel Window Ended",
          message: `The 5-minute cancellation window after ${restoName} approved your table has ended. Please call the restaurant directly to cancel or reschedule.`,
          tone: "error",
          actionLabel: "Call Store",
          onAction: () => callPhoneNumber(res.storePhone, restoName),
        });
      } else {
        showError(
          "Cancel Window Ended",
          "The 5-minute cancellation window after approval has ended. Please contact the restaurant directly."
        );
      }
      return;
    }

    const isApprovedGrace = livePolicy.mode === "approved_grace";
    const graceCopy =
      livePolicy.remainingMs !== null
        ? ` (${formatRemainingGraceLabel(livePolicy.remainingMs)} remaining in your 5-minute window)`
        : "";

    showPrompt({
      title: "Cancel Table Booking?",
      message: isApprovedGrace
        ? `${restoName} has approved your table, and you are still within your 5-minute grace period${graceCopy}. Cancel this booking?`
        : `Cancel your pending table reservation request at ${restoName}?`,
      tone: "error",
      actionLabel: "Cancel Booking",
      onAction: async () => {
        const recheck = getReservationCancelPolicy(res, Date.now());
        if (!recheck.canDirectCancel) {
          if (res.storePhone) {
            showPrompt({
              title: "Cancel Window Ended",
              message: `The 5-minute cancellation window just ended for your booking at ${restoName}. Please call the restaurant directly.`,
              tone: "error",
              actionLabel: "Call Store",
              onAction: () => callPhoneNumber(res.storePhone, restoName),
            });
          } else {
            showError(
              "Cancel Window Ended",
              "The 5-minute cancellation window just ended. Please contact the restaurant directly."
            );
          }
          return;
        }

        const recheckLimit = evaluateCancellationRateLimit(
          loadActorCancellationTimestamps(actorKey),
          Date.now()
        );
        if (!recheckLimit.allowed) {
          showError(
            "Cancellation Limit Reached",
            `You can only cancel up to ${MAX_CANCELLATIONS_PER_HOUR} orders or bookings per hour. Please wait ${recheckLimit.retryAfterLabel} before cancelling again.`
          );
          return;
        }

        setCancellingReservationId(res.id);
        try {
          await updateReservationStatus(
            res.id,
            "cancelled",
            "Cancelled by customer",
            "customer"
          );
          recordActorCancellationTimestamp(actorKey, Date.now());
          await loadLiveReservations();
          showSuccess("Booking Cancelled", `Your table booking at ${restoName} has been cancelled.`);
        } catch (err: unknown) {
          const message =
            err instanceof Error ? err.message : "Could not cancel your reservation.";
          if (isApprovedGrace && res.storePhone) {
            showPrompt({
              title: "Call Store to Cancel",
              message: `The 5-minute cancellation window after approval has ended. Please call ${restoName} directly to cancel or reschedule.`,
              tone: "error",
              actionLabel: "Call Store",
              onAction: () => callPhoneNumber(res.storePhone, restoName),
            });
          } else {
            showError("Cancellation Failed", message);
          }
        } finally {
          setCancellingReservationId(null);
        }
      },
    });
  };

  // Orders screen is strictly for registered customers. Guest users are redirected to Home.
  if (!isLoggedIn) {
    return <Redirect href="/(mobile)/(tabs)/discover" />;
  }

  // Render Order Card
  const renderOrderItem = ({ item: order }: { item: LiveOrder }) => {
    const restaurantTitle = order.storeName || "Restaurant";
    const isPickup = order.fulfillmentType === "pickup";
    const isStep1 = [
      "placed",
      "accepted",
      "confirmed",
      "preparing",
      "prepped",
      "ready_for_pickup",
      "out_for_delivery",
      "on_the_way",
      "delivered",
    ].includes(order.status);
    const isStep2 = [
      "accepted",
      "preparing",
      "prepped",
      "ready_for_pickup",
      "out_for_delivery",
      "on_the_way",
      "delivered",
    ].includes(order.status);
    const isStep3 = isPickup
      ? ["ready_for_pickup", "delivered"].includes(order.status)
      : ["out_for_delivery", "on_the_way", "delivered"].includes(order.status);
    const isStep4 = order.status === "delivered";

    const orderTheme = getOrderStatusTheme(order.status, order.fulfillmentType);
    const isStalePlaced = isOrderStaleUnaccepted(order.status, order.createdAt, nowTick);
    const cancelPolicy = getCustomerCancelPolicy(order.status, order.updatedAt, nowTick);

    // Real PostGIS store coordinates & exact customer checkout drop-off GPS coordinates when available
    const storeCoords =
      typeof order.storeLatitude === "number" && typeof order.storeLongitude === "number"
        ? { latitude: order.storeLatitude, longitude: order.storeLongitude }
        : resolveMatiCoordinates(order.storeAddress || order.storeName);
    const hasExactDropoffPin =
      typeof order.customerLatitude === "number" && typeof order.customerLongitude === "number";
    const custCoords = hasExactDropoffPin
      ? { latitude: order.customerLatitude!, longitude: order.customerLongitude! }
      : resolveMatiCoordinates(order.barangay || order.deliveryAddress);

    const courierCoords =
      typeof order.courierLatitude === "number" && typeof order.courierLongitude === "number"
        ? {
            latitude: order.courierLatitude,
            longitude: order.courierLongitude,
            heading: order.courierHeading ?? 0,
          }
        : undefined;

    const distToCustomer = courierCoords
      ? calculateHaversineDistanceKm(
          courierCoords.latitude,
          courierCoords.longitude,
          custCoords.latitude,
          custCoords.longitude
        )
      : null;

    const isCourierNearby = distToCustomer !== null && distToCustomer < 0.5;
    const liveEtaLabel = getLiveOrderEtaLabel(
      order.status,
      distToCustomer,
      order.fulfillmentType || "delivery"
    );
    const isCancelling = cancellingOrderId === order.id;
    const isReordering = reorderingOrderId === order.id;

    return (
      <View className="w-full max-w-3xl self-center px-3.5 sm:px-4">
        <View className="bg-white rounded-2xl border border-gray-200 p-3.5 mb-3">
          {/* Order Header */}
          <View className="flex-row justify-between items-start border-b border-gray-100 pb-2.5 mb-2.5 gap-2">
            <View className="flex-1 min-w-0">
              <View className="flex-row items-center gap-1.5 mb-1 flex-wrap">
                <Text className="font-black text-gray-900 text-sm">{order.orderNumber}</Text>
                <View className="bg-gray-100 border border-gray-200 px-1.5 py-0.5 rounded-md">
                  <Text className="text-[10px] font-bold text-gray-700 uppercase">
                    {order.fulfillmentType === "pickup" ? "Pickup" : "COD"}
                  </Text>
                </View>
                <View className={`${orderTheme.badgeBg} px-2 py-0.5 rounded-md`}>
                  <Text className={`text-[10px] font-bold uppercase ${orderTheme.badgeText}`}>
                    {orderTheme.label}
                  </Text>
                </View>
              </View>

              <View className="flex-row items-center gap-2 flex-wrap">
                <Text className="text-xs text-gray-700 font-semibold">{restaurantTitle}</Text>
                {order.storePhone ? (
                  <Pressable
                    onPress={() => callPhoneNumber(order.storePhone, restaurantTitle)}
                    accessibilityRole="button"
                    accessibilityLabel={`Call ${restaurantTitle}`}
                    className="flex-row items-center gap-1 px-2 py-0.5 rounded-full bg-gray-50 border border-gray-200 active:bg-gray-100 cursor-pointer"
                  >
                    <Ionicons name="call-outline" size={10} color="#EA5410" />
                    <Text className="text-[10px] font-bold text-[#EA5410]">Call Store</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>

            <View className="items-end shrink-0">
              <Text className="font-black text-[#EA5410] text-base">
                ₱{order.total.toFixed(2)}
              </Text>
              {order.discount && order.discount > 0 ? (
                <Text className="text-[10px] text-emerald-700 font-semibold">
                  Saved ₱{order.discount.toFixed(2)}
                </Text>
              ) : null}
              <Text className="text-[10px] text-gray-400 font-medium mt-0.5">
                {new Date(order.createdAt).toLocaleDateString([], {
                  month: "short",
                  day: "numeric",
                })}{" "}
                ·{" "}
                {new Date(order.createdAt).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </Text>
            </View>
          </View>

          {/* Order Items & Delivery Address */}
          <View className="gap-1.5 mb-3 bg-gray-50 p-3 rounded-xl border border-gray-100">
            {order.items.length > 0 ? (
              order.items.map((item, idx) => (
                <View key={item.id || idx} className="flex-row justify-between items-center gap-2">
                  <Text className="text-xs text-gray-800 font-medium flex-1" numberOfLines={1}>
                    {item.quantity}x {item.name}
                  </Text>
                  <Text className="text-xs text-gray-600 font-semibold shrink-0">
                    ₱{(item.price * item.quantity).toFixed(2)}
                  </Text>
                </View>
              ))
            ) : (
              <Text className="text-xs text-gray-500">Order items unavailable</Text>
            )}

            {order.deliveryFee > 0 && (
              <View className="flex-row justify-between items-center">
                <Text className="text-[11px] text-gray-500 font-medium">Delivery Fee</Text>
                <Text className="text-[11px] text-gray-500 font-semibold">
                  ₱{order.deliveryFee.toFixed(2)}
                </Text>
              </View>
            )}

            {order.discount && order.discount > 0 ? (
              <View className="flex-row justify-between items-center bg-emerald-50 px-2 py-1 rounded-lg border border-emerald-200 mt-0.5">
                <View className="flex-row items-center gap-1">
                  <Ionicons name="pricetag-outline" size={11} color="#059669" />
                  <Text className="text-[11px] font-bold text-emerald-800">
                    Voucher {order.voucherCode ? `(${order.voucherCode})` : "Discount"}
                  </Text>
                </View>
                <Text className="text-[11px] font-bold text-emerald-700">
                  -₱{order.discount.toFixed(2)}
                </Text>
              </View>
            ) : null}

            <View className="flex-row items-center gap-1.5 pt-1.5 mt-0.5 border-t border-gray-200/70">
              <Ionicons name="location-outline" size={12} color="#6B7280" />
              <Text className="text-[11px] text-gray-600 flex-1" numberOfLines={1}>
                {order.deliveryAddress}
                {order.barangay ? `, Brgy. ${order.barangay}` : ""}
              </Text>
            </View>
          </View>

          {/* Cancellation Notice OR Live Progress Stepper + Tracking + PIN */}
          {order.status === "cancelled" ? (
            <View className="bg-rose-50 rounded-xl p-3 border border-rose-200 mb-3">
              <View className="flex-row items-center gap-1.5 mb-1">
                <Ionicons name="alert-circle-outline" size={15} color="#be123c" />
                <Text className="text-xs font-bold text-rose-800">
                  {order.notes?.toLowerCase().includes("no-show")
                    ? "Delivery Cancelled — Customer No-Show"
                    : "Order Cancelled"}
                </Text>
              </View>
              <Text className="text-xs text-rose-700 leading-5">
                {order.notes?.toLowerCase().includes("no-show")
                  ? "The courier arrived at your delivery address but could not reach you. Repeated no-shows may restrict COD privileges."
                  : order.notes || "This order has been cancelled."}
              </Text>
            </View>
          ) : (
            <>
              {/* Stale Unaccepted Order Alert */}
              {isStalePlaced && (
                <View className="bg-amber-50 rounded-xl p-3 border border-amber-200 mb-3 flex-row items-start gap-2">
                  <Ionicons
                    name="time-outline"
                    size={15}
                    color="#B45309"
                    style={{ marginTop: 1 }}
                  />
                  <View className="flex-1">
                    <Text className="text-xs font-bold text-amber-900">
                      Still awaiting store response
                    </Text>
                    <Text className="text-[11px] text-amber-800 leading-4 mt-0.5">
                      {restaurantTitle} has not accepted this order yet. You can call the store or cancel below at no charge.
                    </Text>
                  </View>
                </View>
              )}

              {/* Live Progress Stepper (Truthful Status & Live Beacon ETA) */}
              <View className="bg-gray-50 rounded-xl p-3 border border-gray-200/80 mb-3">
                <View className="flex-row justify-between items-center gap-2 mb-2.5">
                  <View className="flex-row items-center gap-1.5 flex-1 min-w-0">
                    <View
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        isStep4 ? "bg-emerald-600" : "bg-[#EA5410]"
                      }`}
                    />
                    <Text className="text-xs font-bold text-gray-900" numberOfLines={1}>
                      {orderTheme.label}
                    </Text>
                  </View>
                  <Text
                    className={`text-[11px] font-bold shrink-0 ${
                      isStep4
                        ? "text-emerald-700"
                        : order.status === "out_for_delivery"
                        ? "text-[#2563EB]"
                        : "text-gray-600"
                    }`}
                  >
                    {liveEtaLabel}
                  </Text>
                </View>

                {/* 4-Step Visual Stepper */}
                <View className="flex-row items-center justify-between px-1">
                  <View className="items-center">
                    <View
                      className={`w-6 h-6 rounded-full items-center justify-center ${
                        isStep1 ? "bg-[#EA5410]" : "bg-gray-200"
                      }`}
                    >
                      <Ionicons
                        name="receipt-outline"
                        size={12}
                        color={isStep1 ? "white" : "#6B7280"}
                      />
                    </View>
                    <Text
                      className={`text-[9px] mt-1 font-bold ${
                        isStep1 ? "text-gray-900" : "text-gray-400"
                      }`}
                    >
                      Placed
                    </Text>
                  </View>

                  <View className={`flex-1 h-0.5 mx-1 ${isStep2 ? "bg-[#EA5410]" : "bg-gray-200"}`} />

                  <View className="items-center">
                    <View
                      className={`w-6 h-6 rounded-full items-center justify-center ${
                        isStep2 ? "bg-[#EA5410]" : "bg-gray-200"
                      }`}
                    >
                      <Ionicons
                        name="restaurant-outline"
                        size={12}
                        color={isStep2 ? "white" : "#6B7280"}
                      />
                    </View>
                    <Text
                      className={`text-[9px] mt-1 font-bold ${
                        isStep2 ? "text-gray-900" : "text-gray-400"
                      }`}
                    >
                      Preparing
                    </Text>
                  </View>

                  <View className={`flex-1 h-0.5 mx-1 ${isStep3 ? "bg-[#EA5410]" : "bg-gray-200"}`} />

                  <View className="items-center">
                    <View
                      className={`w-6 h-6 rounded-full items-center justify-center ${
                        isStep3 ? (isPickup ? "bg-[#EA5410]" : "bg-[#2563EB]") : "bg-gray-200"
                      }`}
                    >
                      <Ionicons
                        name={isPickup ? "bag-handle-outline" : "bicycle-outline"}
                        size={12}
                        color={isStep3 ? "white" : "#6B7280"}
                      />
                    </View>
                    <Text
                      className={`text-[9px] mt-1 font-bold ${
                        isStep3
                          ? isPickup
                            ? "text-[#EA5410]"
                            : "text-[#2563EB]"
                          : "text-gray-400"
                      }`}
                    >
                      {isPickup ? "Ready" : "On The Way"}
                    </Text>
                  </View>

                  <View
                    className={`flex-1 h-0.5 mx-1 ${isStep4 ? "bg-emerald-600" : "bg-gray-200"}`}
                  />

                  <View className="items-center">
                    <View
                      className={`w-6 h-6 rounded-full items-center justify-center ${
                        isStep4 ? "bg-emerald-600" : "bg-gray-200"
                      }`}
                    >
                      <Ionicons
                        name={isPickup ? "checkmark-done-outline" : "home-outline"}
                        size={12}
                        color={isStep4 ? "white" : "#6B7280"}
                      />
                    </View>
                    <Text
                      className={`text-[9px] mt-1 font-bold ${
                        isStep4 ? "text-emerald-700" : "text-gray-400"
                      }`}
                    >
                      {isPickup ? "Picked Up" : "Delivered"}
                    </Text>
                  </View>
                </View>
              </View>

              {/* Full-Screen Live Delivery Tracker Button (Delivery orders only) */}
              {!isPickup && order.status !== "cancelled" && (
                <Pressable
                  onPress={() => setTrackingOrderId(order.id)}
                  accessibilityRole="button"
                  accessibilityLabel="Open full-screen delivery tracker"
                  className="mb-3 h-9 rounded-xl bg-gray-900 px-3.5 flex-row items-center justify-between active:opacity-90"
                >
                  <View className="flex-row items-center gap-2">
                    <Ionicons name="navigate" size={14} color="#FB923C" />
                    <Text className="text-xs font-bold text-white">
                      Open Full-Screen Delivery Tracker
                    </Text>
                  </View>
                  <Ionicons name="expand-outline" size={14} color="#9CA3AF" />
                </Pressable>
              )}

              {/* Live Courier Tracking Map during Out for Delivery (Delivery orders only) */}
              {!isPickup &&
                (order.status === "out_for_delivery" || (order.status as string) === "on_the_way") && (
                <View className="mb-3 rounded-2xl overflow-hidden border border-gray-200 bg-white">
                  <View className="bg-gray-900 px-3.5 py-2 flex-row items-center justify-between">
                    <View className="flex-row items-center gap-1.5">
                      <Ionicons name="bicycle" size={14} color="#60A5FA" />
                      <Text className="text-[11px] font-bold text-white">
                        Live Courier Tracking
                      </Text>
                    </View>
                    <Text className="text-[10px] font-semibold text-gray-300">
                      {courierCoords ? "GPS Live" : "Awaiting GPS"}
                    </Text>
                  </View>

                  {(() => {
                    const markers: MapMarker[] = [
                      {
                        id: "store",
                        latitude: storeCoords.latitude,
                        longitude: storeCoords.longitude,
                        title: restaurantTitle,
                        subtitle: "Restaurant Kitchen",
                        type: "store",
                      },
                      {
                        id: "customer",
                        latitude: custCoords.latitude,
                        longitude: custCoords.longitude,
                        title: "Delivery Address",
                        subtitle: `${order.deliveryAddress}, Brgy. ${order.barangay}`,
                        type: "customer",
                      },
                    ];

                    return (
                      <>
                        <MatiInteractiveMap
                          markers={markers}
                          liveRider={courierCoords}
                          showLandmarks={true}
                          interactive={true}
                          height={200}
                        />

                        {isCourierNearby ? (
                          <View className="bg-blue-50 border-t border-blue-200 p-2.5 flex-row items-center gap-2">
                            <Ionicons name="navigate" size={15} color="#2563EB" />
                            <View className="flex-1">
                              <Text className="text-xs font-bold text-gray-900">
                                Courier is nearby (&lt;500m)
                              </Text>
                              <Text className="text-[11px] text-gray-600">
                                Prepare exact COD cash (₱{order.total.toFixed(2)})
                                {order.handshakePin ? ` and PIN ${order.handshakePin}` : ""}.
                              </Text>
                            </View>
                          </View>
                        ) : (
                          <View className="bg-white px-3 py-2 border-t border-gray-100 flex-row items-center justify-between">
                            <View className="flex-row items-center gap-1.5">
                              <View className="w-2 h-2 rounded-full bg-emerald-500" />
                              <Text className="text-[11px] font-semibold text-gray-700">
                                {courierCoords
                                  ? "Courier location updating live"
                                  : "Courier en route to destination"}
                              </Text>
                            </View>
                            {distToCustomer !== null && (
                              <Text className="text-[11px] font-bold text-[#2563EB]">
                                {distToCustomer.toFixed(1)} km away
                              </Text>
                            )}
                          </View>
                        )}
                      </>
                    );
                  })()}
                </View>
              )}

              {/* Verified Proof of Delivery Photo (if captured) */}
              {order.status === "delivered" && order.podImageUrl ? (
                <View className="bg-gray-50 border border-gray-200 p-3 rounded-xl mb-3 flex-row items-center gap-3">
                  <Image
                    source={{ uri: order.podImageUrl }}
                    className="w-14 h-14 rounded-xl bg-gray-200 shrink-0"
                    resizeMode="cover"
                  />
                  <View className="flex-1 min-w-0">
                    <View className="flex-row items-center gap-1.5 mb-0.5">
                      <Ionicons name="camera-outline" size={13} color="#059669" />
                      <Text className="text-xs font-bold text-gray-900">
                        Proof of Delivery Verified
                      </Text>
                    </View>
                    <Text className="text-[11px] text-gray-500">
                      Captured by courier upon handoff.
                    </Text>
                    {order.podTimestamp && (
                      <Text className="text-[10px] text-gray-400 mt-0.5">
                        {new Date(order.podTimestamp).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </Text>
                    )}
                  </View>
                </View>
              ) : null}

              {/* Delivered Actions (Re-order + Rate) OR Active Handshake PIN */}
              {order.status === "delivered" ? (
                <View className="mb-3 gap-2">
                  <Pressable
                    onPress={() => handleReorder(order)}
                    disabled={isReordering}
                    className="w-full py-2.5 px-3 bg-[#EA5410] rounded-xl flex-row items-center justify-center gap-1.5 active:opacity-90 cursor-pointer"
                  >
                    {isReordering ? (
                      <ActivityIndicator size="small" color="white" />
                    ) : (
                      <Ionicons name="repeat" size={14} color="white" />
                    )}
                    <Text className="text-white text-xs font-bold">
                      {isReordering ? "Placing Order..." : "Order Again"}
                    </Text>
                  </Pressable>

                  {orderReviews[order.id] ? (
                    <View className="bg-emerald-50 border border-emerald-200 p-3 rounded-xl flex-row items-center justify-between gap-2">
                      <View className="flex-row items-center gap-2 flex-1 min-w-0">
                        <Ionicons name="checkmark-circle" size={16} color="#059669" />
                        <View className="flex-1 min-w-0">
                          <Text className="text-xs font-bold text-emerald-950">
                            Rated {orderReviews[order.id].foodRating}/5 Food
                            {orderReviews[order.id].riderRating
                              ? ` · ${orderReviews[order.id].riderRating}/5 Courier`
                              : ""}
                          </Text>
                          <Text className="text-[11px] text-emerald-700">
                            Thank you for rating your order.
                          </Text>
                        </View>
                      </View>
                      {orderReviews[order.id].postedToCommunity && (
                        <View className="bg-emerald-100 border border-emerald-200 px-2 py-0.5 rounded-full shrink-0">
                          <Text className="text-[10px] font-bold text-emerald-800">Shared</Text>
                        </View>
                      )}
                    </View>
                  ) : (
                    <Pressable
                      onPress={() => {
                        setSelectedRatingOrder(order);
                        setShowRatingModal(true);
                      }}
                      className="bg-gray-50 border border-gray-200 p-3 rounded-xl flex-row items-center justify-between gap-2 active:bg-gray-100 cursor-pointer"
                    >
                      <View className="flex-row items-center gap-2 flex-1 min-w-0">
                        <Ionicons name="star" size={15} color="#EA5410" />
                        <View className="flex-1 min-w-0">
                          <Text className="text-xs font-bold text-gray-900">
                            Rate Food & Courier
                          </Text>
                          <Text className="text-[11px] text-gray-500">
                            Share your feedback to help update store ratings.
                          </Text>
                        </View>
                      </View>
                      <View className="bg-[#EA5410] px-3 py-1.5 rounded-lg shrink-0">
                        <Text className="text-xs font-bold text-white">Rate</Text>
                      </View>
                    </Pressable>
                  )}
                </View>
              ) : order.handshakePin ? (
                <View className="bg-orange-50/50 p-3 rounded-xl border border-orange-200/80 mb-3 flex-row items-center justify-between gap-2.5">
                  <View className="flex-1 min-w-0">
                    <View className="flex-row items-center gap-1.5 mb-0.5">
                      <Ionicons
                        name={isPickup ? "bag-handle-outline" : "shield-checkmark-outline"}
                        size={13}
                        color="#EA5410"
                      />
                      <Text className="text-[11px] font-bold text-[#EA5410]">
                        {isPickup ? "Counter Pickup Code" : "Delivery Handshake PIN"}
                      </Text>
                    </View>
                    <Text className="text-[11px] text-gray-600 leading-4">
                      {isPickup
                        ? "Show this 4-digit code at the store counter when collecting your order."
                        : "Share this 4-digit code with your courier upon arrival for COD handoff."}
                    </Text>
                  </View>
                  <View className="bg-gray-900 px-3 py-1.5 rounded-lg shrink-0">
                    <Text className="text-sm font-black text-white font-mono tracking-widest">
                      {order.handshakePin}
                    </Text>
                  </View>
                </View>
              ) : null}
            </>
          )}

          {/* Latest Quick Dispatch Message Banner (Live Rider <-> Customer Sync) */}
          {!isPickup && latestMessages[order.id] && (
            <View className="bg-emerald-50 border border-emerald-200 p-3 rounded-xl mb-3 flex-row items-start gap-2.5">
              <View className="w-7 h-7 rounded-full bg-emerald-100 items-center justify-center shrink-0">
                <Ionicons
                  name={
                    latestMessages[order.id].senderRole === "rider"
                      ? "bicycle-outline"
                      : "chatbubble-ellipses-outline"
                  }
                  size={14}
                  color="#059669"
                />
              </View>
              <View className="flex-1 min-w-0">
                <View className="flex-row justify-between items-center gap-2 mb-0.5">
                  <Text className="text-[11px] font-bold text-emerald-800" numberOfLines={1}>
                    {latestMessages[order.id].senderRole === "rider"
                      ? `Courier (${latestMessages[order.id].senderName})`
                      : "Your Message"}
                  </Text>
                  <Text className="text-[10px] text-emerald-600 shrink-0">
                    {latestMessages[order.id].timestamp}
                  </Text>
                </View>
                <Text className="text-xs font-semibold text-emerald-950">
                  "{latestMessages[order.id].message}"
                </Text>
              </View>
            </View>
          )}

          {/* Layer 4 Fallback: Unclaimed Delivery Escalation (Switch to Self-Pickup or Cancel) */}
          {!isPickup &&
            !order.riderId &&
            (isDeliveryUnclaimedEscalated(
              order.status,
              order.updatedAt,
              order.riderId,
              order.fulfillmentType,
              15,
              nowTick
            ) ||
              (order.isRebroadcast && order.status === "ready_for_pickup")) && (
              <View className="bg-amber-50 border border-amber-200 p-3 rounded-xl mb-3">
                <View className="flex-row items-center gap-2 mb-2">
                  <Ionicons name="alert-circle-outline" size={16} color="#B45309" />
                  <View className="flex-1">
                    <Text className="text-xs font-bold text-amber-900">
                      No Rider Accepted Yet
                    </Text>
                    <Text className="text-[11px] text-amber-800 mt-0.5">
                      Switch to Self-Pickup (delivery fee waived) or wait for the next available rider.
                    </Text>
                  </View>
                </View>
                <View className="flex-row gap-2">
                  <Pressable
                    onPress={() => handleSwitchOrderToPickup(order)}
                    disabled={switchingPickupOrderId === order.id}
                    className="flex-1 py-2 px-3 bg-[#EA5410] active:bg-[#D04508] rounded-xl items-center cursor-pointer"
                  >
                    <Text className="text-[11px] font-bold text-white">
                      {switchingPickupOrderId === order.id
                        ? "Switching..."
                        : "Switch to Self-Pickup"}
                    </Text>
                  </Pressable>
                  {order.status !== "ready_for_pickup" ? (
                    <Pressable
                      onPress={() => handleCancelOrder(order)}
                      disabled={isCancelling}
                      className="py-2 px-3 bg-white border border-amber-300 rounded-xl items-center cursor-pointer"
                    >
                      <Text className="text-[11px] font-bold text-amber-900">Cancel</Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>
            )}

          {/* Courier Re-broadcast / Re-assignment Notice (Delivery orders only) */}
          {!isPickup && order.isRebroadcast && order.status === "ready_for_pickup" && (
            <View className="bg-amber-50 border border-amber-200 p-3 rounded-xl mb-3 flex-row items-center gap-2.5">
              <Ionicons name="megaphone-outline" size={16} color="#B45309" />
              <View className="flex-1">
                <Text className="text-xs font-bold text-amber-900">
                  Courier Re-assignment in Progress
                </Text>
                <Text className="text-[11px] text-amber-800 leading-4">
                  The store re-broadcasted your order to find an available nearby courier.
                </Text>
              </View>
            </View>
          )}

          {/* Self-Pickup Store Card OR Delivery Courier Status Card */}
          {isPickup ? (
            <View className="flex-row items-center justify-between bg-gray-50 p-3 rounded-xl border border-gray-100 gap-2">
              <View className="flex-row items-center gap-2.5 flex-1 min-w-0">
                <View className="w-8 h-8 rounded-full bg-orange-50 border border-orange-200 items-center justify-center shrink-0">
                  <Ionicons name="storefront-outline" size={15} color="#EA5410" />
                </View>
                <View className="flex-1 min-w-0">
                  <Text className="text-xs font-bold text-gray-900" numberOfLines={1}>
                    {order.status === "ready_for_pickup"
                      ? "Ready for Counter Pickup"
                      : order.status === "delivered"
                      ? "Self-Pickup Completed"
                      : order.status === "cancelled"
                      ? "Pickup Order Cancelled"
                      : "Self-Pickup at Store"}
                  </Text>
                  <Text className="text-[11px] text-gray-500" numberOfLines={1}>
                    {order.storeAddress || restaurantTitle}
                  </Text>
                </View>
              </View>

              {order.status !== "cancelled" && (
                <Pressable
                  onPress={() =>
                    router.push({
                      pathname: "/(mobile)/(tabs)/map",
                      params: { storeName: restaurantTitle, storeId: order.storeId },
                    })
                  }
                  accessibilityRole="button"
                  accessibilityLabel={`Directions to ${restaurantTitle}`}
                  className="px-2.5 py-1.5 bg-blue-50 border border-blue-200 rounded-xl flex-row items-center gap-1 active:bg-blue-100 cursor-pointer shrink-0"
                >
                  <Ionicons name="navigate-outline" size={12} color="#2563EB" />
                  <Text className="text-[11px] font-bold text-[#2563EB]">Directions</Text>
                </Pressable>
              )}
            </View>
          ) : (
            <View className="flex-row items-center justify-between bg-gray-50 p-3 rounded-xl border border-gray-100 gap-2">
              <View className="flex-row items-center gap-2.5 flex-1 min-w-0">
                <View
                  className={`w-8 h-8 rounded-full items-center justify-center shrink-0 ${
                    order.riderName ? "bg-gray-900" : "bg-gray-200"
                  }`}
                >
                  <Ionicons
                    name={order.riderName ? "bicycle" : "time-outline"}
                    size={15}
                    color={order.riderName ? "white" : "#4B5563"}
                  />
                </View>
                <View className="flex-1 min-w-0">
                  <Text className="text-xs font-bold text-gray-900" numberOfLines={1}>
                    {order.riderName
                      ? `${order.riderName} (Courier)`
                      : order.status === "cancelled"
                      ? "Order Cancelled"
                      : order.isRebroadcast
                      ? "Re-broadcasting to Couriers"
                      : order.status === "ready_for_pickup"
                      ? "Waiting for Nearby Courier"
                      : "Awaiting Courier Dispatch"}
                  </Text>
                  <Text className="text-[11px] text-gray-500" numberOfLines={1}>
                    {order.riderName
                      ? order.riderPhone || "Assigned Delivery Courier"
                      : order.status === "cancelled"
                      ? "No courier assigned"
                      : order.status === "ready_for_pickup"
                      ? "Order is ready for pickup"
                      : "Assigned once kitchen prepares your order"}
                  </Text>
                </View>
              </View>

              {order.riderName && order.status !== "cancelled" ? (
                <View className="flex-row items-center gap-1.5 shrink-0">
                  <Pressable
                    onPress={() => {
                      setActiveMessageOrder(order);
                      setShowQuickMessageModal(true);
                    }}
                    className="px-2.5 py-1.5 bg-white border border-gray-200 rounded-xl flex-row items-center gap-1 active:bg-gray-100 cursor-pointer"
                  >
                    <Ionicons name="chatbubble-ellipses-outline" size={12} color="#374151" />
                    <Text className="text-[11px] font-bold text-gray-700">Message</Text>
                  </Pressable>
                  {order.riderPhone ? (
                    <Pressable
                      onPress={() => callPhoneNumber(order.riderPhone, order.riderName)}
                      accessibilityRole="button"
                      accessibilityLabel={`Call ${order.riderName}`}
                      className="w-8 h-8 bg-white border border-gray-200 rounded-full items-center justify-center active:bg-gray-100 cursor-pointer"
                    >
                      <Ionicons name="call-outline" size={14} color="#EA5410" />
                    </Pressable>
                  ) : null}
                </View>
              ) : null}
            </View>
          )}

          {/* Customer Cancellation Policy Footer (placed & 5-min accepted grace -> Cancel Order; expired/preparing -> Call Store) */}
          {cancelPolicy.mode !== "none" && (
            <View className="mt-2.5 pt-2.5 border-t border-gray-100 flex-row items-center justify-between gap-2">
              <View className="flex-1 min-w-0">
                <Text
                  className={`text-[11px] font-medium ${
                    cancelPolicy.mode === "pre_prep" ? "text-amber-700 font-semibold" : "text-gray-500"
                  }`}
                >
                  {cancelPolicy.hint}
                </Text>
              </View>
              {cancelPolicy.canDirectCancel ? (
                <Pressable
                  onPress={() => handleCancelOrder(order)}
                  disabled={isCancelling}
                  className="px-3 py-1.5 bg-white border border-gray-200 hover:bg-gray-50 rounded-xl cursor-pointer shrink-0"
                >
                  <Text className="text-xs font-bold text-gray-700">
                    {isCancelling ? "Cancelling..." : "Cancel Order"}
                  </Text>
                </Pressable>
              ) : (cancelPolicy.mode === "call_store" || cancelPolicy.mode === "grace_expired") &&
                order.storePhone ? (
                <Pressable
                  onPress={() => callPhoneNumber(order.storePhone, restaurantTitle)}
                  className="px-3 py-1.5 bg-white border border-gray-200 hover:bg-gray-50 rounded-xl flex-row items-center gap-1 cursor-pointer shrink-0"
                >
                  <Ionicons name="call-outline" size={12} color="#EA5410" />
                  <Text className="text-xs font-bold text-[#EA5410]">Call Store</Text>
                </Pressable>
              ) : null}
            </View>
          )}
        </View>
      </View>
    );
  };

  // Render Table Reservation Card (with automatic past-date & expired-pending handling)
  const renderReservationItem = ({ item: res }: { item: CustomerReservation }) => {
    const restoName = res.storeName || "Restaurant";
    const bookingRef = res.reservation_number || `#${(res.id || "").slice(0, 8).toUpperCase()}`;
    const lifecycle = evaluateReservationLifecycle(res, new Date(nowTick));

    const isConfirmed = res.status === "confirmed" && !lifecycle.isPastConfirmed;
    const isPending = res.status === "pending" && !lifecycle.isExpiredPending;
    const isExpired = lifecycle.isExpiredPending || lifecycle.isAutoExpiredCancelled;
    const isPastConfirmed = lifecycle.isPastConfirmed;
    const isDeclined = res.status === "declined";
    const isCancelledManual = res.status === "cancelled" && !lifecycle.isAutoExpiredCancelled;
    const isCancelling = cancellingReservationId === res.id;
    const resCancelPolicy = getReservationCancelPolicy(res, nowTick);

    const baseTheme = getReservationStatusTheme(res.status);
    const badgeLabel = isExpired
      ? "Expired"
      : isPastConfirmed
      ? "Past Booking"
      : baseTheme.label;
    const badgeBg = isExpired || isPastConfirmed ? "bg-gray-100" : baseTheme.badgeBg;
    const badgeBorder = isExpired || isPastConfirmed ? "border-gray-200" : baseTheme.borderColor;
    const badgeText = isExpired || isPastConfirmed ? "text-gray-600" : baseTheme.badgeText;

    return (
      <View className="w-full max-w-3xl self-center px-3.5 sm:px-4">
        <View
          className={`bg-white rounded-2xl p-3.5 border mb-3 ${
            isConfirmed
              ? "border-emerald-200"
              : isPending
              ? "border-amber-200"
              : isDeclined
              ? "border-rose-200"
              : "border-gray-200"
          }`}
        >
          <View className="flex-row justify-between items-start mb-2.5 gap-2">
            <View className="flex-1 min-w-0">
              <Text className="text-sm font-black text-gray-900" numberOfLines={1}>
                {restoName}
              </Text>
              <Text className="text-[11px] text-gray-400 font-medium">Booking {bookingRef}</Text>
            </View>
            <View className={`px-2.5 py-0.5 rounded-full shrink-0 border ${badgeBg} ${badgeBorder}`}>
              <Text className={`text-[10px] font-bold uppercase ${badgeText}`}>{badgeLabel}</Text>
            </View>
          </View>

          <View className="bg-gray-50 p-2.5 rounded-xl mb-2.5 border border-gray-100 flex-row flex-wrap justify-between gap-2">
            <View className="flex-row items-center gap-1.5">
              <Ionicons name="calendar-outline" size={14} color="#EA5410" />
              <Text className="text-xs font-bold text-gray-800">{lifecycle.displayDate}</Text>
            </View>
            <View className="flex-row items-center gap-1.5">
              <Ionicons name="time-outline" size={14} color="#EA5410" />
              <Text className="text-xs font-bold text-gray-800">{lifecycle.displayTime}</Text>
            </View>
            <View className="flex-row items-center gap-1.5">
              <Ionicons name="people-outline" size={14} color="#EA5410" />
              <Text className="text-xs font-bold text-gray-800">
                {res.party_size} {res.party_size === 1 ? "Guest" : "Guests"}
              </Text>
            </View>
          </View>

          {res.special_notes ? (
            <View className="bg-gray-50 p-2.5 rounded-xl mb-2.5 border border-gray-100">
              <Text className="text-xs text-gray-600 italic">"{res.special_notes}"</Text>
            </View>
          ) : null}

          {isPending ? (
            <View className="pt-2.5 border-t border-gray-100 flex-row flex-wrap items-center justify-between gap-2">
              <Text className="text-xs text-gray-500 font-medium flex-1 min-w-[140px]">
                Pending restaurant confirmation
              </Text>
              <View className="flex-row items-center gap-1.5">
                {res.storePhone ? (
                  <Pressable
                    onPress={() => callPhoneNumber(res.storePhone, restoName)}
                    accessibilityRole="button"
                    accessibilityLabel={`Call ${restoName}`}
                    className="py-1.5 px-3 bg-white border border-gray-200 rounded-xl flex-row items-center gap-1 active:bg-gray-50 cursor-pointer"
                  >
                    <Ionicons name="call-outline" size={12} color="#EA5410" />
                    <Text className="text-xs font-bold text-[#EA5410]">Call</Text>
                  </Pressable>
                ) : null}
                <Pressable
                  onPress={() => handleCancelReservation(res, restoName)}
                  disabled={isCancelling}
                  className="py-1.5 px-3 bg-gray-100 hover:bg-gray-200 rounded-xl cursor-pointer"
                >
                  <Text className="text-xs font-bold text-gray-700">
                    {isCancelling ? "Cancelling..." : "Cancel"}
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : isConfirmed ? (
            <View className="pt-2.5 border-t border-gray-100 gap-2">
              <View className="flex-row flex-wrap items-center justify-between gap-2">
                <View className="flex-row items-center gap-1.5 flex-1 min-w-[140px]">
                  <Ionicons name="checkmark-circle" size={15} color="#059669" />
                  <Text className="text-xs font-bold text-emerald-800">
                    Approved · Held 15 mins past slot
                  </Text>
                </View>
                <View className="flex-row items-center gap-1.5 flex-wrap">
                  {res.storePhone ? (
                    <Pressable
                      onPress={() => callPhoneNumber(res.storePhone, restoName)}
                      accessibilityRole="button"
                      accessibilityLabel={`Call ${restoName}`}
                      className="py-1.5 px-3 bg-white border border-gray-200 rounded-xl flex-row items-center gap-1 active:bg-gray-50 cursor-pointer"
                    >
                      <Ionicons name="call-outline" size={12} color="#EA5410" />
                      <Text className="text-xs font-bold text-[#EA5410]">Call</Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    onPress={() => {
                      router.push({
                        pathname: "/(mobile)/(tabs)/map",
                        params: { storeName: restoName, storeId: res.store_id },
                      });
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`View directions to ${restoName}`}
                    className="py-1.5 px-3 bg-blue-50 border border-blue-200 rounded-xl flex-row items-center gap-1 active:bg-blue-100 cursor-pointer"
                  >
                    <Ionicons name="navigate-outline" size={12} color="#2563EB" />
                    <Text className="text-xs font-bold text-[#2563EB]">Directions</Text>
                  </Pressable>
                  {resCancelPolicy.canDirectCancel ? (
                    <Pressable
                      onPress={() => handleCancelReservation(res, restoName)}
                      disabled={isCancelling}
                      className="py-1.5 px-3 bg-gray-100 hover:bg-gray-200 rounded-xl cursor-pointer"
                    >
                      <Text className="text-xs font-bold text-gray-700">
                        {isCancelling ? "Cancelling..." : "Cancel"}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>
              {resCancelPolicy.mode === "approved_grace" && resCancelPolicy.remainingMs !== null ? (
                <View className="bg-amber-50 border border-amber-200 rounded-xl px-2.5 py-1.5 flex-row items-center gap-1.5">
                  <Ionicons name="time-outline" size={13} color="#B45309" />
                  <Text className="text-[11px] font-semibold text-amber-800 flex-1">
                    {formatRemainingGraceLabel(resCancelPolicy.remainingMs)} left to cancel online (5-min grace window)
                  </Text>
                </View>
              ) : resCancelPolicy.mode === "grace_expired" ? (
                <Text className="text-[11px] text-gray-500 font-medium">
                  {resCancelPolicy.hint}
                </Text>
              ) : null}
            </View>
          ) : isExpired ? (
            <View className="pt-2.5 border-t border-gray-100 gap-2">
              <View className="bg-gray-50 border border-gray-200 rounded-xl p-2.5 flex-row items-start gap-2">
                <Ionicons
                  name="time-outline"
                  size={15}
                  color="#6B7280"
                  style={{ marginTop: 1 }}
                />
                <Text className="text-xs text-gray-600 leading-5 flex-1">
                  This request expired automatically because the scheduled reservation time passed without store confirmation.
                </Text>
              </View>
              <View className="flex-row items-center justify-end gap-2">
                <Pressable
                  onPress={() =>
                    router.push({
                      pathname: "/(mobile)/store/[id]",
                      params: { id: res.store_id, name: restoName },
                    })
                  }
                  className="py-1.5 px-3 bg-[#EA5410] rounded-xl cursor-pointer active:opacity-90"
                >
                  <Text className="text-xs font-bold text-white">Book New Time</Text>
                </Pressable>
              </View>
            </View>
          ) : isPastConfirmed ? (
            <View className="pt-2.5 border-t border-gray-100 flex-row items-center justify-between gap-2">
              <View className="flex-row items-center gap-1.5 flex-1">
                <Ionicons name="calendar-outline" size={14} color="#6B7280" />
                <Text className="text-xs font-medium text-gray-600">
                  Scheduled dining time has already passed.
                </Text>
              </View>
              <Pressable
                onPress={() =>
                  router.push({
                    pathname: "/(mobile)/store/[id]",
                    params: { id: res.store_id, name: restoName },
                  })
                }
                className="py-1.5 px-3 bg-gray-100 hover:bg-gray-200 rounded-xl cursor-pointer shrink-0"
              >
                <Text className="text-xs font-bold text-gray-700">Book Again</Text>
              </Pressable>
            </View>
          ) : res.status === "completed" ? (
            <View className="pt-2.5 border-t border-gray-100 flex-row items-center gap-1.5">
              <Ionicons name="checkmark-done-outline" size={15} color="#0284c7" />
              <Text className="text-xs font-semibold text-sky-800">
                Dining completed. Thank you for visiting.
              </Text>
            </View>
          ) : res.status === "no_show" ? (
            <View className="pt-2.5 border-t border-gray-100 flex-row items-center gap-1.5">
              <Ionicons name="alert-circle-outline" size={15} color="#e11d48" />
              <Text className="text-xs font-semibold text-rose-800">
                Table released (No-Show) · 15-minute hold period elapsed
              </Text>
            </View>
          ) : isDeclined ? (
            <View className="pt-2.5 border-t border-gray-100 gap-2">
              <View className="bg-rose-50 border border-rose-200 rounded-xl p-2.5">
                <View className="flex-row items-center gap-1.5 mb-0.5">
                  <Ionicons name="close-circle-outline" size={14} color="#e11d48" />
                  <Text className="text-xs font-bold text-rose-800">Booking Unavailable</Text>
                </View>
                <Text className="text-xs text-rose-700 leading-5">
                  {res.store_notes?.trim()
                    ? `Message from store: "${res.store_notes.trim()}"`
                    : "The restaurant could not accommodate this date, time, or party size."}
                </Text>
              </View>
              <View className="flex-row items-center justify-end gap-2">
                {res.storePhone ? (
                  <Pressable
                    onPress={() => callPhoneNumber(res.storePhone, restoName)}
                    accessibilityRole="button"
                    accessibilityLabel={`Call ${restoName}`}
                    className="py-1.5 px-3 bg-white border border-gray-200 rounded-xl flex-row items-center gap-1 active:bg-gray-50 cursor-pointer"
                  >
                    <Ionicons name="call-outline" size={12} color="#EA5410" />
                    <Text className="text-xs font-bold text-[#EA5410]">Call Store</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          ) : isCancelledManual ? (
            <View className="pt-2.5 border-t border-gray-100 flex-row items-center justify-between gap-2">
              <Text className="text-xs text-gray-500 font-medium">Booking cancelled</Text>
              <Pressable
                onPress={() =>
                  router.push({
                    pathname: "/(mobile)/store/[id]",
                    params: { id: res.store_id, name: restoName },
                  })
                }
                className="py-1.5 px-3 bg-gray-100 hover:bg-gray-200 rounded-xl cursor-pointer"
              >
                <Text className="text-xs font-bold text-gray-700">Book Again</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-[#F8FAFC]">
      {/* Unified Clean Top App Bar matching Home, Feed & Explore */}
      <View className="px-4 py-2.5 bg-white border-b border-gray-100">
        <View className="w-full max-w-3xl self-center">
          <View className="flex-row justify-between items-center mb-2.5 gap-3">
            <View className="flex-row items-center gap-2.5 flex-1 min-w-0">
              {params.from === "profile" && (
                <Pressable
                  onPress={() => router.push("/(mobile)/(tabs)/profile")}
                  accessibilityRole="button"
                  accessibilityLabel="Back to Profile"
                  className="w-8 h-8 rounded-full bg-gray-100 items-center justify-center active:bg-gray-200 cursor-pointer"
                >
                  <Ionicons name="arrow-back" size={16} color="#1F2937" />
                </Pressable>
              )}
              <View className="w-9 h-9 rounded-xl bg-white border border-gray-200 p-0.5 items-center justify-center overflow-hidden shrink-0">
                <Image
                  source={mffLogo}
                  style={{ width: 28, height: 28, borderRadius: 6 }}
                  resizeMode="contain"
                  accessibilityLabel="Mati FoodFinder logo"
                />
              </View>
              <View className="flex-1 min-w-0">
                <Text
                  className="text-sm font-black text-gray-900 tracking-tight"
                  numberOfLines={1}
                >
                  Mati FoodFinder
                </Text>
                <Text className="text-[11px] font-semibold text-[#EA5410] mt-0.5" numberOfLines={1}>Track your orders and bookings.</Text>
              </View>
            </View>

            <Pressable
              accessibilityRole="button"
              onPress={() => router.push("/(mobile)/(tabs)/discover")}
              className="bg-[#EA5410] px-3.5 py-2 rounded-full flex-row items-center gap-1.5 shrink-0 active:opacity-90 cursor-pointer"
            >
              <Ionicons name="add-circle-outline" size={14} color="white" />
              <Text className="text-xs font-bold text-white">New Order</Text>
            </Pressable>
          </View>

          {/* Clean View Switcher Segmented Control */}
          <View className="flex-row bg-gray-100 p-1 rounded-xl gap-1 border border-gray-200/80">
            <Pressable
              onPress={() => setActiveTab("deliveries")}
              className={`flex-1 py-2 rounded-lg items-center flex-row justify-center gap-1.5 cursor-pointer ${
                activeTab === "deliveries"
                  ? "bg-white border border-gray-200/80"
                  : "bg-transparent"
              }`}
            >
              <Ionicons
                name="receipt-outline"
                size={14}
                color={activeTab === "deliveries" ? "#EA5410" : "#6B7280"}
              />
              <Text
                className={`text-xs font-bold ${
                  activeTab === "deliveries" ? "text-gray-900" : "text-gray-500"
                }`}
              >
                Orders
              </Text>
              <View
                className={`px-1.5 py-0.5 rounded-full ${
                  activeTab === "deliveries" ? "bg-orange-50" : "bg-gray-200"
                }`}
              >
                <Text
                  className={`text-[10px] font-bold ${
                    activeTab === "deliveries" ? "text-[#EA5410]" : "text-gray-600"
                  }`}
                >
                  {activeOrderCount}
                </Text>
              </View>
            </Pressable>

            <Pressable
              onPress={() => setActiveTab("reservations")}
              className={`flex-1 py-2 rounded-lg items-center flex-row justify-center gap-1.5 cursor-pointer ${
                activeTab === "reservations"
                  ? "bg-white border border-gray-200/80"
                  : "bg-transparent"
              }`}
            >
              <Ionicons
                name="calendar-outline"
                size={13}
                color={activeTab === "reservations" ? "#EA5410" : "#6B7280"}
              />
              <Text
                className={`text-xs font-bold ${
                  activeTab === "reservations" ? "text-gray-900" : "text-gray-500"
                }`}
              >
                Table Bookings
              </Text>
              <View
                className={`px-1.5 py-0.5 rounded-full ${
                  activeTab === "reservations" ? "bg-orange-50" : "bg-gray-200"
                }`}
              >
                <Text
                  className={`text-[10px] font-bold ${
                    activeTab === "reservations" ? "text-[#EA5410]" : "text-gray-600"
                  }`}
                >
                  {activeReservationCount}
                </Text>
              </View>
            </Pressable>
          </View>

          {/* Table Bookings Status Filter Pills */}
          {activeTab === "reservations" && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              className="mt-2.5"
              contentContainerStyle={{ gap: 6, paddingRight: 8 }}
            >
              {(
                [
                  { key: "all", label: "All", count: reservationFilterCounts.all },
                  { key: "pending", label: "Pending", count: reservationFilterCounts.pending },
                  { key: "approved", label: "Approved", count: reservationFilterCounts.approved },
                  { key: "declined", label: "Declined", count: reservationFilterCounts.declined },
                  { key: "expired", label: "Expired", count: reservationFilterCounts.expired },
                  { key: "cancelled", label: "Cancelled", count: reservationFilterCounts.cancelled },
                ] as Array<{ key: ReservationFilterKey; label: string; count: number }>
              ).map((chip) => {
                const isSelected = bookingFilter === chip.key;
                return (
                  <Pressable
                    key={chip.key}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected }}
                    onPress={() => setBookingFilter(chip.key)}
                    className={`px-3 py-1.5 rounded-full border flex-row items-center gap-1.5 cursor-pointer ${
                      isSelected
                        ? "bg-[#EA5410] border-[#EA5410]"
                        : "bg-white border-gray-200 active:bg-gray-50"
                    }`}
                  >
                    <Text
                      className={`text-xs font-bold ${
                        isSelected ? "text-white" : "text-gray-700"
                      }`}
                    >
                      {chip.label}
                    </Text>
                    <Text
                      className={`text-[10px] font-bold ${
                        isSelected ? "text-orange-100" : "text-gray-400"
                      }`}
                    >
                      {chip.count}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}
        </View>
      </View>

      {/* Live Lists Split Cleanly Into Active vs Past Sections */}
      {isLoadingInitial ? (
        <View className="flex-1 items-center justify-center py-16">
          <ActivityIndicator size="small" color="#EA5410" />
          <Text className="text-xs text-gray-500 mt-2.5">Loading your live orders and bookings...</Text>
        </View>
      ) : activeTab === "deliveries" ? (
        <SectionList
          sections={orderSections}
          keyExtractor={(item) => item.id}
          renderItem={renderOrderItem}
          renderSectionHeader={({ section: { title } }) => (
            <View className="w-full max-w-3xl self-center px-4 pt-4 pb-2 bg-[#F8FAFC]">
              <Text className="text-xs font-black text-gray-500 uppercase tracking-wider">
                {title}
              </Text>
            </View>
          )}
          ListEmptyComponent={
            <View className="w-full max-w-3xl self-center px-4">
              <View className="bg-white p-7 rounded-2xl border border-gray-200 items-center justify-center my-6">
                <Ionicons name="fast-food-outline" size={30} color="#9CA3AF" />
                <Text className="text-sm font-bold text-gray-900 mt-2">
                  No orders yet
                </Text>
                <Text className="text-xs text-gray-500 text-center mt-1 mb-4 max-w-xs leading-5">
                  Browse local restaurants and place an order with Cash on Delivery.
                </Text>
                <Pressable
                  onPress={() => router.push("/(mobile)/(tabs)/discover")}
                  className="bg-[#EA5410] px-5 py-2.5 rounded-xl active:opacity-90 cursor-pointer"
                >
                  <Text className="text-white font-bold text-xs">Browse Restaurants</Text>
                </Pressable>
              </View>
            </View>
          }
          stickySectionHeadersEnabled={false}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={handleRefresh}
              colors={["#EA5410"]}
              tintColor="#EA5410"
            />
          }
          contentContainerStyle={{ paddingBottom: 20 }}
          showsVerticalScrollIndicator={false}
        />
      ) : (
        <SectionList
          sections={reservationSections}
          keyExtractor={(item) => item.id}
          renderItem={renderReservationItem}
          renderSectionHeader={({ section: { title } }) => (
            <View className="w-full max-w-3xl self-center px-4 pt-4 pb-2 bg-[#F8FAFC]">
              <Text className="text-xs font-black text-gray-500 uppercase tracking-wider">
                {title}
              </Text>
            </View>
          )}
          ListEmptyComponent={
            <View className="w-full max-w-3xl self-center px-4">
              <View className="bg-white p-7 rounded-2xl border border-gray-200 items-center justify-center my-6">
                <Ionicons name="calendar-outline" size={30} color="#9CA3AF" />
                <Text className="text-sm font-bold text-gray-900 mt-2">
                  {bookingFilter === "all"
                    ? "No table bookings yet"
                    : `No ${bookingFilter} bookings`}
                </Text>
                <Text className="text-xs text-gray-500 text-center mt-1 mb-4 max-w-xs leading-5">
                  {bookingFilter === "all"
                    ? "Reserve dining tables directly at Mati restaurants and track store confirmation here."
                    : `You don't have any table bookings matching the ${bookingFilter} filter right now.`}
                </Text>
                {bookingFilter !== "all" ? (
                  <Pressable
                    onPress={() => setBookingFilter("all")}
                    className="bg-[#EA5410] px-5 py-2.5 rounded-xl active:opacity-90 cursor-pointer"
                  >
                    <Text className="text-white font-bold text-xs">Show All Bookings</Text>
                  </Pressable>
                ) : (
                  <Pressable
                    onPress={() => router.push("/(mobile)/(tabs)/discover")}
                    className="bg-[#EA5410] px-5 py-2.5 rounded-xl active:opacity-90 cursor-pointer"
                  >
                    <Text className="text-white font-bold text-xs">Reserve a Table</Text>
                  </Pressable>
                )}
              </View>
            </View>
          }
          stickySectionHeadersEnabled={false}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={handleRefresh}
              colors={["#EA5410"]}
              tintColor="#EA5410"
            />
          }
          contentContainerStyle={{ paddingBottom: 20 }}
          showsVerticalScrollIndicator={false}
        />
      )}

      {activeMessageOrder && (
        <QuickDispatchModal
          visible={showQuickMessageModal}
          onClose={() => {
            setShowQuickMessageModal(false);
            setActiveMessageOrder(null);
          }}
          role="customer"
          orderId={activeMessageOrder.id}
          orderNumber={activeMessageOrder.orderNumber}
          recipientId={activeMessageOrder.riderId}
          recipientName={activeMessageOrder.riderName || "Courier"}
          recipientPhone={activeMessageOrder.riderPhone}
          currentUserId={user?.id || ""}
          currentUserName={user?.name || "Customer"}
          onMessageSent={(msg) => {
            setLatestMessages((prev) => ({ ...prev, [activeMessageOrder.id]: msg }));
          }}
        />
      )}

      {selectedRatingOrder && (
        <PostDeliveryRatingModal
          visible={showRatingModal}
          onClose={() => {
            setShowRatingModal(false);
            setSelectedRatingOrder(null);
          }}
          orderId={selectedRatingOrder.id}
          orderNumber={selectedRatingOrder.orderNumber}
          storeId={selectedRatingOrder.storeId}
          storeName={selectedRatingOrder.storeName}
          riderId={selectedRatingOrder.riderId}
          riderName={selectedRatingOrder.riderName}
          orderItems={selectedRatingOrder.items}
          onReviewSubmitted={(review) => {
            setOrderReviews((prev) => ({ ...prev, [selectedRatingOrder.id]: review }));
          }}
        />
      )}

      <DeliveryTrackerModal
        visible={Boolean(trackingOrder)}
        order={trackingOrder}
        role="customer"
        onClose={() => setTrackingOrderId(null)}
      />
    </SafeAreaView>
  );
}
