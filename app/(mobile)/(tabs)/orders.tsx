import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  SectionList,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { FontAwesome6, Ionicons } from "@expo/vector-icons";
import { useAuth } from "../../../context/AuthContext";
import { useCart } from "../../../context/CartContext";
import { usePrompt } from "../../../context/PromptContext";
import { Redirect, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useScrollToTopOnFocus } from "../../../hooks/useScrollToTopOnFocus";
import {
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
import { PostDeliveryRatingModal } from "../../../components/orders/PostDeliveryRatingModal";
import { ActionSuccessModal } from "../../../components/ui/ActionSuccessModal";
import {
  DeliveryTrackerModal,
  getDeliveryTrackerStatusLabel,
} from "../../../components/orders/DeliveryTrackerModal";
import {
  fetchCustomerMenuItemRatings,
  fetchOrderReviewsBatch,
  OrderReview,
} from "../../../services/reviews";
import { fetchLiveMenuItems, fetchLiveStores, type LiveStoreProfile } from "../../../services/catalog";
import { buildOrderAgainRecommendations } from "../../../lib/order-again";
import { OrderAgainModal } from "../../../components/orders/OrderAgainModal";
import { FloatingCartBar } from "../../../components/cart/FloatingCartBar";
import { DishRatingModal } from "../../../components/reviews/DishRatingModal";
import {
  createCustomerNoShowDispute,
  createSupportCase,
  fetchMySupportCases,
  refreshSupportCaseWarnings,
  type SupportCase,
} from "../../../services/support-cases";
import { ContactSupportSheet } from "../../../components/support/ContactSupportSheet";
import {
  CUSTOMER_NO_SHOW_DISPUTE_REASONS,
  type CustomerNoShowDisputeReason,
} from "../../../lib/support-case-policy";
import type { FoodItem } from "../../../types/restaurant";
import { getReservationStatusTheme } from "../../../lib/status-tokens";
import {
  evaluateReservationLifecycle,
  formatRemainingGraceLabel,
  getCustomerCancelPolicy,
  getReservationCancelPolicy,
  getReservationFilterCounts,
  isOrderActiveStatus,
  isStoreDeclinedOrder,
  matchesReservationFilter,
  ReservationFilterKey,
} from "../../../lib/orders-lifecycle";
import {
  MAX_CANCELLATIONS_PER_HOUR,
  evaluateCancellationRateLimit,
  loadActorCancellationTimestamps,
  recordActorCancellationTimestamp,
} from "../../../lib/merchant-ops";

const mffLogo = require("../../../assets/logo.jpg");

const isUuid = (val?: string | null): val is string =>
  typeof val === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);

// User messages use ASD STE100 style: short sentences, simple words.
// A connection loss must never show the raw system error to the user.
const NO_CONNECTION_TITLE = "No connection";
const NO_CONNECTION_MESSAGE = "Please try again when the signal returns.";

const isConnectionError = (err: unknown): boolean => {
  if (err instanceof Error && err.name === "AbortError") return true;
  const raw = err instanceof Error ? err.message : String(err ?? "");
  return /fetch failed|failed to fetch|network request failed|load failed|unknownhostexception|unable to resolve host|no address associated with hostname/i.test(
    raw
  );
};

type CustomerOrderFilter = "all" | "active" | "completed" | "declined" | "cancelled";

const NO_SHOW_DISPUTE_REASON_LABELS: Record<CustomerNoShowDisputeReason, string> = {
  i_was_present: "I was present",
  wrong_address: "Wrong address was used",
  contacted_rider: "I contacted the rider",
  other: "Other",
};

type SupportReportType = "rider_conduct" | "store_conduct" | "delivery_issue";

const SUPPORT_REPORT_REASON_OPTIONS: Record<SupportReportType, readonly string[]> = {
  rider_conduct: [
    "Rider did not arrive",
    "Rider was rude",
    "Wrong drop-off point",
    "Food was damaged or spilled",
    "Rider asked for more money",
    "Other rider problem",
  ],
  store_conduct: [
    "Wrong or missing items",
    "Store refused the order",
    "Order was very late",
    "Store was closed but took the order",
    "Other store problem",
  ],
  delivery_issue: [
    "Delivery was late",
    "Food condition was bad on arrival",
    "Wrong address was used",
    "Other delivery problem",
  ],
};

const promptedCompletedOrdersGlobal = new Set<string>();

