import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  View,
  Text,
  ScrollView,
  TextInput,
  Pressable,
  Image,
  Modal,
  Platform,
  StyleSheet,
  RefreshControl,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as Location from "expo-location";
import { useAuth } from "../../../context/AuthContext";
import { useSession } from "../../../context/SessionContext";
import { useCart } from "../../../context/CartContext";
import { usePrompt } from "../../../context/PromptContext";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useScrollToTopOnFocus } from "../../../hooks/useScrollToTopOnFocus";
import { FoodItem } from "../../../types/restaurant";
import { MATI_BARANGAYS } from "../../../mock/barangays";
import {
  LiveStoreProfile,
  fetchLiveStores,
  fetchLiveMenuItems,
  subscribeToStores,
  subscribeToAllMenuItems,
  subscribeToCatalogLiveSignals,
} from "../../../services/catalog";
import { STORE_CUISINE_OPTIONS } from "../../../services/merchant-registration";
import {
  GeoCoordinates,
  MATI_CITY_HALL_COORDS,
  estimateDeliveryTimeFromDistance,
} from "../../../lib/geo-serviceability";
import { isStoreCurrentlyOpen } from "../../../lib/map-filters";
import {
  createOrder,
  fetchCustomerOrders,
  subscribeToOrders,
  LiveOrder,
} from "../../../services/orders";
import { createReservation as createBackendReservation } from "../../../services/reservations";
import {
  fetchNotifications,
  markAllNotificationsRead as markAllBackendNotificationsRead,
  markNotificationRead,
  subscribeToNotifications,
  NotificationRow,
  AppNotification,
  formatNotificationTimestamp,
} from "../../../services/notifications";
import {
  DINE_IN_CHECKIN_RADIUS_METERS,
  fetchUserVisits,
  isWithinStoreRadiusMeters,
  recordStoreVisit,
  StoreVisitWithStore,
} from "../../../services/visits";
import { getCustomerProfile } from "../../../lib/customer-profile";
import {
  buildPersonalizationSignals,
  rankDishesForPersonalization,
  rankStoresForPersonalization,
} from "../../../lib/personalization";
import {
  fetchCustomerMenuItemRatings,
  fetchMenuItemReviews,
  type MenuItemReviewItem,
} from "../../../services/reviews";
import { NotificationsSheet } from "../../../components/notifications/NotificationsSheet";
import { CheckoutSheet, CheckoutConfirmedPayload } from "../../../components/checkout/CheckoutSheet";
import { ReservationSheet } from "../../../components/reservation/ReservationSheet";
import { RestaurantProfileSheet } from "../../../components/restaurant/RestaurantProfileSheet";
import { GuestGateModal } from "../../../components/auth/GuestGateModal";
import {
  GuidedOnboardingTour,
  type GuidedTourHighlight,
  type GuidedTourStep,
  type TourTargetRect,
} from "../../../components/ui/GuidedOnboardingTour";
import {
  isPortalTourCompleted,
  markPortalTourCompleted,
} from "../../../lib/onboarding-tour";
import { StoreQrScannerModal, type QrCheckInResult } from "../../../components/qr/StoreQrScannerModal";
import { DishDetailsSheet } from "../../../components/restaurant/DishDetailsSheet";
import { FloatingCartBar } from "../../../components/cart/FloatingCartBar";

const mffLogo = require("../../../assets/logo.jpg");
const defaultStoreCover = require("../../../assets/restaurant_default_cover_2.png");

const HOME_CATEGORIES = ["All", ...STORE_CUISINE_OPTIONS] as const;

const CATEGORY_ICONS: Record<string, keyof typeof Ionicons.glyphMap> = {
  All: "grid-outline",
  Meals: "restaurant-outline",
  Seafood: "fish-outline",
  "BBQ & Grill": "flame-outline",
  Merienda: "fast-food-outline",
  Beverages: "cafe-outline",
  Halal: "checkmark-circle-outline",
  "Non-Halal": "restaurant-outline",
  Salad: "leaf-outline",
  Meat: "nutrition-outline",
};

const isUuid = (val?: string | null): val is string =>
  typeof val === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);

const CUSTOMER_TOUR_HIGHLIGHTS: readonly GuidedTourHighlight[] = [
  {
    icon: "restaurant-outline",
    title: "Discover Local Eats",
    desc: "Browse Mati City restaurants, filter by category, and order delivery or pickup.",
  },
  {
    icon: "qr-code-outline",
    title: "Verified Dine-In QR",
    desc: "Scan a store's counter QR within 100m to check in and order dine-in.",
  },
  {
    icon: "map-outline",
    title: "Interactive Food Map",
    desc: "Explore nearby spots, check live open status, and preview routes.",
  },
  {
    icon: "chatbubbles-outline",
    title: "Live Tracking & Community",
    desc: "Track deliveries in real time, reserve tables, and share food reviews.",
  },
];

const CUSTOMER_TOUR_STEPS: readonly GuidedTourStep[] = [
  {
    key: "scanQr",
    title: "QR Dine-In Check-In",
    description:
      "Scan a restaurant's counter QR code when you're within 100m to verify your dine-in visit.",
    placement: "bottom",
  },
  {
    key: "notifications",
    title: "Order & Booking Alerts",
    description:
      "Get real-time updates on your food orders, table reservations, and check-ins.",
    placement: "bottom",
  },
  {
    key: "searchBar",
    title: "Search Restaurants & Dishes",
    description:
      "Find your favorite Mati eateries, dishes, or barangays in seconds.",
    placement: "bottom",
  },
  {
    key: "categoryFilter",
    title: "Category Filter",
    description:
      "Filter restaurants by cuisine or food category to narrow down your cravings.",
    placement: "bottom",
  },
];

