import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  BackHandler,
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useSession } from "../../../context/SessionContext";
import { usePrompt } from "../../../context/PromptContext";
import { subscribeMerchantTabRefresh } from "../../../lib/merchant-tab-refresh";
import {
  fetchStoreById,
  fetchStoreMenuItems,
  fetchUserStoreId,
  updateStoreOpenStatus,
  updateStoreProfile,
  type LiveStoreProfile,
} from "../../../services/catalog";
import { fetchMerchantStoreMetrics, type StoreMetrics } from "../../../services/admin";
import {
  fetchStoreNoShowCompensations,
  merchantConfirmNoShowReturn,
  merchantDisputeNoShowReturn,
  merchantMarkNoShowFeePaid,
  type MerchantNoShowConfirmAction,
  type NoShowCompensation,
} from "../../../services/no-show-compensations";
import {
  NO_SHOW_COMPENSATION_STATUS_LABELS,
  NO_SHOW_PAYOUT_CHECKIN_FRESH_MINUTES,
  isFoodElectionAvailable,
} from "../../../lib/no-show-compensation-policy";
import {
  fetchStoreOrders,
  fetchStoreRemittanceReports,
  isDeliveryUnclaimedEscalated,
  merchantRebroadcastOrder,
  startStoreSelfDelivery,
  submitRiderRemittanceReport,
  subscribeToOrders,
  updateOrderStatus,
  calculateOrderNetStoreRemittance,
  confirmCodRemittance,
  type LiveOrder,
  type LiveOrderItem,
  type StoreRemittanceReport,
} from "../../../services/orders";
import {
  fetchStoreReservations,
  subscribeToStoreReservations,
  updateReservationStatus,
  merchantReportReservationNoShow,
  type ReservationRow,
  type ReservationStatus,
} from "../../../services/reservations";
import {
  fetchStoreSubscriptionInvoices,
  type StoreSubscriptionInvoice,
} from "../../../services/paymongo";
import { getOrderStatusTheme, getReservationStatusTheme } from "../../../lib/status-tokens";
import { formatReservationDate } from "../../../lib/reservation-dates";
import { evaluateReservationLifecycle } from "../../../lib/orders-lifecycle";
import {
  getSubscriptionTierTheme,
  resolveStoreSubscriptionSummary,
  canStoreViewCustomerReviews,
  canStoreAccessCommunity,
} from "../../../lib/subscription-tiers";
import {
  fetchStoreReviews,
  fetchStoreDetailedRatingSummary,
  computeStoreDetailedRatingSummary,
  type StoreReviewItem,
  type StoreDetailedRatingSummary,
} from "../../../services/reviews";
import {
  RESERVATION_DECLINE_PRESETS,
  filterReservationDeclineNoteInput,
  validateReservationDeclineNote,
} from "../../../lib/merchant-validation";
import {
  MAX_CANCELLATIONS_PER_HOUR,
  canMerchantMarkNoShow,
  computeMerchantRevenueSummary,
  evaluateCancellationRateLimit,
  formatReservationNoteDisplay,
  loadActorCancellationTimestamps,
  recordActorCancellationTimestamp,
} from "../../../lib/merchant-ops";
import type { MerchantNotificationItem } from "../../../components/merchant/MerchantNotificationsModal";
import {
  emitMerchantNavigateTab,
  emitMerchantNotificationsSnapshot,
  emitMerchantOpenNotifications,
  subscribeMerchantNotificationFocus,
  subscribeMerchantUnreadNotifCount,
  subscribeToStoreSubscriptionChanges,
  type MerchantNotificationFocus,
  type MerchantTabKey,
} from "../../../lib/merchant-subscription-sync";
import {
  buildMerchantNotifications,
  extractCustomerOrderNote,
} from "../../../lib/merchant-notifications";
import { MerchantFilterDropdown } from "../../../components/merchant/MerchantFilterDropdown";
import {
  DeliveryTrackerModal,
  getOrderCancellationReason,
} from "../../../components/orders/DeliveryTrackerModal";
import {
  MERCHANT_TOUR_STEPS,
  MerchantOnboardingTour,
  type TourTargetRect,
} from "../../../components/merchant/MerchantOnboardingTour";
import {
  isPortalTourCompleted,
  markPortalTourCompleted,
} from "../../../lib/onboarding-tour";
import { playKitchenChimeAudio } from "../../../lib/kitchen-audio";
import type { FoodItem } from "../../../types/restaurant";
import type { OrderStatus } from "../../../types/order";

function formatPlainOrderNote(raw?: string | null): string {
  if (!raw) return "";
  return raw
    .replace(/\]\s*\[/g, "\n")
    .replace(/[\[\]]/g, "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");
}

export const ORDER_DECLINE_REASONS = [
  "Ingredients out of stock",
  "Kitchen at full capacity",
  "Store closing earlier than scheduled",
  "Delivery address outside service area",
  "Customer requested cancellation",
  "Other reason",
] as const;