export default function MobileOrdersScreen() {
  const isScreenFocusedRef = useRef(true);
  useFocusEffect(
    useCallback(() => {
      isScreenFocusedRef.current = true;
      return () => {
        isScreenFocusedRef.current = false;
      };
    }, [])
  );
  const { isLoggedIn, user } = useAuth();
  const { items: cartItems, storeName: cartStoreName, addItem, clearCart, setIsCartOpen } = useCart();
  const { showError, showSuccess, showPrompt } = usePrompt();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  // Same bottom-inset floor as DishDetailsSheet, so system nav buttons never
  // overlap support sheet actions on devices reporting a 0 bottom inset.
  const bottomInset = insets.bottom > 0 ? insets.bottom : Platform.OS === "android" ? 24 : 12;
  const supportScrollRef = useRef<ScrollView>(null);
  const params = useLocalSearchParams<{
    tab?: string;
    from?: string;
    ts?: string;
    trackOrderId?: string;
    orderPlaced?: string;
    orderNumber?: string;
  }>();

  const [activeTab, setActiveTab] = useState<"deliveries" | "reservations">(
    params.tab === "reservations" ? "reservations" : "deliveries"
  );
  const [orderFilter, setOrderFilter] = useState<CustomerOrderFilter>("all");
  const [bookingFilter, setBookingFilter] = useState<ReservationFilterKey>("all");
  const [liveOrders, setLiveOrders] = useState<LiveOrder[]>([]);
  const [liveStores, setLiveStores] = useState<LiveStoreProfile[]>([]);
  const [liveMenuItems, setLiveMenuItems] = useState<FoodItem[]>([]);
  const [hasJustCompletedOrder, setHasJustCompletedOrder] = useState(false);
  const [isOrderAgainDismissed, setIsOrderAgainDismissed] = useState(false);
  const [dismissedRepeatIds, setDismissedRepeatIds] = useState<Set<string>>(() => new Set());
  const [dismissedExploreIds, setDismissedExploreIds] = useState<Set<string>>(() => new Set());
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
  const [expandedReservationId, setExpandedReservationId] = useState<string | null>(null);
  const mainListRef = useScrollToTopOnFocus<SectionList<any>>();
  const [reorderingOrderId, setReorderingOrderId] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());

  const [activeMessageOrder, setActiveMessageOrder] = useState<LiveOrder | null>(null);
  const [showQuickMessageModal, setShowQuickMessageModal] = useState(false);
  const [latestMessages, setLatestMessages] = useState<Record<string, QuickDispatchMessage>>({});
  const [selectedRatingOrder, setSelectedRatingOrder] = useState<LiveOrder | null>(null);
  const [showRatingModal, setShowRatingModal] = useState(false);
  const [showOrderAgainModal, setShowOrderAgainModal] = useState(false);
  // Dine-in orders rate each dish (per-item) instead of store/rider.
  const [dishRatingQueue, setDishRatingQueue] = useState<FoodItem[]>([]);
  const [dishRatingStoreId, setDishRatingStoreId] = useState<string>("");
  const triggerOrderAgainPopup = useCallback(() => {
    setTimeout(() => {
      setShowOrderAgainModal(true);
    }, 180);
  }, []);
  const advanceDishRatingQueue = useCallback(() => {
    setDishRatingQueue((prev) => {
      const next = prev.slice(1);
      if (prev.length > 0 && next.length === 0) {
        triggerOrderAgainPopup();
      }
      return next;
    });
  }, [triggerOrderAgainPopup]);
  const [orderReviews, setOrderReviews] = useState<Record<string, OrderReview>>({});
  // Support cases (no-show disputes + driver/store reports), latest per order
  const [supportCasesByOrder, setSupportCasesByOrder] = useState<Record<string, SupportCase>>({});
  const [supportCasesByReservation, setSupportCasesByReservation] = useState<Record<string, SupportCase>>({});
  const [disputeReservationTarget, setDisputeReservationTarget] = useState<{
    id: string;
    number: string | null;
  } | null>(null);
  const [supportSheet, setSupportSheet] = useState<
    | { kind: "dispute"; order: LiveOrder }
    | { kind: "report"; order: LiveOrder }
    | null
  >(null);
  const [supportReportType, setSupportReportType] = useState<SupportReportType>("rider_conduct");
  const [supportReason, setSupportReason] = useState<string>("");
  const [supportDetails, setSupportDetails] = useState<string>("");
  const [submittingSupport, setSubmittingSupport] = useState(false);
  const autoPromptedOrdersRef = useRef<Set<string>>(new Set());
  const previousOrderStatusRef = useRef<Map<string, LiveOrder["status"]>>(new Map());
  const hasSeededOrderStatusesRef = useRef(false);
  const lastOrderPlacedTsRef = useRef<string | null>(null);
  const [orderPlacedPrompt, setOrderPlacedPrompt] = useState<{
    visible: boolean;
    orderNumber?: string;
  }>({ visible: false });

  useEffect(() => {
    if (params.tab === "reservations") {
      setActiveTab("reservations");
    } else if (params.tab === "deliveries") {
      setActiveTab("deliveries");
    }
    if (params.trackOrderId) {
      setActiveTab("deliveries");
      setTrackingOrderId(params.trackOrderId);
      void loadLiveOrders();
    }
    if (params.orderPlaced === "1") {
      const eventKey = params.ts || params.trackOrderId || "placed";
      if (lastOrderPlacedTsRef.current !== eventKey) {
        lastOrderPlacedTsRef.current = eventKey;
        setOrderPlacedPrompt({
          visible: true,
          orderNumber: params.orderNumber,
        });
      }
    }
  }, [params.tab, params.trackOrderId, params.ts, params.orderPlaced, params.orderNumber]);

  // Tick every 1 second when any accepted order or approved booking is inside its 5-minute cancel grace window;
  // otherwise refresh every minute for expiration and stale-order timers.
  useEffect(() => {
    if (!isLoggedIn) return;
    fetchLiveStores()
      .then((stores) => setLiveStores(stores))
      .catch(() => {});
    fetchLiveMenuItems()
      .then((items) => setLiveMenuItems(items))
      .catch(() => {});
  }, [isLoggedIn]);

  const orderAgainRecs = useMemo(() => {
    const hasCompletedOrder = liveOrders.some((o) => o.status === "delivered");
    if (!hasCompletedOrder) return { repeat: null, explore: null, exploreDishes: [] };
    const consent = Boolean(
      (user as { personalization_consent?: boolean } | null)?.personalization_consent ?? true
    );
    return buildOrderAgainRecommendations({
      orders: liveOrders,
      reviewsByOrderId: orderReviews,
      stores: liveStores,
      menuItems: liveMenuItems,
      personalizationConsent: consent,
      dismissedOrderIds: dismissedRepeatIds,
      dismissedExploreStoreIds: dismissedExploreIds,
    });
  }, [liveOrders, orderReviews, liveStores, liveMenuItems, user, dismissedRepeatIds, dismissedExploreIds]);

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
      // No local banner scheduling here: the single OS banner path is the
      // remote push dispatched by the actor-side lifecycle notifier (with a
      // per-order/status collapse ID). Scheduling locally in this detector
      // duplicated every system notification.
      setLiveOrders(data);

      // Support case status per order (disputes/reports stay visible here)
      void refreshSupportCaseWarnings("customer");
      fetchMySupportCases("customer")
        .then((cases) => {
          const byOrder: Record<string, SupportCase> = {};
          const byReservation: Record<string, SupportCase> = {};
          for (const supportCase of cases) {
            if (supportCase.orderId && !byOrder[supportCase.orderId]) {
              byOrder[supportCase.orderId] = supportCase;
            }
            if (supportCase.reservationId && !byReservation[supportCase.reservationId]) {
              byReservation[supportCase.reservationId] = supportCase;
            }
          }
          setSupportCasesByOrder(byOrder);
          setSupportCasesByReservation(byReservation);
        })
        .catch(() => {});

      // Detect only orders that newly transitioned into "delivered" during this active session
      const newlyDeliveredIds = new Set<string>();
      if (hasSeededOrderStatusesRef.current) {
        for (const order of data) {
          const prevStatus = previousOrderStatusRef.current.get(order.id);
          if (prevStatus && prevStatus !== "delivered" && order.status === "delivered") {
            newlyDeliveredIds.add(order.id);
          }
          if (!prevStatus && order.status === "placed") {
            setHasJustCompletedOrder(false);
          }
        }
      }
      const nextStatusMap = new Map<string, LiveOrder["status"]>();
      for (const order of data) {
        nextStatusMap.set(order.id, order.status);
      }
      previousOrderStatusRef.current = nextStatusMap;
      hasSeededOrderStatusesRef.current = true;

      // Fetch reviews for delivered orders in a single batched query (zero N+1)
      const deliveredOrders = data.filter((o) => o.status === "delivered");
      if (deliveredOrders.length > 0) {
        fetchOrderReviewsBatch(deliveredOrders.map((d) => d.id))
          .then(async (batchedReviews) => {
            if (Object.keys(batchedReviews).length > 0) {
              setOrderReviews((prev) => ({ ...prev, ...batchedReviews }));
            }
            const newlyDelivered = deliveredOrders.filter((d) => newlyDeliveredIds.has(d.id));
            if (newlyDelivered.length === 0) return;
            setHasJustCompletedOrder(true);
            setIsOrderAgainDismissed(false);

            // Dine-in orders prompt per-dish ratings (skipping dishes the
            // customer already rated) instead of the store/rider modal.
            const myDishRatings = await fetchCustomerMenuItemRatings().catch(() => []);
            const ratedMenuItemIds = new Set(myDishRatings.map((r) => r.menuItemId));
            for (const d of newlyDelivered) {
              if (
                !isScreenFocusedRef.current ||
                batchedReviews[d.id] ||
                autoPromptedOrdersRef.current.has(d.id) ||
                promptedCompletedOrdersGlobal.has(d.id)
              ) {
                continue;
              }
              autoPromptedOrdersRef.current.add(d.id);
              promptedCompletedOrdersGlobal.add(d.id);
              setTrackingOrderId(d.id);
              if (d.fulfillmentType === "dine_in") {
                const unratedItems = d.items.filter(
                  (item) => item.menuItemId && !ratedMenuItemIds.has(item.menuItemId)
                );
                if (unratedItems.length === 0) continue;
                setDishRatingStoreId(d.storeId);
                setTimeout(() => {
                  setDishRatingQueue(
                    unratedItems.map((item, idx) => ({
                      id: idx + 1,
                      menuItemId: item.menuItemId ?? undefined,
                      name: item.name,
                      store: d.storeName,
                      storeId: d.storeId,
                      price: item.price,
                      available: true,
                      category: "",
                      rating: "",
                      deliveryTime: "",
                    }))
                  );
                }, 650);
                break;
              }
              setTimeout(() => {
                setSelectedRatingOrder(d);
                setShowRatingModal(true);
              }, 650);
              break;
            }
          })
          .catch(() => {});
      }
    } catch (err: unknown) {
      if (isConnectionError(err)) {
        console.warn("Orders load failed. You have no connection.", err);
        showError(NO_CONNECTION_TITLE, NO_CONNECTION_MESSAGE);
        return;
      }
      const message = err instanceof Error ? err.message : "Could not load your orders right now.";
      showError("Orders Error", message);
    }
  }, [showError]);

  const loadLiveReservations = useCallback(async () => {
    try {
      const data = await fetchCustomerReservations();
      setLiveReservations(data);
    } catch (err: unknown) {
      if (isConnectionError(err)) {
        console.warn("Bookings load failed. You have no connection.", err);
        showError(NO_CONNECTION_TITLE, NO_CONNECTION_MESSAGE);
        return;
      }
      const message =
        err instanceof Error ? err.message : "Could not load your table bookings right now.";
      showError("Bookings Error", message);
    }
  }, [showError]);

  const openSupportSheet = (sheet: { kind: "dispute" | "report"; order: LiveOrder }) => {
    setSupportReason("");
    setSupportDetails("");
    setSupportReportType("rider_conduct");
    setSupportSheet(sheet);
  };

  const closeSupportSheet = () => {
    setSupportSheet(null);
    setSupportReason("");
    setSupportDetails("");
  };

  const handleSubmitSupportSheet = async () => {
    if (!supportSheet || submittingSupport) return;
    if (!supportReason) {
      showError("Category Required", "Select a category.");
      return;
    }
    const details = supportDetails.trim();
    if (details.length < 10) {
      showError("Details Required", "Write a description. Use a minimum of 10 characters.");
      return;
    }
    setSubmittingSupport(true);
    try {
      const order = supportSheet.order;
      const created =
        supportSheet.kind === "dispute"
          ? await createCustomerNoShowDispute(
              order.id,
              supportReason as CustomerNoShowDisputeReason,
              details,
            )
          : await createSupportCase(
              {
                caseType: supportReportType,
                orderId: order.id,
                againstUserId:
                  supportReportType === "store_conduct" ? null : (order.riderId ?? null),
                storeId: order.storeId,
                reasonCategory: supportReason,
                details,
              },
              "customer",
            );
      if (created?.orderId) {
        setSupportCasesByOrder((prev) => ({ ...prev, [created.orderId as string]: created }));
      }
      showSuccess(
        "Support Case Opened",
        `Support Case #${(created?.id || "").slice(0, 8).toUpperCase() || "-"} is open. The Support Team reviews the two accounts. You will see the status on this order.`,
      );
      closeSupportSheet();
    } catch (err: unknown) {
      const rawMessage = err instanceof Error ? err.message : "The system cannot open the Support case.";
      showError(
        "Support Report Failed",
        rawMessage.toLowerCase().includes("unique") || rawMessage.toLowerCase().includes("duplicate")
          ? "You already have an open Support case for this order."
          : rawMessage,
      );
    } finally {
      setSubmittingSupport(false);
    }
  };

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

  const orderFilterCounts = useMemo<Record<CustomerOrderFilter, number>>(
    () => ({
      all: liveOrders.length,
      active: liveOrders.filter((order) => isOrderActiveStatus(order.status)).length,
      completed: liveOrders.filter((order) => order.status === "delivered").length,
      declined: liveOrders.filter((order) => isStoreDeclinedOrder(order)).length,
      cancelled: liveOrders.filter(
        (order) => order.status === "cancelled" && !isStoreDeclinedOrder(order)
      ).length,
    }),
    [liveOrders]
  );

  const filteredOrders = useMemo(() => {
    if (orderFilter === "all") return liveOrders;
    if (orderFilter === "active") return liveOrders.filter((order) => isOrderActiveStatus(order.status));
    if (orderFilter === "completed") return liveOrders.filter((order) => order.status === "delivered");
    if (orderFilter === "declined") return liveOrders.filter((order) => isStoreDeclinedOrder(order));
    return liveOrders.filter(
      (order) => order.status === "cancelled" && !isStoreDeclinedOrder(order)
    );
  }, [liveOrders, orderFilter]);

  // Split filtered orders into Active, Completed, Declined, and Cancelled cleanly
  const orderSections = useMemo(() => {
    const active = filteredOrders.filter((o) => isOrderActiveStatus(o.status));
    const completed = filteredOrders.filter((o) => o.status === "delivered");
    const declined = filteredOrders.filter((o) => isStoreDeclinedOrder(o));
    const cancelled = filteredOrders.filter(
      (o) => o.status === "cancelled" && !isStoreDeclinedOrder(o)
    );
    const sections: Array<{ title: string; data: LiveOrder[] }> = [];
    if (active.length > 0) {
      sections.push({ title: `Active Orders (${active.length})`, data: active });
    }
    if (completed.length > 0) {
      sections.push({ title: `Completed (${completed.length})`, data: completed });
    }
    if (declined.length > 0) {
      sections.push({ title: `Declined (${declined.length})`, data: declined });
    }
    if (cancelled.length > 0) {
      sections.push({ title: `Cancelled (${cancelled.length})`, data: cancelled });
    }
    return sections;
  }, [filteredOrders]);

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

  // Load past order items into the Basket sheet so the customer can edit items and review totals
  const handleReorder = (order: LiveOrder) => {
    if (!isUuid(order.storeId)) {
      showError("Store Unavailable", "Could not identify the restaurant for this past order.");
      return;
    }
    if (!order.items || order.items.length === 0) {
      showError("Re-order Unavailable", "This past order has no line items available to repeat.");
      return;
    }

    const loadItemsIntoBasket = () => {
      setReorderingOrderId(order.id);
      try {
        clearCart();
        order.items.forEach((item, idx) => {
          const seed = item.menuItemId || `${item.name}-${idx}`;
          let hash = 0;
          for (let i = 0; i < seed.length; i += 1) {
            hash = (hash * 31 + seed.charCodeAt(i)) | 0;
          }
          const numericId = Math.abs(hash) || idx + 1;
          addItem(
            {
              id: numericId,
              menuItemId: item.menuItemId ?? undefined,
              name: item.name,
              store: order.storeName,
              storeId: order.storeId,
              price: item.price,
              available: true,
              category: "",
              rating: "",
              deliveryTime: "",
            },
            Math.max(1, item.quantity),
            idx === 0
          );
        });
        setShowOrderAgainModal(false);
        setIsCartOpen(true);
      } finally {
        setReorderingOrderId(null);
      }
    };

    if (
      cartItems.length > 0 &&
      cartStoreName &&
      cartStoreName !== order.storeName
    ) {
      showPrompt({
        title: "Replace Current Basket?",
        message: `Your basket has items from ${cartStoreName}. Replace them with items from ${order.storeName}?`,
        tone: "error",
        actionLabel: "Replace Basket",
        cancelLabel: "Not Now",
        onAction: loadItemsIntoBasket,
      });
      return;
    }

    loadItemsIntoBasket();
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
      cancelLabel: "Keep Order",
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
      cancelLabel: "Keep Delivery",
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
      cancelLabel: "Keep Booking",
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

  const renderMinimalOrderItem = (order: LiveOrder) => {
    const restaurantTitle = order.storeName || "Restaurant";
    const isStoreDeclined = isStoreDeclinedOrder(order);
    const orderStatusLabel = isStoreDeclined
      ? "Declined by Store"
      : getDeliveryTrackerStatusLabel(order.status);
    const cancelPolicy = getCustomerCancelPolicy(order.status, order.updatedAt, nowTick);
    const createdAt = new Date(order.createdAt);
    const dateLabel = Number.isNaN(createdAt.getTime())
      ? ""
      : `${createdAt.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })} · ${createdAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
    const statusBadgeClass =
      order.status === "cancelled"
        ? "bg-red-50 border-red-200"
        : order.status === "delivered"
          ? "bg-emerald-50 border-emerald-200"
          : "bg-orange-50 border-orange-200";
    const statusBadgeTextClass =
      order.status === "cancelled"
        ? "text-red-700"
        : order.status === "delivered"
          ? "text-emerald-700"
          : "text-[#EA5410]";
    const isCustomerNoShow =
      order.status === "cancelled" &&
      (order.notes || "").includes("Customer No-Show verified");
    const supportCase = supportCasesByOrder[order.id] ?? null;
    const showDisputeCase =
      isCustomerNoShow && supportCase?.caseType === "no_show_report";
    const showGenericCase =
      !isCustomerNoShow &&
      supportCase !== null &&
      supportCase.caseType !== "no_show_report";

    return (
      <View className="w-full max-w-3xl self-center px-3.5 sm:px-4">
        <View className="bg-white rounded-2xl border border-gray-200 p-3.5 mb-3 gap-2.5">
          <View className="flex-row items-start justify-between gap-2 border-b border-gray-100 pb-2.5">
            <View className="flex-1 min-w-0">
              <Text className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                Order ID
              </Text>
              <Text className="font-black text-gray-900 text-sm mt-0.5" numberOfLines={1}>
                {order.orderNumber || order.id}
              </Text>
            </View>
            <View className={`border px-2 py-0.5 rounded-md shrink-0 max-w-[52%] ${statusBadgeClass}`}>
              <Text className={`text-[10px] font-bold uppercase ${statusBadgeTextClass}`} numberOfLines={1}>
                {orderStatusLabel}
              </Text>
            </View>
          </View>

          <View className="flex-row justify-between items-center gap-2">
            <Text className="text-[11px] text-gray-500 font-medium">Date</Text>
            <Text className="text-xs text-gray-800 font-semibold text-right">{dateLabel}</Text>
          </View>
          <View className="flex-row justify-between items-center gap-2">
            <Text className="text-[11px] text-gray-500 font-medium">PIN</Text>
            <View className="bg-gray-900 px-3 py-1.5 rounded-lg shrink-0">
              <Text className="text-sm font-black text-white font-mono tracking-widest">
                {order.handshakePin || "—"}
              </Text>
            </View>
          </View>
          <View className="flex-row justify-between items-center gap-2">
            <Text className="text-[11px] text-gray-500 font-medium">Store</Text>
            <Text className="text-xs text-gray-800 font-semibold flex-1 text-right" numberOfLines={1}>
              {restaurantTitle}
            </Text>
          </View>
          <View className="flex-row justify-between items-center gap-2">
            <Text className="text-[11px] text-gray-500 font-medium">Total</Text>
            <Text className="font-black text-[#EA5410] text-base">
              ₱{order.total.toFixed(2)}
            </Text>
          </View>

          <Pressable
            onPress={() => setTrackingOrderId(order.id)}
            accessibilityRole="button"
            accessibilityLabel={`View order ${order.orderNumber || order.id}`}
            accessibilityHint="Opens the order details, status timeline, and delivery tracker"
            className="w-full py-3 px-3 rounded-xl flex-row items-center justify-center gap-2 bg-gray-900 active:opacity-90 cursor-pointer mt-1"
          >
            <Ionicons name="navigate" size={16} color="#FB923C" />
            <Text className="text-xs font-bold text-white" numberOfLines={1}>
              View Order
            </Text>
          </Pressable>

          {cancelPolicy.canDirectCancel ? (
            <Pressable
              disabled={cancellingOrderId === order.id}
              onPress={() => handleCancelOrder(order)}
              accessibilityRole="button"
              accessibilityLabel={`Cancel order ${order.orderNumber || order.id}`}
              className="w-full py-2.5 px-3 rounded-xl flex-row items-center justify-center gap-1.5 bg-rose-50 border border-rose-200 active:bg-rose-100 cursor-pointer"
            >
              {cancellingOrderId === order.id ? (
                <ActivityIndicator size="small" color="#DC2626" />
              ) : (
                <Ionicons name="close-circle-outline" size={14} color="#DC2626" />
              )}
              <Text className="text-xs font-bold text-rose-700">
                {cancellingOrderId === order.id ? "Cancelling..." : "Cancel Order"}
              </Text>
            </Pressable>
          ) : null}

          {isCustomerNoShow && !showDisputeCase ? (
            <Pressable
              onPress={() => openSupportSheet({ kind: "dispute", order })}
              accessibilityRole="button"
              accessibilityLabel={`Dispute the no-show report on order ${order.orderNumber || order.id}`}
              className="w-full py-2.5 px-3 rounded-xl flex-row items-center justify-center gap-1.5 bg-rose-50 border border-rose-200 active:bg-rose-100 cursor-pointer"
            >
              <Ionicons name="flag-outline" size={14} color="#DC2626" />
              <Text className="text-xs font-bold text-rose-700">Dispute this report</Text>
            </Pressable>
          ) : null}

          {showDisputeCase && supportCase ? (
            <View className="w-full py-2.5 px-3 rounded-xl bg-gray-50 border border-gray-200">
              <Text className="text-[11px] font-bold text-gray-700 text-center">
                Support Case #{supportCase.id.slice(0, 8).toUpperCase()} —{" "}
                {supportCase.status === "resolved"
                  ? `resolved${supportCase.resolutionSummary ? `: ${supportCase.resolutionSummary}` : ""}`
                  : "Support review in progress"}
              </Text>
            </View>
          ) : null}

          {!isCustomerNoShow && !showGenericCase ? (
            <Pressable
              onPress={() => openSupportSheet({ kind: "report", order })}
              accessibilityRole="button"
              accessibilityLabel={`Report a problem with order ${order.orderNumber || order.id} to the Support Team`}
              className="w-full py-2 px-3 rounded-xl flex-row items-center justify-center gap-1.5 bg-white border border-gray-200 active:bg-gray-50 cursor-pointer"
            >
              <FontAwesome6 name="headset" size={13} color="#374151" />
              <Text className="text-[11px] font-bold text-gray-600">Report to Support</Text>
            </Pressable>
          ) : null}

          {showGenericCase && supportCase ? (
            <View className="w-full py-2 px-3 rounded-xl bg-gray-50 border border-gray-200">
              <Text className="text-[11px] font-bold text-gray-600 text-center">
                Support report #{supportCase.id.slice(0, 8).toUpperCase()} —{" "}
                {supportCase.status === "resolved" ? "resolved" : "Support review in progress"}
              </Text>
            </View>
          ) : null}
        </View>
      </View>
    );
  };

  // Render Order Card
  const renderOrderItem = ({ item: order }: { item: LiveOrder }) => renderMinimalOrderItem(order);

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

    const isExpanded = expandedReservationId === res.id;
    const bookedOnDate = res.created_at ? new Date(res.created_at) : null;
    const bookedOnLabel =
      bookedOnDate && !Number.isNaN(bookedOnDate.getTime())
        ? bookedOnDate.toLocaleString("en-PH", {
            month: "short",
            day: "numeric",
            year: "numeric",
            hour: "numeric",
            minute: "2-digit",
          })
        : null;
    const detailRows: Array<{ label: string; value: string }> = [];
    if (res.customer_name?.trim()) detailRows.push({ label: "Guest", value: res.customer_name.trim() });
    if (res.customer_phone?.trim()) detailRows.push({ label: "Phone", value: res.customer_phone.trim() });
    if (res.seating_preference?.trim())
      detailRows.push({ label: "Seating", value: res.seating_preference.trim() });
    if (res.storeAddress?.trim()) detailRows.push({ label: "Address", value: res.storeAddress.trim() });
    if (bookedOnLabel) detailRows.push({ label: "Booked on", value: bookedOnLabel });
    if (res.store_notes?.trim() && !isDeclined && !isExpired)
      detailRows.push({ label: "Store note", value: res.store_notes.trim() });

    const baseTheme = getReservationStatusTheme(res.status);
    const badgeLabel = isExpired
      ? "Expired"
      : isPastConfirmed
      ? "Past Booking"
      : baseTheme.label;
    // Same color coding as Orders labels: active = theme orange, completed =
    // success emerald, cancelled = red. Bookings extras: declined/no-show use
    // the rose/red family, expired (timed out awaiting confirmation) is amber,
    // and only an elapsed Past Booking stays grey (no longer actionable).
    const badgeBg = isExpired
      ? "bg-amber-50"
      : isPastConfirmed
        ? "bg-gray-100"
        : res.status === "pending" || res.status === "confirmed"
          ? "bg-orange-50"
          : res.status === "completed"
            ? "bg-emerald-50"
            : res.status === "cancelled"
              ? "bg-red-50"
              : res.status === "declined"
                ? "bg-rose-50"
                : res.status === "no_show"
                  ? "bg-red-100"
                  : baseTheme.badgeBg;
    const badgeBorder = isExpired
      ? "border-amber-200"
      : isPastConfirmed
        ? "border-gray-200"
        : res.status === "pending" || res.status === "confirmed"
          ? "border-orange-200"
          : res.status === "completed"
            ? "border-emerald-200"
            : res.status === "cancelled"
              ? "border-red-200"
              : res.status === "declined"
                ? "border-rose-200"
                : res.status === "no_show"
                  ? "border-red-300"
                  : baseTheme.borderColor;
    const badgeText = isExpired
      ? "text-amber-700"
      : isPastConfirmed
        ? "text-gray-600"
        : res.status === "pending" || res.status === "confirmed"
          ? "text-[#EA5410]"
          : res.status === "completed"
            ? "text-emerald-700"
            : res.status === "cancelled"
              ? "text-red-700"
              : res.status === "declined"
                ? "text-rose-700"
                : res.status === "no_show"
                  ? "text-red-800"
                  : baseTheme.badgeText;

    return (
      <View className="w-full max-w-3xl self-center px-3.5 sm:px-4">
        <View
          className={`bg-white rounded-2xl p-3.5 border mb-3 ${
            isConfirmed || isPending
              ? "border-orange-200"
              : res.status === "completed"
                ? "border-emerald-200"
                : isExpired
                  ? "border-amber-200"
                  : isDeclined || isCancelledManual || res.status === "no_show"
                    ? "border-rose-200"
                    : "border-gray-200"
          }`}
        >
          <Pressable
            onPress={() =>
              setExpandedReservationId((prev) => (prev === res.id ? null : res.id))
            }
            accessibilityRole="button"
            accessibilityState={{ expanded: isExpanded }}
            accessibilityLabel={
              isExpanded
                ? `Hide booking details for ${restoName}`
                : `Show booking details for ${restoName}`
            }
            className="active:opacity-80 cursor-pointer"
          >
            <View className="flex-row justify-between items-start mb-2.5 gap-2">
              <View className="flex-1 min-w-0">
                <Text className="text-sm font-black text-gray-900" numberOfLines={1}>
                  {restoName}
                </Text>
                <Text className="text-[11px] text-gray-400 font-medium">Booking {bookingRef}</Text>
              </View>
              <View className="flex-row items-center gap-1.5 shrink-0">
                <View className={`px-2.5 py-0.5 rounded-full border ${badgeBg} ${badgeBorder}`}>
                  <Text className={`text-[10px] font-bold uppercase ${badgeText}`}>{badgeLabel}</Text>
                </View>
                <Ionicons name={isExpanded ? "chevron-up" : "chevron-down"} size={16} color="#EA5410" />
              </View>
            </View>

            <View
              className={`bg-gray-50 p-2.5 rounded-xl border border-gray-100 flex-row flex-wrap justify-between gap-2 ${
                isExpanded ? "mb-2.5" : "mb-0"
              }`}
            >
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
          </Pressable>

          {isExpanded ? (
            <View>
              {detailRows.length > 0 ? (
                <View className="bg-gray-50 p-2.5 rounded-xl mb-2.5 border border-gray-100 gap-1.5">
                  {detailRows.map((row) => (
                    <View key={row.label} className="flex-row justify-between gap-3">
                      <Text className="text-[11px] font-semibold text-gray-500">{row.label}</Text>
                      <Text className="text-[11px] font-bold text-gray-800 flex-1 text-right">
                        {row.value}
                      </Text>
                    </View>
                  ))}
                </View>
              ) : null}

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
            <View className="pt-2.5 border-t border-gray-100 gap-2">
              <View className="flex-row items-center gap-1.5">
                <Ionicons name="alert-circle-outline" size={15} color="#e11d48" />
                <Text className="text-xs font-semibold text-rose-800 flex-1">
                  Table released (No-Show) · 15-minute hold period elapsed
                </Text>
              </View>
              {supportCasesByReservation[res.id] ? (
                <View className="py-2 px-3 rounded-xl bg-gray-50 border border-gray-200">
                  <Text className="text-[11px] font-bold text-gray-700 text-center">
                    Support Case #{supportCasesByReservation[res.id].id.slice(0, 8).toUpperCase()} —{" "}
                    {supportCasesByReservation[res.id].status === "resolved"
                      ? `resolved${supportCasesByReservation[res.id].resolutionSummary ? `: ${supportCasesByReservation[res.id].resolutionSummary}` : ""}`
                      : "Support review in progress"}
                  </Text>
                </View>
              ) : (
                <Pressable
                  onPress={() =>
                    setDisputeReservationTarget({
                      id: res.id,
                      number: res.reservation_number ?? null,
                    })
                  }
                  accessibilityRole="button"
                  accessibilityLabel={`Dispute the no-show report on booking ${res.reservation_number || res.id}`}
                  className="w-full py-2.5 px-3 rounded-xl flex-row items-center justify-center gap-1.5 bg-rose-50 border border-rose-200 active:bg-rose-100 cursor-pointer"
                >
                  <Ionicons name="flag-outline" size={14} color="#DC2626" />
                  <Text className="text-xs font-bold text-rose-700">Dispute this No-Show</Text>
                </Pressable>
              )}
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

          {/* Orders Status Filter Pills */}
          {activeTab === "deliveries" && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              className="mt-2.5"
              contentContainerStyle={{ gap: 6, paddingRight: 8 }}
            >
              {(["all", "active", "completed", "declined", "cancelled"] as CustomerOrderFilter[]).map((chipKey) => {
                const isSelected = orderFilter === chipKey;
                const label =
                  chipKey === "all"
                    ? "All"
                    : chipKey === "active"
                    ? "Active"
                    : chipKey === "completed"
                    ? "Completed"
                    : chipKey === "declined"
                    ? "Declined"
                    : "Cancelled";
                return (
                  <Pressable
                    key={chipKey}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected }}
                    onPress={() => setOrderFilter(chipKey)}
                    className={`px-3 py-1.5 rounded-full border flex-row items-center gap-1.5 cursor-pointer ${
                      isSelected
                        ? "bg-[#EA5410] border-[#EA5410]"
                        : "bg-white border-gray-200 active:bg-gray-50"
                    }`}
                  >
                    <Text className={`text-xs font-bold ${isSelected ? "text-white" : "text-gray-700"}`}>
                      {label}
                    </Text>
                    <Text className={`text-[10px] font-bold ${isSelected ? "text-orange-100" : "text-gray-400"}`}>
                      {orderFilterCounts[chipKey] ?? 0}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}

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

      {/* Live Lists Split Cleanly Into Active, Completed, and Cancelled Sections */}
      {isLoadingInitial ? (
        <View className="flex-1 items-center justify-center py-16">
          <ActivityIndicator size="small" color="#EA5410" />
          <Text className="text-xs text-gray-500 mt-2.5">Loading your live orders and bookings...</Text>
        </View>
      ) : activeTab === "deliveries" ? (
        <SectionList
          ref={mainListRef}
          sections={orderSections}
          keyExtractor={(item) => item.id}
          renderItem={renderOrderItem}
          ListHeaderComponent={
            hasJustCompletedOrder &&
            !isOrderAgainDismissed &&
            (orderAgainRecs.repeat || orderAgainRecs.exploreDishes.length > 0 || orderAgainRecs.explore) ? (
              <View className="w-full max-w-3xl self-center px-4 pt-3 pb-1">
                <View className="bg-white border border-orange-200 rounded-2xl p-3.5 shadow-2xs">
                  <View className="flex-row items-center justify-between gap-2 mb-2.5">
                    <View className="flex-row items-center gap-1.5">
                      <Ionicons name="refresh-circle" size={17} color="#EA5410" />
                      <Text className="text-xs font-extrabold text-gray-900">
                        Order Again?
                      </Text>
                    </View>
                    <Pressable
                      hitSlop={8}
                      accessibilityLabel="Dismiss Order Again recommendations"
                      onPress={() => setIsOrderAgainDismissed(true)}
                    >
                      <Ionicons name="close" size={15} color="#9CA3AF" />
                    </Pressable>
                  </View>

                  <View className="flex-col sm:flex-row gap-2.5">
                    {orderAgainRecs.repeat ? (
                      <View className="sm:flex-1 bg-orange-50/50 border border-orange-100 rounded-xl p-3 justify-between">
                        <View>
                          <Text className="text-[10px] font-extrabold text-[#EA5410] uppercase">
                            Order the same
                          </Text>
                          <Text className="text-xs font-bold text-gray-900 mt-0.5" numberOfLines={1}>
                            {orderAgainRecs.repeat.order.storeName}
                          </Text>
                          <Text className="text-[11px] text-gray-600 mt-0.5" numberOfLines={1}>
                            {orderAgainRecs.repeat.order.items
                              .map((i) => `${i.quantity}x ${i.name}`)
                              .join(", ")}
                          </Text>
                          <View className="self-start mt-1.5 px-2 py-0.5 rounded-full bg-white border border-orange-200">
                            <Text className="text-[9px] font-bold text-[#EA5410]" numberOfLines={1}>
                              {orderAgainRecs.repeat.reasonLabel}
                            </Text>
                          </View>
                        </View>
                        <Pressable
                          disabled={reorderingOrderId === orderAgainRecs.repeat.order.id}
                          onPress={() => handleReorder(orderAgainRecs.repeat!.order)}
                          className="mt-2.5 h-8 px-2.5 rounded-lg bg-[#EA5410] flex-row items-center justify-center gap-1 cursor-pointer"
                        >
                          <Ionicons name="bag-add-outline" size={13} color="#FFFFFF" />
                          <Text className="text-[11px] font-bold text-white">Order Again</Text>
                        </Pressable>
                      </View>
                    ) : null}

                    {orderAgainRecs.exploreDishes.length > 0 ? (
                      <View className="sm:flex-1 bg-gray-50 border border-gray-200 rounded-xl p-3 justify-between">
                        <View>
                          <View className="flex-row items-center gap-1 mb-1.5">
                            <Ionicons name="sparkles-outline" size={11} color="#047857" />
                            <Text className="text-[10px] font-extrabold text-emerald-700 uppercase">
                              Try something new
                            </Text>
                          </View>
                          <View className="gap-1.5">
                            {orderAgainRecs.exploreDishes.map((rec) => (
                              <Pressable
                                key={rec.dish.menuItemId || `${rec.storeId}-${rec.dish.name}`}
                                onPress={() =>
                                  router.push({
                                    pathname: "/(mobile)/store/[id]",
                                    params: { id: rec.storeId },
                                  })
                                }
                                className="bg-white border border-gray-200 rounded-lg px-2 py-1.5 flex-row items-center justify-between gap-2 active:bg-gray-50 cursor-pointer"
                              >
                                <View className="flex-1 min-w-0">
                                  <Text className="text-[11px] font-bold text-gray-900" numberOfLines={1}>
                                    {rec.dish.name} · ₱{rec.dish.price.toFixed(0)}
                                  </Text>
                                  <Text className="text-[10px] text-gray-500" numberOfLines={1}>
                                    {rec.storeName} · {rec.reasonLabel}
                                  </Text>
                                </View>
                                <Text className="text-[10px] font-bold text-[#EA5410] shrink-0">
                                  View Store
                                </Text>
                              </Pressable>
                            ))}
                          </View>
                        </View>
                      </View>
                    ) : orderAgainRecs.explore ? (
                      <View className="flex-1 bg-gray-50 border border-gray-200 rounded-xl p-2.5 justify-between">
                        <View>
                          <View className="flex-row items-center gap-1">
                            <Ionicons name="sparkles-outline" size={11} color="#047857" />
                            <Text className="text-[10px] font-extrabold text-emerald-700 uppercase">
                              Try something new
                            </Text>
                          </View>
                          <Text className="text-xs font-bold text-gray-900 mt-0.5" numberOfLines={1}>
                            {orderAgainRecs.explore.store.name}
                          </Text>
                          <Text className="text-[11px] text-gray-600 mt-0.5" numberOfLines={1}>
                            {orderAgainRecs.explore.topDishName || "Popular local spot"}
                          </Text>
                          <View className="self-start mt-1.5 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200">
                            <Text className="text-[9px] font-bold text-emerald-700" numberOfLines={1}>
                              {orderAgainRecs.explore.reasonLabel}
                            </Text>
                          </View>
                        </View>
                        <Pressable
                          onPress={() =>
                            router.push({
                              pathname: "/(mobile)/store/[id]",
                              params: { id: orderAgainRecs.explore!.store.id },
                            })
                          }
                          className="mt-2.5 h-8 px-2.5 rounded-lg bg-gray-900 flex-row items-center justify-center gap-1 cursor-pointer"
                        >
                          <Ionicons name="storefront-outline" size={12} color="#FFFFFF" />
                          <Text className="text-[11px] font-bold text-white">Explore Store</Text>
                        </Pressable>
                      </View>
                    ) : null}
                  </View>
                </View>
              </View>
            ) : null
          }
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
                  {orderFilter === "all"
                    ? "No orders yet"
                    : `No ${orderFilter} orders`}
                </Text>
                <Text className="text-xs text-gray-500 text-center mt-1 mb-4 max-w-xs leading-5">
                  {orderFilter === "all"
                    ? "Browse local restaurants and place an order with Cash on Delivery."
                    : `You don't have any orders matching the ${orderFilter.replace(/_/g, " ")} filter right now.`}
                </Text>
                {orderFilter !== "all" ? (
                  <Pressable
                    onPress={() => setOrderFilter("all")}
                    className="bg-[#EA5410] px-5 py-2.5 rounded-xl active:opacity-90 cursor-pointer"
                  >
                    <Text className="text-white font-bold text-xs">Show All Orders</Text>
                  </Pressable>
                ) : (
                  <Pressable
                    onPress={() => router.push("/(mobile)/(tabs)/discover")}
                    className="bg-[#EA5410] px-5 py-2.5 rounded-xl active:opacity-90 cursor-pointer"
                  >
                    <Text className="text-white font-bold text-xs">Browse Restaurants</Text>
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
      ) : (
        <SectionList
          ref={mainListRef}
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

      <ContactSupportSheet
        visible={disputeReservationTarget !== null}
        onClose={() => setDisputeReservationTarget(null)}
        scope="customer"
        disputeReservationId={disputeReservationTarget?.id ?? null}
        disputeReservationNumber={disputeReservationTarget?.number ?? null}
        onSubmitted={(created) => {
          if (created?.reservationId) {
            setSupportCasesByReservation((prev) => ({
              ...prev,
              [created.reservationId as string]: created,
            }));
          }
        }}
      />

      {/* Support sheet: dispute a no-show report / report driver or store issues */}
      <Modal
        visible={supportSheet !== null}
        transparent
        animationType="slide"
        onRequestClose={closeSupportSheet}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          style={{ flex: 1 }}
        >
        <View className="flex-1 justify-end bg-black/55">
          <View
            className="w-full max-w-xl self-center bg-white rounded-t-3xl px-5 pt-5"
            style={{ paddingBottom: bottomInset + 24 }}
          >
            <View className="flex-row justify-between items-start pb-3 border-b border-gray-100">
              <View className="flex-1 min-w-0 mr-2">
                <Text className="text-sm font-black text-gray-900">
                  {supportSheet?.kind === "dispute"
                    ? "Dispute the no-show report"
                    : "Report to the Support Team"}
                </Text>
                <Text className="text-[11px] text-gray-500 mt-0.5">
                  {supportSheet?.kind === "dispute"
                    ? "Describe the event. If the report is incorrect, the Support Team can remove one strike."
                    : "The Support Team reviews the two accounts before the decision. Your report is private."}
                </Text>
              </View>
              <Pressable
                onPress={closeSupportSheet}
                accessibilityLabel="Close Support sheet"
                className="w-8 h-8 rounded-full bg-gray-100 items-center justify-center cursor-pointer"
              >
                <Ionicons name="close" size={18} color="#4B5563" />
              </Pressable>
            </View>

            <ScrollView
              ref={supportScrollRef}
              className="mt-4"
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              {supportSheet?.kind === "report" ? (
                <View className="mb-4">
                  <Text className="text-xs font-bold text-gray-800 mb-1.5">Select the responsible party:</Text>
                  <View className="flex-row flex-wrap gap-1.5">
                    {(
                      [
                        { key: "rider_conduct", label: "Rider" },
                        { key: "store_conduct", label: "Store" },
                        { key: "delivery_issue", label: "Delivery problem" },
                      ] as const
                    ).map((option) => {
                      const selected = supportReportType === option.key;
                      return (
                        <Pressable
                          key={option.key}
                          onPress={() => {
                            setSupportReportType(option.key);
                            setSupportReason("");
                          }}
                          accessibilityRole="button"
                          accessibilityState={{ selected }}
                          className={`px-2.5 py-1.5 rounded-lg border ${
                            selected
                              ? "bg-orange-50 border-orange-300 cursor-pointer"
                              : "bg-white border-gray-200 active:bg-gray-50 cursor-pointer"
                          }`}
                        >
                          <Text className={`text-[11px] font-bold ${selected ? "text-[#EA5410]" : "text-gray-700"}`}>
                            {option.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              <Text className="text-xs font-bold text-gray-800 mb-1.5">
                {supportSheet?.kind === "dispute" ? "Select the reason for the dispute:" : "What happened?"}
              </Text>
              <View className="flex-row flex-wrap gap-1.5 mb-4">
                {supportSheet?.kind === "dispute"
                  ? CUSTOMER_NO_SHOW_DISPUTE_REASONS.map((reason) => {
                      const selected = supportReason === reason;
                      return (
                        <Pressable
                          key={reason}
                          onPress={() => setSupportReason(reason)}
                          accessibilityRole="button"
                          accessibilityState={{ selected }}
                          className={`px-2.5 py-1.5 rounded-lg border ${
                            selected
                              ? "bg-rose-50 border-rose-300 cursor-pointer"
                              : "bg-white border-gray-200 active:bg-gray-50 cursor-pointer"
                          }`}
                        >
                          <Text className={`text-[11px] font-semibold ${selected ? "text-rose-700" : "text-gray-700"}`}>
                            {NO_SHOW_DISPUTE_REASON_LABELS[reason]}
                          </Text>
                        </Pressable>
                      );
                    })
                  : SUPPORT_REPORT_REASON_OPTIONS[supportReportType].map((reason) => {
                      const selected = supportReason === reason;
                      return (
                        <Pressable
                          key={reason}
                          onPress={() => setSupportReason(reason)}
                          accessibilityRole="button"
                          accessibilityState={{ selected }}
                          className={`px-2.5 py-1.5 rounded-lg border ${
                        selected
                          ? "bg-orange-50 border-orange-300 cursor-pointer"
                          : "bg-white border-gray-200 active:bg-gray-50 cursor-pointer"
                      }`}
                        >
                          <Text className={`text-[11px] font-semibold ${selected ? "text-[#EA5410]" : "text-gray-700"}`}>
                            {reason}
                          </Text>
                        </Pressable>
                      );
                    })}
              </View>

              <Text className="text-xs font-bold text-gray-800 mb-1.5">Details for the Support Team</Text>
              <TextInput
                value={supportDetails}
                onChangeText={setSupportDetails}
                onFocus={() =>
                  setTimeout(() => supportScrollRef.current?.scrollToEnd({ animated: true }), 80)
                }
                placeholder="Describe the event. Use a minimum of 10 characters."
                placeholderTextColor="#9CA3AF"
                multiline
                numberOfLines={4}
                className="w-full bg-gray-50 border border-gray-200 rounded-xl p-3 text-xs text-gray-800 min-h-[96px] outline-none"
                textAlignVertical="top"
              />
              <Text className="text-[10px] text-gray-400 mt-1">
                {supportDetails.trim().length}/1000 characters
              </Text>
            </ScrollView>

            <View className="flex-row gap-2 mt-4 pt-3 border-t border-gray-100">
              <Pressable
                onPress={closeSupportSheet}
                className="flex-1 py-3 bg-gray-100 active:bg-gray-200 rounded-xl items-center cursor-pointer"
              >
                <Text className="text-gray-800 font-bold text-xs">Cancel</Text>
              </Pressable>
              <Pressable
                disabled={submittingSupport}
                onPress={() => void handleSubmitSupportSheet()}
                className={`flex-1 py-3 rounded-xl items-center flex-row justify-center gap-1.5 ${
                  submittingSupport ? "bg-gray-300" : "bg-[#EA5410] active:bg-[#D04508] cursor-pointer"
                }`}
              >
                <Ionicons name="send-outline" size={14} color="#FFFFFF" />
                <Text className="text-xs font-bold text-white">
                  {submittingSupport ? "Sending..." : "Send to Support"}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
        </KeyboardAvoidingView>
      </Modal>

      <DeliveryTrackerModal
        visible={Boolean(trackingOrder)}
        order={trackingOrder}
        role="customer"
        onClose={() => setTrackingOrderId(null)}
        onCancelOrder={(o) => handleCancelOrder(o)}
        cancellingOrder={cancellingOrderId === trackingOrder?.id}
        currentUserId={user?.id || ""}
        currentUserName={user?.name || "Customer"}
        recipientId={trackingOrder?.riderId || null}
        initialChatMessages={
          trackingOrder && latestMessages[trackingOrder.id] ? [latestMessages[trackingOrder.id]] : []
        }
      />

      {selectedRatingOrder && (
        <PostDeliveryRatingModal
          visible={showRatingModal}
          onClose={() => {
            setShowRatingModal(false);
            setSelectedRatingOrder(null);
            if (
              orderAgainRecs.repeat ||
              orderAgainRecs.exploreDishes.length > 0 ||
              orderAgainRecs.explore
            ) {
              triggerOrderAgainPopup();
            }
          }}
          orderId={selectedRatingOrder.id}
          orderNumber={selectedRatingOrder.orderNumber}
          storeId={selectedRatingOrder.storeId}
          storeName={selectedRatingOrder.storeName}
          riderId={selectedRatingOrder.riderId}
          riderName={selectedRatingOrder.riderName}
          orderItems={selectedRatingOrder.items}
          suppressSuccessPrompt
          onReviewSubmitted={(review) => {
            setOrderReviews((prev) => ({ ...prev, [selectedRatingOrder.id]: review }));
          }}
        />
      )}

      <OrderAgainModal
        visible={showOrderAgainModal}
        onClose={() => setShowOrderAgainModal(false)}
        recommendations={orderAgainRecs}
        reorderingOrderId={reorderingOrderId}
        onOrderAgain={(order) => {
          setShowOrderAgainModal(false);
          setTrackingOrderId(null);
          void handleReorder(order);
        }}
        onExploreStore={(storeId, dishId) => {
          setShowOrderAgainModal(false);
          setTrackingOrderId(null);
          router.push({
            pathname: "/(mobile)/store/[id]",
            params: dishId ? { id: storeId, dishId } : { id: storeId },
          });
        }}
      />

      {/* Dine-in per-dish rating queue (advances on rate or skip) */}
      <DishRatingModal
        visible={dishRatingQueue.length > 0}
        dish={dishRatingQueue[0] ?? null}
        storeId={dishRatingStoreId}
        isLoggedIn={isLoggedIn}
        canRate={Boolean(dishRatingQueue[0]?.menuItemId)}
        currentUserId={user?.id}
        onClose={advanceDishRatingQueue}
        onRequireLogin={() => {}}
        onRatingUpdated={advanceDishRatingQueue}
      />

      <ActionSuccessModal
        visible={orderPlacedPrompt.visible}
        centered
        title="Order Placed!"
        message={
          orderPlacedPrompt.orderNumber
            ? `Your order (${orderPlacedPrompt.orderNumber}) was sent to the store. You can track live updates here.`
            : "Your order was sent to the store. You can track live updates here."
        }
        buttonLabel="Track Order"
        onClose={() => setOrderPlacedPrompt((prev) => ({ ...prev, visible: false }))}
      />

      <FloatingCartBar onPress={() => setIsCartOpen(true)} />
    </SafeAreaView>
  );
}