export default function MobileHomeScreen() {
  const { isLoggedIn, user } = useAuth();
  const { identity } = useSession();
  const { showError, showSuccess, showPrompt } = usePrompt();
  const { totalCount: cartCount, addItem } = useCart();
  const router = useRouter();
  const { category } = useLocalSearchParams<{ category?: string }>();
  const { width: windowWidth } = useWindowDimensions();
  const isTwoCol = windowWidth >= 768;

  const personalizationEnabled = Boolean(
    isLoggedIn && (identity?.profile?.personalization_consent ?? true)
  );
  const [liveVisits, setLiveVisits] = useState<StoreVisitWithStore[]>([]);
  const [liveDishRatings, setLiveDishRatings] = useState<
    Array<{ menuItemId: string; storeId: string; rating: number; category?: string | null }>
  >([]);
  const [favoriteDishPref, setFavoriteDishPref] = useState<string>("");

  // Filter & Search
  const [selectedCategory, setSelectedCategory] = useState("All");
  const [showCategoryDropdown, setShowCategoryDropdown] = useState(false);
  const [categoryDropdownAnchor, setCategoryDropdownAnchor] = useState<{ x: number; y: number }>({
    x: 16,
    y: 260,
  });
  const categoryBtnRef = useRef<View | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeQuickFilters, setActiveQuickFilters] = useState<string[]>([]);
  const mainScrollRef = useScrollToTopOnFocus<ScrollView>();
  const [viewingGalleryDish, setViewingGalleryDish] = useState<FoodItem | null>(null);
  const [dishReviews, setDishReviews] = useState<MenuItemReviewItem[]>([]);
  const [loadingDishReviews, setLoadingDishReviews] = useState(false);

  useEffect(() => {
    let active = true;
    const rawTargetId = viewingGalleryDish?.menuItemId || viewingGalleryDish?.id;
    const targetId = rawTargetId ? String(rawTargetId) : undefined;
    if (!targetId) {
      setDishReviews([]);
      return;
    }
    setLoadingDishReviews(true);
    fetchMenuItemReviews(targetId)
      .then((rows) => {
        if (active) setDishReviews(rows);
      })
      .catch(() => {
        if (active) setDishReviews([]);
      })
      .finally(() => {
        if (active) setLoadingDishReviews(false);
      });
    return () => {
      active = false;
    };
  }, [viewingGalleryDish]);

  useEffect(() => {
    setSelectedCategory(HOME_CATEGORIES.find((item) => item === category) ?? "All");
  }, [category]);

  // Customer GPS coordinates for real distance-based delivery ETA
  const [userCoords, setUserCoords] = useState<GeoCoordinates>(MATI_CITY_HALL_COORDS);
  const [hasLiveGps, setHasLiveGps] = useState(false);
  const [isLocating, setIsLocating] = useState(false);

  const refreshUserLocation = useCallback(
    async (manual = false) => {
      if (manual) setIsLocating(true);
      try {
        const perm = await Location.getForegroundPermissionsAsync();
        let granted = perm.status === "granted";
        if (!granted && perm.canAskAgain) {
          const req = await Location.requestForegroundPermissionsAsync();
          granted = req.status === "granted";
        }
        if (!granted) {
          if (manual) {
            showError(
              "Location Permission Needed",
              "Allow location access in your browser or device settings to calculate exact distances from you."
            );
          }
          return;
        }
        const pos = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.High,
        });
        if (pos?.coords) {
          setUserCoords({
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
          });
          setHasLiveGps(true);
          if (manual) {
            showSuccess("Location Updated", "Distances and nearby stores now use your current GPS location.");
          }
        }
      } catch {
        if (manual) {
          showError(
            "Unable to Fetch Location",
            "Could not get your GPS coordinates right now. Using Mati City Hall as reference."
          );
        }
      } finally {
        if (manual) setIsLocating(false);
      }
    },
    [showError, showSuccess]
  );

  useEffect(() => {
    void refreshUserLocation(false);
  }, [refreshUserLocation]);

  // Modals visibility
  const [showNotificationsModal, setShowNotificationsModal] = useState(false);
  const [showCheckoutModal, setShowCheckoutModal] = useState(false);
  const [checkoutDish, setCheckoutDish] = useState<FoodItem | null>(null);
  const [showReservationModal, setShowReservationModal] = useState(false);
  const [reservationResto, setReservationResto] = useState("");
  const [showRestaurantModal, setShowRestaurantModal] = useState(false);
  const [activeRestaurant, setActiveRestaurant] = useState<LiveStoreProfile | null>(null);
  const [showScanQrModal, setShowScanQrModal] = useState(false);
  const [customerTourVisible, setCustomerTourVisible] = useState(false);
  const [customerTourStep, setCustomerTourStep] = useState(-1);
  const [customerTourRect, setCustomerTourRect] = useState<TourTargetRect | null>(null);
  const scanQrRef = useRef<View>(null);
  const notificationsRef = useRef<View>(null);
  const searchBarRef = useRef<View>(null);
  const [checkedInStore, setCheckedInStore] = useState<{
    id: string;
    name: string;
    distanceMeters: number;
  } | null>(null);
  const [showGuestGateModal, setShowGuestGateModal] = useState(false);
  const [guestGateAction, setGuestGateAction] = useState<string>("order food or reserve tables");

  const categories = HOME_CATEGORIES;
  const matiBarangays = MATI_BARANGAYS;

  // 100% live Supabase catalog state (no mock fallback records)
  const [restaurants, setRestaurants] = useState<Record<string, LiveStoreProfile>>({});
  const [foodItems, setFoodItems] = useState<FoodItem[]>([]);
  const [catalogLoaded, setCatalogLoaded] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const loadLiveCatalog = useCallback(async () => {
    try {
      const [liveStores, liveMenu] = await Promise.all([
        fetchLiveStores(),
        fetchLiveMenuItems(),
      ]);
      const storeMap: Record<string, LiveStoreProfile> = {};
      for (const s of liveStores) {
        storeMap[s.name] = s;
      }
      setRestaurants(storeMap);
      setFoodItems(liveMenu);
    } catch (err) {
      console.warn("Live catalog fetch error:", err);
    } finally {
      setCatalogLoaded(true);
    }
  }, []);

  const [liveNotifications, setLiveNotifications] = useState<NotificationRow[]>([]);
  const [liveOrders, setLiveOrders] = useState<LiveOrder[]>([]);
  const [dismissedOrderIds, setDismissedOrderIds] = useState<string[]>([]);

  const activeOrderInProgress = liveOrders.find(
    (o) => !["delivered", "cancelled"].includes(o.status)
  );

  const loadNotificationsData = useCallback(async () => {
    try {
      const data = await fetchNotifications();
      setLiveNotifications(data);
    } catch (err) {
      console.warn("Could not load notifications:", err);
    }
  }, []);

  const loadOrdersData = useCallback(async () => {
    try {
      const data = await fetchCustomerOrders();
      setLiveOrders(data);
    } catch (err) {
      console.warn("Could not load customer orders:", err);
    }
  }, []);

  useEffect(() => {
    void loadLiveCatalog();
    const unsubStores = subscribeToStores(loadLiveCatalog);
    const unsubMenu = subscribeToAllMenuItems(loadLiveCatalog);
    const unsubSignals = subscribeToCatalogLiveSignals(loadLiveCatalog);
    return () => {
      unsubStores();
      unsubMenu();
      unsubSignals();
    };
  }, [loadLiveCatalog]);

  useEffect(() => {
    if (isLoggedIn && user?.id) {
      void loadNotificationsData();
      const unsub = subscribeToNotifications(user.id, loadNotificationsData);
      return () => unsub();
    }
  }, [isLoggedIn, user?.id, loadNotificationsData]);

  useEffect(() => {
    if (isLoggedIn) {
      void loadOrdersData();
      const unsub = subscribeToOrders(null, loadOrdersData);
      return () => unsub();
    } else {
      setLiveOrders([]);
    }
  }, [isLoggedIn, loadOrdersData]);

  const displayNotifications: AppNotification[] = liveNotifications.map((n) => ({
    id: n.id,
    title: n.title,
    message: n.message,
    timestamp: formatNotificationTimestamp(n.created_at),
    isRead: n.is_read,
    type: (n.type as AppNotification["type"]) || "system",
  }));

  const displayUnreadCount = liveNotifications.filter((n) => !n.is_read).length;

  const loadPersonalizationData = useCallback(async () => {
    if (!isLoggedIn || !personalizationEnabled) {
      setLiveVisits([]);
      setLiveDishRatings([]);
      return;
    }
    try {
      const [visits, profileData, dishRatings] = await Promise.all([
        fetchUserVisits(),
        getCustomerProfile(user?.id),
        fetchCustomerMenuItemRatings(),
      ]);
      setLiveVisits(visits);
      setFavoriteDishPref(profileData?.favoriteDish || "");
      setLiveDishRatings(dishRatings);
    } catch {
      // Keep non-blocking fallback if visits fetch fails
    }
  }, [isLoggedIn, personalizationEnabled, user?.id]);

  useEffect(() => {
    void loadPersonalizationData();
  }, [loadPersonalizationData]);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    await Promise.all([
      loadLiveCatalog(),
      isLoggedIn ? loadNotificationsData() : Promise.resolve(),
      isLoggedIn ? loadOrdersData() : Promise.resolve(),
      isLoggedIn ? loadPersonalizationData() : Promise.resolve(),
    ]);
    setIsRefreshing(false);
  };

  // Handle Guest Gate Check
  const verifyRegisteredUser = (actionDescription: string): boolean => {
    if (!isLoggedIn) {
      setGuestGateAction(actionDescription);
      setShowGuestGateModal(true);
      return false;
    }
    return true;
  };

  // Open Dedicated Store Profile Page
  const handleOpenRestaurant = (restaurantName: string) => {
    const resto = restaurants[restaurantName];
    const targetId = resto?.id || resto?.slug || encodeURIComponent(restaurantName);
    router.push({
      pathname: "/(mobile)/store/[id]",
      params: { id: targetId, name: restaurantName },
    });
  };

  // Open Store Profile focused on a specific Featured Dish modal
  const handleOpenFeaturedDish = (dish: FoodItem) => {
    const resto = restaurants[dish.store];
    const targetId = dish.storeId || resto?.id || resto?.slug || encodeURIComponent(dish.store);
    router.push({
      pathname: "/(mobile)/store/[id]",
      params: {
        id: targetId,
        name: dish.store,
        dishId: dish.menuItemId || dish.id,
      },
    });
  };

  // Open Table Reservation Sheet
  const handleOpenReservation = (restaurantName?: string) => {
    if (!verifyRegisteredUser("book dining tables")) return;
    if (restaurantName) {
      setReservationResto(restaurantName);
    } else if (!reservationResto) {
      const firstStore = Object.keys(restaurants)[0];
      if (firstStore) setReservationResto(firstStore);
    }
    setShowRestaurantModal(false);
    setShowReservationModal(true);
  };

  // Submit Table Reservation from Sheet
  const handleConfirmReservationFromSheet = async (data: {
    restaurantName: string;
    partySize: number;
    date: string;
    time: string;
    seatingPreference: string;
    specialNotes?: string;
  }) => {
    const match = Object.values(restaurants).find(
      (r) =>
        (r.name &&
          data.restaurantName &&
          r.name.toLowerCase().trim() === data.restaurantName.toLowerCase().trim()) ||
        (r.id &&
          r.name &&
          r.name.toLowerCase().includes((data.restaurantName || "").toLowerCase().trim()))
    );
    const storeId = match?.id && isUuid(match.id) ? match.id : null;
    if (!storeId) {
      showError("Reservation Error", "Selected restaurant is currently unavailable.");
      return;
    }

    try {
      await createBackendReservation({
        storeId,
        partySize: data.partySize,
        reservationDate: data.date,
        reservationTime: data.time,
        seatingPreference: data.seatingPreference,
        specialNotes: data.specialNotes,
      });

      setShowReservationModal(false);
      await loadLiveCatalog();

      setTimeout(() => {
        showSuccess(
          "Booking Request Sent",
          `Your reservation for ${data.partySize} at ${data.restaurantName} on ${data.date} (${data.time}) is pending store confirmation.`,
          "View Bookings",
          () =>
            router.push({
              pathname: "/(mobile)/(tabs)/orders",
              params: { tab: "reservations" },
            })
        );
      }, 180);
      return true;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to submit reservation";
      showError("Reservation Error", message);
      return false;
    }
  };

  // Open Checkout Modal for a Dish
  const handleOpenCheckout = (dish: FoodItem) => {
    if (!verifyRegisteredUser("order food with Cash on Delivery")) return;
    setCheckoutDish(dish);
    setShowCheckoutModal(true);
  };

  // Submit Order from Checkout Sheet
  const handlePlaceOrderFromSheet = async (orderPayload: CheckoutConfirmedPayload) => {
    let targetStoreId =
      (orderPayload.storeId && isUuid(orderPayload.storeId) ? orderPayload.storeId : null) ||
      (orderPayload.dish?.storeId && isUuid(orderPayload.dish.storeId)
        ? orderPayload.dish.storeId
        : null);
    const targetStoreName = orderPayload.storeName || orderPayload.dish?.store || "";
    if (!targetStoreId && targetStoreName) {
      const match = Object.values(restaurants).find(
        (r) =>
          (r.name && r.name.toLowerCase().trim() === targetStoreName.toLowerCase().trim()) ||
          (r.id && r.name && r.name.toLowerCase().includes(targetStoreName.toLowerCase().trim()))
      );
      targetStoreId = match?.id && isUuid(match.id) ? match.id : null;
    }
    if (!targetStoreId) {
      showError("Order Error", "Could not identify the store for this order.");
      return;
    }

    const itemsToOrder =
      orderPayload.items && orderPayload.items.length > 0
        ? orderPayload.items
        : [
            {
              menuItemId: orderPayload.dish?.menuItemId,
              name: orderPayload.dish?.name || "Menu Item",
              price: orderPayload.dish?.price || orderPayload.total,
              quantity: orderPayload.qty || 1,
            },
          ];

    try {
      const createdOrder = await createOrder({
        storeId: targetStoreId,
        items: itemsToOrder,
        fulfillmentType: orderPayload.fulfillment,
        paymentMethod: "cod",
        deliveryAddress:
          orderPayload.address.trim() ||
          (orderPayload.fulfillment === "pickup" ? "Store Counter Pickup" : "Mati City"),
        barangay: orderPayload.barangay,
        notes: orderPayload.notes,
        voucherCode: orderPayload.voucherCode,
        voucherId: orderPayload.voucherId,
        discount: orderPayload.discount,
        customerCoordinates: orderPayload.customerCoordinates,
      });

      setShowCheckoutModal(false);
      router.push({
        pathname: "/(mobile)/(tabs)/orders",
        params: {
          tab: "deliveries",
          trackOrderId: createdOrder.id,
          orderPlaced: "1",
          orderNumber: createdOrder.orderNumber,
          ts: String(Date.now()),
        },
      });
      return true;
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "Could not place order. Please try again.";
      showError("Order Failed", message);
      return false;
    }
  };

  // Open QR Scanner (respects opt-in Personalization consent)
  useEffect(() => {
    if (!isLoggedIn || !user?.id || !identity?.id) return;
    if (!isPortalTourCompleted("customer", user.id, identity.profile?.onboarding_completed_tours)) {
      setCustomerTourStep(-1);
      setCustomerTourVisible(true);
    }
  }, [isLoggedIn, user?.id, identity?.id, identity?.profile?.onboarding_completed_tours]);

  useEffect(() => {
    if (!customerTourVisible || customerTourStep < 0) {
      setCustomerTourRect(null);
      return;
    }
    const stepKey = CUSTOMER_TOUR_STEPS[customerTourStep]?.key;
    const refMap: Record<string, React.RefObject<View | null>> = {
      scanQr: scanQrRef,
      notifications: notificationsRef,
      searchBar: searchBarRef,
      categoryFilter: categoryBtnRef,
    };
    const activeRef = stepKey ? refMap[stepKey] : undefined;
    const timer = setTimeout(() => {
      const node = activeRef?.current as any;
      if (node && typeof node.measureInWindow === "function") {
        node.measureInWindow((x: number, y: number, width: number, height: number) => {
          if (width > 0 && height > 0) {
            setCustomerTourRect({ x, y, width, height });
          } else {
            setCustomerTourRect(null);
          }
        });
      } else {
        setCustomerTourRect(null);
      }
    }, 90);
    return () => clearTimeout(timer);
  }, [customerTourVisible, customerTourStep]);

  const handleFinishCustomerTour = () => {
    setCustomerTourVisible(false);
    setCustomerTourStep(-1);
    setCustomerTourRect(null);
    void markPortalTourCompleted("customer", user?.id, user?.id);
  };

  const handleOpenScanner = () => {
    if (!verifyRegisteredUser("check in at store counters")) return;
    if (!personalizationEnabled) {
      showPrompt({
        title: "Personalization Paused",
        message:
          "Enable Personalization Mode in your Profile to record in-store QR check-ins and tailor your restaurant recommendations.",
        tone: "error",
        actionLabel: "Open Profile",
        onAction: () => router.push("/(mobile)/(tabs)/profile"),
      });
      return;
    }
    setShowScanQrModal(true);
  };

  // QR Check-in completed. Returns the outcome so the QR sheet stays open
  // (with the failure shown inline) instead of closing before the attempt.
  const handlePerformCheckIn = async (
    storeName: string,
    explicitStoreId?: string
  ): Promise<QrCheckInResult> => {
    const match = Object.values(restaurants).find(
      (r) =>
        (explicitStoreId && r.id === explicitStoreId) ||
        r.name === storeName ||
        r.name.toLowerCase().includes((storeName || "").toLowerCase())
    );
    const storeId =
      (explicitStoreId && isUuid(explicitStoreId) ? explicitStoreId : null) ||
      (match?.id && isUuid(match.id) ? match.id : null);

    if (!storeId || !match) {
      return { ok: false, message: "Could not locate that store for check-in." };
    }

    // Verified QR check-in is only available while the store is open.
    if (!isStoreCurrentlyOpen(match.isOpen !== false, match.hours)) {
      return {
        ok: false,
        message: `${match.name} is currently closed. QR check-in is only available during its operating hours.`,
      };
    }

    try {
      // Verify live GPS proximity <= 100m of store's pinned coordinates
      let userCoords: { latitude: number; longitude: number } | null = null;
      if (Platform.OS === "web" && typeof navigator !== "undefined" && navigator.geolocation) {
        userCoords = await new Promise<{ latitude: number; longitude: number } | null>((resolve) => {
          navigator.geolocation.getCurrentPosition(
            (pos) =>
              resolve({
                latitude: pos.coords.latitude,
                longitude: pos.coords.longitude,
              }),
            () => resolve(null),
            { enableHighAccuracy: true, timeout: 6000, maximumAge: 15000 }
          );
        });
      } else {
        const perm = await Location.requestForegroundPermissionsAsync();
        if (perm.status === "granted") {
          const pos = await Location.getCurrentPositionAsync({
            accuracy: Location.Accuracy.High,
          });
          userCoords = {
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
          };
        }
      }

      if (!userCoords) {
        return {
          ok: false,
          message: `GPS is required for check-in. Please enable location services so we can verify you are within ${DINE_IN_CHECKIN_RADIUS_METERS}m of ${match.name}.`,
        };
      }

      const proximity = isWithinStoreRadiusMeters(
        userCoords,
        { latitude: match.latitude, longitude: match.longitude },
        DINE_IN_CHECKIN_RADIUS_METERS
      );

      if (!proximity.within) {
        return {
          ok: false,
          message: `Too far from ${match.name}. You must be within ${DINE_IN_CHECKIN_RADIUS_METERS}m to check in (currently ~${proximity.distanceMeters}m away).`,
        };
      }

      await recordStoreVisit(storeId, "qr_scan", userCoords);
      void loadNotificationsData();
      void loadPersonalizationData();
      setShowScanQrModal(false);

      setTimeout(() => {
        setCheckedInStore({
          id: storeId,
          name: storeName,
          distanceMeters: proximity.distanceMeters,
        });
      }, 180);
      return { ok: true };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Could not record check-in.";
      return { ok: false, message: `Check-in failed. ${message}` };
    }
  };

  const allLiveStores = useMemo(() => Object.values(restaurants), [restaurants]);

  const personalizationSignals = useMemo(() => {
    const storesById: Record<
      string,
      { categories?: string[] | null; cuisine?: string | null; name?: string | null }
    > = {};
    for (const s of allLiveStores) {
      storesById[s.id] = { categories: s.categories, cuisine: s.category, name: s.name };
    }
    return buildPersonalizationSignals({
      enabled: personalizationEnabled,
      visits: liveVisits,
      orders: liveOrders,
      storesById,
      favoriteDish: favoriteDishPref,
      dishRatings: liveDishRatings,
    });
  }, [allLiveStores, personalizationEnabled, liveVisits, liveOrders, favoriteDishPref, liveDishRatings]);

  // Filtered live restaurants with real distance-based delivery ETA & opt-in personalization ranking
  const restaurantList = useMemo(() => {
    const targetCat = selectedCategory.toLowerCase().trim();
    const cleanQuery = searchQuery.trim().toLowerCase();

    const matched = allLiveStores
      .filter((r) => {
        const storeCategories = Array.isArray(r.categories) ? r.categories : [];
        const matchesCat =
          selectedCategory === "All" ||
          storeCategories.some((cat) => {
            const clean = cat.toLowerCase().trim();
            return clean.length > 0 && clean === targetCat;
          });

        const matchesQuery =
          cleanQuery === "" ||
          r.name.toLowerCase().includes(cleanQuery) ||
          r.category.toLowerCase().includes(cleanQuery) ||
          (r.barangay || "").toLowerCase().includes(cleanQuery) ||
          storeCategories.some((cat) => cat.toLowerCase().includes(cleanQuery));

        const matchesQuickFilters = activeQuickFilters.every((filterKey) => {
          if (filterKey === "open_now") {
            return isStoreCurrentlyOpen(r.isOpen !== false, r.hours);
          }
          if (filterKey === "delivery") {
            return r.deliveryEnabled === true;
          }
          if (filterKey === "reservations") {
            return r.reservationsEnabled !== false;
          }
          if (filterKey === "five_stars") {
            return (r.reviews ?? 0) > 0 && Number(r.rating) >= 5;
          }
          if (filterKey === "top_rated") {
            return (r.reviews ?? 0) > 0 && Number(r.rating) >= 4.5;
          }
          return true;
        });

        return matchesCat && matchesQuery && matchesQuickFilters;
      })
      .map((store) => ({
        store,
        eta: estimateDeliveryTimeFromDistance(userCoords, {
          latitude: store.latitude,
          longitude: store.longitude,
        }),
      }))
      .sort((a, b) => a.eta.roadDistanceKm - b.eta.roadDistanceKm);

    if (activeQuickFilters.includes("nearest")) {
      return matched.map((item) => ({
        store: item.store,
        eta: item.eta,
        personalizationReason: undefined as string | undefined,
      }));
    }

    const rankedStores = rankStoresForPersonalization(
      matched.map((item) => item.store),
      personalizationSignals
    );
    const etaById = new Map(matched.map((item) => [item.store.id || item.store.name, item.eta]));

    return rankedStores.map((ranked) => ({
      store: ranked,
      eta: etaById.get(ranked.id || ranked.name)!,
      personalizationReason: ranked.personalizationReason,
    }));
  }, [allLiveStores, searchQuery, selectedCategory, activeQuickFilters, userCoords, personalizationSignals]);

  const hasActivePersonalizationMatches = useMemo(
    () =>
      personalizationEnabled &&
      restaurantList.some((entry) => Boolean(entry.personalizationReason)),
    [personalizationEnabled, restaurantList]
  );

  // Filtered live dishes (re-ranked by opt-in Personalization when enabled)
  const trendingDishes = useMemo(() => {
    const targetCat = selectedCategory.toLowerCase().trim();
    const cleanQuery = searchQuery.trim().toLowerCase();
    const filtered = foodItems
      .filter((d) => d.available)
      .filter((d) => {
        if (selectedCategory !== "All") {
          const dCat = (d.category || "").toLowerCase().trim();
          if (!dCat || dCat !== targetCat) return false;
        }
        if (cleanQuery) {
          return (
            d.name.toLowerCase().includes(cleanQuery) ||
            d.store.toLowerCase().includes(cleanQuery) ||
            (d.category || "").toLowerCase().includes(cleanQuery)
          );
        }
        return true;
      });
    return rankDishesForPersonalization(filtered, personalizationSignals);
  }, [foodItems, searchQuery, selectedCategory, personalizationSignals]);

  const qrStoreOptions = useMemo(
    () =>
      allLiveStores.map((s) => ({
        id: s.id,
        name: s.name,
        barangay: s.barangay,
        category: s.category,
        latitude: s.latitude,
        longitude: s.longitude,
        checkinQrToken: s.checkin_qr_token ?? null,
      })),
    [allLiveStores]
  );

  const selectedCategoryLabel =
    selectedCategory === "All" ? "All Categories" : selectedCategory;

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-[#F8FAFC]">
      {/* 1. TOP APP BAR: Mati FoodFinder Home Header */}
      <View className="px-4 py-2.5 bg-white border-b border-gray-100">
        <View className="w-full max-w-5xl self-center flex-row items-center justify-between gap-3">
          <View className="flex-row items-center gap-2.5 flex-1 min-w-0">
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
              <Text className="text-[11px] font-semibold text-[#EA5410] mt-0.5" numberOfLines={1}>Browse restaurants and dishes in Mati.</Text>
            </View>
          </View>

          {/* Right Action Icons */}
          <View className="flex-row items-center gap-2 shrink-0">
            {isLoggedIn ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Open customer guide"
                onPress={() => {
                  setCustomerTourStep(-1);
                  setCustomerTourVisible(true);
                }}
                className="h-9 px-2.5 rounded-full bg-gray-50 border border-gray-200 flex-row items-center gap-1 active:bg-gray-100 cursor-pointer"
              >
                <Ionicons name="help-circle-outline" size={15} color="#EA5410" />
                <Text className="text-[11px] font-semibold text-gray-800">Guide</Text>
              </Pressable>
            ) : null}

            <View ref={scanQrRef} collapsable={false}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Scan Store QR Code"
                onPress={handleOpenScanner}
                className="w-9 h-9 rounded-full bg-gray-50 border border-gray-200 items-center justify-center active:bg-gray-100 cursor-pointer"
              >
                <Ionicons name="qr-code-outline" size={16} color="#374151" />
              </Pressable>
            </View>

            {isLoggedIn ? (
              <View ref={notificationsRef} collapsable={false}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="View Notifications"
                  onPress={() => setShowNotificationsModal(true)}
                  className="w-9 h-9 rounded-full bg-gray-50 border border-gray-200 items-center justify-center relative active:bg-gray-100 cursor-pointer"
                >
                  <Ionicons name="notifications-outline" size={16} color="#374151" />
                  {displayUnreadCount > 0 && (
                    <View className="absolute -top-1 -right-1 bg-[#EA5410] rounded-full min-w-[16px] h-[16px] items-center justify-center px-1 border border-white">
                      <Text className="text-white text-[8px] font-black">
                        {displayUnreadCount}
                      </Text>
                    </View>
                  )}
                </Pressable>
              </View>
            ) : (
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push("/login")}
                className="bg-[#EA5410] px-3.5 py-2 rounded-full flex-row items-center gap-1.5 active:opacity-90 cursor-pointer"
              >
                <Ionicons name="log-in-outline" size={14} color="white" />
                <Text className="text-white text-xs font-bold">Sign In</Text>
              </Pressable>
            )}
          </View>
        </View>
      </View>

      <ScrollView
        ref={mainScrollRef}
        className="flex-1"
        contentContainerStyle={{ paddingBottom: cartCount > 0 ? 84 : 20 }}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={handleRefresh}
            tintColor="#EA5410"
            colors={["#EA5410"]}
          />
        }
      >
        <View className="w-full max-w-5xl self-center">
          {/* 2. HOME WELCOME HEADER (Guest or Registered Customer) */}
          {!isLoggedIn ? (
            <View className="mx-4 mt-3.5 p-4 bg-white border border-gray-200 rounded-2xl">
              <View className="flex-row items-center justify-between gap-2 mb-1">
                <Text className="text-sm font-black text-gray-900 tracking-tight flex-1">
                  Welcome to Mati FoodFinder
                </Text>
                <View className="bg-gray-100 px-2 py-0.5 rounded-full">
                  <Text className="text-[10px] font-bold text-gray-600">Guest</Text>
                </View>
              </View>
              <Text className="text-xs text-gray-500 leading-5 mb-3">
                Browse local Mati restaurants and menus freely. Sign in when you are ready to order or reserve a table.
              </Text>
              <View className="flex-row items-center gap-2">
                <Pressable
                  accessibilityRole="button"
                  onPress={() => router.push("/login")}
                  className="flex-1 py-2.5 px-3.5 bg-[#EA5410] rounded-xl items-center active:opacity-90 cursor-pointer"
                >
                  <Text className="text-white font-bold text-xs">Sign In or Register</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => router.push("/(mobile)/(tabs)/map")}
                  className="py-2.5 px-3.5 bg-white border border-gray-200 rounded-xl flex-row items-center gap-1.5 active:bg-gray-50 cursor-pointer"
                >
                  <Ionicons name="map-outline" size={14} color="#374151" />
                  <Text className="text-gray-700 font-semibold text-xs">Explore Map</Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <View className="mx-4 mt-3.5 mb-1">
              <Text className="text-base font-black text-gray-900 tracking-tight">
                Welcome back, {user?.name?.split(" ")[0] || "Customer"}
              </Text>
              <Text className="text-xs text-gray-500 mt-0.5">
                Discover live restaurants and menus across Mati City.
              </Text>
            </View>
          )}

          {/* 3. ACTIVE ORDER BANNER */}
          {isLoggedIn &&
            activeOrderInProgress &&
            !dismissedOrderIds.includes(activeOrderInProgress.id) && (
              <View className="mx-4 mt-3 relative">
                <Pressable
                  onPress={() =>
                    router.push({
                      pathname: "/(mobile)/(tabs)/orders",
                      params: {
                        tab: "deliveries",
                        trackOrderId: activeOrderInProgress.id,
                        ts: String(Date.now()),
                      },
                    })
                  }
                  className="bg-gray-900 rounded-2xl p-3.5 flex-row items-center justify-between active:opacity-95 cursor-pointer"
                >
                  <View className="flex-row items-center gap-2.5 flex-1 mr-2.5">
                    <View className="w-8 h-8 rounded-full bg-[#EA5410] items-center justify-center">
                      <Ionicons name="bicycle" size={16} color="white" />
                    </View>
                    <View className="flex-1 pr-2">
                      <View className="flex-row items-center gap-1.5">
                        <Text className="text-[10px] font-bold text-[#EA5410] uppercase tracking-wider">
                          {activeOrderInProgress.status === "out_for_delivery"
                            ? "Out for Delivery"
                            : activeOrderInProgress.status === "ready_for_pickup"
                            ? "Ready for Pickup"
                            : activeOrderInProgress.status === "preparing"
                            ? "Preparing"
                            : "Order In Progress"}
                        </Text>
                        <Text className="text-[10px] text-gray-400">
                          · {activeOrderInProgress.orderNumber}
                        </Text>
                      </View>
                      <Text className="text-xs font-bold text-white mt-0.5" numberOfLines={1}>
                        {activeOrderInProgress.storeName}
                      </Text>
                    </View>
                  </View>
                  <View className="flex-row items-center gap-1.5">
                    <View className="flex-row items-center gap-1 bg-white/10 px-2.5 py-1 rounded-lg">
                      <Text className="text-[11px] font-bold text-white">Track</Text>
                      <Ionicons name="arrow-forward" size={11} color="white" />
                    </View>
                    <Pressable
                      accessibilityLabel="Dismiss active order banner"
                      onPress={(e) => {
                        e.stopPropagation();
                        setDismissedOrderIds((prev) => [...prev, activeOrderInProgress.id]);
                      }}
                      className="w-6 h-6 rounded-full bg-white/10 items-center justify-center active:bg-white/20"
                    >
                      <Ionicons name="close" size={13} color="#D1D5DB" />
                    </Pressable>
                  </View>
                </Pressable>
              </View>
            )}

          {/* 4. SEARCH & CATEGORY DROPDOWN FILTER */}
          <View className="px-4 mt-3.5 mb-3.5 gap-2.5">
            <View
              ref={searchBarRef}
              collapsable={false}
              className="flex-row items-center bg-white border border-gray-200 rounded-xl px-3 py-2.5"
            >
              <Ionicons name="search" size={16} color="#9CA3AF" />
              <TextInput
                placeholder="Search restaurants, dishes, or barangay..."
                value={searchQuery}
                onChangeText={setSearchQuery}
                className="flex-1 text-xs text-gray-900 ml-2 font-medium"
                placeholderTextColor="#9CA3AF"
              />
              {searchQuery ? (
                <Pressable onPress={() => setSearchQuery("")} hitSlop={8}>
                  <Ionicons name="close-circle" size={16} color="#9CA3AF" />
                </Pressable>
              ) : null}
            </View>

            {/* Clean Category Filter Dropdown Row */}
            <View className="flex-row items-center justify-between gap-2">
              <View ref={categoryBtnRef} collapsable={false}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Filter by store category"
                  onPress={() => {
                    if (categoryBtnRef.current && typeof categoryBtnRef.current.measureInWindow === "function") {
                      categoryBtnRef.current.measureInWindow((x, y, _w, h) => {
                        if (Number.isFinite(x) && Number.isFinite(y) && h > 0) {
                          setCategoryDropdownAnchor({ x, y: y + h + 6 });
                        }
                        setShowCategoryDropdown(true);
                      });
                    } else {
                      setShowCategoryDropdown(true);
                    }
                  }}
                  className={`flex-row items-center gap-2 px-3 py-2 rounded-xl border bg-white cursor-pointer ${
                    selectedCategory !== "All" ? "border-[#EA5410]" : "border-gray-200"
                  }`}
                >
                  <Ionicons
                    name={CATEGORY_ICONS[selectedCategory] || "filter-outline"}
                    size={14}
                    color={selectedCategory !== "All" ? "#EA5410" : "#4B5563"}
                  />
                  <Text
                    className={`text-xs font-semibold ${
                      selectedCategory !== "All" ? "text-[#EA5410]" : "text-gray-800"
                    }`}
                  >
                    {selectedCategoryLabel}
                  </Text>
                  <Ionicons
                    name="chevron-down"
                    size={14}
                    color={selectedCategory !== "All" ? "#EA5410" : "#6B7280"}
                  />
                </Pressable>
              </View>

              <Pressable
                onPress={() => void refreshUserLocation(true)}
                disabled={isLocating}
                accessibilityRole="button"
                accessibilityLabel="Update current location"
                className={`flex-row items-center gap-1.5 px-3 py-2 rounded-xl border cursor-pointer active:opacity-80 ${
                  hasLiveGps
                    ? "bg-emerald-50 border-emerald-200"
                    : "bg-white border-gray-200"
                }`}
              >
                <Ionicons
                  name={hasLiveGps ? "locate" : "locate-outline"}
                  size={14}
                  color={hasLiveGps ? "#047857" : "#4B5563"}
                />
                <Text
                  className={`text-xs font-semibold ${
                    hasLiveGps ? "text-emerald-800" : "text-gray-700"
                  }`}
                >
                  {isLocating
                    ? "Locating..."
                    : hasLiveGps
                      ? "GPS Active"
                      : "Use My Location"}
                </Text>
              </Pressable>

            </View>

            {/* Quick Store Filters Section */}
            <View className="mt-3">
              <View className="flex-row items-center justify-between mb-1.5">
                <View className="flex-row items-center gap-1.5">
                  <Text className="text-[11px] font-bold text-gray-700 uppercase tracking-wider">
                    Quick Filters
                  </Text>
                  <Text className="text-[11px] text-gray-400">
                    · Tap to combine
                  </Text>
                </View>

                {(selectedCategory !== "All" ||
                  searchQuery.trim().length > 0 ||
                  activeQuickFilters.length > 0) && (
                  <Pressable
                    onPress={() => {
                      setSelectedCategory("All");
                      setSearchQuery("");
                      setActiveQuickFilters([]);
                    }}
                    className="px-1.5 py-0.5 cursor-pointer"
                  >
                    <Text className="text-xs font-semibold text-[#EA5410]">Reset</Text>
                  </Pressable>
                )}
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 8 }}
              >
              {[
                { key: "nearest", label: "Nearest", icon: "navigate-outline" as const },
                { key: "open_now", label: "Open Now", icon: "time-outline" as const },
                { key: "delivery", label: "Delivery Available", icon: "bicycle-outline" as const },
                { key: "five_stars", label: "5 Stars", icon: "star" as const },
                { key: "top_rated", label: "4.5+ Rated", icon: "star-half-outline" as const },
                { key: "reservations", label: "Table Bookings", icon: "calendar-outline" as const },
              ].map((filter) => {
                const isActive = activeQuickFilters.includes(filter.key);
                return (
                  <Pressable
                    key={filter.key}
                    onPress={() =>
                      setActiveQuickFilters((prev) =>
                        prev.includes(filter.key)
                          ? prev.filter((item) => item !== filter.key)
                          : [...prev, filter.key]
                      )
                    }
                    className={`flex-row items-center gap-1.5 px-3 py-1.5 rounded-full border cursor-pointer ${
                      isActive
                        ? "bg-orange-50 border-[#EA5410]"
                        : "bg-white border-gray-200"
                    }`}
                  >
                    <Ionicons
                      name={filter.icon}
                      size={12}
                      color={isActive ? "#EA5410" : "#6B7280"}
                    />
                    <Text
                      className={`text-[11px] font-semibold ${
                        isActive ? "text-[#EA5410]" : "text-gray-700"
                      }`}
                    >
                      {filter.label}
                    </Text>
                  </Pressable>
                );
              })}
              </ScrollView>
            </View>
          </View>

          {/* 5. RESTAURANTS LIST (100% Live Supabase Data) */}
          <View className="mb-4">
            <View className="px-4 pb-2.5 flex-row items-center justify-between gap-2">
              <Text className="text-base font-black text-gray-900 tracking-tight">
                Restaurants in Mati City
              </Text>
              {hasActivePersonalizationMatches && (
                <View className="flex-row items-center gap-1 bg-orange-50 border border-orange-200 px-2.5 py-0.5 rounded-full">
                  <Ionicons name="sparkles" size={11} color="#EA5410" />
                  <Text className="text-[10px] font-bold text-[#EA5410]">For You</Text>
                </View>
              )}
            </View>

            {!catalogLoaded ? (
              <View className="px-4 gap-3">
                {[0, 1].map((idx) => (
                  <View
                    key={idx}
                    className="bg-white rounded-2xl border border-gray-200 overflow-hidden"
                  >
                    <View className="w-full h-36 bg-gray-100" />
                    <View className="p-3.5 gap-2">
                      <View className="h-4 w-44 rounded bg-gray-200" />
                      <View className="h-3 w-32 rounded bg-gray-100" />
                    </View>
                  </View>
                ))}
              </View>
            ) : restaurantList.length === 0 ? (
              <View className="mx-4 p-6 bg-white rounded-2xl border border-gray-200 items-center">
                <Ionicons name="storefront-outline" size={28} color="#9CA3AF" />
                <Text className="text-sm font-bold text-gray-900 mt-2">
                  No restaurants found
                </Text>
                <Text className="text-xs text-gray-500 text-center mt-1">
                  {searchQuery || selectedCategory !== "All"
                    ? "Try a different category or clear your search filter."
                    : "Live restaurants from Mati City will appear here as soon as stores are published."}
                </Text>
              </View>
            ) : (
              <View className="px-4 flex-row flex-wrap gap-3">
                {restaurantList.map(({ store: resto, eta, personalizationReason }) => {
                  const hasRatings = (resto.reviews ?? 0) > 0 && Boolean(resto.rating);
                  const coverUrl = (resto as any).cover_image_url || null;
                  const isOpenNow = isStoreCurrentlyOpen(resto.isOpen !== false, resto.hours);

                  return (
                    <Pressable
                      key={resto.id || resto.name}
                      onPress={() => handleOpenRestaurant(resto.name)}
                      style={isTwoCol ? { width: "48.8%" } : { width: "100%" }}
                      className="bg-white rounded-2xl border border-gray-200 overflow-hidden active:opacity-95 cursor-pointer"
                    >
                      {/* Restaurant Cover Photo */}
                      <View
                        style={{ width: "100%", height: 148, position: "relative" }}
                        className="bg-gray-100 overflow-hidden"
                      >
                        {coverUrl ? (
                          <Image
                            source={{ uri: coverUrl }}
                            style={{ width: "100%", height: "100%" }}
                            className="w-full h-full"
                            resizeMode="cover"
                          />
                        ) : (
                          <Image
                            source={defaultStoreCover}
                            style={{ width: "100%", height: "100%" }}
                            className="w-full h-full"
                            resizeMode="cover"
                          />
                        )}

                        {/* Subtle Status / Personalization Badges */}
                        <View className="absolute top-2.5 left-2.5 right-2.5 flex-row items-center justify-between gap-2">
                          <View className="bg-white/95 backdrop-blur-md px-3 py-1 rounded-full shadow-md border border-white/60">
                            <Text
                              className={`text-[10px] font-black uppercase tracking-wider ${
                                isOpenNow ? "text-emerald-700" : "text-rose-700"
                              }`}
                            >
                              {isOpenNow ? "Open Now" : "Closed now"}
                            </Text>
                          </View>

                          {isOpenNow && personalizationReason ? (
                            <View className="bg-white/95 px-2.5 py-1 rounded-full flex-row items-center gap-1 border border-orange-200">
                              <Ionicons name="sparkles" size={10} color="#EA5410" />
                              <Text className="text-[10px] font-bold text-[#EA5410]">
                                {personalizationReason}
                              </Text>
                            </View>
                          ) : null}
                        </View>
                      </View>

                      {/* Card Content */}
                      <View className="p-3.5">
                        <View className="flex-row items-center justify-between gap-2 mb-0.5">
                          <Text
                            className="text-sm font-black text-gray-900 flex-1 tracking-tight"
                            numberOfLines={1}
                          >
                            {resto.name}
                          </Text>

                          {hasRatings ? (
                            <View className="flex-row items-center gap-1 bg-gray-100 px-2 py-0.5 rounded-md">
                              <Ionicons name="star" size={11} color="#EA5410" />
                              <Text className="text-[11px] font-bold text-gray-900">
                                {resto.rating}
                              </Text>
                              <Text className="text-[10px] text-gray-500 font-medium">
                                ({resto.reviews})
                              </Text>
                            </View>
                          ) : (
                            <Text className="text-[11px] font-medium text-gray-400">
                              No ratings yet
                            </Text>
                          )}
                        </View>

                        <Text
                          className="text-xs text-gray-500 font-medium mb-2.5"
                          numberOfLines={1}
                        >
                          {resto.category}
                          {resto.address ? ` · ${resto.address.split(",")[0]}` : ""}
                        </Text>

                        {/* Distance-Based Delivery Time (No Delivery Fee on Home Card) */}
                        <View className="flex-row items-center justify-between pt-2.5 border-t border-gray-100">
                          <View className="flex-row items-center gap-1.5">
                            <Ionicons
                              name={resto.deliveryEnabled ? "time-outline" : "walk-outline"}
                              size={13}
                              color="#6B7280"
                            />
                            <Text className="text-xs font-semibold text-gray-700">
                              {resto.deliveryEnabled
                                ? `Est. delivery: ${eta.etaLabel} · ${eta.distanceLabel}`
                                : `${eta.distanceLabel} away · Dine-in & pickup only`}
                            </Text>
                          </View>
                          <Ionicons name="chevron-forward" size={14} color="#9CA3AF" />
                        </View>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            )}
          </View>

          {/* 6. LIVE MENU DISHES (Only shown when real Supabase menu items exist) */}
          {trendingDishes.length > 0 && (
            <View className="mb-2">
              <View className="px-4 pb-2.5">
                <Text className="text-base font-black text-gray-900 tracking-tight">
                  Featured Dishes
                </Text>
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ paddingHorizontal: 16 }}
              >
                {trendingDishes.map((dish) => (
                  <Pressable
                    key={dish.menuItemId || dish.id}
                    onPress={() => setViewingGalleryDish(dish)}
                    className="w-40 mr-3 bg-white rounded-2xl border border-gray-200 overflow-hidden active:opacity-95 cursor-pointer"
                  >
                    <View
                      style={{ width: "100%", height: 96 }}
                      className="bg-gray-100 overflow-hidden"
                    >
                      <Image
                        source={{
                          uri:
                            dish.imageUrl ||
                            "https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=500&auto=format&fit=crop&q=80",
                        }}
                        style={{ width: "100%", height: "100%" }}
                        className="w-full h-full"
                        resizeMode="cover"
                      />
                    </View>

                    <View className="p-2.5">
                      <Text
                        className="text-xs font-bold text-gray-900 leading-tight"
                        numberOfLines={1}
                      >
                        {dish.name}
                      </Text>
                      <Text className="text-[11px] text-gray-500 mt-0.5" numberOfLines={1}>
                        {dish.store}
                      </Text>
                      {(dish as FoodItem & { personalizationReason?: string | null })
                        .personalizationReason ? (
                        <View className="self-start bg-orange-100 px-1.5 py-0.5 rounded mt-1">
                          <Text className="text-[9px] font-bold text-[#EA5410]" numberOfLines={1}>
                            {
                              (dish as FoodItem & { personalizationReason?: string | null })
                                .personalizationReason
                            }
                          </Text>
                        </View>
                      ) : null}
                      {(dish.reviewCount ?? 0) > 0 && dish.rating ? (
                        <View className="flex-row items-center gap-1 mt-1">
                          <Ionicons name="star" size={11} color="#D97706" />
                          <Text className="text-[11px] font-bold text-gray-800">
                            {Number(dish.rating).toFixed(1)}
                          </Text>
                          <Text className="text-[10px] text-gray-400 font-medium">
                            ({dish.reviewCount})
                          </Text>
                        </View>
                      ) : (
                        <Text className="text-[10px] text-gray-400 font-medium mt-1">
                          No ratings yet
                        </Text>
                      )}
                      <View className="flex-row items-center justify-between mt-2 pt-2 border-t border-gray-100">
                        <Text className="text-xs font-black text-gray-900">
                          ₱{dish.price.toFixed(2)}
                        </Text>
                        <View className="w-6 h-6 rounded-full bg-[#EA5410] items-center justify-center">
                          <Ionicons name="add" size={14} color="white" />
                        </View>
                      </View>
                    </View>
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          )}
        </View>
      </ScrollView>

      {/* CATEGORY DROPDOWN MODAL (Anchored directly under filter button, fixed height) */}
      <Modal
        visible={showCategoryDropdown}
        transparent
        animationType="fade"
        onRequestClose={() => setShowCategoryDropdown(false)}
        statusBarTranslucent
      >
        <View style={StyleSheet.absoluteFill}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setShowCategoryDropdown(false)}
            accessibilityRole="button"
            accessibilityLabel="Close category filter"
          />
          <View
            style={{
              position: "absolute",
              top: categoryDropdownAnchor.y,
              left: Math.max(12, Math.min(categoryDropdownAnchor.x, windowWidth - 236)),
              width: 224,
              shadowColor: "#000",
              shadowOffset: { width: 0, height: 8 },
              shadowOpacity: 0.14,
              shadowRadius: 16,
              elevation: 10,
            }}
            className="bg-white rounded-2xl p-2 border border-gray-200"
          >
            <ScrollView
              style={{ height: 240 }}
              showsVerticalScrollIndicator
              nestedScrollEnabled
            >
              <View className="gap-0.5">
                {categories.map((cat) => {
                  const isSelected = selectedCategory === cat;
                  const label = cat === "All" ? "All Categories" : cat;
                  return (
                    <Pressable
                      key={cat}
                      onPress={() => {
                        setSelectedCategory(cat);
                        setShowCategoryDropdown(false);
                      }}
                      className={`flex-row items-center justify-between px-3 py-2.5 rounded-xl cursor-pointer ${
                        isSelected ? "bg-orange-50" : "hover:bg-gray-50"
                      }`}
                    >
                      <View className="flex-row items-center gap-2.5">
                        <Ionicons
                          name={CATEGORY_ICONS[cat] || "restaurant-outline"}
                          size={15}
                          color={isSelected ? "#EA5410" : "#6B7280"}
                        />
                        <Text
                          className={`text-xs ${
                            isSelected ? "font-bold text-[#EA5410]" : "font-medium text-gray-800"
                          }`}
                        >
                          {label}
                        </Text>
                      </View>
                      {isSelected && <Ionicons name="checkmark" size={15} color="#EA5410" />}
                    </Pressable>
                  );
                })}
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* 7. MODALS & SHEETS */}
      {/* FEATURED DISH GALLERY & DETAILS MODAL (shared sheet) */}
      <DishDetailsSheet
        dish={viewingGalleryDish}
        visible={Boolean(viewingGalleryDish)}
        onClose={() => setViewingGalleryDish(null)}
        reviews={dishReviews}
        loadingReviews={loadingDishReviews}
        onVisitStore={() => {
          if (!viewingGalleryDish) return;
          const target = viewingGalleryDish;
          setViewingGalleryDish(null);
          handleOpenRestaurant(target.store);
        }}
        onAddToBasket={() => {
          if (!viewingGalleryDish) return;
          const target = viewingGalleryDish;
          const targetStore = allLiveStores.find(
            (s) =>
              (target.storeId && s.id === target.storeId) ||
              s.name.trim().toLowerCase() === (target.store || "").trim().toLowerCase()
          );
          // Fail closed: an unresolvable or currently-closed store must never
          // reach the basket — prompt instead of adding.
          if (
            !targetStore ||
            !isStoreCurrentlyOpen(targetStore.isOpen !== false, targetStore.hours)
          ) {
            setViewingGalleryDish(null);
            showError(
              "Store Closed",
              `${target.store} is currently closed and cannot accept new orders right now. Please try again during its opening hours.`
            );
            return;
          }
          if (!verifyRegisteredUser("add food to your basket")) {
            setViewingGalleryDish(null);
            return;
          }
          const result = addItem(target, 1);
          if (result.success) {
            setViewingGalleryDish(null);
            showSuccess("Added to Basket", `${target.name} was added to your basket.`);
          } else if (result.conflictStore) {
            setViewingGalleryDish(null);
            showPrompt({
              title: "Replace Basket?",
              message: `Your basket has items from ${result.conflictStore}. Replace it with ${target.name} from ${target.store}?`,
              actionLabel: "Replace Basket",
              cancelLabel: "Keep Basket",
              onAction: () => {
                addItem(target, 1, true);
                showSuccess(
                  "Basket Updated",
                  `${target.name} replaced your previous basket.`
                );
              },
            });
          }
        }}
      />

      <StoreQrScannerModal
        visible={showScanQrModal}
        onClose={() => setShowScanQrModal(false)}
        userName={user?.name}
        stores={qrStoreOptions}
        userLocation={userCoords}
        onPerformCheckIn={handlePerformCheckIn}
      />

      {/* Post-QR Check-In Dine-In Decision Sheet */}
      <Modal
        visible={Boolean(checkedInStore)}
        transparent
        animationType="slide"
        onRequestClose={() => setCheckedInStore(null)}
      >
        <View className="flex-1 justify-end bg-black/50">
          <View className="w-full max-w-lg self-center bg-white rounded-t-3xl px-5 pt-5 pb-7 border-t border-gray-200">
            <View className="flex-row items-start justify-between gap-3 mb-4">
              <View className="flex-row items-center gap-2.5 flex-1 min-w-0">
                <View className="w-10 h-10 rounded-2xl bg-emerald-50 border border-emerald-200 items-center justify-center shrink-0">
                  <Ionicons name="checkmark-circle" size={22} color="#059669" />
                </View>
                <View className="flex-1 min-w-0">
                  <Text className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                    Verified Check-In · ~{checkedInStore?.distanceMeters ?? 0}m away
                  </Text>
                  <Text className="text-base font-black text-gray-900 mt-0.5" numberOfLines={1}>
                    {checkedInStore?.name || "Store"}
                  </Text>
                </View>
              </View>
              <Pressable
                onPress={() => setCheckedInStore(null)}
                accessibilityRole="button"
                accessibilityLabel="Close dine-in options"
                className="w-8 h-8 rounded-full bg-gray-100 items-center justify-center"
              >
                <Ionicons name="close" size={18} color="#4B5563" />
              </Pressable>
            </View>

            <Text className="text-xs text-gray-600 leading-5 mb-4">
              You are checked in. Create a Dine-In order in the app now, or order directly at the counter.
            </Text>

            <View className="gap-2.5">
              <Pressable
                onPress={() => {
                  const target = checkedInStore;
                  setCheckedInStore(null);
                  if (target) {
                    router.push({
                      pathname: "/(mobile)/store/[id]",
                      params: {
                        id: target.id,
                        name: target.name,
                        defaultFulfillment: "dine_in",
                      },
                    });
                  }
                }}
                className="w-full py-3.5 px-4 rounded-2xl bg-[#EA5410] active:bg-[#D04508] flex-row items-center justify-center gap-2 cursor-pointer"
              >
                <Ionicons name="restaurant-outline" size={17} color="#FFFFFF" />
                <Text className="text-sm font-bold text-white">Create Dine-In Order</Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  const name = checkedInStore?.name || "this store";
                  setCheckedInStore(null);
                  showSuccess(
                    "Check-In Active",
                    `Your dine-in visit at ${name} is recorded. Enjoy ordering at the counter!`
                  );
                }}
                className="w-full py-3.5 px-4 rounded-2xl bg-gray-100 border border-gray-200 active:bg-gray-200 flex-row items-center justify-center gap-2"
              >
                <Ionicons name="storefront-outline" size={17} color="#374151" />
                <Text className="text-sm font-bold text-gray-800">Order Physically at Counter</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <NotificationsSheet
        visible={showNotificationsModal}
        onClose={() => setShowNotificationsModal(false)}
        notifications={displayNotifications}
        onMarkAllRead={async () => {
          setLiveNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
          try {
            await markAllBackendNotificationsRead();
          } catch (e) {
            console.warn("Could not mark all notifications read:", e);
            void loadNotificationsData();
          }
        }}
        onSelectNotification={(notif) => {
          if (!notif.isRead) {
            setLiveNotifications((prev) =>
              prev.map((n) => (n.id === notif.id ? { ...n, is_read: true } : n))
            );
            void markNotificationRead(notif.id).catch(() => void loadNotificationsData());
          }
          setShowNotificationsModal(false);
          if (notif.type === "reservation") {
            router.push({
              pathname: "/(mobile)/(tabs)/orders",
              params: { tab: "reservations", ts: String(Date.now()) },
            });
          } else if (notif.type === "order") {
            router.push({
              pathname: "/(mobile)/(tabs)/orders",
              params: { tab: "deliveries", ts: String(Date.now()) },
            });
          } else if (notif.type === "community") {
            router.push("/(mobile)/(tabs)/community");
          }
        }}
      />

      <CheckoutSheet
        visible={showCheckoutModal}
        onClose={() => setShowCheckoutModal(false)}
        dish={checkoutDish}
        barangays={matiBarangays}
        onConfirmOrder={handlePlaceOrderFromSheet}
      />

      <RestaurantProfileSheet
        visible={showRestaurantModal}
        onClose={() => setShowRestaurantModal(false)}
        restaurant={activeRestaurant}
        onBookTable={(restoName) => handleOpenReservation(restoName)}
        onViewMap={() => {
          setShowRestaurantModal(false);
          router.push("/(mobile)/(tabs)/map");
        }}
        menuItems={foodItems.filter(
          (f) =>
            activeRestaurant?.name &&
            (f.store.toLowerCase().includes(activeRestaurant.name.toLowerCase()) ||
              activeRestaurant.name.toLowerCase().includes(f.store.toLowerCase()))
        )}
        onSelectDish={(dish) => {
          setShowRestaurantModal(false);
          handleOpenCheckout(dish);
        }}
        onOpenBasket={() => {
          setShowRestaurantModal(false);
          setShowCheckoutModal(true);
        }}
      />

      <ReservationSheet
        visible={showReservationModal}
        onClose={() => setShowReservationModal(false)}
        initialRestaurant={reservationResto}
        restaurants={restaurants}
        onConfirmReservation={handleConfirmReservationFromSheet}
      />

      <GuestGateModal
        visible={showGuestGateModal}
        onClose={() => setShowGuestGateModal(false)}
        actionDescription={guestGateAction}
        onQuickSignIn={() => {
          setShowGuestGateModal(false);
          router.push("/login");
        }}
        onNavigateToAuth={() => {
          setShowGuestGateModal(false);
          router.push("/(mobile)/auth/customer-register");
        }}
      />

      {/* Floating Bottom Basket Pill */}
      <FloatingCartBar onPress={() => setShowCheckoutModal(true)} />

      <GuidedOnboardingTour
        visible={customerTourVisible}
        welcomeTitle={`Welcome to Mati FoodFinder${user?.name ? `, ${user.name}` : ""}!`}
        welcomeSubtitle="Your account is ready. Here is what you can explore in Mati City:"
        highlights={CUSTOMER_TOUR_HIGHLIGHTS}
        steps={CUSTOMER_TOUR_STEPS}
        stepIndex={customerTourStep}
        targetRect={customerTourRect}
        onStartTour={() => setCustomerTourStep(0)}
        onNext={() =>
          setCustomerTourStep((prev) => Math.min(CUSTOMER_TOUR_STEPS.length - 1, prev + 1))
        }
        onPrev={() => setCustomerTourStep((prev) => Math.max(0, prev - 1))}
        onFinish={handleFinishCustomerTour}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  dropdownBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.45)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
    zIndex: 9999,
  },
  dropdownCard: {
    width: "100%",
    maxWidth: 320,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.2,
    shadowRadius: 20,
    elevation: 14,
  },
});