export default function StoreDashboardOverview() {
  const { identity } = useSession("merchant");
  const { showError, showSuccess, showPrompt } = usePrompt();
  const { width: viewportWidth } = useWindowDimensions();
  const isCompactScreen = viewportWidth < 768;
  const [mobileWorkspaceTab, setMobileWorkspaceTab] = useState<"orders" | "bookings">("orders");
  const [storeId, setStoreId] = useState<string | null>(null);
  const [overviewRefreshNonce, setOverviewRefreshNonce] = useState(0);

  const [isOpen, setIsOpen] = useState(true);
  const [togglingOpen, setTogglingOpen] = useState(false);
  const [store, setStore] = useState<LiveStoreProfile | null>(null);
  const [metrics, setMetrics] = useState<StoreMetrics | null>(null);
  const [orders, setOrders] = useState<LiveOrder[]>([]);
  const [reservations, setReservations] = useState<ReservationRow[]>([]);
  const [invoices, setInvoices] = useState<StoreSubscriptionInvoice[]>([]);
  const [menuItems, setMenuItems] = useState<FoodItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [processingOrderId, setProcessingOrderId] = useState<string | null>(null);
  const [processingResId, setProcessingResId] = useState<string | null>(null);
  const [decliningReservation, setDecliningReservation] = useState<ReservationRow | null>(null);
  const [declineReason, setDeclineReason] = useState("");
  const [declineReasonError, setDeclineReasonError] = useState<string | null>(null);

  // Real-time Notifications badge count (modal & persistent read state live in _layout.tsx)
  const [unreadNotifCount, setUnreadNotifCount] = useState(0);
  const chimeEnabledRef = useRef(true);
  const knownPlacedOrderIdsRef = useRef<Set<string>>(new Set());

  // Live 1s clock for the 5-minute No-Show lock countdown
  const [nowTick, setNowTick] = useState(() => Date.now());

  // Kitchen Queue Filter & Search
  const [orderFilterTab, setOrderFilterTab] = useState<"active" | "completed" | "remittance" | "cancelled" | "all">("active");
  const [orderSearchQuery, setOrderSearchQuery] = useState("");
  const [confirmingRemittanceId, setConfirmingRemittanceId] = useState<string | null>(null);
  const [remittanceReports, setRemittanceReports] = useState<StoreRemittanceReport[]>([]);
  // Returned no-show orders & trip fees
  const [noShowComps, setNoShowComps] = useState<NoShowCompensation[]>([]);
  const [actingCompId, setActingCompId] = useState<string | null>(null);
  const [disputeComp, setDisputeComp] = useState<NoShowCompensation | null>(null);
  const [disputeReason, setDisputeReason] = useState<string>("");
  const [disputeDetails, setDisputeDetails] = useState<string>("");
  const [submittingDispute, setSubmittingDispute] = useState(false);
  const [reportingOrderId, setReportingOrderId] = useState<string | null>(null);
  const [trackingOrderId, setTrackingOrderId] = useState<string | null>(null);
  const trackingOrder = useMemo(
    () => orders.find((o) => o.id === trackingOrderId) || null,
    [orders, trackingOrderId]
  );
  const [gracePeriodTargetMs, setGracePeriodTargetMs] = useState<number | null>(null);
  const [gracePeriodNowMs, setGracePeriodNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (gracePeriodTargetMs === null) return;
    setGracePeriodNowMs(Date.now());
    const timer = setInterval(() => {
      setGracePeriodNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [gracePeriodTargetMs]);

  // Order Ticket Chit Modal
  const [viewingTicketOrder, setViewingTicketOrder] = useState<LiveOrder | null>(null);

  // Order Decline Modal
  const [decliningOrder, setDecliningOrder] = useState<LiveOrder | null>(null);
  const [selectedOrderDeclineReason, setSelectedOrderDeclineReason] = useState<string>(ORDER_DECLINE_REASONS[0]);
  const [customOrderDeclineText, setCustomOrderDeclineText] = useState("");

  // First-Time Store Onboarding Tour
  const [tourVisible, setTourVisible] = useState(false);
  const [tourStep, setTourStep] = useState(-1);
  const [tourTargetRect, setTourTargetRect] = useState<TourTargetRect | null>(null);
  const planBadgeRef = useRef<View>(null);
  const openToggleRef = useRef<View>(null);
  const manageMenuRef = useRef<View>(null);
  const notificationsRef = useRef<View>(null);
  const kpiCardsRef = useRef<View>(null);
  const kitchenQueueRef = useRef<View>(null);
  const tableBookingsRef = useRef<View>(null);

  useEffect(() => {
    if (loading || !storeId || !identity?.id) return;
    if (!isPortalTourCompleted("merchant", storeId, identity.profile?.onboarding_completed_tours)) {
      setTourStep(-1);
      setTourVisible(true);
    }
  }, [loading, storeId, identity?.id, identity?.profile?.onboarding_completed_tours]);

  useEffect(() => {
    if (!tourVisible || tourStep < 0) {
      setTourTargetRect(null);
      return;
    }
    const stepKey = MERCHANT_TOUR_STEPS[tourStep]?.key;
    const refMap: Record<string, React.RefObject<View | null>> = {
      planBadge: planBadgeRef,
      openToggle: openToggleRef,
      manageMenu: manageMenuRef,
      notifications: notificationsRef,
      kpiCards: kpiCardsRef,
      kitchenQueue: kitchenQueueRef,
      tableBookings: tableBookingsRef,
    };
    const activeRef = stepKey ? refMap[stepKey] : undefined;
    const timer = setTimeout(() => {
      const node = activeRef?.current as any;
      if (node && typeof node.measureInWindow === "function") {
        node.measureInWindow((x: number, y: number, width: number, height: number) => {
          if (width > 0 && height > 0) {
            setTourTargetRect({ x, y, width, height });
          } else {
            setTourTargetRect(null);
          }
        });
      } else {
        setTourTargetRect(null);
      }
    }, 90);
    return () => clearTimeout(timer);
  }, [tourVisible, tourStep]);

  const handleFinishTour = () => {
    setTourVisible(false);
    setTourStep(-1);
    setTourTargetRect(null);
    void markPortalTourCompleted("merchant", storeId, identity?.id);
  };

  // Table Reservation Filter States
  const [resFilterTab, setResFilterTab] = useState<"all" | "pending" | "confirmed" | "completed">("pending");
  const [resSearchQuery, setResSearchQuery] = useState("");
  const [viewingReservation, setViewingReservation] = useState<ReservationRow | null>(null);
  const [noShowConfirmTarget, setNoShowConfirmTarget] = useState<ReservationRow | null>(null);

  const router = useRouter();

  // Customer Reviews & Feedback States
  const [reviews, setReviews] = useState<StoreReviewItem[]>([]);
  const [detailedRating, setDetailedRating] = useState<StoreDetailedRatingSummary>(() =>
    computeStoreDetailedRatingSummary([])
  );
  const [reviewFilterTab, setReviewFilterTab] = useState<"all" | "5" | "4" | "critical">("all");
  const [reviewSearchQuery, setReviewSearchQuery] = useState("");

  useEffect(() => {
    let active = true;
    if (!identity?.id) {
      setLoading(false);
      return;
    }

    fetchUserStoreId(identity.id)
      .then((id) => {
        if (!active) return;
        if (id) {
          setStoreId(id);
        } else {
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [identity?.id]);

  useEffect(() => {
    if (!storeId) return;
    const activeStoreId = storeId;
    let active = true;

    async function loadDashboard() {
      setLoading(true);
      try {
        const [
          storeData,
          metricsData,
          ordersData,
          menuData,
          resData,
          reviewsData,
          detailedData,
          invoicesData,
          reportsData,
          compsData,
        ] = await Promise.all([
          fetchStoreById(activeStoreId),
          fetchMerchantStoreMetrics(activeStoreId),
          fetchStoreOrders(activeStoreId),
          fetchStoreMenuItems(activeStoreId, "merchant"),
          fetchStoreReservations(activeStoreId),
          fetchStoreReviews(activeStoreId).catch(() => []),
          fetchStoreDetailedRatingSummary(activeStoreId).catch(() =>
            computeStoreDetailedRatingSummary([])
          ),
          fetchStoreSubscriptionInvoices(activeStoreId).catch(() => []),
          fetchStoreRemittanceReports(activeStoreId).catch(() => []),
          fetchStoreNoShowCompensations(activeStoreId).catch(() => []),
        ]);
        if (!active) return;

        if (storeData) {
          setStore(storeData);
          setIsOpen(storeData.isOpen ?? true);
        }
        if (metricsData) setMetrics(metricsData);
        setOrders(ordersData);
        setRemittanceReports(reportsData);
        setNoShowComps(compsData);
        knownPlacedOrderIdsRef.current = new Set(
          ordersData.filter((o) => o.status === "placed").map((o) => o.id)
        );
        setMenuItems(menuData);
        setReservations(resData);
        setReviews(reviewsData);
        setDetailedRating(detailedData);
        setInvoices(invoicesData);
      } catch (err: unknown) {
        console.warn("Failed to load store dashboard data:", err);
        const message =
          err instanceof Error ? err.message : "Could not load live store orders and bookings.";
        if (active) showError("Dashboard Load Error", message);
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadDashboard();

    const unsubOrders = subscribeToOrders({ storeId: activeStoreId }, () => {
      void fetchStoreOrders(activeStoreId)
        .then((data) => {
          if (active) {
            const hasNewPlaced = data.some(
              (o) => o.status === "placed" && !knownPlacedOrderIdsRef.current.has(o.id)
            );
            if (hasNewPlaced && chimeEnabledRef.current) {
              playKitchenChimeAudio();
            }
            knownPlacedOrderIdsRef.current = new Set(
              data.filter((o) => o.status === "placed").map((o) => o.id)
            );
            setOrders(data);
          }
        })
        .catch((err) => {
          console.warn("[dashboard] realtime orders refresh failed:", err);
        });
      void fetchMerchantStoreMetrics(activeStoreId)
        .then((m) => {
          if (active && m) setMetrics(m);
        })
        .catch((err) => {
          console.warn("[dashboard] realtime metrics refresh failed:", err);
        });
    });

    const unsubReservations = subscribeToStoreReservations(activeStoreId, () => {
      void fetchStoreReservations(activeStoreId)
        .then((data) => {
          if (active) setReservations(data);
        })
        .catch(() => {});
      void fetchMerchantStoreMetrics(activeStoreId).then((m) => {
        if (active && m) setMetrics(m);
      });
    });

    const unsubPlan = subscribeToStoreSubscriptionChanges(activeStoreId, (update) => {
      if (!active) return;
      setStore((prev) =>
        prev
          ? {
              ...prev,
              subscription_tier: update.subscriptionTier,
              subscription_status: update.subscriptionStatus ?? prev.subscription_status,
              trial_started_at: update.trialStartedAt ?? prev.trial_started_at,
              trial_ends_at: update.trialEndsAt ?? prev.trial_ends_at,
              subscribed_at: update.subscribedAt ?? prev.subscribed_at,
            }
          : prev
      );
      void Promise.all([
        fetchStoreById(activeStoreId),
        fetchStoreSubscriptionInvoices(activeStoreId).catch(() => []),
      ]).then(([freshStore, freshInvoices]) => {
        if (!active) return;
        if (freshStore) setStore(freshStore);
        setInvoices(freshInvoices);
      });
    });

    return () => {
      active = false;
      unsubOrders();
      unsubReservations();
      unsubPlan();
    };
  }, [storeId, overviewRefreshNonce]);

  useEffect(() => {
    return subscribeMerchantTabRefresh("overview", () => {
      setOverviewRefreshNonce((n) => n + 1);
    });
  }, []);

  const activeOrders = useMemo(
    () => orders.filter((o) => o.status !== "delivered" && o.status !== "cancelled"),
    [orders]
  );
  const completedOrders = useMemo(
    () => orders.filter((o) => o.status === "delivered"),
    [orders]
  );
  const pendingRemittanceOrders = useMemo(
    () =>
      orders.filter(
        (o) =>
          o.status === "delivered" &&
          o.fulfillmentType !== "pickup" &&
          (o.paymentMethod === "cod" || !o.paymentMethod) &&
          !o.isRemitted
      ),
    [orders]
  );
  const pendingRemittanceTotal = useMemo(
    () =>
      pendingRemittanceOrders.reduce(
        (sum, o) => sum + (o.subtotal || Math.max(0, o.total - (o.deliveryFee || 35))),
        0
      ),
    [pendingRemittanceOrders]
  );
  const cancelledOrders = useMemo(
    () => orders.filter((o) => o.status === "cancelled"),
    [orders]
  );

  const filteredOrders = useMemo(() => {
    let list = orders;
    if (orderFilterTab === "active") {
      list = activeOrders;
    } else if (orderFilterTab === "completed") {
      list = completedOrders;
    } else if (orderFilterTab === "remittance") {
      list = pendingRemittanceOrders;
    } else if (orderFilterTab === "cancelled") {
      list = cancelledOrders;
    }

    if (orderSearchQuery.trim()) {
      const q = orderSearchQuery.trim().toLowerCase();
      list = list.filter(
        (o) =>
          o.orderNumber?.toLowerCase().includes(q) ||
          o.customerName?.toLowerCase().includes(q) ||
          o.barangay?.toLowerCase().includes(q) ||
          o.deliveryAddress?.toLowerCase().includes(q) ||
          o.notes?.toLowerCase().includes(q) ||
          o.items?.some((item) => item.name?.toLowerCase().includes(q))
      );
    }
    return list;
  }, [orders, orderFilterTab, orderSearchQuery, activeOrders, completedOrders, pendingRemittanceOrders, cancelledOrders]);

  const pendingReservationsCount = reservations.filter(
    (r) => r.status === "pending" && evaluateReservationLifecycle(r, new Date(nowTick)).isActiveBooking
  ).length;
  const activeConfirmedReservations = useMemo(
    () =>
      reservations.filter(
        (r) =>
          r.status === "confirmed" &&
          evaluateReservationLifecycle(r, new Date(nowTick)).isActiveBooking
      ),
    [reservations, nowTick]
  );
  const confirmedReservationsCount = activeConfirmedReservations.length;
  const todayLocalDateKey = new Date().toLocaleDateString("en-CA");
  const todayBookingsCount = reservations.filter(
    (r) => r.reservation_date === todayLocalDateKey
  ).length;

  const pastReservationsCount = useMemo(
    () =>
      reservations.filter(
        (r) =>
          r.status === "completed" ||
          r.status === "no_show" ||
          r.status === "declined" ||
          r.status === "cancelled"
      ).length,
    [reservations]
  );

  const filteredReservations = useMemo(() => {
    let list = reservations;
    if (resFilterTab === "pending") {
      list = list.filter((r) => r.status === "pending");
    } else if (resFilterTab === "confirmed") {
      list = list.filter((r) => r.status === "confirmed");
    } else if (resFilterTab === "completed") {
      list = list.filter(
        (r) =>
          r.status === "completed" ||
          r.status === "no_show" ||
          r.status === "declined" ||
          r.status === "cancelled"
      );
    }

    if (resSearchQuery.trim()) {
      const q = resSearchQuery.trim().toLowerCase();
      list = list.filter(
        (r) =>
          r.customer_name?.toLowerCase().includes(q) ||
          r.customer_phone?.toLowerCase().includes(q) ||
          r.reservation_number?.toLowerCase().includes(q) ||
          r.seating_preference?.toLowerCase().includes(q) ||
          r.special_notes?.toLowerCase().includes(q) ||
          r.reservation_date?.toLowerCase().includes(q)
      );
    }

    return [...list].sort((a, b) => {
      if (a.status === "pending" && b.status !== "pending") return -1;
      if (a.status !== "pending" && b.status === "pending") return 1;
      if (a.status === "confirmed" && b.status !== "confirmed") return -1;
      if (a.status !== "confirmed" && b.status === "confirmed") return 1;
      return Date.parse(b.created_at) - Date.parse(a.created_at);
    });
  }, [reservations, resFilterTab, resSearchQuery]);

  // Operational Action Counter
  const pendingOrdersCount = orders.filter((o) => o.status === "placed").length;
  const totalActionCount = pendingOrdersCount + pendingReservationsCount;

  const availableMenuItemsCount = menuItems.filter((item) => item.available).length;
  const soldOutMenuItemsCount = menuItems.length - availableMenuItemsCount;

  // Customer Reviews & Feedback Computations
  const canViewReviews = canStoreViewCustomerReviews(store?.subscription_tier);

  const filteredReviews = useMemo(() => {
    return reviews.filter((rev) => {
      if (reviewFilterTab === "5" && rev.foodRating !== 5) return false;
      if (reviewFilterTab === "4" && rev.foodRating !== 4) return false;
      if (reviewFilterTab === "critical" && rev.foodRating > 3) return false;

      if (reviewSearchQuery.trim()) {
        const q = reviewSearchQuery.trim().toLowerCase();
        const matchText = (rev.reviewText || "").toLowerCase().includes(q);
        const matchCustomer = rev.customerName.toLowerCase().includes(q);
        return matchText || matchCustomer;
      }
      return true;
    });
  }, [reviews, reviewFilterTab, reviewSearchQuery]);

  // Sync unread notification count from the shared cross-tab layout modal
  useEffect(() => {
    return subscribeMerchantUnreadNotifCount((count) => {
      setUnreadNotifCount(count);
    });
  }, []);

  // Live 1s countdown ticker whenever any confirmed booking is within the 5-minute No-Show lock
  useEffect(() => {
    const hasLockedConfirmed = reservations.some(
      (res) => res.status === "confirmed" && !canMerchantMarkNoShow(res, Date.now()).allowed
    );
    if (!hasLockedConfirmed) return;
    const timer = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [reservations]);

  const navigateMerchantTab = (tab: MerchantTabKey) => {
    emitMerchantNavigateTab(tab);
  };

  const revenueSummary = useMemo(() => computeMerchantRevenueSummary(orders), [orders]);

  const latestPaidInvoice = useMemo(
    () => invoices.find((inv) => inv.status === "paid") ?? null,
    [invoices]
  );

  const subscriptionSummary = useMemo(
    () =>
      resolveStoreSubscriptionSummary({
        subscriptionTier: store?.subscription_tier,
        subscriptionStatus: store?.subscription_status,
        trialStartedAt: store?.trial_started_at,
        trialEndsAt: store?.trial_ends_at,
        subscribedAt: store?.subscribed_at,
        billingCycleStart: latestPaidInvoice?.billing_cycle_start ?? null,
        billingCycleEnd: latestPaidInvoice?.billing_cycle_end ?? null,
      }),
    [
      store?.subscription_tier,
      store?.subscription_status,
      store?.trial_started_at,
      store?.trial_ends_at,
      store?.subscribed_at,
      latestPaidInvoice,
    ]
  );

  const hasCommunityAccess = canStoreAccessCommunity(store?.subscription_tier);

  // Build real-time store admin notification feed and broadcast to the shared layout modal
  const merchantNotifications = useMemo<MerchantNotificationItem[]>(
    () =>
      buildMerchantNotifications({
        orders,
        reservations,
        pendingRemittanceOrders,
        pendingRemittanceTotal,
        subscriptionSummary,
      }),
    [orders, reservations, pendingRemittanceOrders, pendingRemittanceTotal, subscriptionSummary]
  );

  useEffect(() => {
    if (!storeId || loading) return;
    emitMerchantNotificationsSnapshot(merchantNotifications);
  }, [storeId, loading, merchantNotifications]);

  // Notification click-through (System Admin-style): focus the exact order /
  // booking the notification concerns. Retries once live data arrives when
  // Overview mounts after the click (native mounts only the active tab).
  const ordersRef = useRef<LiveOrder[]>([]);
  const reservationsRef = useRef<ReservationRow[]>([]);
  const pendingNotifFocusRef = useRef<MerchantNotificationFocus | null>(null);

  useEffect(() => {
    ordersRef.current = orders;
  }, [orders]);

  useEffect(() => {
    reservationsRef.current = reservations;
  }, [reservations]);

  const tryApplyNotificationFocus = useCallback((focus: MerchantNotificationFocus): boolean => {
    if (focus.kind === "order") {
      const order = ordersRef.current.find((o) => o.id === focus.id);
      if (!order) return false;
      setMobileWorkspaceTab("orders");
      setOrderFilterTab(
        order.status === "cancelled" ? "cancelled" : order.status === "delivered" ? "completed" : "active"
      );
      setOrderSearchQuery(order.orderNumber || "");
      setViewingTicketOrder(order);
      return true;
    }
    const reservation = reservationsRef.current.find((r) => r.id === focus.id);
    if (!reservation) return false;
    setMobileWorkspaceTab("bookings");
    setResFilterTab(
      reservation.status === "pending"
        ? "pending"
        : reservation.status === "confirmed"
          ? "confirmed"
          : "completed"
    );
    setResSearchQuery(reservation.reservation_number || reservation.customer_name || "");
    setViewingReservation(reservation);
    return true;
  }, []);

  useEffect(() => {
    return subscribeMerchantNotificationFocus((focus) => {
      if (!tryApplyNotificationFocus(focus)) {
        pendingNotifFocusRef.current = focus;
      }
    });
  }, [tryApplyNotificationFocus]);

  useEffect(() => {
    const pending = pendingNotifFocusRef.current;
    if (pending && tryApplyNotificationFocus(pending)) {
      pendingNotifFocusRef.current = null;
    }
  }, [orders, reservations, tryApplyNotificationFocus]);

  // On compact mobile screens, pressing Android Back while on Table Bookings returns to Kitchen Queue
  useEffect(() => {
    if (Platform.OS === "web" || !isCompactScreen || mobileWorkspaceTab !== "bookings") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      setMobileWorkspaceTab("orders");
      return true;
    });
    return () => sub.remove();
  }, [isCompactScreen, mobileWorkspaceTab]);

  const handleToggleOpen = async () => {
    if (!storeId) return;
    const nextStatus = !isOpen;
    setIsOpen(nextStatus);
    setTogglingOpen(true);
    const res = await updateStoreOpenStatus(storeId, nextStatus);
    setTogglingOpen(false);
    if (!res.success) {
      setIsOpen(!nextStatus);
      showError("Status Error", res.error || "Could not update store open status.");
    } else {
      showSuccess(
        nextStatus ? "Store Open" : "Store Closed",
        nextStatus
          ? "Customers can now place orders."
          : "New orders are paused while your store is closed."
      );
    }
  };

  const handleOrderStatusUpdate = async (
    orderId: string,
    nextStatus: OrderStatus,
    notes?: string
  ) => {
    if (!storeId) return;

    if (nextStatus === "delivered") {
      const targetOrder = orders.find((o) => o.id === orderId);
      if (targetOrder?.fulfillmentType === "delivery") {
        showError(
          "Driver Action Required",
          "Only the assigned driver can mark a delivery order as completed."
        );
        return;
      }
    }

    if (nextStatus === "cancelled") {
      const targetOrder = orders.find((o) => o.id === orderId);
      if (targetOrder && targetOrder.status !== "placed") {
        showError(
          "Cannot Cancel Order",
          "Orders cannot be declined or cancelled once accepted."
        );
        return;
      }
      const rateLimit = evaluateCancellationRateLimit(
        loadActorCancellationTimestamps(`merchant:${storeId}`),
        Date.now()
      );
      if (!rateLimit.allowed) {
        showError(
          "Cancellation Limit Reached",
          `You can only cancel up to ${MAX_CANCELLATIONS_PER_HOUR} orders or bookings per hour. Please wait ${rateLimit.retryAfterLabel}.`
        );
        return;
      }
    }

    setProcessingOrderId(orderId);
    try {
      await updateOrderStatus(orderId, nextStatus, "merchant", notes);
      if (nextStatus === "cancelled") {
        recordActorCancellationTimestamp(`merchant:${storeId}`, Date.now());
      }
      const updated = await fetchStoreOrders(storeId);
      setOrders(updated);
      if (nextStatus === "cancelled") {
        showSuccess("Order Declined", "The customer has been notified.");
      } else if (nextStatus === "accepted") {
        showSuccess("Order Accepted", "Order moved to your active kitchen queue.");
      } else if (nextStatus === "preparing") {
        showSuccess("Cooking Started", "Customer has been notified that their meal is being prepared.");
      } else if (nextStatus === "ready_for_pickup") {
        showSuccess("Order Ready", "Marked ready for customer counter pickup or rider handoff.");
      } else if (nextStatus === "out_for_delivery") {
        showSuccess("Order Dispatched", "Order marked out for delivery.");
      } else if (nextStatus === "delivered") {
        const targetOrder = orders.find((o) => o.id === orderId);
        if (targetOrder?.fulfillmentType === "dine_in") {
          showSuccess(
            "Dine-In Confirmed",
            "Dine-in order verified. The customer can now rate these ordered dishes."
          );
        } else {
          showSuccess("Pickup Completed", "Order marked completed and counted toward today's gross sales.");
        }
      }
    } catch (err: any) {
      showError("Order Update Failed", err?.message || "Could not update order status.");
    } finally {
      setProcessingOrderId(null);
    }
  };

  const handleRebroadcast = async (orderId: string) => {
    if (!storeId) return;
    setProcessingOrderId(orderId);
    try {
      await merchantRebroadcastOrder(orderId);
      showSuccess("Dispatch Re-broadcasted", "Nearby riders can now claim this order.");
      const updated = await fetchStoreOrders(storeId);
      setOrders(updated);
    } catch (err: any) {
      showError("Re-broadcast Failed", err?.message || "Could not re-broadcast order.");
    } finally {
      setProcessingOrderId(null);
    }
  };

  const handleStoreSelfDelivery = (orderId: string) => {
    if (!storeId) return;
    showPrompt({
      title: "Deliver With Store Staff?",
      message:
        "Use your own store rider to deliver this order directly. Independent riders will no longer claim it.",
      tone: "success",
      actionLabel: "Start Store Delivery",
      onAction: async () => {
        setProcessingOrderId(orderId);
        try {
          await startStoreSelfDelivery(orderId);
          showSuccess("Store Delivery Started", "Order marked out for delivery by store staff.");
          const updated = await fetchStoreOrders(storeId);
          setOrders(updated);
        } catch (err: any) {
          showError(
            "Self-Delivery Failed",
            err?.message || "Could not start store self-delivery."
          );
        } finally {
          setProcessingOrderId(null);
        }
      },
    });
  };

  const refreshNoShowComps = async () => {
    if (!storeId) return;
    setNoShowComps(await fetchStoreNoShowCompensations(storeId));
  };

  const handleConfirmNoShowReturn = async (
    comp: NoShowCompensation,
    action: MerchantNoShowConfirmAction
  ) => {
    if (actingCompId) return;
    setActingCompId(comp.id);
    try {
      await merchantConfirmNoShowReturn(comp.id, action);
      showSuccess(
        "Return Confirmed",
        action === "driver_kept_settlement" || action === "driver_kept_gift"
          ? "The case is settled with food. The rider keeps the food. No cash fee is payable."
          : "The system confirms the trip fee. The rider collects the cash at the counter after check-in."
      );
      await refreshNoShowComps();
    } catch (err: unknown) {
      showError("Confirmation Failed", err instanceof Error ? err.message : "The system cannot confirm the return.");
    } finally {
      setActingCompId(null);
    }
  };

  const handleMarkNoShowFeePaid = async (comp: NoShowCompensation) => {
    if (actingCompId) return;
    setActingCompId(comp.id);
    try {
      await merchantMarkNoShowFeePaid(comp.id);
      showSuccess("Trip Fee Paid", "You confirmed the cash payment for this trip fee.");
      await refreshNoShowComps();
    } catch (err: unknown) {
      showError("Payment Failed", err instanceof Error ? err.message : "The system cannot confirm the payment.");
    } finally {
      setActingCompId(null);
    }
  };

  const handleSubmitCompDispute = async () => {
    if (!disputeComp || submittingDispute) return;
    if (!disputeReason) {
      showError("Category Required", "Select a dispute reason.");
      return;
    }
    if (disputeDetails.trim().length < 10) {
      showError("Details Required", "Write a description. Use a minimum of 10 characters.");
      return;
    }
    setSubmittingDispute(true);
    try {
      await merchantDisputeNoShowReturn(disputeComp.id, disputeReason, disputeDetails.trim());
      showSuccess("Dispute Sent", "The system puts the fee on hold. The Support Team reviews the two accounts.");
      setDisputeComp(null);
      setDisputeReason("");
      setDisputeDetails("");
      await refreshNoShowComps();
    } catch (err: unknown) {
      showError("Dispute Failed", err instanceof Error ? err.message : "The system cannot send the dispute.");
    } finally {
      setSubmittingDispute(false);
    }
  };

  const handleConfirmRemittance = (
    orderId: string,
    foodAmount: number,
    orderNumber?: string,
    riderName?: string
  ) => {
    if (!storeId) return;
    const orderLabel = orderNumber || orderId.slice(0, 8);
    const riderLabel = riderName || "the assigned rider";
    showPrompt({
      title: "Confirm Remittance Received?",
      message: `Confirm that you received ₱${foodAmount.toFixed(2)} from ${riderLabel} for order ${orderLabel}.`,
      tone: "success",
      actionLabel: "Confirm Remittance",
      cancelLabel: "Cancel",
      onAction: async () => {
        setConfirmingRemittanceId(orderId);
        try {
          const label = store?.name || "Merchant";
          await confirmCodRemittance(orderId, label, identity?.id ?? null);
          showSuccess(
            "Remittance Recorded",
            `₱${foodAmount.toFixed(2)} confirmed as received.`
          );
          const updated = await fetchStoreOrders(storeId);
          setOrders(updated);
        } catch (err: any) {
          showError("Settlement Failed", err?.message || "Could not confirm remittance.");
        } finally {
          setConfirmingRemittanceId(null);
        }
      },
    });
  };

  const handleReportDriverRemittance = (order: LiveOrder, hoursSinceDelivery: number) => {
    if (!storeId) return;
    if (hoursSinceDelivery < 24) {
      const completedMs = new Date(order.updatedAt || order.createdAt).getTime();
      const baseMs = Number.isFinite(completedMs) ? completedMs : Date.now();
      setGracePeriodNowMs(Date.now());
      setGracePeriodTargetMs(baseMs + 24 * 60 * 60 * 1000);
      return;
    }

    showPrompt({
      title: "Report Unremitted COD Cash?",
      message: `Report ${order.riderName || "the assigned driver"} for not remitting COD cash for order ${order.orderNumber || order.id.slice(0, 8)} after 24 hours?`,
      tone: "error",
      actionLabel: "Submit Report",
      onAction: async () => {
        setReportingOrderId(order.id);
        try {
          await submitRiderRemittanceReport(
            order.id,
            "Rider has not remitted COD food cash after 24 hours."
          );
          const updatedReports = await fetchStoreRemittanceReports(storeId);
          setRemittanceReports(updatedReports);
          showSuccess(
            "Report Submitted",
            "Your unremitted COD cash report has been sent to platform administrators."
          );
        } catch (err: any) {
          showError("Report Failed", err?.message || "Could not submit rider remittance report.");
        } finally {
          setReportingOrderId(null);
        }
      },
    });
  };

  const handleReservationUpdate = async (
    resId: string,
    nextStatus: ReservationStatus,
    storeNotes?: string
  ) => {
    if (!storeId) return;

    if (nextStatus === "declined" || nextStatus === "cancelled") {
      const rateLimit = evaluateCancellationRateLimit(
        loadActorCancellationTimestamps(`merchant:${storeId}`),
        Date.now()
      );
      if (!rateLimit.allowed) {
        showError(
          "Cancellation Limit Reached",
          `You can only cancel or decline up to ${MAX_CANCELLATIONS_PER_HOUR} orders or bookings per hour. Please wait ${rateLimit.retryAfterLabel}.`
        );
        return;
      }
    }

    setProcessingResId(resId);
    try {
      await updateReservationStatus(resId, nextStatus, storeNotes, "merchant");
      if (nextStatus === "declined" || nextStatus === "cancelled") {
        recordActorCancellationTimestamp(`merchant:${storeId}`, Date.now());
      }
      const updated = await fetchStoreReservations(storeId);
      setReservations(updated);
      showSuccess(
        nextStatus === "confirmed"
          ? "Booking Approved"
          : nextStatus === "declined"
            ? "Booking Declined"
            : nextStatus === "completed"
              ? "Guest Marked as Seated"
              : nextStatus === "no_show"
                ? "Marked as No-Show"
                : "Booking Updated",
        nextStatus === "confirmed"
          ? "Table confirmed and customer notified."
          : nextStatus === "declined"
            ? "Decline reason sent to the customer."
            : nextStatus === "completed"
              ? "Guest seated and table released back to capacity."
              : nextStatus === "no_show"
                ? "Table has been released back to available capacity."
                : "Booking status updated."
      );
    } catch (err: any) {
      showError("Booking Update Failed", err?.message || "Could not update booking.");
    } finally {
      setProcessingResId(null);
    }
  };

  // Server-gated No-Show report: the RPC rechecks store role, confirmed
  // status, and scheduled time + 15 minutes, writes no_show, and opens a
  // bilateral Support case. No fault is recorded until an admin rules.
  const handleReservationNoShowReport = async (resId: string) => {
    if (!storeId) return;
    setProcessingResId(resId);
    try {
      const result = await merchantReportReservationNoShow(resId, "", "merchant");
      const updated = await fetchStoreReservations(storeId);
      setReservations(updated);
      showSuccess(
        "No-Show Reported",
        result.caseId
          ? `Support Case #${result.caseId.slice(0, 8).toUpperCase()} is open. The Support Team reviews both accounts and notifies you of the outcome. The customer can dispute this report.`
          : "The table is released. The Support Team reviews this report and notifies you of the outcome.",
      );
    } catch (err: any) {
      showError("No-Show Report Failed", err?.message || "Could not mark this reservation as No-Show.");
    } finally {
      setProcessingResId(null);
    }
  };

  const openDeclineReservationModal = (reservation: ReservationRow) => {
    setDecliningReservation(reservation);
    setDeclineReason("");
    setDeclineReasonError(null);
  };

  const handleConfirmDeclineReservation = async () => {
    if (!decliningReservation) return;
    const err = validateReservationDeclineNote(declineReason);
    if (err) {
      setDeclineReasonError(err);
      return;
    }

    const cleanNote = filterReservationDeclineNoteInput(declineReason).trim();
    const targetId = decliningReservation.id;
    await handleReservationUpdate(targetId, "declined", cleanNote);
    setDecliningReservation(null);
    setDeclineReason("");
    setDeclineReasonError(null);
  };

  const handleConfirmDeclineOrder = async () => {
    if (!decliningOrder) return;
    const cleanCustom = customOrderDeclineText.trim();
    const reasonText =
      selectedOrderDeclineReason === "Other reason"
        ? cleanCustom || "Store unable to fulfill order at this time"
        : cleanCustom
          ? `${selectedOrderDeclineReason}: ${cleanCustom}`
          : selectedOrderDeclineReason;

    await handleOrderStatusUpdate(
      decliningOrder.id,
      "cancelled",
      `[Store Declined: ${reasonText}]`
    );
    setDecliningOrder(null);
    setSelectedOrderDeclineReason(ORDER_DECLINE_REASONS[0]);
    setCustomOrderDeclineText("");
  };

  return (
    <View className="flex-1 p-3.5 sm:p-5 lg:p-6 w-full max-w-6xl self-center">
      {/* Unified Modern Store Header Card */}
      <View className="bg-white rounded-2xl border border-gray-200/90 p-3.5 sm:p-4 mb-3.5">
        <View className="flex-row items-start justify-between gap-2.5">
          <View className="flex-1 min-w-0">
            <View className="flex-row items-center gap-2 flex-wrap">
              <Text className="text-lg sm:text-xl font-bold text-gray-900 tracking-tight" numberOfLines={1}>
                {store?.name || "Store Dashboard"}
              </Text>
              <Text className="text-xs text-gray-500 mt-0.5 w-full">
                Manage live customer orders, table bookings, and daily store operations.
              </Text>
              {(() => {
                const tierTheme = getSubscriptionTierTheme(subscriptionSummary.tier);
                return (
                  <Pressable
                    ref={planBadgeRef}
                    onPress={() => navigateMerchantTab("billing")}
                    style={
                      subscriptionSummary.isTrialExpired
                        ? undefined
                        : {
                            backgroundColor: tierTheme.badgeBgHex,
                            borderColor: tierTheme.badgeBorderHex,
                          }
                    }
                    className={`px-2 py-0.5 rounded-md border cursor-pointer ${
                      subscriptionSummary.isTrialExpired ? "bg-rose-50 border-rose-200" : ""
                    }`}
                  >
                    <Text
                      style={
                        subscriptionSummary.isTrialExpired
                          ? undefined
                          : { color: tierTheme.badgeTextHex }
                      }
                      className={`text-[10px] font-semibold uppercase tracking-wider ${
                        subscriptionSummary.isTrialExpired ? "text-rose-700" : ""
                      }`}
                    >
                      {subscriptionSummary.shortBadgeLabel}
                    </Text>
                  </Pressable>
                );
              })()}
            </View>
          </View>

          {/* Store Open / Closed Status Switch */}
          <Pressable
            ref={openToggleRef}
            accessibilityRole="switch"
            accessibilityLabel="Toggle store open or closed status"
            accessibilityState={{ checked: isOpen }}
            onPress={handleToggleOpen}
            disabled={togglingOpen || !storeId || subscriptionSummary.isTemporarilyOffline}
            className={`py-1 flex-row items-center gap-2 shrink-0 ${
              subscriptionSummary.isTemporarilyOffline
                ? "opacity-60 cursor-not-allowed"
                : "cursor-pointer"
            }`}
          >
            <View
              className={`w-7 h-4 rounded-full p-0.5 flex-row items-center ${
                subscriptionSummary.isTemporarilyOffline
                  ? "bg-gray-400 justify-start"
                  : isOpen ? "bg-emerald-600 justify-end" : "bg-rose-500 justify-start"
              }`}
            >
              <View className="w-3 h-3 rounded-full bg-white" />
            </View>
            <Text
              className={`text-[11px] font-bold ${
                subscriptionSummary.isTemporarilyOffline
                  ? "text-gray-600"
                  : isOpen ? "text-emerald-700" : "text-rose-700"
              }`}
            >
              {togglingOpen
                ? "..."
                : subscriptionSummary.isTemporarilyOffline
                  ? "Offline"
                  : isOpen ? "Open" : "Closed"}
            </Text>
          </Pressable>
        </View>

        {/* Quick Actions Strip */}
        <View className="flex-row items-center gap-2 mt-3 pt-3 border-t border-gray-100">
          <Pressable
            ref={manageMenuRef}
            onPress={() => navigateMerchantTab("menu")}
            className="flex-1 sm:flex-none h-9 bg-[#EA5410] px-3.5 rounded-xl hover:bg-[#D04508] transition-colors flex-row items-center justify-center gap-1.5 cursor-pointer"
          >
            <Ionicons name="add" size={15} color="white" />
            <Text className="text-white font-bold text-[11px]">Manage Menu</Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open guided portal tour"
            onPress={() => {
              setTourStep(-1);
              setTourVisible(true);
            }}
            className="sm:ml-auto h-9 px-3 rounded-xl flex-row items-center justify-center gap-1.5 border border-gray-200 bg-gray-50/70 hover:bg-gray-100 transition-colors cursor-pointer"
          >
            <Ionicons name="help-circle-outline" size={15} color="#374151" />
            <Text className="text-[11px] font-semibold text-gray-800">Guide</Text>
          </Pressable>

            <Pressable
              ref={notificationsRef}
              accessibilityRole="button"
              accessibilityLabel="Open store notifications"
              onPress={() => emitMerchantOpenNotifications()}
              className="h-9 px-3 rounded-xl flex-row items-center justify-center gap-1.5 border border-gray-200 bg-gray-50/70 hover:bg-gray-100 transition-colors cursor-pointer"
            >
              <Ionicons name="notifications-outline" size={15} color="#374151" />
              <Text className="text-[11px] font-semibold text-gray-800">Notifications</Text>
              {unreadNotifCount > 0 ? (
                <View className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#EA5410] items-center justify-center">
                  <Text className="text-[10px] font-bold text-white">
                    {unreadNotifCount > 99 ? "99+" : unreadNotifCount}
                  </Text>
                </View>
              ) : null}
            </Pressable>
        </View>
      </View>

      {/* Subscription Expiring / Grace Period / Offline Warning Banner */}
      {(subscriptionSummary.isExpiringSoon ||
        subscriptionSummary.isGracePeriod ||
        subscriptionSummary.isTemporarilyOffline) && (
        <View
          className={`mb-3.5 p-3.5 rounded-xl border flex-col sm:flex-row items-start sm:items-center justify-between gap-3 ${
            subscriptionSummary.isTemporarilyOffline
              ? "bg-rose-50 border-rose-200"
              : "bg-amber-50 border-amber-200"
          }`}
        >
          <View className="flex-row items-start gap-2.5 flex-1">
            <Ionicons
              name={subscriptionSummary.isTemporarilyOffline ? "alert-circle" : "warning"}
              size={18}
              color={subscriptionSummary.isTemporarilyOffline ? "#DC2626" : "#D97706"}
              style={{ marginTop: 1 }}
            />
            <View className="flex-1">
              <Text
                className={`text-xs font-bold ${
                  subscriptionSummary.isTemporarilyOffline ? "text-rose-900" : "text-amber-900"
                }`}
              >
                {subscriptionSummary.isTemporarilyOffline
                  ? "Subscription Expired"
                  : subscriptionSummary.isGracePeriod
                    ? "Grace Period Active"
                    : "Subscription Ending Soon"}
              </Text>
              <Text
                className={`text-[11px] mt-0.5 leading-relaxed ${
                  subscriptionSummary.isTemporarilyOffline ? "text-rose-800" : "text-amber-800"
                }`}
              >
                {subscriptionSummary.expiryWarningMessage || subscriptionSummary.detailMessage}
              </Text>
            </View>
          </View>
          <Pressable
            onPress={() => navigateMerchantTab("billing")}
            className={`px-3 py-1.5 rounded-lg flex-row items-center gap-1.5 shrink-0 cursor-pointer ${
              subscriptionSummary.isTemporarilyOffline
                ? "bg-rose-600 hover:bg-rose-700"
                : "bg-[#EA5410] hover:bg-[#D04508]"
            }`}
          >
            <Text className="text-white font-bold text-[11px]">
              {subscriptionSummary.isTemporarilyOffline ? "Reactivate Plan" : "Renew Plan"}
            </Text>
          </Pressable>
        </View>
      )}

      {/* Realtime Action Needed Banner */}
      {totalActionCount > 0 && (
        <View className="mb-3.5 px-3.5 py-2.5 rounded-xl border border-orange-200 bg-orange-50/70 flex-row items-center justify-between gap-2.5">
          <View className="flex-row items-center gap-2 flex-1">
            <Ionicons name="notifications-outline" size={15} color="#EA5410" />
            <Text className="text-xs font-semibold text-gray-900 flex-1">
              {pendingOrdersCount > 0
                ? `${pendingOrdersCount} new order${pendingOrdersCount === 1 ? "" : "s"}`
                : ""}
              {pendingOrdersCount > 0 && pendingReservationsCount > 0 ? " · " : ""}
              {pendingReservationsCount > 0
                ? `${pendingReservationsCount} pending booking${pendingReservationsCount === 1 ? "" : "s"}`
                : ""}{" "}
              awaiting response.
            </Text>
          </View>
        </View>
      )}

      {/* KPI Metrics Grid — Compact 2x2 + Slim Menu Bar on Mobile, Clean 5-Column Row on Desktop */}
      <View ref={kpiCardsRef} className="mb-4">
        <View className="flex-row flex-wrap justify-between md:flex-nowrap md:gap-3 gap-y-2.5">
          <View
            style={isCompactScreen ? { width: "48.6%" } : undefined}
            className="md:flex-1 bg-white p-3 sm:p-3.5 rounded-2xl border border-gray-200/90"
          >
            <View className="flex-row justify-between items-center mb-1.5">
              <Text className="text-[10px] font-bold text-gray-400 uppercase tracking-wider" numberOfLines={1}>
                Today's Sales
              </Text>
              <View className="w-6 h-6 rounded-lg bg-orange-50 border border-orange-100 items-center justify-center">
                <Ionicons name="cash-outline" size={13} color="#EA5410" />
              </View>
            </View>
            <Text className="text-lg sm:text-xl font-bold text-gray-900 tabular-nums" numberOfLines={1}>
              ₱{revenueSummary.todayGrossSales.toLocaleString("en-PH", {
                minimumFractionDigits: 2,
              })}
            </Text>
            <Text className="text-[#EA5410] font-semibold text-[11px] mt-0.5" numberOfLines={1}>
              {revenueSummary.todayCompletedOrders} completed · Revenue
            </Text>
          </View>

          <View
            style={isCompactScreen ? { width: "48.6%" } : undefined}
            className="md:flex-1 bg-white p-3 sm:p-3.5 rounded-2xl border border-gray-200/90"
          >
            <View className="flex-row justify-between items-center mb-1.5">
              <Text className="text-[10px] font-bold text-gray-400 uppercase tracking-wider" numberOfLines={1}>
                Today's Orders
              </Text>
              <View className="w-6 h-6 rounded-lg bg-gray-50 border border-gray-100 items-center justify-center">
                <Ionicons name="receipt-outline" size={13} color="#4B5563" />
              </View>
            </View>
            <Text className="text-lg sm:text-xl font-bold text-gray-900 tabular-nums">
              {metrics?.orders_today ?? orders.length}
            </Text>
            <Text className="text-gray-500 font-medium text-[11px] mt-0.5" numberOfLines={1}>
              {activeOrders.length} active in kitchen
            </Text>
          </View>

          <View
            style={isCompactScreen ? { width: "48.6%" } : undefined}
            className="md:flex-1 bg-white p-3 sm:p-3.5 rounded-2xl border border-gray-200/90"
          >
            <View className="flex-row justify-between items-center mb-1.5">
              <Text className="text-[10px] font-bold text-gray-400 uppercase tracking-wider" numberOfLines={1}>
                Today's Bookings
              </Text>
              <View className="w-6 h-6 rounded-lg bg-gray-50 border border-gray-100 items-center justify-center">
                <Ionicons name="calendar-outline" size={13} color="#4B5563" />
              </View>
            </View>
            <Text className="text-lg sm:text-xl font-bold text-gray-900 tabular-nums">
              {todayBookingsCount}
            </Text>
            <Text className="text-gray-500 font-medium text-[11px] mt-0.5" numberOfLines={1}>
              {pendingReservationsCount} active · {confirmedReservationsCount} confirmed
            </Text>
          </View>

          <View
            style={isCompactScreen ? { width: "48.6%" } : undefined}
            className="md:flex-1 bg-white p-3 sm:p-3.5 rounded-2xl border border-gray-200/90"
          >
            <View className="flex-row justify-between items-center mb-1.5">
              <Text className="text-[10px] font-bold text-gray-400 uppercase tracking-wider" numberOfLines={1}>
                Store Rating
              </Text>
              <View className="w-6 h-6 rounded-lg bg-gray-50 border border-gray-100 items-center justify-center">
                <Ionicons name="star-outline" size={13} color="#4B5563" />
              </View>
            </View>
            <Text className="text-lg sm:text-xl font-bold text-gray-900 tabular-nums" numberOfLines={1}>
              {detailedRating.totalReviews > 0
                ? detailedRating.averageRating.toFixed(1)
                : "No ratings"}
            </Text>
            <Text className="text-gray-500 font-medium text-[11px] mt-0.5" numberOfLines={1}>
              {detailedRating.totalReviews} {detailedRating.totalReviews === 1 ? "review" : "reviews"}
            </Text>
          </View>

          {!isCompactScreen ? (
            <View className="md:flex-1 bg-white p-3 sm:p-3.5 rounded-2xl border border-gray-200/90">
              <View className="flex-row justify-between items-center mb-1.5">
                <Text className="text-[10px] font-bold text-gray-400 uppercase tracking-wider" numberOfLines={1}>
                  Menu Availability
                </Text>
                <View className="w-6 h-6 rounded-lg bg-gray-50 border border-gray-100 items-center justify-center">
                  <Ionicons name="restaurant-outline" size={13} color="#4B5563" />
                </View>
              </View>
              <Text className="text-lg sm:text-xl font-bold text-gray-900 tabular-nums">
                {menuItems.length} {menuItems.length === 1 ? "Item" : "Items"}
              </Text>
              <Text className="text-gray-500 font-medium text-[11px] mt-0.5" numberOfLines={1}>
                {availableMenuItemsCount} available · {soldOutMenuItemsCount} sold out
              </Text>
            </View>
          ) : null}
        </View>

        {/* Compact 1-Row Menu Availability Strip on Mobile */}
        {isCompactScreen ? (
          <Pressable
            onPress={() => navigateMerchantTab("menu")}
            className="mt-2.5 bg-white px-3.5 py-2.5 rounded-xl border border-gray-200/90 flex-row items-center justify-between active:bg-gray-50"
          >
            <View className="flex-row items-center gap-2.5 flex-1 min-w-0">
              <View className="w-7 h-7 rounded-lg bg-gray-50 border border-gray-100 items-center justify-center shrink-0">
                <Ionicons name="restaurant-outline" size={14} color="#4B5563" />
              </View>
              <View className="flex-1 min-w-0">
                <Text className="text-xs font-bold text-gray-900" numberOfLines={1}>
                  Menu Availability · {menuItems.length} {menuItems.length === 1 ? "Item" : "Items"}
                </Text>
                <Text className="text-[11px] text-gray-500" numberOfLines={1}>
                  {availableMenuItemsCount} available · {soldOutMenuItemsCount} sold out
                </Text>
              </View>
            </View>
            <View className="flex-row items-center gap-0.5 shrink-0 ml-2">
              <Text className="text-[11px] font-semibold text-[#EA5410]">Manage</Text>
              <Ionicons name="chevron-forward" size={13} color="#EA5410" />
            </View>
          </Pressable>
        ) : null}
      </View>

      {/* Mobile Operational Workspace Switcher (Prevents cramming Kitchen Queue + Table Bookings onto 1 small screen) */}
      {isCompactScreen ? (
        <View className="bg-gray-100/90 p-1 rounded-xl border border-gray-200/80 flex-row items-center mb-3.5">
          <Pressable
            onPress={() => setMobileWorkspaceTab("orders")}
            accessibilityRole="tab"
            accessibilityState={{ selected: mobileWorkspaceTab === "orders" }}
            className={`flex-1 py-2 px-3 rounded-lg flex-row items-center justify-center gap-1.5 ${
              mobileWorkspaceTab === "orders" ? "bg-white border border-gray-200/80" : ""
            }`}
          >
            <Ionicons
              name="receipt-outline"
              size={14}
              color={mobileWorkspaceTab === "orders" ? "#EA5410" : "#6B7280"}
            />
            <Text
              className={`text-xs ${
                mobileWorkspaceTab === "orders" ? "font-bold text-gray-900" : "font-medium text-gray-600"
              }`}
            >
              Kitchen Queue
            </Text>
            <View
              className={`px-1.5 py-0.5 rounded-full ${
                mobileWorkspaceTab === "orders" ? "bg-orange-50" : "bg-gray-200/80"
              }`}
            >
              <Text
                className={`text-[10px] font-bold tabular-nums ${
                  mobileWorkspaceTab === "orders" ? "text-[#EA5410]" : "text-gray-600"
                }`}
              >
                {activeOrders.length}
              </Text>
            </View>
          </Pressable>

          <Pressable
            onPress={() => setMobileWorkspaceTab("bookings")}
            accessibilityRole="tab"
            accessibilityState={{ selected: mobileWorkspaceTab === "bookings" }}
            className={`flex-1 py-2 px-3 rounded-lg flex-row items-center justify-center gap-1.5 ${
              mobileWorkspaceTab === "bookings" ? "bg-white border border-gray-200/80" : ""
            }`}
          >
            <Ionicons
              name="calendar-outline"
              size={14}
              color={mobileWorkspaceTab === "bookings" ? "#EA5410" : "#6B7280"}
            />
            <Text
              className={`text-xs ${
                mobileWorkspaceTab === "bookings" ? "font-bold text-gray-900" : "font-medium text-gray-600"
              }`}
            >
              Table Bookings
            </Text>
            <View
              className={`px-1.5 py-0.5 rounded-full ${
                pendingReservationsCount > 0 || mobileWorkspaceTab === "bookings"
                  ? "bg-orange-50"
                  : "bg-gray-200/80"
              }`}
            >
              <Text
                className={`text-[10px] font-bold tabular-nums ${
                  pendingReservationsCount > 0 || mobileWorkspaceTab === "bookings"
                    ? "text-[#EA5410]"
                    : "text-gray-600"
                }`}
              >
                {reservations.length}
              </Text>
            </View>
          </Pressable>
        </View>
      ) : null}

      {/* Live Kitchen Queue Widget (Full-Width Fixed-Height Container + Dropdown Filter) */}
      {(!isCompactScreen || mobileWorkspaceTab === "orders") && (
      <View ref={kitchenQueueRef} className="w-full mb-5">
        <View className="bg-white rounded-2xl border border-gray-200/90 overflow-hidden">
          <View className="px-4 py-3.5 border-b border-gray-100">
            <View className="flex-row justify-between items-center gap-2 mb-2.5">
              <Text className="text-sm font-bold text-gray-900">Kitchen Queue</Text>
            </View>

            {/* Compact Single-Row Search (Left) & Filter (Right) */}
            <View className="flex-row items-center gap-2">
              <View className="flex-row items-center bg-gray-50 border border-gray-200 rounded-lg px-2.5 h-8 flex-1 sm:flex-none sm:w-56">
                <Ionicons name="search-outline" size={13} color="#9CA3AF" />
                <TextInput
                  value={orderSearchQuery}
                  onChangeText={setOrderSearchQuery}
                  placeholder="Search orders..."
                  placeholderTextColor="#9CA3AF"
                  className="ml-1.5 text-xs text-gray-800 flex-1 outline-none p-0"
                />
                {orderSearchQuery ? (
                  <Pressable onPress={() => setOrderSearchQuery("")} className="cursor-pointer">
                    <Ionicons name="close-circle" size={12} color="#9CA3AF" />
                  </Pressable>
                ) : null}
              </View>

              <View className="sm:ml-auto shrink-0">
                <MerchantFilterDropdown
                  value={orderFilterTab}
                  options={[
                    { value: "active", label: `Active (${activeOrders.length})` },
                    { value: "completed", label: `Completed (${completedOrders.length})` },
                    { value: "remittance", label: `Pending Cash (${pendingRemittanceOrders.length})` },
                    { value: "cancelled", label: `Cancelled (${cancelledOrders.length})` },
                    { value: "all", label: `All (${orders.length})` },
                  ]}
                  onChange={setOrderFilterTab}
                  minWidth={isCompactScreen ? 132 : 175}
                />
              </View>
            </View>

            {pendingRemittanceOrders.length > 0 && orderFilterTab !== "remittance" && (
              <View className="mt-2.5 px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg flex-row items-center justify-between gap-2">
                <Text className="text-xs text-gray-700 flex-1">
                  {pendingRemittanceOrders.length} COD{" "}
                  {pendingRemittanceOrders.length === 1 ? "delivery" : "deliveries"} awaiting ₱
                  {pendingRemittanceTotal.toFixed(2)} settlement.
                </Text>
                <Pressable
                  onPress={() => setOrderFilterTab("remittance")}
                  className="px-2.5 py-1 rounded-md bg-white border border-gray-200 hover:bg-gray-100 cursor-pointer shrink-0"
                >
                  <Text className="text-[11px] font-semibold text-gray-800">Review</Text>
                </Pressable>
              </View>
            )}
          </View>

          <View
            style={
              loading || filteredOrders.length === 0
                ? { height: 150 }
                : filteredOrders.length >= 3
                  ? { height: 420 }
                  : { maxHeight: 420 }
            }
          >
            {loading ? (
              <View className="flex-1 items-center justify-center">
                <ActivityIndicator size="small" color="#EA5410" />
                <Text className="text-xs text-gray-400 mt-2">Loading orders...</Text>
              </View>
            ) : filteredOrders.length === 0 ? (
              <View className="flex-1 items-center justify-center px-4">
                <Ionicons name="receipt-outline" size={26} color="#CBD5E1" />
                <Text className="text-gray-600 font-semibold text-xs mt-2">
                  {orderSearchQuery ? "No matching orders" : "No orders yet"}
                </Text>
              </View>
            ) : (
              <ScrollView
                className={filteredOrders.length >= 3 ? "flex-1" : undefined}
                nestedScrollEnabled
                contentContainerStyle={{ padding: 14, gap: 10 }}
                showsVerticalScrollIndicator
              >
                {filteredOrders.map((order) => {
                const token = getOrderStatusTheme(order.status, order.fulfillmentType);
                const itemsSummary =
                  order.items?.map((i: LiveOrderItem) => `${i.quantity}x ${i.name}`).join(", ") ||
                  "Order items";
                const isProcessing = processingOrderId === order.id;
                const isActiveTicket = order.status !== "delivered" && order.status !== "cancelled";
                const customerNote = extractCustomerOrderNote(order.notes);
                const orderTime = new Date(order.createdAt).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                });
                const dispatchSummary =
                  order.status === "ready_for_pickup"
                    ? order.fulfillmentType === "pickup"
                      ? "Ready at counter for self-pickup"
                      : order.riderId
                        ? `Rider Ready: ${order.riderName || "Assigned"}`
                        : order.isRebroadcast
                          ? "Waiting for Rider · Re-broadcasted"
                          : "Waiting for Rider"
                    : order.status === "out_for_delivery"
                      ? order.isStoreSelfDelivery
                        ? "Store Staff Delivering"
                        : `With ${order.riderName || "rider"}`
                      : order.status === "accepted" || order.status === "preparing"
                        ? order.fulfillmentType === "pickup"
                          ? "Self-Pickup Order"
                          : order.riderId
                            ? `Rider: ${order.riderName || "Assigned"}`
                            : "Finding independent rider"
                        : order.status === "delivered"
                          ? order.fulfillmentType === "dine_in"
                            ? "Dine-In Confirmed"
                            : order.fulfillmentType === "pickup"
                              ? "Picked Up"
                              : `${order.isRemitted ? "Completed · Cash Settled" : "Completed · COD Pending"}${
                                  order.riderName ? ` · Rider: ${order.riderName}` : ""
                                }`
                          : order.status === "cancelled"
                            ? "Order Cancelled"
                            : "New Order · Needs Confirmation";

                const showDispatchEscalated =
                  order.status === "accepted" &&
                  order.fulfillmentType !== "pickup" &&
                  !order.riderId &&
                  isDeliveryUnclaimedEscalated(
                    order.status,
                    order.updatedAt,
                    order.riderId,
                    order.fulfillmentType,
                    15,
                    nowTick
                  );

                const statusPillClass =
                  order.status === "cancelled"
                    ? "bg-red-50 border-red-200"
                    : order.status === "delivered"
                      ? "bg-emerald-50 border-emerald-200"
                      : "bg-orange-50 border-orange-200";
                const statusPillTextClass =
                  order.status === "cancelled"
                    ? "text-red-700"
                    : order.status === "delivered"
                      ? "text-emerald-700"
                      : "text-[#EA5410]";

                return (
                  <View
                    key={order.id}
                    className={`p-3.5 rounded-2xl transition-colors ${
                      isActiveTicket
                        ? "bg-white border border-orange-200/90 hover:border-[#EA5410]"
                        : "bg-gray-50/50 border border-gray-200 hover:border-gray-300"
                    }`}
                  >
                    <Pressable
                      onPress={() => setViewingTicketOrder(order)}
                      className="cursor-pointer"
                    >
                      {/* Top Header: Order Number + Customer Name + Timestamp + Status Pill */}
                      <View className="flex-row items-center justify-between gap-2 mb-1.5">
                        <View className="flex-row items-center gap-1.5 flex-1 min-w-0 flex-wrap">
                          <Text className="font-bold text-gray-900 text-[13px]">{order.orderNumber}</Text>
                          {order.customerName ? (
                            <Text className="text-xs font-semibold text-gray-700" numberOfLines={1}>
                              · {order.customerName}
                            </Text>
                          ) : null}
                          <Text className="text-[11px] text-gray-400 font-medium">
                            · {orderTime}
                          </Text>
                        </View>
                        <View className={`border px-2 py-0.5 rounded-md shrink-0 ${statusPillClass}`}>
                          <Text className={`text-[10px] font-bold uppercase tracking-wider ${statusPillTextClass}`}>
                            {token.label}
                          </Text>
                        </View>
                      </View>

                      {/* Items + Status Pill Row */}
                      <View className="flex-row items-start justify-between gap-2.5">
                        <View className="flex-1 min-w-0">
                          <Text className="text-xs font-semibold text-gray-800 leading-4" numberOfLines={2}>
                            {itemsSummary}
                          </Text>
                          <View className="flex-row items-center gap-1 mt-1">
                            <Ionicons name="location-outline" size={11} color="#9CA3AF" />
                            <Text className="text-[11px] text-gray-500 flex-1" numberOfLines={1}>
                              {order.deliveryAddress || `Barangay ${order.barangay}`}
                              {order.customerPhone ? ` · ${order.customerPhone}` : ""}
                            </Text>
                          </View>
                        </View>

                        <Text className="font-bold text-[#EA5410] text-sm tabular-nums shrink-0">
                          ₱{Math.max(0, order.subtotal - (order.discount ?? 0)).toFixed(2)}
                        </Text>
                      </View>

                      {/* Customer Cooking / Special Instruction Callout (Plain human-readable) */}
                      {customerNote && order.status !== "cancelled" ? (
                        <Text className="mt-2 text-[11px] text-amber-900 font-medium leading-4">
                          {formatPlainOrderNote(customerNote)}
                        </Text>
                      ) : null}

                      {/* Decline Reason Callout */}
                      {order.status === "cancelled" && order.notes ? (
                        <View className="mt-2 bg-rose-50 border border-rose-200 px-2.5 py-1.5 rounded-lg flex-row items-center gap-1.5">
                          <Ionicons name="alert-circle-outline" size={12} color="#E11D48" />
                          <Text className="text-[11px] text-rose-800 font-medium flex-1" numberOfLines={2}>
                            {getOrderCancellationReason(order) ||
                              "This order was cancelled. Please contact the store if you need help."}
                          </Text>
                        </View>
                      ) : null}
                    </Pressable>

                    {/* Handshake Completion PIN */}
                    {order.handshakePin ? (
                      <View className="mt-2 px-2.5 py-1.5 rounded-lg bg-indigo-50 border border-indigo-100 flex-row items-center justify-between">
                        <View className="flex-row items-center gap-1.5">
                          <Ionicons name="key-outline" size={13} color="#4338CA" />
                          <Text className="text-[11px] font-semibold text-indigo-950">
                            Handshake PIN
                          </Text>
                        </View>
                        <Text className="font-mono text-[11px] font-extrabold tracking-widest text-indigo-700 tabular-nums">
                          {order.handshakePin}
                        </Text>
                      </View>
                    ) : null}

                    {/* Clean Status Strip (Click to open Receipt) */}
                    <Pressable
                      onPress={() => setViewingTicketOrder(order)}
                      accessibilityRole="button"
                      accessibilityLabel="Open order receipt"
                      className="mt-2.5 px-2.5 py-1.5 rounded-lg bg-gray-50 border border-gray-200/70 flex-row items-center gap-1.5 cursor-pointer hover:bg-gray-100/70"
                    >
                      {order.status === "ready_for_pickup" && !order.riderId && order.fulfillmentType !== "pickup" ? (
                        <Ionicons name="time-outline" size={13} color="#B45309" />
                      ) : order.riderId || order.status === "out_for_delivery" ? (
                        <Ionicons
                          name="bicycle-outline"
                          size={13}
                          color={order.riderId ? "#059669" : "#6B7280"}
                        />
                      ) : null}
                      <Text
                        className={`text-[11px] font-semibold flex-1 ${
                          order.status === "ready_for_pickup" && !order.riderId && order.fulfillmentType !== "pickup"
                            ? "text-amber-800"
                            : order.riderId
                              ? "text-emerald-700"
                              : "text-gray-600"
                        }`}
                        numberOfLines={1}
                      >
                        {dispatchSummary}
                      </Text>
                    </Pressable>

                    {/* Balanced Action Buttons Row */}
                    {order.status === "placed" && (
                      <View className="flex-row items-center gap-2 mt-2.5">
                        <Pressable
                          disabled={isProcessing}
                          onPress={() => {
                            setDecliningOrder(order);
                            setSelectedOrderDeclineReason(ORDER_DECLINE_REASONS[0]);
                            setCustomOrderDeclineText("");
                          }}
                          className="h-8 px-3 rounded-lg bg-white border border-gray-200 hover:bg-gray-50 flex-row items-center justify-center gap-1 cursor-pointer"
                        >
                          <Text className="text-[11px] font-semibold text-gray-700">Decline</Text>
                        </Pressable>
                        <Pressable
                          disabled={isProcessing}
                          onPress={() =>
                            handleOrderStatusUpdate(
                              order.id,
                              order.fulfillmentType === "dine_in" ? "delivered" : "accepted"
                            )
                          }
                          className="flex-1 h-8 bg-[#EA5410] hover:bg-[#D04508] px-3 rounded-lg flex-row items-center justify-center gap-1 cursor-pointer"
                        >
                          <Ionicons name="checkmark-circle" size={13} color="white" />
                          <Text className="text-[11px] font-bold text-white">
                            {order.fulfillmentType === "dine_in" ? "Confirm Dine-In" : "Accept Order"}
                          </Text>
                        </Pressable>
                      </View>
                    )}

                    {order.status === "accepted" && (
                      <View className="flex-row items-center gap-2 mt-2.5">
                        {showDispatchEscalated ? (
                          <Pressable
                            disabled={isProcessing}
                            onPress={() => handleStoreSelfDelivery(order.id)}
                            className="h-8 px-3 rounded-lg bg-white border border-orange-200 hover:bg-orange-50 flex-row items-center justify-center cursor-pointer"
                          >
                            <Text className="text-[11px] font-semibold text-[#EA5410]">
                              Store Delivery
                            </Text>
                          </Pressable>
                        ) : null}
                        <Pressable
                          disabled={isProcessing}
                          onPress={() => handleOrderStatusUpdate(order.id, "preparing")}
                          className="flex-1 h-8 bg-[#EA5410] hover:bg-[#D04508] px-3 rounded-lg flex-row items-center justify-center cursor-pointer"
                        >
                          <Text className="text-[11px] font-bold text-white">Start Cooking</Text>
                        </Pressable>
                      </View>
                    )}

                    {order.status === "preparing" && (
                      <View className="flex-row items-center gap-2 mt-2.5">
                        <Pressable
                          disabled={isProcessing}
                          onPress={() => handleOrderStatusUpdate(order.id, "ready_for_pickup")}
                          className="flex-1 h-8 bg-[#EA5410] hover:bg-[#D04508] px-3 rounded-lg flex-row items-center justify-center cursor-pointer"
                        >
                          <Text className="text-[11px] font-bold text-white">Mark Ready</Text>
                        </Pressable>
                      </View>
                    )}

                    {order.status === "ready_for_pickup" &&
                      (order.fulfillmentType === "pickup" ? (
                        <View className="flex-row items-center gap-2 mt-2.5">
                          <Pressable
                            disabled={isProcessing}
                            onPress={() => handleOrderStatusUpdate(order.id, "delivered")}
                            className="flex-1 h-8 bg-emerald-600 hover:bg-emerald-700 px-3 rounded-lg flex-row items-center justify-center gap-1 cursor-pointer"
                          >
                            <Ionicons name="checkmark-done" size={13} color="white" />
                            <Text className="text-[11px] font-bold text-white">Mark as Picked Up</Text>
                          </Pressable>
                        </View>
                      ) : !order.riderId ? (
                        <View className="flex-row items-center gap-2 mt-2.5">
                          <Pressable
                            disabled={isProcessing}
                            onPress={() => handleRebroadcast(order.id)}
                            className="flex-1 h-8 bg-white hover:bg-gray-50 px-3 rounded-lg flex-row items-center justify-center border border-gray-200 cursor-pointer"
                          >
                            <Text className="text-[11px] font-semibold text-gray-700">
                              Re-broadcast
                            </Text>
                          </Pressable>
                          <Pressable
                            disabled={isProcessing}
                            onPress={() => handleStoreSelfDelivery(order.id)}
                            className="flex-1 h-8 bg-orange-50/70 hover:bg-orange-100 px-3 rounded-lg flex-row items-center justify-center border border-orange-200 cursor-pointer"
                          >
                            <Text className="text-[11px] font-bold text-[#EA5410]">
                              Store Delivery
                            </Text>
                          </Pressable>
                        </View>
                      ) : null)}

                    <Pressable
                      onPress={() => setTrackingOrderId(order.id)}
                      accessibilityRole="button"
                      accessibilityLabel={`View order ${order.orderNumber || order.id}`}
                      className="mt-2.5 h-8 bg-gray-900 hover:bg-gray-800 px-3 rounded-lg flex-row items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Ionicons name="navigate-outline" size={13} color="#FB923C" />
                      <Text className="text-[11px] font-bold text-white">
                        View Order
                      </Text>
                    </Pressable>

                    {order.status === "out_for_delivery" && (
                      <View className="flex-row items-center gap-2 mt-2.5">
                        {order.fulfillmentType !== "pickup" ? (
                          <Pressable
                            disabled={isProcessing}
                            onPress={() => handleRebroadcast(order.id)}
                            className="flex-1 h-8 bg-white hover:bg-gray-50 px-3 rounded-lg flex-row items-center justify-center border border-gray-200 cursor-pointer"
                          >
                            <Text className="text-[11px] font-semibold text-gray-700">
                              Re-broadcast
                            </Text>
                          </Pressable>
                        ) : null}
                      </View>
                    )}

                    {order.status === "delivered" &&
                      order.fulfillmentType !== "pickup" &&
                      (order.paymentMethod === "cod" ||
                        order.paymentMethod === "instapay_qr" ||
                        !order.paymentMethod) &&
                      !order.isRemitted && (() => {
                        const completedMs = new Date(order.updatedAt || order.createdAt).getTime();
                        const hoursSinceDelivery = Number.isFinite(completedMs)
                          ? (Date.now() - completedMs) / (1000 * 60 * 60)
                          : 0;
                        const canReportAfter24h = hoursSinceDelivery >= 24;
                        const existingReport = remittanceReports.find((r) => r.orderId === order.id);
                        const netStoreCash = calculateOrderNetStoreRemittance(order);

                        return (
                          <View className="mt-2.5 gap-1.5">
                            {order.paymentMethod === "instapay_qr" ? (
                              <View className="self-start px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200">
                                <Text className="text-[10px] font-bold text-blue-800">
                                  Customer Paid via InstaPay QR
                                  {order.paymentReferenceNumber
                                    ? ` · Ref #${order.paymentReferenceNumber}`
                                    : ""}
                                </Text>
                              </View>
                            ) : null}
                            {(order.discount ?? 0) > 0 ? (
                              <Text className="text-[11px] text-gray-600">
                                Food ₱{order.subtotal.toFixed(2)} − Voucher ₱{(order.discount ?? 0).toFixed(2)} ={" "}
                                <Text className="font-bold text-gray-900">
                                  ₱{netStoreCash.toFixed(2)} net cash
                                </Text>{" "}
                                (Rider keeps ₱{(order.deliveryFee ?? 35).toFixed(2)} delivery fee)
                              </Text>
                            ) : null}
                            <View className="flex-row items-center gap-2">
                            <Pressable
                              disabled={confirmingRemittanceId === order.id}
                              onPress={() =>
                                handleConfirmRemittance(
                                  order.id,
                                  netStoreCash,
                                  order.orderNumber,
                                  order.riderName
                                )
                              }
                              className="flex-1 h-8 bg-[#EA5410] hover:bg-[#D04508] px-3 rounded-lg flex-row items-center justify-center gap-1 cursor-pointer"
                            >
                              {confirmingRemittanceId === order.id ? (
                                <ActivityIndicator size="small" color="white" />
                              ) : null}
                              <Text className="text-[11px] font-bold text-white">
                                Confirm Remittance (₱{netStoreCash.toFixed(2)})
                              </Text>
                            </Pressable>

                            {existingReport ? (
                              <View className="h-8 px-3 rounded-lg bg-amber-50 border border-amber-200 items-center justify-center">
                                <Text className="text-[11px] font-bold text-amber-800">Reported</Text>
                              </View>
                            ) : (
                              <Pressable
                                disabled={reportingOrderId === order.id}
                                onPress={() => handleReportDriverRemittance(order, hoursSinceDelivery)}
                                className={`h-8 px-3 rounded-lg border flex-row items-center justify-center gap-1 cursor-pointer ${
                                  canReportAfter24h
                                    ? "bg-rose-50 border-rose-200 hover:bg-rose-100"
                                    : "bg-gray-100 border-gray-200 opacity-60"
                                }`}
                              >
                                {reportingOrderId === order.id ? (
                                  <ActivityIndicator size="small" color="#BE123C" />
                                ) : (
                                  <Ionicons
                                    name="flag-outline"
                                    size={12}
                                    color={canReportAfter24h ? "#BE123C" : "#9CA3AF"}
                                  />
                                )}
                                <Text
                                  className={`text-[11px] font-bold ${
                                    canReportAfter24h ? "text-rose-700" : "text-gray-400"
                                  }`}
                                >
                                  Report
                                </Text>
                              </Pressable>
                            )}
                            </View>
                          </View>
                        );
                      })()}
                  </View>
                );
              })}
              </ScrollView>
            )}
          </View>
        </View>
      </View>
      )}

      {/* Returned No-Show Orders & Trip Fees */}
      {(!isCompactScreen || mobileWorkspaceTab === "orders") && noShowComps.length > 0 && (
        <View className="w-full mb-5">
          <View className="bg-white rounded-2xl border border-gray-200/90 overflow-hidden">
            <View className="px-4 py-3.5 border-b border-gray-100">
              <View className="flex-row items-center justify-between gap-2">
                <Text className="text-sm font-bold text-gray-900">Returned no-show orders</Text>
                <View className="px-2 py-0.5 rounded-full bg-orange-50 border border-orange-200">
                  <Text className="text-[10px] font-bold text-[#EA5410]">
                    {noShowComps.filter((c) => c.status === "pending_merchant_confirmation").length} awaiting confirmation
                  </Text>
                </View>
              </View>
              <Text className="text-[11px] text-gray-500 mt-1">
                Riders return food here after a verified customer no-show. Confirm receipt to make the fee payable. Or dispute the return for Support review.
              </Text>
            </View>

            <View className="p-4 gap-3">
              {noShowComps.map((comp) => {
                const order = orders.find((o) => o.id === comp.orderId);
                const orderLabel = order?.orderNumber || `#${comp.orderId.slice(0, 8)}`;
                const electionAvailable = isFoodElectionAvailable(comp.foodTotalCentavos, comp.amountCentavos);
                const payoutFresh =
                  comp.payoutCheckinAt !== null &&
                  Date.now() - new Date(comp.payoutCheckinAt).getTime() <
                    NO_SHOW_PAYOUT_CHECKIN_FRESH_MINUTES * 60000;
                return (
                  <View key={comp.id} className="p-3.5 bg-gray-50 border border-gray-200 rounded-2xl gap-2.5">
                    <View className="flex-row items-center justify-between gap-2 flex-wrap">
                      <Text className="text-xs font-bold text-gray-900">
                        {orderLabel} · Trip fee ₱{(comp.amountCentavos / 100).toFixed(2)}
                        <Text className="font-semibold text-gray-500">
                          {" "}· Food ₱{(comp.foodTotalCentavos / 100).toFixed(2)}
                        </Text>
                      </Text>
                      <View className="px-2 py-0.5 rounded-full bg-orange-100 border border-orange-200">
                        <Text className="text-[10px] font-bold text-orange-800">
                          {NO_SHOW_COMPENSATION_STATUS_LABELS[comp.status]}
                        </Text>
                      </View>
                    </View>

                    {comp.returnCheckinAt ? (
                      <Text className="text-[11px] text-gray-500">
                        Rider returned: {new Date(comp.returnCheckinAt).toLocaleString()}
                        {comp.returnPhotoSha256 ? " · The rider gave a sealed-bag photo." : ""}
                      </Text>
                    ) : null}

                    {comp.returnPhotoUrl ? (
                      <Image
                        source={{ uri: comp.returnPhotoUrl }}
                        style={{ width: "100%", height: 140, borderRadius: 12 }}
                        resizeMode="cover"
                      />
                    ) : null}

                    {comp.disputeDetails ? (
                      <Text className="text-[11px] text-gray-500">
                        Dispute: {comp.disputeReason ? `${comp.disputeReason} — ` : ""}{comp.disputeDetails}
                      </Text>
                    ) : null}

                    {comp.status === "pending_merchant_confirmation" ? (
                      <View className="gap-2">
                        <View className="flex-row flex-wrap gap-2">
                          <Pressable
                            disabled={actingCompId === comp.id}
                            onPress={() => void handleConfirmNoShowReturn(comp, "received_disposed")}
                            className={`px-3 py-2 rounded-lg flex-row items-center gap-1.5 ${
                              actingCompId === comp.id ? "bg-gray-300" : "bg-emerald-600 active:bg-emerald-700 cursor-pointer"
                            }`}
                          >
                            <Ionicons name="checkmark-circle-outline" size={13} color="#FFFFFF" />
                            <Text className="text-[11px] font-bold text-white">Received. Dispose and pay fee</Text>
                          </Pressable>
                          <Pressable
                            disabled={actingCompId === comp.id}
                            onPress={() => void handleConfirmNoShowReturn(comp, "disposed_after_photo")}
                            className="px-3 py-2 bg-white border border-gray-300 active:bg-gray-100 rounded-lg flex-row items-center gap-1.5 cursor-pointer"
                          >
                            <Ionicons name="trash-outline" size={13} color="#374151" />
                            <Text className="text-[11px] font-bold text-gray-700">Confirm disposal from photo</Text>
                          </Pressable>
                          <Pressable
                            disabled={actingCompId === comp.id || !electionAvailable}
                            onPress={() => void handleConfirmNoShowReturn(comp, "driver_kept_settlement")}
                            className={`px-3 py-2 rounded-lg flex-row items-center gap-1.5 border ${
                              electionAvailable
                                ? "bg-white border-gray-300 active:bg-gray-100 cursor-pointer"
                                : "bg-gray-100 border-gray-200"
                            }`}
                          >
                            <Ionicons name="restaurant-outline" size={13} color={electionAvailable ? "#374151" : "#9CA3AF"} />
                            <Text className={`text-[11px] font-bold ${electionAvailable ? "text-gray-700" : "text-gray-400"}`}>
                              Rider keeps food instead
                            </Text>
                          </Pressable>
                          <Pressable
                            onPress={() => {
                              setDisputeComp(comp);
                              setDisputeReason("");
                              setDisputeDetails("");
                            }}
                            className="px-3 py-2 bg-white border border-rose-200 active:bg-rose-50 rounded-lg flex-row items-center gap-1.5 cursor-pointer"
                          >
                            <Ionicons name="flag-outline" size={13} color="#DC2626" />
                            <Text className="text-[11px] font-bold text-rose-700">Dispute return</Text>
                          </Pressable>
                        </View>
                        {!electionAvailable ? (
                          <Text className="text-[10px] text-gray-400">
                            The rider cannot keep the food. The food total is more than the trip fee.
                          </Text>
                        ) : null}
                      </View>
                    ) : null}

                    {comp.status === "payable" ? (
                      <View className="gap-1.5">
                        {payoutFresh ? (
                          <Text className="text-[11px] font-semibold text-emerald-700">
                            The rider checks in at the store now. Give ₱{(comp.amountCentavos / 100).toFixed(2)} cash to the rider. Then tap Paid.
                          </Text>
                        ) : (
                          <Text className="text-[11px] text-gray-500">
                            Wait for the rider check-in. You can confirm payment after the check-in.
                          </Text>
                        )}
                        <Pressable
                          disabled={actingCompId === comp.id || !payoutFresh}
                          onPress={() => void handleMarkNoShowFeePaid(comp)}
                          className={`self-start px-3 py-2 rounded-lg flex-row items-center gap-1.5 ${
                            payoutFresh && actingCompId !== comp.id
                              ? "bg-emerald-600 active:bg-emerald-700 cursor-pointer"
                              : "bg-gray-200"
                          }`}
                        >
                          <Ionicons name="cash-outline" size={13} color={payoutFresh ? "#FFFFFF" : "#9CA3AF"} />
                          <Text className={`text-[11px] font-bold ${payoutFresh ? "text-white" : "text-gray-400"}`}>
                            {actingCompId === comp.id ? "Confirming..." : "Mark fee paid"}
                          </Text>
                        </Pressable>
                      </View>
                    ) : null}

                    {comp.status === "disputed" ? (
                      <Text className="text-[11px] font-semibold text-gray-600">
                        The Support Team reviews this case now. The fee is on hold until the decision.
                      </Text>
                    ) : null}

                    {comp.status === "settled_cash" || comp.status === "settled_food" ? (
                      <Text className="text-[11px] text-emerald-700 font-semibold">
                        Settled{comp.riderPaidAt ? ` · paid ${new Date(comp.riderPaidAt).toLocaleString()}` : ""}.
                      </Text>
                    ) : null}

                    {comp.status === "denied" ? (
                      <Text className="text-[11px] text-rose-600 font-semibold">
                        The Support Team denied this fee{comp.decisionNote ? `: ${comp.decisionNote}` : ""}
                      </Text>
                    ) : null}

                    {comp.status === "expired_uncollected" ? (
                      <Text className="text-[11px] text-gray-500">The claim period ended. The record stays in the system.</Text>
                    ) : null}
                  </View>
                );
              })}
            </View>
          </View>
        </View>
      )}

      {/* Table Bookings Section (Single-Row Filter/Search + Scrollable Container) */}
      {(!isCompactScreen || mobileWorkspaceTab === "bookings") && (
      <View ref={tableBookingsRef} className="bg-white rounded-2xl border border-gray-200/90 p-4 sm:p-5 mb-6">
        <View className="pb-3.5 border-b border-gray-100 mb-3.5">
          <View className="flex-row justify-between items-center gap-2 mb-2.5">
            <Text className="text-sm font-bold text-gray-900">Table Bookings</Text>
          </View>

          {/* Compact Single-Row Search (Left) & Filter (Right) */}
          <View className="flex-row items-center gap-2">
            <View className="flex-row items-center bg-gray-50 border border-gray-200 rounded-lg px-2.5 h-8 flex-1 sm:flex-none sm:w-56">
              <Ionicons name="search-outline" size={13} color="#9CA3AF" />
              <TextInput
                value={resSearchQuery}
                onChangeText={setResSearchQuery}
                placeholder="Search bookings..."
                placeholderTextColor="#9CA3AF"
                className="ml-1.5 text-xs text-gray-800 flex-1 outline-none p-0"
              />
              {resSearchQuery ? (
                <Pressable onPress={() => setResSearchQuery("")} className="cursor-pointer">
                  <Ionicons name="close-circle" size={12} color="#9CA3AF" />
                </Pressable>
              ) : null}
            </View>

            <View className="sm:ml-auto shrink-0">
              <MerchantFilterDropdown
                value={resFilterTab}
                options={[
                  { value: "pending", label: `Active (${pendingReservationsCount})` },
                  { value: "confirmed", label: `Confirmed (${confirmedReservationsCount})` },
                  { value: "completed", label: `Past (${pastReservationsCount})` },
                  { value: "all", label: `All (${reservations.length})` },
                ]}
                onChange={setResFilterTab}
                minWidth={isCompactScreen ? 132 : 175}
              />
            </View>
          </View>
        </View>

        <View
          style={
            filteredReservations.length === 0
              ? { height: 140 }
              : filteredReservations.length >= 4
                ? { height: 380 }
                : { maxHeight: 380 }
          }
        >
          {filteredReservations.length === 0 ? (
            <View className="flex-1 bg-gray-50 border border-gray-200 rounded-xl items-center justify-center px-4">
              <Ionicons name="calendar-outline" size={24} color="#CBD5E1" />
              <Text className="text-gray-600 font-semibold text-xs mt-2">
                {resSearchQuery ? "No matching bookings" : "No bookings yet"}
              </Text>
            </View>
          ) : (
            <ScrollView
              className={filteredReservations.length >= 4 ? "flex-1" : undefined}
              nestedScrollEnabled
              contentContainerStyle={{ gap: 10, paddingRight: 2 }}
              showsVerticalScrollIndicator
            >
              {filteredReservations.map((res) => {
              const resToken = getReservationStatusTheme(res.status);
              const isPending = res.status === "pending";
              const isConfirmed = res.status === "confirmed";
              const isActiveBooking = isPending || isConfirmed;
              const isProcessing = processingResId === res.id;
              const noShowStatus = isConfirmed ? canMerchantMarkNoShow(res, nowTick) : null;
              const noShowPastGrace = isConfirmed
                ? evaluateReservationLifecycle(res, new Date(nowTick)).isPastConfirmed
                : false;
              const noShowAllowed = Boolean(noShowStatus?.allowed && noShowPastGrace);
              const noShowLabel = !noShowStatus?.allowed
                ? noShowStatus?.label || ""
                : !noShowPastGrace
                  ? "Wait 15 min after booking time"
                  : "Mark No-Show";

              return (
                <View
                  key={res.id}
                  className={`p-3.5 rounded-xl flex-col md:flex-row justify-between items-start md:items-center gap-2.5 transition-colors ${
                    isActiveBooking
                      ? "bg-white border border-orange-200/90 hover:border-[#EA5410]"
                      : "bg-gray-50/50 border border-gray-200 hover:border-gray-300"
                  }`}
                >
                  {/* Clickable Booking Summary (Opens Full Booking Details Modal) */}
                  <Pressable
                    onPress={() => setViewingReservation(res)}
                    accessibilityRole="button"
                    accessibilityLabel={`View booking details for ${res.customer_name || "Guest Diner"}`}
                    className="flex-1 min-w-0 cursor-pointer w-full"
                  >
                    <View className="flex-row items-center justify-between gap-2 mb-1">
                      <Text className="font-bold text-gray-900 text-xs flex-1" numberOfLines={1}>
                        {res.customer_name || "Guest Diner"}
                      </Text>
                      <View className={`px-2 py-0.5 rounded-md shrink-0 ${resToken.badgeBg}`}>
                        <Text className={`text-[9px] font-bold uppercase tracking-wider ${resToken.badgeText}`}>
                          {resToken.label}
                        </Text>
                      </View>
                    </View>
                    <Text className="text-[11px] text-gray-500">
                      Party of {res.party_size} · {formatReservationDate(res.reservation_date)} at {res.reservation_time}
                    </Text>
                  </Pressable>

                  {/* Compact Actions + View Details */}
                  <View className="flex-row flex-wrap items-center gap-1.5 shrink-0">
                    {isPending && (
                      <>
                        <Pressable
                          disabled={isProcessing}
                          onPress={() => void handleReservationUpdate(res.id, "confirmed")}
                          className="h-7 bg-[#EA5410] hover:bg-[#D04508] px-3 rounded-lg flex-row items-center gap-1 cursor-pointer"
                        >
                          <Text className="text-[11px] font-bold text-white">Approve</Text>
                        </Pressable>
                        <Pressable
                          disabled={isProcessing}
                          onPress={() => openDeclineReservationModal(res)}
                          className="h-7 bg-white border border-gray-200 hover:bg-rose-50 hover:border-rose-200 px-2.5 rounded-lg flex-row items-center gap-1 cursor-pointer"
                        >
                          <Text className="text-[11px] font-semibold text-rose-700">Decline</Text>
                        </Pressable>
                      </>
                    )}

                    {isConfirmed && (
                      <>
                        <Pressable
                          disabled={isProcessing}
                          onPress={() => void handleReservationUpdate(res.id, "completed")}
                          className="h-7 bg-[#EA5410] hover:bg-[#D04508] px-3 rounded-lg flex-row items-center gap-1 cursor-pointer"
                        >
                          <Text className="text-[11px] font-bold text-white">Mark as Seated</Text>
                        </Pressable>
                        <Pressable
                          disabled={isProcessing || !noShowAllowed}
                          onPress={() => {
                            if (!noShowAllowed) {
                              showError(
                                "No-Show Not Yet Allowed",
                                "You can mark a No-Show 15 minutes after the scheduled reservation time. The system records a Support report when you confirm."
                              );
                              return;
                            }
                            setNoShowConfirmTarget(res);
                          }}
                          className={`h-7 px-2.5 rounded-lg flex-row items-center gap-1 border ${
                            noShowAllowed
                              ? "bg-rose-50 border-rose-200 hover:bg-rose-100 cursor-pointer"
                              : "bg-gray-100 border-gray-200 opacity-70"
                          }`}
                        >
                          <Text
                            className={`text-[11px] font-semibold ${
                              noShowAllowed ? "text-rose-800" : "text-gray-600"
                            }`}
                          >
                            {noShowAllowed ? "No-Show" : `No-Show (${noShowLabel})`}
                          </Text>
                        </Pressable>
                      </>
                    )}

                    <Pressable
                      onPress={() => setViewingReservation(res)}
                      className="h-7 px-2.5 bg-white hover:bg-gray-50 border border-gray-200 rounded-lg items-center justify-center cursor-pointer"
                    >
                      <Text className="text-[11px] font-semibold text-gray-700">Details</Text>
                    </Pressable>
                  </View>
                </View>
              );
            })}
            </ScrollView>
          )}
        </View>
      </View>
      )}

      {/* Dispute No-Show Return Modal (Support review) */}
      <Modal
        visible={disputeComp !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setDisputeComp(null)}
      >
        <View className="flex-1 items-center justify-center bg-black/50 px-4">
          <View className="w-full max-w-md bg-white rounded-2xl p-5">
            <Text className="text-sm font-black text-gray-900">Dispute the return</Text>
            <Text className="text-[11px] text-gray-500 mt-1 mb-3">
              The system puts the trip fee on hold. The Support Team reviews the evidence from the two accounts.
            </Text>

            <View className="flex-row flex-wrap gap-1.5 mb-3">
              {[
                "Disposal proof is missing or invalid",
                "Rider did not arrive",
                "Rider kept the food against policy",
                "Fee amount is incorrect",
                "Other",
              ].map((reason) => {
                const selected = disputeReason === reason;
                return (
                  <Pressable
                    key={reason}
                    onPress={() => setDisputeReason(reason)}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    className={`px-2.5 py-1.5 rounded-lg border ${
                      selected
                        ? "bg-rose-50 border-rose-300 cursor-pointer"
                        : "bg-white border-gray-200 active:bg-gray-50 cursor-pointer"
                    }`}
                  >
                    <Text className={`text-[11px] font-semibold ${selected ? "text-rose-700" : "text-gray-700"}`}>
                      {reason}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <TextInput
              value={disputeDetails}
              onChangeText={setDisputeDetails}
              placeholder="Describe the event. Use a minimum of 10 characters."
              placeholderTextColor="#9CA3AF"
              multiline
              numberOfLines={4}
              className="w-full bg-gray-50 border border-gray-200 rounded-xl p-3 text-xs text-gray-800 min-h-[96px] outline-none"
              textAlignVertical="top"
            />
            <Text className="text-[10px] text-gray-400 mt-1">
              {disputeDetails.trim().length}/1000 characters
            </Text>

            <View className="flex-row gap-2 mt-4">
              <Pressable
                onPress={() => setDisputeComp(null)}
                className="flex-1 py-2.5 bg-gray-100 active:bg-gray-200 rounded-xl items-center cursor-pointer"
              >
                <Text className="text-xs font-bold text-gray-800">Cancel</Text>
              </Pressable>
              <Pressable
                disabled={submittingDispute}
                onPress={() => void handleSubmitCompDispute()}
                className={`flex-1 py-2.5 rounded-xl items-center ${
                  submittingDispute ? "bg-gray-300" : "bg-rose-600 active:bg-rose-700 cursor-pointer"
                }`}
              >
                <Text className="text-xs font-bold text-white">
                  {submittingDispute ? "Sending..." : "Send to Support"}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Mark as No-Show Confirmation Modal */}
      <Modal
        visible={noShowConfirmTarget !== null}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!processingResId) setNoShowConfirmTarget(null);
        }}
      >
        <View className="flex-1 bg-black/55 justify-center items-center p-4">
          {noShowConfirmTarget ? (
            <View className="bg-white rounded-2xl w-full max-w-sm border border-gray-200 shadow-2xl p-5">
              <View className="w-10 h-10 rounded-xl bg-rose-100 border border-rose-200 items-center justify-center mb-3">
                <Ionicons name="alert-circle" size={22} color="#E11D48" />
              </View>

              <Text className="text-base font-bold text-gray-900 mb-1">
                Confirm Customer No-Show
              </Text>
              <Text className="text-xs text-gray-600 leading-relaxed mb-3">
                Are you sure you want to mark{" "}
                <Text className="font-bold text-gray-900">
                  {noShowConfirmTarget.customer_name || "Guest Diner"}
                </Text>{" "}
                (Party of {noShowConfirmTarget.party_size}) as No-Show for their reservation on{" "}
                <Text className="font-semibold text-gray-800">
                  {formatReservationDate(noShowConfirmTarget.reservation_date)} at{" "}
                  {noShowConfirmTarget.reservation_time}
                </Text>
                ?
              </Text>

              <View className="bg-rose-50 border border-rose-200 rounded-xl p-2.5 mb-4">
                <Text className="text-[11px] font-semibold text-rose-900 leading-snug">
                  This will release the table back to available capacity, record a no-show status, and open a Support case. The Support Team reviews both accounts. The customer can dispute this report.
                </Text>
              </View>

              <View className="flex-row justify-end gap-2 pt-2 border-t border-gray-100">
                <Pressable
                  disabled={Boolean(processingResId)}
                  onPress={() => setNoShowConfirmTarget(null)}
                  className="h-8 px-3.5 rounded-lg bg-gray-100 hover:bg-gray-200 items-center justify-center cursor-pointer"
                >
                  <Text className="text-xs font-semibold text-gray-700">Cancel</Text>
                </Pressable>

                <Pressable
                  disabled={Boolean(processingResId)}
                  onPress={async () => {
                    const check = canMerchantMarkNoShow(noShowConfirmTarget, Date.now());
                    const pastGrace = evaluateReservationLifecycle(
                      noShowConfirmTarget,
                      new Date(),
                    ).isPastConfirmed;
                    if (!check.allowed || !pastGrace) {
                      showError(
                        "No-Show Not Yet Allowed",
                        "You can mark a No-Show 15 minutes after the scheduled reservation time."
                      );
                      setNoShowConfirmTarget(null);
                      return;
                    }
                    const targetId = noShowConfirmTarget.id;
                    setNoShowConfirmTarget(null);
                    await handleReservationNoShowReport(targetId);
                  }}
                  className="h-8 px-4 rounded-lg bg-rose-600 hover:bg-rose-700 flex-row items-center gap-1.5 cursor-pointer shadow-2xs"
                >
                  {processingResId ? (
                    <ActivityIndicator size="small" color="white" />
                  ) : (
                    <Ionicons name="close-circle" size={13} color="white" />
                  )}
                  <Text className="text-xs font-bold text-white">Confirm No-Show</Text>
                </Pressable>
              </View>
            </View>
          ) : null}
        </View>
      </Modal>

      {/* Decline Reservation Reason Modal */}
      <Modal
        visible={decliningReservation !== null}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!processingResId) setDecliningReservation(null);
        }}
      >
        <View className="flex-1 bg-black/55 justify-center items-center p-4">
          {decliningReservation ? (
            <View className="bg-white rounded-2xl w-full max-w-md border border-gray-200 shadow-2xl p-5">
              <View className="flex-row items-center justify-between pb-3 border-b border-gray-100 mb-3.5">
                <View>
                  <Text className="text-base font-bold text-gray-900">
                    Decline Table Request
                  </Text>
                  <Text className="text-[11px] text-gray-400">
                    {decliningReservation.customer_name || "Guest Diner"} • Party of{" "}
                    {decliningReservation.party_size} •{" "}
                    {formatReservationDate(decliningReservation.reservation_date)} at{" "}
                    {decliningReservation.reservation_time}
                  </Text>
                </View>
                <Pressable
                  disabled={Boolean(processingResId)}
                  onPress={() => setDecliningReservation(null)}
                  className="w-7 h-7 rounded-lg bg-gray-100 items-center justify-center cursor-pointer"
                >
                  <Ionicons name="close" size={16} color="#6B7280" />
                </Pressable>
              </View>

              <Text className="text-[11px] font-semibold text-gray-700 mb-1.5">
                Quick reasons
              </Text>
              <View className="flex-row flex-wrap gap-1.5 mb-3">
                {RESERVATION_DECLINE_PRESETS.map((preset) => (
                  <Pressable
                    key={preset}
                    onPress={() => {
                      setDeclineReason(preset);
                      setDeclineReasonError(null);
                    }}
                    className={`px-2.5 py-1 rounded-lg border cursor-pointer ${
                      declineReason === preset
                        ? "bg-orange-50 border-[#EA5410]"
                        : "bg-gray-50 border-gray-200 hover:bg-gray-100"
                    }`}
                  >
                    <Text
                      className={`text-[10px] font-semibold ${
                        declineReason === preset ? "text-[#EA5410]" : "text-gray-600"
                      }`}
                    >
                      {preset}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <View className="flex-row items-center justify-between mb-1">
                <Text className="text-[11px] font-semibold text-gray-700">
                  Message to Customer *
                </Text>
                <Text className="text-[10px] text-gray-400 tabular-nums">
                  {declineReason.length}/250
                </Text>
              </View>
              <TextInput
                value={declineReason}
                onChangeText={(text) => {
                  setDeclineReason(filterReservationDeclineNoteInput(text));
                  setDeclineReasonError(null);
                }}
                maxLength={250}
                multiline
                numberOfLines={3}
                placeholder="Explain why this slot or party size cannot be accommodated..."
                placeholderTextColor="#9CA3AF"
                className={`bg-gray-50 border rounded-lg px-3 py-2 text-xs text-gray-900 h-20 outline-none ${
                  declineReasonError ? "border-rose-400 bg-rose-50/30" : "border-gray-200"
                }`}
                textAlignVertical="top"
              />
              {declineReasonError ? (
                <Text className="text-[11px] font-semibold text-rose-600 mt-1">
                  {declineReasonError}
                </Text>
              ) : null}

              <View className="flex-row justify-end gap-2 mt-4 pt-3 border-t border-gray-100">
                <Pressable
                  disabled={Boolean(processingResId)}
                  onPress={() => setDecliningReservation(null)}
                  className="h-8 px-3.5 rounded-lg bg-gray-100 hover:bg-gray-200 items-center justify-center cursor-pointer"
                >
                  <Text className="text-xs font-semibold text-gray-700">Cancel</Text>
                </Pressable>
                <Pressable
                  disabled={Boolean(processingResId)}
                  onPress={() => void handleConfirmDeclineReservation()}
                  className="h-8 px-4 rounded-lg bg-rose-600 hover:bg-rose-700 flex-row items-center gap-1.5 cursor-pointer"
                >
                  {processingResId ? (
                    <ActivityIndicator size="small" color="white" />
                  ) : (
                    <Ionicons name="send-outline" size={13} color="white" />
                  )}
                  <Text className="text-xs font-bold text-white">Send & Decline</Text>
                </Pressable>
              </View>
            </View>
          ) : null}
        </View>
      </Modal>

      {/* Kitchen Ticket Chit Modal */}
      <Modal
        visible={viewingTicketOrder !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setViewingTicketOrder(null)}
      >
        <View className="flex-1 bg-black/55 justify-center items-center p-4">
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setViewingTicketOrder(null)}
            accessibilityRole="button"
            accessibilityLabel="Close receipt"
          />
          {viewingTicketOrder ? (
            <View className="bg-white rounded-md w-full max-w-sm border border-gray-200 shadow-2xl overflow-hidden max-h-[90vh]">
              <Pressable
                onPress={() => setViewingTicketOrder(null)}
                className="absolute top-3 right-3 z-10 w-8 h-8 rounded-lg bg-gray-100 hover:bg-gray-200 items-center justify-center cursor-pointer"
                accessibilityRole="button"
                accessibilityLabel="Close receipt"
              >
                <Ionicons name="close" size={18} color="#111827" />
              </Pressable>

              <ScrollView>
                {/* Simple paper-receipt header */}
                <View className="px-6 pt-7 pb-4 items-center">
                  <Ionicons name="bicycle-outline" size={46} color="#111827" />
                  <Text className="font-mono text-sm font-bold text-gray-900 mt-2 text-center">
                    Mati FoodFinder
                  </Text>
                  <Text className="font-mono text-xs text-gray-700 text-center">Order Receipt</Text>
                  <Text className="font-mono text-sm font-extrabold text-gray-900 mt-2 text-center">
                    {viewingTicketOrder.orderNumber}
                  </Text>
                  {(() => {
                    const ticketToken = getOrderStatusTheme(
                      viewingTicketOrder.status,
                      viewingTicketOrder.fulfillmentType
                    );
                    const ticketStatusTextClass =
                      viewingTicketOrder.status === "cancelled"
                        ? "text-red-600"
                        : viewingTicketOrder.status === "delivered"
                          ? "text-emerald-600"
                          : "text-[#EA5410]";
                    return (
                      <Text
                        className={`font-mono text-xs font-bold uppercase mt-1 text-center ${ticketStatusTextClass}`}
                      >
                        {ticketToken.label}
                      </Text>
                    );
                  })()}
                </View>

                <View className="border-t border-dashed border-gray-300 mx-6" />

                {/* Order details */}
                <View className="px-6 py-4">
                  <Text className="font-mono text-xs text-gray-800 mb-1.5">
                    Date:{" "}
                    {new Date(viewingTicketOrder.createdAt).toLocaleString("en-PH", {
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                      second: "2-digit",
                      hour12: true,
                    })}
                  </Text>
                  <Text className="font-mono text-xs text-gray-800 mb-1.5">
                    <Text className="font-bold">Restaurant: </Text>
                    {store?.name || "Merchant Store"}
                  </Text>
                  <Text className="font-mono text-xs text-gray-800 mb-1.5">
                    <Text className="font-bold">Customer: </Text>
                    {viewingTicketOrder.customerName || "Customer Diner"}
                    {viewingTicketOrder.customerPhone ? ` (${viewingTicketOrder.customerPhone})` : ""}
                  </Text>
                  <Text className="font-mono text-xs text-gray-800 mb-1.5">
                    <Text className="font-bold">Order Type: </Text>
                    {viewingTicketOrder.fulfillmentType === "pickup"
                      ? "Self-Pickup"
                      : viewingTicketOrder.fulfillmentType === "dine_in"
                      ? "Dine-In"
                      : "Delivery"}
                  </Text>
                  {viewingTicketOrder.status === "delivered" || viewingTicketOrder.paymentMethod === "gcash" ? (
                    <Text className="font-mono text-xs text-gray-800 mb-1.5">
                      <Text className="font-bold">Payment: </Text>
                      {viewingTicketOrder.paymentMethod === "gcash"
                        ? "GCash"
                        : viewingTicketOrder.paymentMethod === "instapay_qr"
                          ? `InstaPay QR${viewingTicketOrder.paymentReferenceNumber ? ` (Ref #: ${viewingTicketOrder.paymentReferenceNumber})` : ""}`
                          : viewingTicketOrder.fulfillmentType === "delivery"
                            ? "Cash on Delivery (COD)"
                            : "Paid at Store"}
                    </Text>
                  ) : null}
                  {viewingTicketOrder.fulfillmentType === "pickup" && viewingTicketOrder.status !== "placed" ? (
                    <Text className="font-mono text-xs text-gray-800 mb-1.5">
                      <Text className="font-bold">Courier: </Text>Counter Pickup (No rider)
                    </Text>
                  ) : viewingTicketOrder.fulfillmentType === "dine_in" && viewingTicketOrder.status !== "placed" ? (
                    <Text className="font-mono text-xs text-gray-800 mb-1.5">
                      <Text className="font-bold">Courier: </Text>Dine-In (No rider)
                    </Text>
                  ) : viewingTicketOrder.fulfillmentType === "delivery" &&
                    (Boolean(viewingTicketOrder.riderName) ||
                      (Boolean(viewingTicketOrder.isStoreSelfDelivery) &&
                        (viewingTicketOrder.status === "out_for_delivery" || viewingTicketOrder.status === "delivered"))) ? (
                    <Text className="font-mono text-xs text-gray-800 mb-1.5">
                      <Text className="font-bold">Courier: </Text>
                      {viewingTicketOrder.riderName
                        ? `${viewingTicketOrder.riderName}${viewingTicketOrder.riderPhone ? ` (${viewingTicketOrder.riderPhone})` : ""}`
                        : "Store Staff Self-Delivery"}
                    </Text>
                  ) : null}
                  <Text className="font-mono text-xs text-gray-800">
                    <Text className="font-bold">
                      {viewingTicketOrder.fulfillmentType === "pickup"
                        ? "Pickup location: "
                        : viewingTicketOrder.fulfillmentType === "dine_in"
                        ? "Dine-In location: "
                        : "Delivery address: "}
                    </Text>
                    {viewingTicketOrder.fulfillmentType === "pickup"
                      ? store?.address || store?.barangay || "Store Counter"
                      : viewingTicketOrder.fulfillmentType === "dine_in"
                      ? store?.address || store?.barangay || "Store Dining Area"
                      : viewingTicketOrder.deliveryAddress || `Barangay ${viewingTicketOrder.barangay}`}
                    {viewingTicketOrder.barangay ? `, Brgy. ${viewingTicketOrder.barangay}` : ""}, Mati City
                  </Text>
                </View>

                <View className="border-t border-dashed border-gray-300 mx-6 mt-4" />

                {/* Items */}
                <View className="px-6 py-4">
                  {viewingTicketOrder.items?.map((item: LiveOrderItem, idx: number) => {
                    const lineTotal = (item.price || 0) * (item.quantity || 1);
                    return (
                      <View key={idx} className="flex-row justify-between items-start mb-2">
                        <View className="flex-1 pr-3">
                          <Text className="font-mono text-xs text-gray-800">
                            {item.name} x{item.quantity}
                          </Text>
                          {item.quantity > 1 ? (
                            <Text className="font-mono text-[10px] text-gray-500">
                              @ ₱{item.price.toFixed(2)} each
                            </Text>
                          ) : null}
                        </View>
                        <Text className="font-mono text-xs font-semibold text-gray-900 tabular-nums">
                          ₱{lineTotal.toFixed(2)}
                        </Text>
                      </View>
                    );
                  })}
                </View>

                <View className="border-t border-dashed border-gray-300 mx-6" />

                {/* Pricing */}
                <View className="px-6 py-4">
                  <View className="flex-row justify-between items-center mb-1.5">
                    <Text className="font-mono text-xs text-gray-700">Subtotal</Text>
                    <Text className="font-mono text-xs text-gray-900 tabular-nums">
                      ₱{(viewingTicketOrder.items?.reduce((acc, i) => acc + i.price * i.quantity, 0) || viewingTicketOrder.total).toFixed(2)}
                    </Text>
                  </View>
                  <View className="flex-row justify-between items-center mb-1.5">
                    <Text className="font-mono text-xs text-gray-700">Service Fee</Text>
                    <Text className="font-mono text-xs text-gray-900 tabular-nums">
                      ₱{(
                        (viewingTicketOrder.platformFee ?? 0) > 0
                          ? viewingTicketOrder.platformFee ?? 0
                          : Math.max(
                              0,
                              Number(
                                (
                                  viewingTicketOrder.total -
                                  ((viewingTicketOrder.subtotal ||
                                    viewingTicketOrder.items?.reduce((acc, i) => acc + i.price * i.quantity, 0) ||
                                    0) +
                                    (viewingTicketOrder.deliveryFee || 0) -
                                    (viewingTicketOrder.discount || 0))
                                ).toFixed(2)
                              )
                            )
                      ).toFixed(2)}
                    </Text>
                  </View>
                  {viewingTicketOrder.deliveryFee ? (
                    <View className="flex-row justify-between items-center mb-1.5">
                      <Text className="font-mono text-xs text-gray-700">Delivery Fee (Mati City)</Text>
                      <Text className="font-mono text-xs text-gray-900 tabular-nums">
                        ₱{viewingTicketOrder.deliveryFee.toFixed(2)}
                      </Text>
                    </View>
                  ) : null}
                  {viewingTicketOrder.discount ? (
                    <View className="flex-row justify-between items-center mb-1.5">
                      <Text className="font-mono text-xs font-semibold text-emerald-600">Voucher Discount</Text>
                      <Text className="font-mono text-xs font-bold text-emerald-700 tabular-nums">
                        -₱{viewingTicketOrder.discount.toFixed(2)}
                      </Text>
                    </View>
                  ) : null}
                  <View className="flex-row justify-between items-baseline mt-2">
                    <Text className="font-mono text-xs font-bold text-gray-900">
                      {viewingTicketOrder.paymentMethod === "gcash" || viewingTicketOrder.status === "delivered"
                        ? "Total Paid"
                        : "Total Amount"}
                    </Text>
                    <Text className="font-mono text-sm font-extrabold text-gray-900 tabular-nums">
                      ₱{viewingTicketOrder.total.toFixed(2)}
                    </Text>
                  </View>
                </View>

                <View className="border-t border-dashed border-gray-300 mx-6" />

                <View className="px-6 py-4 pb-6">
                  <Text className="font-mono text-[11px] leading-4 text-gray-700 text-center">
                    Thank you for your order. Please contact support through the app for delivery issues.
                  </Text>
                </View>
              </ScrollView>

              {/* Chit Modal Action Buttons */}
              <View className="p-4 bg-gray-50 border-t border-gray-200 flex-row justify-between items-center gap-2">
                <Pressable
                  onPress={async () => {
                    if (Platform.OS === "web" && typeof window !== "undefined") {
                      window.print();
                      return;
                    }
                    const itemsList = (viewingTicketOrder.items || [])
                      .map((item) => `• ${item.quantity}x ${item.name} — ₱${(item.price * item.quantity).toFixed(2)}`)
                      .join("\n");
                    const receiptText = [
                      `${store?.name || "Mati FoodFinder"} — Kitchen Chit`,
                      `Order #${viewingTicketOrder.orderNumber}`,
                      `Customer: ${viewingTicketOrder.customerName || "Customer"}`,
                      viewingTicketOrder.deliveryAddress ? `Address: ${viewingTicketOrder.deliveryAddress}` : null,
                      itemsList ? `\nItems:\n${itemsList}` : null,
                      `Service Fee: ₱${(
                        (viewingTicketOrder.platformFee ?? 0) > 0
                          ? viewingTicketOrder.platformFee ?? 0
                          : Math.max(
                              0,
                              Number(
                                (
                                  viewingTicketOrder.total -
                                  ((viewingTicketOrder.subtotal ||
                                    viewingTicketOrder.items?.reduce((acc, i) => acc + i.price * i.quantity, 0) ||
                                    0) +
                                    (viewingTicketOrder.deliveryFee || 0) -
                                    (viewingTicketOrder.discount || 0))
                                ).toFixed(2)
                              )
                            )
                      ).toFixed(2)}`,
                      `\nTotal COD: ₱${viewingTicketOrder.total.toFixed(2)}`,
                    ]
                      .filter(Boolean)
                      .join("\n");
                    try {
                      await Share.share({
                        title: `Kitchen Chit #${viewingTicketOrder.orderNumber}`,
                        message: receiptText,
                      });
                    } catch {
                      showError("Share Failed", "Could not open the share sheet for this kitchen chit.");
                    }
                  }}
                  className="h-9 px-4 rounded-xl bg-gray-900 hover:bg-black text-white flex-row items-center gap-1.5 shadow-2xs cursor-pointer"
                >
                  <Ionicons
                    name={Platform.OS === "web" ? "print-outline" : "share-outline"}
                    size={14}
                    color="white"
                  />
                  <Text className="text-xs font-bold text-white">
                    {Platform.OS === "web" ? "Print Chit" : "Share Chit"}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => setViewingTicketOrder(null)}
                  className="h-9 px-4 rounded-xl bg-gray-200 hover:bg-gray-300 items-center justify-center cursor-pointer"
                >
                  <Text className="text-xs font-bold text-gray-700">Close Ticket</Text>
                </Pressable>
              </View>
            </View>
          ) : null}
        </View>
      </Modal>

      {/* Order Rejection Modal with Customer Reason */}
      <Modal
        visible={decliningOrder !== null}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!processingOrderId) setDecliningOrder(null);
        }}
      >
        <View className="flex-1 bg-black/55 justify-center items-center p-4">
          {decliningOrder ? (
            <View className="bg-white rounded-2xl w-full max-w-md border border-gray-200 shadow-2xl p-5">
              <View className="flex-row items-center justify-between pb-3 border-b border-gray-100 mb-3.5">
                <View>
                  <Text className="text-base font-bold text-gray-900">
                    Decline Order #{decliningOrder.orderNumber}
                  </Text>
                  <Text className="text-[11px] text-gray-400">
                    {decliningOrder.customerName || "Customer"} • ₱{decliningOrder.total.toFixed(2)} COD
                  </Text>
                </View>
                <Pressable
                  disabled={Boolean(processingOrderId)}
                  onPress={() => setDecliningOrder(null)}
                  className="w-7 h-7 rounded-lg bg-gray-100 items-center justify-center cursor-pointer"
                >
                  <Ionicons name="close" size={16} color="#6B7280" />
                </Pressable>
              </View>

              <Text className="text-[11px] font-semibold text-gray-700 mb-1.5">
                Select reason for cancellation:
              </Text>
              <View className="flex-row flex-wrap gap-1.5 mb-3">
                {ORDER_DECLINE_REASONS.map((reason) => (
                  <Pressable
                    key={reason}
                    onPress={() => setSelectedOrderDeclineReason(reason)}
                    className={`px-2.5 py-1.5 rounded-lg border cursor-pointer ${
                      selectedOrderDeclineReason === reason
                        ? "bg-rose-50 border-rose-500"
                        : "bg-gray-50 border-gray-200 hover:bg-gray-100"
                    }`}
                  >
                    <Text
                      className={`text-[11px] font-semibold ${
                        selectedOrderDeclineReason === reason ? "text-rose-700" : "text-gray-700"
                      }`}
                    >
                      {reason}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <View className="mb-1">
                <Text className="text-[11px] font-semibold text-gray-700 mb-1">
                  Additional Note for Customer (Optional)
                </Text>
                <TextInput
                  value={customOrderDeclineText}
                  onChangeText={setCustomOrderDeclineText}
                  maxLength={200}
                  placeholder={
                    selectedOrderDeclineReason === "Other reason"
                      ? "Please specify the reason for the customer..."
                      : "Optional extra message (e.g. out of chicken wings)..."
                  }
                  placeholderTextColor="#9CA3AF"
                  className="bg-gray-50 border border-gray-200 rounded-lg px-3 py-2 text-xs text-gray-900 h-16 outline-none"
                  multiline
                  textAlignVertical="top"
                />
              </View>

              <View className="flex-row justify-end gap-2 mt-4 pt-3 border-t border-gray-100">
                <Pressable
                  disabled={Boolean(processingOrderId)}
                  onPress={() => setDecliningOrder(null)}
                  className="h-8 px-3.5 rounded-lg bg-gray-100 hover:bg-gray-200 items-center justify-center cursor-pointer"
                >
                  <Text className="text-xs font-semibold text-gray-700">Keep Order</Text>
                </Pressable>
                <Pressable
                  disabled={Boolean(processingOrderId)}
                  onPress={() => void handleConfirmDeclineOrder()}
                  className="h-8 px-4 rounded-lg bg-rose-600 hover:bg-rose-700 flex-row items-center gap-1.5 cursor-pointer"
                >
                  {processingOrderId ? (
                    <ActivityIndicator size="small" color="white" />
                  ) : (
                    <Ionicons name="close-circle" size={13} color="white" />
                  )}
                  <Text className="text-xs font-bold text-white">Decline Order</Text>
                </Pressable>
              </View>
            </View>
          ) : null}
        </View>
      </Modal>

      {/* Table Booking Details Modal (Matches Kitchen Queue Ticket Viewing Behavior) */}
      <Modal
        visible={viewingReservation !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setViewingReservation(null)}
      >
        <View className="flex-1 bg-black/50 justify-center items-center p-4">
          <Pressable
            onPress={() => setViewingReservation(null)}
            accessibilityRole="button"
            accessibilityLabel="Close booking details"
            className="absolute inset-0"
          />

          {viewingReservation ? (() => {
            const res = viewingReservation;
            const resToken = getReservationStatusTheme(res.status);
            const noteDisplay = formatReservationNoteDisplay(res.status, res.store_notes);
            const isPending = res.status === "pending";
            const isConfirmed = res.status === "confirmed";
            const noShowStatus = isConfirmed ? canMerchantMarkNoShow(res, nowTick) : null;
            const noShowPastGrace = isConfirmed
              ? evaluateReservationLifecycle(res, new Date(nowTick)).isPastConfirmed
              : false;
            const noShowAllowed = Boolean(noShowStatus?.allowed && noShowPastGrace);
            const noShowLabel = !noShowStatus?.allowed
              ? noShowStatus?.label || ""
              : !noShowPastGrace
                ? "Wait 15 min after booking time"
                : "Mark No-Show";

            return (
              <View className="bg-white rounded-2xl w-full max-w-md border border-gray-200 shadow-2xl overflow-hidden">
                {/* Header */}
                <View className="bg-gray-900 px-5 py-4 flex-row items-center justify-between">
                  <View>
                    <Text className="text-gray-400 text-[10px] font-bold uppercase tracking-wider">
                      Table Booking Details
                    </Text>
                    <Text className="text-white text-base font-bold mt-0.5">
                      {res.reservation_number || `Booking #${res.id.slice(0, 8)}`}
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => setViewingReservation(null)}
                    className="w-8 h-8 rounded-lg bg-gray-800 hover:bg-gray-700 items-center justify-center cursor-pointer"
                  >
                    <Ionicons name="close" size={16} color="white" />
                  </Pressable>
                </View>

                <ScrollView className="max-h-[70vh]" contentContainerStyle={{ padding: 20, gap: 14 }}>
                  <View className="bg-gray-50 border border-gray-200 rounded-xl p-3.5 gap-3">
                    <View className="flex-row justify-between items-center pb-2.5 border-b border-gray-200">
                      <View>
                        <Text className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                          Guest
                        </Text>
                        <Text className="text-sm font-bold text-gray-900 mt-0.5">
                          {res.customer_name || "Guest Diner"}
                        </Text>
                      </View>
                      <View className={`px-2.5 py-1 rounded-md ${resToken.badgeBg}`}>
                        <Text className={`text-[10px] font-bold uppercase ${resToken.badgeText}`}>
                          {resToken.label}
                        </Text>
                      </View>
                    </View>

                    <View className="flex-row flex-wrap gap-3">
                      <View className="flex-1 min-w-[130px]">
                        <Text className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                          Date & Time
                        </Text>
                        <Text className="text-xs font-semibold text-gray-900 mt-0.5">
                          {formatReservationDate(res.reservation_date)} at {res.reservation_time}
                        </Text>
                      </View>
                      <View className="flex-1 min-w-[130px]">
                        <Text className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                          Party Size
                        </Text>
                        <Text className="text-xs font-semibold text-gray-900 mt-0.5">
                          {res.party_size} {res.party_size === 1 ? "Guest" : "Guests"}
                        </Text>
                      </View>
                    </View>

                    <View className="flex-row flex-wrap gap-3">
                      <View className="flex-1 min-w-[130px]">
                        <Text className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                          Seating Preference
                        </Text>
                        <Text className="text-xs font-semibold text-gray-900 mt-0.5">
                          {res.seating_preference || "Standard"}
                        </Text>
                      </View>
                      <View className="flex-1 min-w-[130px]">
                        <Text className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                          Contact Phone
                        </Text>
                        <Text className="text-xs font-semibold text-gray-900 mt-0.5">
                          {res.customer_phone || "Not provided"}
                        </Text>
                      </View>
                    </View>

                    <View className="pt-2 border-t border-gray-200">
                      <Text className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                        Requested On
                      </Text>
                      <Text className="text-xs text-gray-600 mt-0.5">
                        {new Date(res.created_at).toLocaleString("en-PH", {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                          hour: "numeric",
                          minute: "2-digit",
                          hour12: true,
                        })}
                      </Text>
                    </View>
                  </View>

                  {res.special_notes ? (
                    <View className="bg-gray-50 border border-gray-200 rounded-xl p-3">
                      <Text className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                        Guest Note
                      </Text>
                      <Text className="text-xs text-gray-800 mt-1 leading-5">
                        "{res.special_notes}"
                      </Text>
                    </View>
                  ) : null}

                  {noteDisplay ? (
                    <View
                      className={`rounded-xl p-3 border ${
                        noteDisplay.tone === "danger"
                          ? "bg-rose-50 border-rose-200"
                          : "bg-gray-50 border-gray-200"
                      }`}
                    >
                      <Text
                        className={`text-[10px] font-bold uppercase tracking-wider ${
                          noteDisplay.tone === "danger" ? "text-rose-700" : "text-gray-500"
                        }`}
                      >
                        {noteDisplay.label}
                      </Text>
                      <Text
                        className={`text-xs mt-1 leading-5 ${
                          noteDisplay.tone === "danger" ? "text-rose-800" : "text-gray-800"
                        }`}
                      >
                        {noteDisplay.body}
                      </Text>
                    </View>
                  ) : null}
                </ScrollView>

                <View className="px-5 py-3.5 bg-gray-50 border-t border-gray-200 flex-row justify-between items-center gap-2">
                  <View className="flex-row items-center gap-1.5">
                    {isPending && (
                      <>
                        <Pressable
                          disabled={processingResId === res.id}
                          onPress={async () => {
                            await handleReservationUpdate(res.id, "confirmed");
                            setViewingReservation(null);
                          }}
                          className="h-8 px-3 rounded-lg bg-[#EA5410] hover:bg-[#D04508] items-center justify-center cursor-pointer"
                        >
                          <Text className="text-xs font-bold text-white">Approve</Text>
                        </Pressable>
                        <Pressable
                          disabled={processingResId === res.id}
                          onPress={() => {
                            setViewingReservation(null);
                            openDeclineReservationModal(res);
                          }}
                          className="h-8 px-3 rounded-lg bg-white border border-gray-200 hover:bg-rose-50 items-center justify-center cursor-pointer"
                        >
                          <Text className="text-xs font-semibold text-rose-700">Decline</Text>
                        </Pressable>
                      </>
                    )}
                    {isConfirmed && (
                      <>
                        <Pressable
                          disabled={processingResId === res.id}
                          onPress={async () => {
                            await handleReservationUpdate(res.id, "completed");
                            setViewingReservation(null);
                          }}
                          className="h-8 px-3 rounded-lg bg-[#EA5410] hover:bg-[#D04508] items-center justify-center cursor-pointer"
                        >
                          <Text className="text-xs font-bold text-white">Mark as Seated</Text>
                        </Pressable>
                        <Pressable
                          disabled={processingResId === res.id || !noShowAllowed}
                          onPress={() => {
                            if (!noShowAllowed) {
                              showError(
                                "No-Show Not Yet Allowed",
                                "You can mark a No-Show 15 minutes after the scheduled reservation time. The system records a Support report when you confirm."
                              );
                              return;
                            }
                            setViewingReservation(null);
                            setNoShowConfirmTarget(res);
                          }}
                          className={`h-8 px-3 rounded-lg border items-center justify-center ${
                            noShowAllowed
                              ? "bg-rose-50 border-rose-200 cursor-pointer"
                              : "bg-gray-100 border-gray-200 opacity-70"
                          }`}
                        >
                          <Text
                            className={`text-xs font-semibold ${
                              noShowAllowed ? "text-rose-800" : "text-gray-500"
                            }`}
                          >
                            {noShowAllowed ? "No-Show" : noShowLabel}
                          </Text>
                        </Pressable>
                      </>
                    )}
                  </View>

                  <Pressable
                    onPress={() => setViewingReservation(null)}
                    className="h-8 px-3.5 rounded-lg bg-white border border-gray-200 hover:bg-gray-100 items-center justify-center cursor-pointer"
                  >
                    <Text className="text-xs font-semibold text-gray-700">Close</Text>
                  </Pressable>
                </View>
              </View>
            );
          })() : null}
        </View>
      </Modal>

      {/* Live 24-Hour Grace Period Countdown Modal */}
      {gracePeriodTargetMs !== null ? (() => {
        const remainingSec = Math.max(0, Math.floor((gracePeriodTargetMs - gracePeriodNowMs) / 1000));
        const hrs = Math.floor(remainingSec / 3600);
        const mins = Math.floor((remainingSec % 3600) / 60);
        const secs = remainingSec % 60;
        return (
          <Modal
            visible
            transparent
            animationType="fade"
            onRequestClose={() => setGracePeriodTargetMs(null)}
            statusBarTranslucent
          >
            <View
              style={{ backgroundColor: "rgba(15, 23, 42, 0.45)" }}
              className="flex-1 items-center justify-center px-5"
            >
              <Pressable
                onPress={() => setGracePeriodTargetMs(null)}
                accessibilityRole="button"
                accessibilityLabel="Dismiss modal"
                style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
              />
              <View className="bg-white rounded-2xl px-5 py-4 border border-gray-200 w-full max-w-sm shadow-xl">
                <View className="items-center">
                  <View className="w-10 h-10 rounded-full bg-red-50 items-center justify-center mb-2.5">
                    <Ionicons name="alert-circle" size={22} color="#DC2626" />
                  </View>
                  <Text className="text-sm font-bold text-gray-900 text-center">
                    24-Hour Grace Period
                  </Text>
                  <Text className="text-xs text-gray-600 text-center leading-5 mt-1 tabular-nums">
                    You can only send a report regarding a driver not remitting COD cash after 24 hours from delivery ({hrs}h {mins}m {secs}s remaining).
                  </Text>
                  <Pressable
                    onPress={() => setGracePeriodTargetMs(null)}
                    accessibilityRole="button"
                    className="w-full mt-3.5 py-2.5 px-4 rounded-xl bg-[#EA5410] hover:bg-[#D04508] items-center justify-center cursor-pointer"
                  >
                    <Text className="text-xs font-bold text-white">OK</Text>
                  </Pressable>
                </View>
              </View>
            </View>
          </Modal>
        );
      })() : null}

      <DeliveryTrackerModal
        visible={Boolean(trackingOrder)}
        order={trackingOrder}
        role="merchant"
        onClose={() => setTrackingOrderId(null)}
      />

      <MerchantOnboardingTour
        visible={tourVisible}
        storeName={store?.name || ""}
        planLabel={
          subscriptionSummary.tier === "basic"
            ? "Basic Plan (2-Month Free Trial)"
            : subscriptionSummary.shortBadgeLabel
        }
        isBasicTrial={subscriptionSummary.tier === "basic"}
        stepIndex={tourStep}
        targetRect={tourTargetRect}
        onStartTour={() => setTourStep(0)}
        onNext={() => setTourStep((prev) => Math.min(MERCHANT_TOUR_STEPS.length - 1, prev + 1))}
        onPrev={() => setTourStep((prev) => Math.max(0, prev - 1))}
        onFinish={handleFinishTour}
      />
    </View>
  );
}
