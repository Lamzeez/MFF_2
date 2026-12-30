import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  View,
  Text,
  ScrollView,
  TextInput,
  Pressable,
  ActivityIndicator,
  Dimensions,
  Image,
  Modal,
  Platform,
  StyleSheet,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useScrollToTopOnFocus } from "../../../hooks/useScrollToTopOnFocus";
import * as Location from "expo-location";
import { useAuth } from "../../../context/AuthContext";
import { useSession } from "../../../context/SessionContext";
import { usePrompt } from "../../../context/PromptContext";
import { useCart } from "../../../context/CartContext";
import { fetchUserVisits } from "../../../services/visits";
import { RestaurantProfile, FoodItem } from "../../../types/restaurant";
import { MATI_BARANGAYS } from "../../../mock/barangays";
import {
  CATEGORIES,
  fetchLiveStores,
  fetchLiveMenuItems,
  subscribeToCatalogLiveSignals,
} from "../../../services/catalog";
import { createOrder, fetchCustomerOrders } from "../../../services/orders";
import { createReservation } from "../../../services/reservations";
import { RestaurantProfileSheet } from "../../../components/restaurant/RestaurantProfileSheet";
import { CheckoutSheet, CheckoutConfirmedPayload } from "../../../components/checkout/CheckoutSheet";
import { ReservationSheet } from "../../../components/reservation/ReservationSheet";
import { GuestGateModal } from "../../../components/auth/GuestGateModal";
import { FloatingCartBar } from "../../../components/cart/FloatingCartBar";
import MatiInteractiveMap, { MapMarker } from "../../../components/map/MatiInteractiveMap";
import { fetchMatiRoadRoute, MatiRouteResult } from "../../../lib/mati-routing";
import { formatCompactStarRating } from "../../../lib/community-validation";
import {
  type MapQuickFilter,
  NEAR_ME_MAX_ROAD_KM,
  filterAndSortMapSpots,
  getMapFilterCounts,
  isStoreCurrentlyOpen,
} from "../../../lib/map-filters";
import {
  MATI_CITY_HALL_COORDS,
  evaluateStoreDeliveryServiceability,
  StoreDeliveryEvaluation,
} from "../../../lib/geo-serviceability";

const mffLogo = require("../../../assets/logo.jpg");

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

interface ExploreSpotItem {
  id: string;
  storeId: string;
  name: string;
  category: string;
  categories: string[];
  latitude: number;
  longitude: number;
  area: string;
  barangay: string;
  rating: string;
  reviews: number;
  open: boolean;
  hours: string;
  availableTables: number;
  specialty: string;
  deliveryFee: number;
  deliveryEnabled: boolean;
  deliveryRadiusKm: number;
  imageUrl?: string;
}

export default function MobileMapScreen() {
  const { isLoggedIn } = useAuth();
  const { identity } = useSession();
  const { showError, showSuccess } = usePrompt();
  const { addItem, totalCount: cartCount } = useCart();

  const personalizationEnabled = Boolean(
    isLoggedIn && (identity?.profile?.personalization_consent ?? true)
  );
  const [storeOrderCountsById, setStoreOrderCountsById] = useState<Record<string, number>>({});
  const [storeVisitCountsById, setStoreVisitCountsById] = useState<Record<string, number>>({});

  useEffect(() => {
    let active = true;
    if (!isLoggedIn || !personalizationEnabled) {
      setStoreOrderCountsById({});
      setStoreVisitCountsById({});
      return;
    }
    Promise.all([fetchUserVisits(), fetchCustomerOrders()])
      .then(([visits, orders]) => {
        if (!active) return;
        const orderCounts: Record<string, number> = {};
        for (const o of orders) {
          if (o.status !== "cancelled" && o.storeId) {
            orderCounts[o.storeId] = (orderCounts[o.storeId] || 0) + 1;
          }
        }
        const visitCounts: Record<string, number> = {};
        for (const v of visits) {
          if (v.store_id) {
            visitCounts[v.store_id] = (visitCounts[v.store_id] || 0) + 1;
          }
        }
        setStoreOrderCountsById(orderCounts);
        setStoreVisitCountsById(visitCounts);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isLoggedIn, personalizationEnabled]);

  const favoriteStoreIds = useMemo(
    () => new Set([...Object.keys(storeOrderCountsById), ...Object.keys(storeVisitCountsById)]),
    [storeOrderCountsById, storeVisitCountsById]
  );
  const mainScrollRef = useScrollToTopOnFocus<ScrollView>();
  const router = useRouter();
  const params = useLocalSearchParams<{ storeId?: string; storeName?: string }>();
  const { width: windowWidth } = useWindowDimensions();
  const isWideMap = windowWidth >= 900;
  const isTwoColList = windowWidth >= 768;

  // Device GPS state (defaults cleanly to Mati City Center until GPS resolves)
  const [userLocation, setUserLocation] = useState<{ latitude: number; longitude: number }>(
    MATI_CITY_HALL_COORDS
  );
  const [locationName, setLocationName] = useState("Locating your GPS position...");
  const [isLocating, setIsLocating] = useState(false);
  const [selectedSpotId, setSelectedSpotId] = useState<string | null>(null);
  const [cameraFocus, setCameraFocus] = useState<{
    latitude: number;
    longitude: number;
    zoom?: number;
    key?: number | string;
  } | null>(null);
  const [activeFilter, setActiveFilter] = useState<MapQuickFilter>("all");
  const [selectedCategory, setSelectedCategory] = useState<string>("All");
  const [searchQuery, setSearchQuery] = useState("");
  const [showCategoryDropdown, setShowCategoryDropdown] = useState(false);
  const categoryTriggerRef = useRef<View>(null);
  const [categoryAnchor, setCategoryAnchor] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);

  const openCategoryMenu = () => {
    const node = categoryTriggerRef.current as any;
    if (Platform.OS === "web" && node && typeof node.getBoundingClientRect === "function") {
      const rect = node.getBoundingClientRect();
      setCategoryAnchor({
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
      });
      setShowCategoryDropdown(true);
      return;
    }
    if (node && typeof node.measureInWindow === "function") {
      node.measureInWindow((x: number, y: number, width: number, height: number) => {
        setCategoryAnchor({ x, y, width, height });
        setShowCategoryDropdown(true);
      });
      return;
    }
    setCategoryAnchor(null);
    setShowCategoryDropdown(true);
  };

  const categoryMenuStyle = useMemo(() => {
    const viewport =
      Platform.OS === "web" && typeof window !== "undefined"
        ? { width: window.innerWidth, height: window.innerHeight }
        : Dimensions.get("window");
    const menuWidth = 236;
    const estimatedHeight = Math.min(300, CATEGORIES.length * 42 + 16);
    if (!categoryAnchor) {
      return {
        position: "absolute" as const,
        top: 132,
        left: 16,
        width: menuWidth,
      };
    }
    const spaceBelow = viewport.height - (categoryAnchor.y + categoryAnchor.height + 6);
    const openAbove = spaceBelow < estimatedHeight && categoryAnchor.y > estimatedHeight + 12;
    const clampedLeft = Math.max(
      12,
      Math.min(categoryAnchor.x, viewport.width - menuWidth - 12)
    );
    const top = openAbove
      ? Math.max(12, categoryAnchor.y - estimatedHeight - 6)
      : Math.min(
          categoryAnchor.y + categoryAnchor.height + 6,
          viewport.height - estimatedHeight - 12
        );
    return {
      position: "absolute" as const,
      top,
      left: clampedLeft,
      width: menuWidth,
    };
  }, [categoryAnchor]);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());
  const [viewMode, setViewMode] = useState<"map" | "list">("map");

  // Live Road Navigation & Routing State
  const [activeRoute, setActiveRoute] = useState<MatiRouteResult | null>(null);
  const [isRouting, setIsRouting] = useState(false);
  const [isDirectionsFullscreen, setIsDirectionsFullscreen] = useState(false);
  const [directionsCameraFocus, setDirectionsCameraFocus] = useState<{
    latitude: number;
    longitude: number;
    zoom?: number;
    key?: number | string;
  } | null>(null);

  // 100% Live Supabase Catalog State (zero mock/hardcoded data)
  const [rawSpots, setRawSpots] = useState<ExploreSpotItem[]>([]);
  const [restaurants, setRestaurants] = useState<Record<string, RestaurantProfile>>({});
  const [foodItems, setFoodItems] = useState<FoodItem[]>([]);
  const [isLoadingCatalog, setIsLoadingCatalog] = useState(true);

  // Modals Visibility
  const [showRestaurantModal, setShowRestaurantModal] = useState(false);
  const [activeRestaurant, setActiveRestaurant] = useState<RestaurantProfile | null>(null);
  const [showCheckoutModal, setShowCheckoutModal] = useState(false);
  const [checkoutDish, setCheckoutDish] = useState<FoodItem | null>(null);
  const [showReservationModal, setShowReservationModal] = useState(false);
  const [reservationResto, setReservationResto] = useState("");
  const [showGuestGateModal, setShowGuestGateModal] = useState(false);
  const [guestGateAction, setGuestGateAction] = useState<string>("order food or reserve tables");
  const [fitRouteKey, setFitRouteKey] = useState(0);

  const loadLiveCatalog = useCallback(async () => {
    try {
      const [liveStores, liveMenu] = await Promise.all([
        fetchLiveStores(),
        fetchLiveMenuItems(),
      ]);

      const storeMap: Record<string, RestaurantProfile> = {};
      for (const s of liveStores) {
        storeMap[s.name] = s;
      }
      setRestaurants(storeMap);

      const mappedSpots: ExploreSpotItem[] = liveStores.map((s) => ({
        id: s.id,
        storeId: s.id,
        name: s.name,
        category: s.category,
        categories: Array.isArray(s.categories) ? s.categories : [],
        latitude: s.latitude,
        longitude: s.longitude,
        area: s.address || s.barangay || "Mati City",
        barangay: s.barangay,
        rating: s.rating || "",
        reviews: s.reviews || 0,
        open: s.isOpen,
        hours: s.hours || "7:30 AM - 9:00 PM Daily",
        availableTables: typeof s.availableTables === "number" ? s.availableTables : 0,
        specialty: s.description || "",
        deliveryFee: s.deliveryFee || 0,
        deliveryEnabled: s.deliveryEnabled,
        deliveryRadiusKm: s.deliveryRadiusKm || 6.0,
        imageUrl: s.imageUrl,
      }));
      setRawSpots(mappedSpots);
      setFoodItems(liveMenu);
    } catch {
      // Preserve current live state on transient network failure
    } finally {
      setIsLoadingCatalog(false);
    }
  }, []);

  // Fetch live location and live Supabase catalog + real-time updates on mount
  useEffect(() => {
    void requestUserLocation(false);
    void loadLiveCatalog();
    const unsubCatalog = subscribeToCatalogLiveSignals(() => {
      void loadLiveCatalog();
    });
    return () => {
      unsubCatalog();
    };
  }, [loadLiveCatalog]);

  // Live GPS tracking while an active route is open
  useEffect(() => {
    if (!activeRoute || !selectedSpotId) return;
    let locationSubscription: Location.LocationSubscription | null = null;
    let isMounted = true;

    const startLiveTracking = async () => {
      try {
        const { status } = await Location.getForegroundPermissionsAsync();
        if (status === "granted") {
          locationSubscription = await Location.watchPositionAsync(
            {
              accuracy: Location.Accuracy.High,
              timeInterval: 4000,
              distanceInterval: 10,
            },
            (newLoc) => {
              if (!isMounted) return;
              setUserLocation({
                latitude: newLoc.coords.latitude,
                longitude: newLoc.coords.longitude,
              });
            }
          );
        }
      } catch {
        // Non-fatal on browsers without continuous watch permission
      }
    };

    void startLiveTracking();

    return () => {
      isMounted = false;
      if (locationSubscription) {
        locationSubscription.remove();
      }
    };
  }, [Boolean(activeRoute), selectedSpotId]);

  // Handle incoming deep link navigation (e.g. from reservation "Directions")
  useEffect(() => {
    if ((params.storeId || params.storeName) && rawSpots.length > 0) {
      const target = rawSpots.find(
        (s) =>
          (params.storeId && String(s.storeId) === String(params.storeId)) ||
          (params.storeId && String(s.id) === String(params.storeId)) ||
          (params.storeName &&
            s.name.toLowerCase().trim() === params.storeName.toLowerCase().trim())
      );
      if (target) {
        setSelectedSpotId(target.id);
        setViewMode("map");
        void handleComputeRouteToSpot(target);
      }
    }
  }, [params.storeId, params.storeName, rawSpots]);

  const applyUserLocation = (lat: number, lng: number, accuracy?: number) => {
    setUserLocation({ latitude: lat, longitude: lng });
    const isMatiRegion = lat >= 6.88 && lat <= 7.02 && lng >= 126.15 && lng <= 126.32;
    const accuracyNote = accuracy ? ` (±${Math.round(accuracy)}m)` : "";
    if (isMatiRegion) {
      setLocationName(`Live GPS${accuracyNote}`);
    } else {
      setLocationName(`${lat.toFixed(4)}, ${lng.toFixed(4)}${accuracyNote}`);
    }

    setCameraFocus({
      latitude: lat,
      longitude: lng,
      zoom: 16,
      key: Date.now(),
    });
    setSelectedSpotId(null);
    setActiveRoute(null);
    setIsLocating(false);
  };

  const fallbackExpoLocation = async (notifyOnDenied: boolean) => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") {
        setLocationName("Mati City Hall (Default GPS)");
        setIsLocating(false);
        if (notifyOnDenied) {
          showError(
            "Location Access Needed",
            "Enable location permissions in your browser or device settings to view restaurants near your exact position."
          );
        }
        return;
      }

      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });

      applyUserLocation(
        position.coords.latitude,
        position.coords.longitude,
        position.coords.accuracy ?? undefined
      );
    } catch {
      setLocationName("Mati City Hall (Default GPS)");
      setIsLocating(false);
    }
  };

  const requestUserLocation = async (notifyOnDenied: boolean = true) => {
    try {
      setIsLocating(true);

      if (Platform.OS === "web" && typeof navigator !== "undefined" && navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            applyUserLocation(
              pos.coords.latitude,
              pos.coords.longitude,
              pos.coords.accuracy
            );
          },
          async () => {
            await fallbackExpoLocation(notifyOnDenied);
          },
          {
            enableHighAccuracy: true,
            timeout: 10000,
            maximumAge: 0,
          }
        );
        return;
      }

      await fallbackExpoLocation(notifyOnDenied);
    } catch {
      setLocationName("Mati City Hall (Default GPS)");
      setIsLocating(false);
    }
  };

  // Keep real-time Open Now evaluation fresh every minute
  useEffect(() => {
    const interval = setInterval(() => setNowTick(Date.now()), 60000);
    return () => clearInterval(interval);
  }, []);

  // Compute live distance, road ETA, real-time Mati City (UTC+8) open status, and delivery serviceability
  const spotsWithEvaluation = useMemo(() => {
    void nowTick;
    return rawSpots.map((spot) => {
      const evaluation: StoreDeliveryEvaluation = evaluateStoreDeliveryServiceability(
        userLocation,
        {
          latitude: spot.latitude,
          longitude: spot.longitude,
          deliveryEnabled: spot.deliveryEnabled,
          deliveryRadiusKm: spot.deliveryRadiusKm,
          barangay: spot.barangay,
          name: spot.name,
        }
      );

      const isOpenNow = isStoreCurrentlyOpen(spot.open, spot.hours);

      return {
        ...spot,
        isOpenNow,
        evaluation,
      };
    });
  }, [rawSpots, userLocation, nowTick]);

  // Live per-chip counts within the active category
  const filterCounts = useMemo(
    () => getMapFilterCounts(spotsWithEvaluation, selectedCategory, NEAR_ME_MAX_ROAD_KM),
    [spotsWithEvaluation, selectedCategory]
  );

  // Filter & Sort live stores (Name + Category + Near Me <=3km / Open Now / Deliverable + Personalization favorites)
  const cleanSearchQuery = searchQuery.trim().toLowerCase();
  const sortedSpots = useMemo(() => {
    const searchFilteredSpots =
      cleanSearchQuery === ""
        ? spotsWithEvaluation
        : spotsWithEvaluation.filter((spot) =>
            spot.name.toLowerCase().includes(cleanSearchQuery)
          );
    const base = filterAndSortMapSpots(searchFilteredSpots, {
      activeFilter,
      selectedCategory,
      nearMeMaxKm: NEAR_ME_MAX_ROAD_KM,
    });
    if (!personalizationEnabled || favoriteStoreIds.size === 0 || activeFilter === "closest") {
      return base;
    }
    // Canonical order: most orders by this customer, then most verified
    // check-ins, then nearest (base is already distance-sorted).
    const baseIndexById = new Map(base.map((spot, idx) => [spot.storeId || spot.id, idx]));
    return [...base].sort((a, b) => {
      const orderDiff =
        (storeOrderCountsById[b.storeId] || 0) - (storeOrderCountsById[a.storeId] || 0);
      if (orderDiff !== 0) return orderDiff;
      const visitDiff =
        (storeVisitCountsById[b.storeId] || 0) - (storeVisitCountsById[a.storeId] || 0);
      if (visitDiff !== 0) return visitDiff;
      return (
        (baseIndexById.get(a.storeId || a.id) ?? 0) - (baseIndexById.get(b.storeId || b.id) ?? 0)
      );
    });
  }, [
    spotsWithEvaluation,
    cleanSearchQuery,
    activeFilter,
    selectedCategory,
    personalizationEnabled,
    favoriteStoreIds,
    storeOrderCountsById,
    storeVisitCountsById,
  ]);

  const hasActiveFilter =
    cleanSearchQuery.length > 0 || selectedCategory !== "All" || activeFilter !== "all";

  const handleResetFilters = () => {
    setSearchQuery("");
    setSelectedCategory("All");
    setActiveFilter("all");
  };

  // Clear selected pin & route if it gets filtered out
  useEffect(() => {
    if (selectedSpotId && !sortedSpots.some((s) => s.id === selectedSpotId)) {
      setSelectedSpotId(null);
      setActiveRoute(null);
    }
  }, [sortedSpots, selectedSpotId]);

  // Keep the map centered on the leading result as a restaurant-name search is refined
  const topMatchId = cleanSearchQuery ? sortedSpots[0]?.id ?? "" : "";
  const topMatchLatitude = cleanSearchQuery ? sortedSpots[0]?.latitude ?? 0 : 0;
  const topMatchLongitude = cleanSearchQuery ? sortedSpots[0]?.longitude ?? 0 : 0;
  useEffect(() => {
    if (!cleanSearchQuery || !topMatchId) return;
    setCameraFocus({
      latitude: topMatchLatitude,
      longitude: topMatchLongitude,
      zoom: 16,
      key: `search-${cleanSearchQuery}-${topMatchId}`,
    });
  }, [cleanSearchQuery, topMatchId, topMatchLatitude, topMatchLongitude]);

  const deliverableCount = useMemo(
    () => spotsWithEvaluation.filter((s) => s.evaluation.isServiceable).length,
    [spotsWithEvaluation]
  );

  const selectedSpot = useMemo(
    () => (selectedSpotId ? sortedSpots.find((s) => s.id === selectedSpotId) || null : null),
    [selectedSpotId, sortedSpots]
  );

  const mapMarkers: MapMarker[] = useMemo(() => {
    const list: MapMarker[] = sortedSpots.map((spot) => ({
      id: String(spot.id),
      latitude: spot.latitude,
      longitude: spot.longitude,
      title: spot.name,
      subtitle: `${spot.category} · ${spot.evaluation.roadDistanceKm.toFixed(1)} km (${spot.evaluation.roadRouteFormatted.replace(" road trip", "")})`,
      type: "store",
      color:
        selectedSpot?.id === spot.id
          ? "#EA5410"
          : spot.evaluation.isServiceable
          ? "#059669"
          : "#6B7280",
    }));

    list.push({
      id: "user-current-location",
      latitude: userLocation.latitude,
      longitude: userLocation.longitude,
      title: "Your Location",
      subtitle: locationName,
      type: "customer",
      color: "#2563EB",
    });

    return list;
  }, [sortedSpots, selectedSpot?.id, userLocation.latitude, userLocation.longitude, locationName]);

  const directionsMarkers = useMemo<MapMarker[]>(() => {
    if (!selectedSpot) return [];
    return [
      {
        id: String(selectedSpot.id),
        latitude: selectedSpot.latitude,
        longitude: selectedSpot.longitude,
        title: selectedSpot.name,
        subtitle: selectedSpot.area,
        type: "store",
        color: "#EA5410",
      },
      {
        id: "user-current-location",
        latitude: userLocation.latitude,
        longitude: userLocation.longitude,
        title: "Your Location",
        subtitle: locationName,
        type: "customer",
        color: "#2563EB",
      },
    ];
  }, [selectedSpot, userLocation.latitude, userLocation.longitude, locationName]);

  const handleClearDirections = () => {
    setIsDirectionsFullscreen(false);
    setDirectionsCameraFocus(null);
    setActiveRoute(null);
  };

  const handleComputeRouteToSpot = async (spot: ExploreSpotItem) => {
    setIsRouting(true);
    try {
      const route = await fetchMatiRoadRoute(userLocation, {
        latitude: spot.latitude,
        longitude: spot.longitude,
      });
      setActiveRoute(route);
      setDirectionsCameraFocus(null);
      setIsDirectionsFullscreen(true);
      setFitRouteKey((k) => k + 1);
    } catch {
      showError("Directions Unavailable", "Could not compute road directions right now. Please try again.");
    } finally {
      setIsRouting(false);
    }
  };

  const handleMarkerPress = (markerId: string) => {
    if (markerId === "user-current-location") {
      setCameraFocus({
        latitude: userLocation.latitude,
        longitude: userLocation.longitude,
        zoom: 16,
        key: Date.now(),
      });
      return;
    }
    setCameraFocus(null);
    const match = rawSpots.find(
      (s) => String(s.id) === markerId || String(s.storeId) === markerId
    );
    if (match) {
      setSelectedSpotId(match.id);
      if (activeRoute) {
        void handleComputeRouteToSpot(match);
      }
    }
  };

  // Guest Gate Check
  const verifyRegisteredUser = (actionDescription: string): boolean => {
    if (!isLoggedIn) {
      setGuestGateAction(actionDescription);
      setShowGuestGateModal(true);
      return false;
    }
    return true;
  };

  // Open Table Reservation Sheet
  const handleOpenReservation = (restaurantName?: string) => {
    if (!verifyRegisteredUser("book dining tables")) return;
    if (restaurantName) {
      setReservationResto(restaurantName);
    }
    setShowRestaurantModal(false);
    setShowReservationModal(true);
  };

  // Open Dish Checkout
  const handleOpenCheckout = (dish: FoodItem) => {
    if (!verifyRegisteredUser("order food via Cash on Delivery")) return;
    setCheckoutDish(dish);
    setShowCheckoutModal(true);
  };

  // Handle Order Placement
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
      showError("Order Error", "Could not identify the restaurant for this order.");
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

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-[#F8FAFC]">
      {/* 1. CLEAN TOP APP BAR matching Home & Feed Headers (never truncates for Guests) */}
      <View className="px-4 py-2.5 bg-white border-b border-gray-100">
        <View className="w-full max-w-6xl self-center">
          {/* Primary Header Row */}
          <View className="flex-row items-center justify-between gap-3">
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
                <Text className="text-[11px] font-semibold text-[#EA5410] mt-0.5" numberOfLines={1}>Find food near you.</Text>
              </View>
            </View>

            <View className="flex-row items-center gap-2 shrink-0">
              <Text className="text-[11px] font-semibold text-gray-600" numberOfLines={1}>
                Detect my location
              </Text>
              {/* GPS Recenter Button */}
              <Pressable
                onPress={() => void requestUserLocation(true)}
                disabled={isLocating}
                accessibilityRole="button"
                accessibilityLabel="Refresh GPS location"
                className="w-9 h-9 rounded-full bg-gray-50 border border-gray-200 items-center justify-center active:bg-gray-100 cursor-pointer"
              >
                {isLocating ? (
                  <ActivityIndicator size="small" color="#2563EB" />
                ) : (
                  <Ionicons name="locate" size={16} color="#2563EB" />
                )}
              </Pressable>

              {/* Guest 1-Tap Sign In Pill */}
              {!isLoggedIn && (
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

          {/* Map/List Toggle Row */}
          <View className="flex-row items-center gap-2 mt-2.5">
            <View className="flex-1 min-w-0 flex-row items-center bg-white border border-gray-200 rounded-xl px-3 py-2">
              <Ionicons name="search" size={16} color="#9CA3AF" />
              <TextInput
                placeholder="Search restaurants..."
                value={searchQuery}
                onChangeText={setSearchQuery}
                className="flex-1 text-xs text-gray-900 ml-2 font-medium"
                placeholderTextColor="#9CA3AF"
                accessibilityLabel="Search restaurants"
                autoCorrect={false}
              />
              {searchQuery ? (
                <Pressable
                  onPress={() => setSearchQuery("")}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="Clear restaurant search"
                >
                  <Ionicons name="close-circle" size={16} color="#9CA3AF" />
                </Pressable>
              ) : null}
            </View>

            {/* View Mode Segmented Switcher (Map vs List) */}
            <View className="flex-row items-center bg-gray-100 p-0.5 rounded-xl border border-gray-200 shrink-0">
              <Pressable
                onPress={() => setViewMode("map")}
                className={`flex-row items-center gap-1 px-2.5 py-1.5 rounded-lg cursor-pointer ${
                  viewMode === "map" ? "bg-white border border-gray-200/80" : "opacity-65"
                }`}
                accessibilityRole="button"
                accessibilityLabel="Switch to Map View"
              >
                <Ionicons
                  name="map-outline"
                  size={13}
                  color={viewMode === "map" ? "#EA5410" : "#4B5563"}
                />
                <Text
                  className={`text-[11px] font-bold ${
                    viewMode === "map" ? "text-gray-900" : "text-gray-600"
                  }`}
                >
                  Map
                </Text>
              </Pressable>

              <Pressable
                onPress={() => setViewMode("list")}
                className={`flex-row items-center gap-1 px-2.5 py-1.5 rounded-lg cursor-pointer ${
                  viewMode === "list" ? "bg-white border border-gray-200/80" : "opacity-65"
                }`}
                accessibilityRole="button"
                accessibilityLabel="Switch to List View"
              >
                <Ionicons
                  name="list-outline"
                  size={13}
                  color={viewMode === "list" ? "#EA5410" : "#4B5563"}
                />
                <Text
                  className={`text-[11px] font-bold ${
                    viewMode === "list" ? "text-gray-900" : "text-gray-600"
                  }`}
                >
                  List
                </Text>
              </Pressable>
            </View>
          </View>

          {/* Category Dropdown (Pinned) + Compact Scrollable Filter Tabs */}
          <View className="mt-2 flex-row items-center gap-2">
            <View ref={categoryTriggerRef} collapsable={false}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Filter map by store category"
                onPress={openCategoryMenu}
                className={`flex-row items-center gap-1.5 px-2.5 py-1.5 rounded-xl border shrink-0 cursor-pointer ${
                  selectedCategory !== "All"
                    ? "bg-orange-50/70 border-[#EA5410]"
                    : "bg-white border-gray-200"
                }`}
              >
                <Ionicons
                  name={CATEGORY_ICONS[selectedCategory] || "grid-outline"}
                  size={13}
                  color={selectedCategory !== "All" ? "#EA5410" : "#4B5563"}
                />
                <Text
                  className={`text-xs font-semibold ${
                    selectedCategory !== "All" ? "text-[#EA5410]" : "text-gray-700"
                  }`}
                >
                  {selectedCategory === "All" ? "Category" : selectedCategory}
                </Text>
                <Ionicons
                  name={showCategoryDropdown ? "chevron-up" : "chevron-down"}
                  size={12}
                  color={selectedCategory !== "All" ? "#EA5410" : "#6B7280"}
                />
              </Pressable>
            </View>

            <View className="w-px h-5 bg-gray-200 shrink-0" />

            <ScrollView horizontal showsHorizontalScrollIndicator={false} className="flex-1 flex-row">
              <View className="flex-row items-center gap-1.5 pr-2">
                {(
                  [
                    { key: "all", label: `All (${filterCounts.all})` },
                    {
                      key: "closest",
                      label: `≤${NEAR_ME_MAX_ROAD_KM}km (${filterCounts.closest})`,
                    },
                    { key: "open", label: `Open (${filterCounts.open})` },
                    { key: "serviceable", label: `Delivery (${filterCounts.serviceable})` },
                  ] as const
                ).map((tab) => {
                  const isActive = activeFilter === tab.key;
                  return (
                    <Pressable
                      key={tab.key}
                      onPress={() => setActiveFilter(tab.key)}
                      className={`px-2.5 py-1.5 rounded-xl border cursor-pointer ${
                        isActive
                          ? "bg-orange-50/70 border-[#EA5410]"
                          : "bg-white border-gray-200"
                      }`}
                    >
                      <Text
                        className={`text-xs font-semibold ${
                          isActive ? "text-[#EA5410]" : "text-gray-600"
                        }`}
                      >
                        {tab.label}
                      </Text>
                    </Pressable>
                  );
                })}

              {hasActiveFilter && (
                <Pressable
                  onPress={handleResetFilters}
                  accessibilityRole="button"
                  accessibilityLabel="Reset map filters"
                  className="px-2.5 py-1.5 rounded-xl cursor-pointer"
                >
                  <Text className="text-xs font-bold text-[#EA5410]">Reset</Text>
                </Pressable>
              )}
              </View>
            </ScrollView>
          </View>
        </View>
      </View>

      {/* 2. MAIN VIEW: MAP OR LIST */}
      {viewMode === "map" ? (
        <View
          className={`flex-1 w-full max-w-6xl self-center ${
            isWideMap ? "flex-row p-4 gap-4 items-stretch" : "flex-col"
          }`}
        >
          {/* Real Interactive Map Canvas */}
          <View
            className={`relative overflow-hidden ${
              isWideMap
                ? "flex-1 rounded-2xl border border-gray-200 min-h-[440px]"
                : selectedSpot
                ? "flex-1 min-h-[220px] rounded-b-2xl"
                : "h-[300px] rounded-b-2xl"
            }`}
          >
            <MatiInteractiveMap
              initialCenter={userLocation}
              zoom={14}
              markers={mapMarkers}
              selectedMarkerId={selectedSpot ? String(selectedSpot.id) : undefined}
              focusCoords={
                cameraFocus ||
                (selectedSpot && !activeRoute
                  ? {
                      latitude: selectedSpot.latitude,
                      longitude: selectedSpot.longitude,
                      zoom: 16,
                    }
                  : undefined)
              }
              fitRouteKey={fitRouteKey}
              fitRouteBounds={
                activeRoute && selectedSpot
                  ? {
                      key: fitRouteKey,
                      points:
                        activeRoute.polyline.length > 0
                          ? activeRoute.polyline
                          : [
                              userLocation,
                              {
                                latitude: selectedSpot.latitude,
                                longitude: selectedSpot.longitude,
                              },
                            ],
                    }
                  : undefined
              }
              routePolyline={activeRoute?.polyline || []}
              interactive={true}
              showLandmarks={true}
              height="100%"
              onMarkerPress={handleMarkerPress}
            />

            {/* Active Live Route Summary Overlay (Blue theme matching the route line & arrow) */}
            {activeRoute && selectedSpot && (
              <View className="absolute top-3 left-3 right-3 bg-white/95 rounded-2xl p-3 border border-blue-200 shadow-md flex-row items-center justify-between z-20">
                <View className="flex-row items-center gap-2.5 flex-1 mr-2 min-w-0">
                  <View className="w-8 h-8 rounded-full bg-[#2563EB] items-center justify-center shrink-0">
                    <Ionicons name="navigate" size={15} color="white" />
                  </View>
                  <View className="flex-1 min-w-0">
                    <View className="flex-row items-center gap-1.5">
                      <Text className="text-xs font-bold text-gray-900 flex-1" numberOfLines={1}>
                        Route to {selectedSpot.name}
                      </Text>
                      <Text className="text-[11px] font-bold text-[#2563EB] shrink-0">
                        ~{activeRoute.estMinutes} min
                      </Text>
                    </View>
                    <Text className="text-[11px] text-gray-500 font-medium" numberOfLines={1}>
                      {activeRoute.roadDistanceKm.toFixed(1)} km
                    </Text>
                  </View>
                </View>
                <View className="flex-row items-center gap-1.5 shrink-0">
                  <Pressable
                    onPress={() => {
                      setDirectionsCameraFocus(null);
                      setIsDirectionsFullscreen(true);
                      setFitRouteKey((k) => k + 1);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Open Full-Screen Directions"
                    className="px-2.5 py-1.5 bg-[#2563EB] rounded-xl flex-row items-center gap-1 active:opacity-90 cursor-pointer"
                  >
                    <Ionicons name="expand-outline" size={13} color="white" />
                    <Text className="text-[11px] font-bold text-white">Full</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setFitRouteKey((k) => k + 1)}
                    accessibilityRole="button"
                    accessibilityLabel="Fit Route View"
                    className="px-2.5 py-1.5 bg-blue-50 border border-blue-200 rounded-xl flex-row items-center gap-1 active:bg-blue-100 cursor-pointer"
                  >
                    <Ionicons name="scan-outline" size={13} color="#2563EB" />
                    <Text className="text-[11px] font-bold text-[#2563EB]">Fit</Text>
                  </Pressable>
                  <Pressable
                    onPress={handleClearDirections}
                    accessibilityRole="button"
                    accessibilityLabel="Close Directions"
                    className="w-7 h-7 rounded-full bg-gray-100 items-center justify-center active:bg-gray-200 cursor-pointer"
                  >
                    <Ionicons name="close" size={15} color="#4B5563" />
                  </Pressable>
                </View>
              </View>
            )}
          </View>

          {/* Bottom / Side Panel: Selected Store Preview OR Nearest Live Restaurants */}
          {selectedSpot ? (() => {
            const restoProfile =
              restaurants[selectedSpot.name] ||
              Object.values(restaurants).find(
                (r) => r.name.toLowerCase() === selectedSpot.name.toLowerCase()
              );
            const liveTables =
              typeof restoProfile?.availableTables === "number"
                ? restoProfile.availableTables
                : selectedSpot.availableTables;
            const ratingLabel = formatCompactStarRating(
              selectedSpot.rating,
              selectedSpot.reviews
            );
            const spotDishes = foodItems
              .filter(
                (d) =>
                  d.store?.toLowerCase() === selectedSpot.name.toLowerCase() ||
                  d.storeId === selectedSpot.id ||
                  d.storeId === selectedSpot.storeId
              );

            return (
              <View
                className={`bg-white rounded-2xl border border-gray-200 ${
                  isWideMap
                    ? "w-[360px] p-4 self-stretch justify-between"
                    : "mx-3 mb-2.5 mt-2 p-3.5"
                }`}
              >
                <View>
                  {/* Header: Photo, Name, Single Star Rating & Close */}
                  <View className="flex-row items-center gap-3 mb-2.5">
                    {selectedSpot.imageUrl ? (
                      <Image
                        source={{ uri: selectedSpot.imageUrl }}
                        className="w-14 h-14 rounded-xl bg-gray-100 shrink-0"
                        resizeMode="cover"
                      />
                    ) : (
                      <View className="w-14 h-14 rounded-xl bg-gray-100 border border-gray-200 items-center justify-center shrink-0">
                        <Ionicons name="storefront-outline" size={20} color="#9CA3AF" />
                      </View>
                    )}

                    <View className="flex-1 min-w-0">
                      <View className="flex-row items-center justify-between gap-2 mb-0.5">
                        <Text
                          className="text-sm font-black text-gray-900 flex-1"
                          numberOfLines={1}
                        >
                          {selectedSpot.name}
                        </Text>
                        <Pressable
                          onPress={() => {
                            setSelectedSpotId(null);
                            handleClearDirections();
                          }}
                          accessibilityRole="button"
                          accessibilityLabel="Close preview"
                          className="w-7 h-7 rounded-full bg-gray-100 hover:bg-gray-200 items-center justify-center cursor-pointer"
                        >
                          <Ionicons name="close" size={14} color="#4B5563" />
                        </Pressable>
                      </View>

                      <Text className="text-xs text-gray-500 font-medium mb-1.5" numberOfLines={1}>
                        {selectedSpot.category} · {selectedSpot.area}
                      </Text>

                      {/* Clean metadata row: Open/Closed Status, Single Star Live Rating, Distance/ETA, Available Tables */}
                      <View className="flex-row items-center gap-2 flex-wrap">
                        <Text
                          className={`text-[11px] font-bold ${
                            selectedSpot.isOpenNow ? "text-emerald-700" : "text-gray-500"
                          }`}
                        >
                          {selectedSpot.isOpenNow ? "Open" : "Closed"}
                        </Text>

                        <Text className="text-[11px] text-gray-300">·</Text>

                        <View className="flex-row items-center gap-1">
                          <Ionicons
                            name={ratingLabel ? "star" : "star-outline"}
                            size={11}
                            color={ratingLabel ? "#EA5410" : "#9CA3AF"}
                          />
                          <Text
                            className={`text-[11px] font-bold ${
                              ratingLabel ? "text-gray-800" : "text-gray-500"
                            }`}
                          >
                            {ratingLabel || "No ratings"}
                          </Text>
                        </View>

                        <Text className="text-[11px] text-gray-300">·</Text>

                        <View className="flex-row items-center gap-1">
                          <Ionicons name="navigate-outline" size={11} color="#2563EB" />
                          <Text className="text-[11px] font-semibold text-gray-700">
                            {selectedSpot.evaluation.roadDistanceKm.toFixed(1)} km ·{" "}
                            {selectedSpot.evaluation.roadRouteFormatted.replace(" road trip", "")}
                          </Text>
                        </View>

                        <Text className="text-[11px] text-gray-300">·</Text>

                        <View className="flex-row items-center gap-1">
                          <Ionicons name="restaurant-outline" size={11} color="#4B5563" />
                          <Text className="text-[11px] font-semibold text-gray-700">
                            {liveTables} {liveTables === 1 ? "available table" : "available tables"}
                          </Text>
                        </View>
                      </View>
                    </View>
                  </View>

                  {/* Full store menu (scrollable) with gated 1-tap add */}
                  {spotDishes.length > 0 && (
                    <View className="my-2 pt-2.5 border-t border-gray-100">
                      <Text className="text-[11px] font-bold text-gray-500 mb-1.5">
                        Menu ({spotDishes.length})
                      </Text>
                      <ScrollView
                        nestedScrollEnabled
                        showsVerticalScrollIndicator={true}
                        style={{ maxHeight: isWideMap ? 232 : 112 }}
                      >
                        <View className="gap-1.5 pr-1.5">
                        {spotDishes.map((dish) => (
                          <View
                            key={dish.id}
                            className="flex-row items-center justify-between p-2 bg-gray-50 rounded-xl border border-gray-200/80"
                          >
                            <View className="flex-row items-center gap-2 flex-1 min-w-0 mr-2">
                              {dish.imageUrl ? (
                                <Image
                                  source={{ uri: dish.imageUrl }}
                                  className="w-8 h-8 rounded-lg bg-gray-200 shrink-0"
                                  resizeMode="cover"
                                />
                              ) : (
                                <View className="w-8 h-8 rounded-lg bg-gray-200 items-center justify-center shrink-0">
                                  <Ionicons name="fast-food-outline" size={14} color="#6B7280" />
                                </View>
                              )}
                              <View className="flex-1 min-w-0">
                                <Text
                                  className="text-xs font-bold text-gray-900"
                                  numberOfLines={1}
                                >
                                  {dish.name}
                                </Text>
                                <Text className="text-[11px] text-[#EA5410] font-bold">
                                  ₱{dish.price.toFixed(2)}
                                </Text>
                              </View>
                            </View>
                            <Pressable
                              onPress={() => {
                                if (!isStoreCurrentlyOpen(selectedSpot.open, selectedSpot.hours)) {
                                  showError(
                                    "Store Closed",
                                    `${selectedSpot.name} is currently closed and cannot accept new orders right now. Please try again during its opening hours.`
                                  );
                                  return;
                                }
                                if (!verifyRegisteredUser("add dishes to your basket")) return;
                                addItem(dish, 1);
                                showSuccess(
                                  "Added to Basket",
                                  `1x ${dish.name} from ${selectedSpot.name} has been added to your basket.`
                                );
                              }}
                              className="px-2.5 py-1.5 bg-[#EA5410] rounded-lg flex-row items-center gap-1 active:opacity-90 shrink-0 cursor-pointer"
                            >
                              <Ionicons name="add" size={12} color="white" />
                              <Text className="text-[11px] font-bold text-white">Add</Text>
                            </Pressable>
                          </View>
                        ))}
                        </View>
                      </ScrollView>
                    </View>
                  )}

                  <FloatingCartBar inline onPress={() => setShowCheckoutModal(true)} />
                </View>

                {/* 3 Store Actions: Directions, Reserve Table & Store Profile */}
                <View className="flex-row gap-1.5 pt-2.5 border-t border-gray-100">
                  <Pressable
                    onPress={() => {
                      if (activeRoute) {
                        handleClearDirections();
                      } else if (selectedSpot) {
                        void handleComputeRouteToSpot(selectedSpot);
                      }
                    }}
                    disabled={isRouting}
                    className={`flex-1 py-2.5 px-1.5 rounded-xl border flex-row items-center justify-center gap-1 active:opacity-90 cursor-pointer ${
                      activeRoute
                        ? "bg-blue-50 border-[#2563EB]"
                        : "bg-gray-50 border-gray-200"
                    }`}
                  >
                    {isRouting ? (
                      <ActivityIndicator size="small" color="#2563EB" />
                    ) : (
                      <Ionicons
                        name={activeRoute ? "close-circle-outline" : "navigate-outline"}
                        size={13}
                        color={activeRoute ? "#2563EB" : "#374151"}
                      />
                    )}
                    <Text
                      className={`font-bold text-[11px] ${
                        activeRoute ? "text-[#2563EB]" : "text-gray-800"
                      }`}
                      numberOfLines={1}
                    >
                      {activeRoute ? "Clear Route" : "Directions"}
                    </Text>
                  </Pressable>

                  <Pressable
                    onPress={() => handleOpenReservation(selectedSpot.name)}
                    className="flex-1 py-2.5 px-1.5 bg-white border border-gray-200 rounded-xl flex-row items-center justify-center gap-1 active:bg-gray-50 cursor-pointer"
                  >
                    <Ionicons name="calendar-outline" size={13} color="#374151" />
                    <Text className="text-gray-800 font-bold text-[11px]" numberOfLines={1}>
                      Reserve Table
                    </Text>
                  </Pressable>

                  <Pressable
                    onPress={() => {
                      router.push({
                        pathname: "/(mobile)/store/[id]",
                        params: { id: selectedSpot.storeId, name: selectedSpot.name },
                      });
                    }}
                    className="flex-1 py-2.5 px-1.5 bg-[#EA5410] rounded-xl flex-row items-center justify-center gap-1 active:opacity-95 cursor-pointer"
                  >
                    <Ionicons name="storefront-outline" size={13} color="white" />
                    <Text className="text-white font-bold text-[11px]" numberOfLines={1}>
                      Store Profile
                    </Text>
                  </Pressable>
                </View>
              </View>
            );
          })() : (
            /* Clean Nearest Restaurants List when no map pin is selected */
            <ScrollView
              ref={mainScrollRef}
              className={`flex-1 ${isWideMap ? "w-[360px]" : "w-full"}`}
              contentContainerStyle={{ padding: 14, paddingBottom: cartCount > 0 ? 76 : 20 }}
              showsVerticalScrollIndicator={false}
            >
              <View className="flex-row items-center justify-between mb-2.5">
                <Text className="text-xs font-black text-gray-900">
                  Nearest Restaurants
                </Text>
                <Text className="text-[11px] text-gray-500">Tap a pin or store to preview</Text>
              </View>

              {isLoadingCatalog ? (
                <View className="py-8 items-center">
                  <ActivityIndicator size="small" color="#EA5410" />
                  <Text className="text-xs text-gray-500 mt-2">Loading live restaurants...</Text>
                </View>
              ) : sortedSpots.length === 0 ? (
                <View className="bg-white rounded-2xl border border-gray-200 p-6 items-center">
                  <Ionicons name="map-outline" size={24} color="#9CA3AF" />
                  <Text className="text-xs font-bold text-gray-800 mt-2">
                    No matching restaurants
                  </Text>
                  <Text className="text-[11px] text-gray-500 text-center mt-0.5 mb-3">
                    {activeFilter === "open"
                      ? "No restaurants in this view are currently within their operating hours."
                      : activeFilter === "closest"
                      ? `No restaurants found within ${NEAR_ME_MAX_ROAD_KM} km of your location.`
                      : "Try resetting your filters to view all registered Mati restaurants."}
                  </Text>
                  {hasActiveFilter && (
                    <Pressable
                      onPress={handleResetFilters}
                      className="px-4 py-2 bg-[#EA5410] rounded-xl cursor-pointer active:opacity-90"
                    >
                      <Text className="text-xs font-bold text-white">Reset Filters</Text>
                    </Pressable>
                  )}
                </View>
              ) : (
                <View className="gap-2.5">
                  {sortedSpots.slice(0, 4).map((spot) => {
                    const ratingLabel = formatCompactStarRating(spot.rating, spot.reviews);
                    return (
                      <Pressable
                        key={spot.id}
                        onPress={() => {
                          setSelectedSpotId(spot.id);
                          setCameraFocus({
                            latitude: spot.latitude,
                            longitude: spot.longitude,
                            zoom: 16,
                            key: Date.now(),
                          });
                        }}
                        className="bg-white rounded-2xl border border-gray-200 p-3 flex-row items-center gap-3 active:bg-gray-50 cursor-pointer"
                      >
                        {spot.imageUrl ? (
                          <Image
                            source={{ uri: spot.imageUrl }}
                            style={{ width: 48, height: 48, borderRadius: 12 }}
                            className="bg-gray-100 shrink-0"
                            resizeMode="cover"
                          />
                        ) : (
                          <View
                            style={{ width: 48, height: 48, borderRadius: 12 }}
                            className="bg-gray-100 border border-gray-200 items-center justify-center shrink-0"
                          >
                            <Ionicons name="storefront-outline" size={18} color="#9CA3AF" />
                          </View>
                        )}
                        <View className="flex-1 min-w-0">
                          <View className="flex-row items-center justify-between gap-2 mb-0.5">
                            <Text className="text-xs font-bold text-gray-900 flex-1" numberOfLines={1}>
                              {spot.name}
                            </Text>
                            <View className="flex-row items-center gap-1 shrink-0">
                              <Ionicons
                                name={ratingLabel ? "star" : "star-outline"}
                                size={11}
                                color={ratingLabel ? "#EA5410" : "#9CA3AF"}
                              />
                              <Text
                                className={`text-[11px] font-bold ${
                                  ratingLabel ? "text-gray-800" : "text-gray-500"
                                }`}
                              >
                                {ratingLabel || "No ratings"}
                              </Text>
                            </View>
                          </View>
                          <Text className="text-[11px] text-gray-500 font-medium mb-1" numberOfLines={1}>
                            {spot.category} · {spot.area}
                          </Text>
                          <View className="flex-row items-center gap-2">
                            <Text className="text-[11px] font-semibold text-gray-700">
                              {spot.evaluation.roadDistanceKm.toFixed(1)} km ·{" "}
                              {spot.evaluation.roadRouteFormatted.replace(" road trip", "")}
                            </Text>
                            <Text className="text-gray-300">·</Text>
                            <Text className="text-[11px] text-gray-500 font-medium">
                              {spot.availableTables}{" "}
                              {spot.availableTables === 1 ? "available table" : "available tables"}
                            </Text>
                          </View>
                        </View>
                        <Ionicons name="chevron-forward" size={14} color="#9CA3AF" />
                      </Pressable>
                    );
                  })}
                </View>
              )}
            </ScrollView>
          )}
        </View>
      ) : (
        /* LIST VIEW: LIVE RESTAURANTS SORTED BY DISTANCE */
        <ScrollView
          ref={mainScrollRef}
          className="flex-1 px-4 pt-3.5"
          contentContainerStyle={{ paddingBottom: cartCount > 0 ? 76 : 20 }}
          showsVerticalScrollIndicator={false}
        >
          <View className="w-full max-w-5xl self-center">
            {/* Clean Guest Card matching Home & Community */}
            {!isLoggedIn && (
              <View className="p-4 mb-3.5 bg-white border border-gray-200 rounded-2xl">
                <View className="flex-row items-center justify-between gap-2 mb-1">
                  <Text className="text-sm font-black text-gray-900 tracking-tight flex-1">
                    Explore Mati Restaurants
                  </Text>
                  <View className="bg-gray-100 px-2 py-0.5 rounded-full">
                    <Text className="text-[10px] font-bold text-gray-600">Guest</Text>
                  </View>
                </View>
                <Text className="text-xs text-gray-500 leading-5 mb-3">
                  Browse live restaurants and road directions near you. Sign in to place orders or reserve dining tables.
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => router.push("/login")}
                  className="py-2.5 bg-[#EA5410] rounded-xl items-center active:opacity-90 cursor-pointer"
                >
                  <Text className="text-white font-bold text-xs">Sign In or Register</Text>
                </Pressable>
              </View>
            )}

            <View className="flex-row items-center justify-between mb-2.5">
              <Text className="text-xs font-black text-gray-900">
                Restaurants Near You
              </Text>
              <Text className="text-xs font-medium text-gray-500">
                {sortedSpots.length} {sortedSpots.length === 1 ? "store" : "stores"}
              </Text>
            </View>

            {isLoadingCatalog ? (
              <View className="py-10 items-center">
                <ActivityIndicator size="small" color="#EA5410" />
                <Text className="text-xs text-gray-500 mt-2">Loading live restaurants...</Text>
              </View>
            ) : sortedSpots.length === 0 ? (
              <View className="bg-white rounded-2xl border border-gray-200 p-7 items-center">
                <Ionicons name="storefront-outline" size={28} color="#9CA3AF" />
                <Text className="text-sm font-bold text-gray-900 mt-2">
                  No Restaurants Found
                </Text>
                <Text className="text-xs text-gray-500 text-center mt-1 mb-3">
                  {activeFilter === "open"
                    ? "No matching restaurants are currently open based on their operating hours."
                    : activeFilter === "closest"
                    ? `No matching restaurants found within ${NEAR_ME_MAX_ROAD_KM} km of your location.`
                    : "Try resetting your filters to view all registered restaurants."}
                </Text>
                {hasActiveFilter && (
                  <Pressable
                    onPress={handleResetFilters}
                    className="px-4 py-2 bg-[#EA5410] rounded-xl cursor-pointer active:opacity-90"
                  >
                    <Text className="text-xs font-bold text-white">Reset Filters</Text>
                  </Pressable>
                )}
              </View>
            ) : (
              <View className="flex-row flex-wrap gap-2.5">
                {sortedSpots.map((spot) => {
                  const ratingLabel = formatCompactStarRating(spot.rating, spot.reviews);
                  return (
                    <Pressable
                      key={spot.id}
                      onPress={() => {
                        router.push({
                          pathname: "/(mobile)/store/[id]",
                          params: { id: spot.storeId, name: spot.name },
                        });
                      }}
                      style={isTwoColList ? { width: "48.8%" } : { width: "100%" }}
                      className="bg-white rounded-2xl border border-gray-200 p-3 flex-row items-center gap-3 active:bg-gray-50 cursor-pointer"
                    >
                      {spot.imageUrl ? (
                        <Image
                          source={{ uri: spot.imageUrl }}
                          className="w-16 h-16 rounded-xl bg-gray-100 shrink-0"
                          resizeMode="cover"
                        />
                      ) : (
                        <View className="w-16 h-16 rounded-xl bg-gray-100 border border-gray-200 items-center justify-center shrink-0">
                          <Ionicons name="storefront-outline" size={20} color="#9CA3AF" />
                        </View>
                      )}

                      <View className="flex-1 min-w-0">
                        <View className="flex-row items-center justify-between gap-2 mb-0.5">
                          <Text className="font-bold text-gray-900 text-xs flex-1" numberOfLines={1}>
                            {spot.name}
                          </Text>
                          <View className="flex-row items-center gap-1 shrink-0">
                            {personalizationEnabled && favoriteStoreIds.has(spot.storeId) && (
                              <View className="px-1.5 py-0.5 rounded-full bg-orange-50 border border-orange-200 flex-row items-center gap-0.5">
                                <Ionicons name="sparkles" size={9} color="#EA5410" />
                                <Text className="text-[9px] font-bold text-[#EA5410]">Favorite</Text>
                              </View>
                            )}
                            <View
                              className={`px-2 py-0.5 rounded-full border shrink-0 ${
                                spot.isOpenNow
                                  ? "bg-emerald-50 border-emerald-200"
                                  : "bg-gray-100 border-gray-200"
                              }`}
                            >
                              <Text
                                className={`text-[10px] font-bold ${
                                  spot.isOpenNow ? "text-emerald-700" : "text-gray-500"
                                }`}
                              >
                                {spot.isOpenNow ? "Open" : "Closed"}
                              </Text>
                            </View>
                          </View>
                        </View>

                        <Text className="text-[11px] text-gray-500 font-medium mb-1.5" numberOfLines={1}>
                          {spot.area} · {spot.category}
                        </Text>

                        <View className="flex-row items-center flex-wrap gap-2">
                          <View className="flex-row items-center gap-1 bg-gray-50 border border-gray-200 px-2 py-0.5 rounded-lg">
                            <Ionicons
                              name={ratingLabel ? "star" : "star-outline"}
                              size={10}
                              color={ratingLabel ? "#EA5410" : "#9CA3AF"}
                            />
                            <Text
                              className={`text-[11px] font-bold ${
                                ratingLabel ? "text-gray-800" : "text-gray-500"
                              }`}
                            >
                              {ratingLabel || "No ratings"}
                            </Text>
                          </View>

                          <Text className="text-[11px] font-semibold text-gray-700">
                            {spot.evaluation.roadDistanceKm.toFixed(1)} km ·{" "}
                            {spot.evaluation.roadRouteFormatted.replace(" road trip", "")}
                          </Text>

                          <Text className="text-[11px] text-gray-500 font-medium">
                            {spot.availableTables}{" "}
                            {spot.availableTables === 1 ? "available table" : "available tables"}
                          </Text>
                        </View>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            )}
          </View>
        </ScrollView>
      )}

      {/* 3. SHEETS & MODALS */}
      <RestaurantProfileSheet
        visible={showRestaurantModal}
        onClose={() => setShowRestaurantModal(false)}
        restaurant={activeRestaurant}
        onBookTable={(restoName) => handleOpenReservation(restoName)}
        onViewMap={() => {
          setShowRestaurantModal(false);
          setViewMode("map");
          if (activeRestaurant) {
            const spotMatch = rawSpots.find(
              (s) => s.name.toLowerCase() === activeRestaurant.name.toLowerCase()
            );
            if (spotMatch) {
              setSelectedSpotId(spotMatch.id);
            }
          }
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

      <CheckoutSheet
        visible={showCheckoutModal}
        onClose={() => setShowCheckoutModal(false)}
        dish={checkoutDish}
        barangays={MATI_BARANGAYS}
        onConfirmOrder={handlePlaceOrderFromSheet}
      />

      <ReservationSheet
        visible={showReservationModal}
        onClose={() => setShowReservationModal(false)}
        initialRestaurant={reservationResto}
        restaurants={restaurants}
        onConfirmReservation={async (data) => {
          const storeEntry = Object.values(restaurants).find(
            (s) => s.name.toLowerCase().trim() === data.restaurantName.toLowerCase().trim()
          );
          const storeId = storeEntry?.id && isUuid(storeEntry.id) ? storeEntry.id : null;
          if (!storeId) {
            showError("Reservation Error", "Selected restaurant is currently unavailable.");
            return false;
          }
          try {
            await createReservation({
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
            const message =
              err instanceof Error ? err.message : "Failed to submit reservation.";
            showError("Reservation Error", message);
            return false;
          }
        }}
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

      {/* Full-Screen Emphasized Directions Modal */}
      <Modal
        visible={isDirectionsFullscreen && Boolean(activeRoute && selectedSpot)}
        animationType="slide"
        onRequestClose={() => setIsDirectionsFullscreen(false)}
        statusBarTranslucent
      >
        {activeRoute && selectedSpot ? (
          <SafeAreaView className="flex-1 bg-white" edges={["top", "bottom"]}>
            {/* Dedicated Navigation Header (sits above the map so it never obscures the route) */}
            <View className="px-3.5 py-2.5 bg-white border-b border-gray-200 flex-row items-center justify-between gap-2.5">
              <Pressable
                onPress={() => setIsDirectionsFullscreen(false)}
                accessibilityRole="button"
                accessibilityLabel="Minimize full-screen directions"
                className="w-9 h-9 rounded-full bg-gray-100 active:bg-gray-200 items-center justify-center shrink-0 cursor-pointer"
              >
                <Ionicons name="arrow-back" size={18} color="#111827" />
              </Pressable>

              <View className="flex-1 min-w-0">
                <Text className="text-sm font-black text-gray-900" numberOfLines={1}>
                  {selectedSpot.name}
                </Text>
                <View className="flex-row items-center gap-2 mt-0.5 flex-wrap">
                  <View className="flex-row items-center gap-1">
                    <Ionicons name="navigate" size={11} color="#2563EB" />
                    <Text className="text-[11px] font-bold text-[#2563EB]">
                      {activeRoute.roadDistanceKm.toFixed(1)} km · ~{activeRoute.estMinutes} min
                    </Text>
                  </View>
                  <Text className="text-[11px] text-gray-300">·</Text>
                  <Text className="text-[11px] text-gray-500 font-medium" numberOfLines={1}>
                    {activeRoute.isRealRoad ? "Road route" : "Estimated route"}
                  </Text>
                </View>
              </View>

              <Pressable
                onPress={() => {
                  setDirectionsCameraFocus(null);
                  setFitRouteKey((k) => k + 1);
                }}
                accessibilityRole="button"
                accessibilityLabel="Zoom to full directions route"
                className="px-3 py-2 bg-blue-50 border border-blue-200 rounded-xl flex-row items-center gap-1 active:bg-blue-100 shrink-0 cursor-pointer"
              >
                <Ionicons name="scan-outline" size={14} color="#2563EB" />
                <Text className="text-xs font-bold text-[#2563EB]">Fit Route</Text>
              </Pressable>
            </View>

            {/* Full-Screen Interactive Directions Canvas */}
            <View className="flex-1 relative bg-slate-100">
              <MatiInteractiveMap
                initialCenter={userLocation}
                zoom={15}
                markers={directionsMarkers}
                selectedMarkerId={String(selectedSpot.id)}
                focusCoords={directionsCameraFocus || undefined}
                fitRouteKey={fitRouteKey}
                fitRouteBounds={{
                  key: fitRouteKey,
                  points:
                    activeRoute.polyline.length > 0
                      ? activeRoute.polyline
                      : [
                          userLocation,
                          {
                            latitude: selectedSpot.latitude,
                            longitude: selectedSpot.longitude,
                          },
                        ],
                }}
                routePolyline={activeRoute.polyline}
                emphasizedRoute={true}
                borderless={true}
                interactive={true}
                showLandmarks={false}
                height="100%"
              />

              {/* Subtle Floating Map Controls (Bottom-Right) */}
              <View className="absolute right-3.5 bottom-3.5 gap-2">
                <Pressable
                  onPress={() =>
                    setDirectionsCameraFocus({
                      latitude: userLocation.latitude,
                      longitude: userLocation.longitude,
                      zoom: 17,
                      key: Date.now(),
                    })
                  }
                  accessibilityRole="button"
                  accessibilityLabel="Center on your GPS location"
                  className="w-10 h-10 rounded-full bg-white border border-gray-200 shadow-md items-center justify-center active:bg-gray-50 cursor-pointer"
                >
                  <Ionicons name="locate" size={19} color="#2563EB" />
                </Pressable>
                <Pressable
                  onPress={() =>
                    setDirectionsCameraFocus({
                      latitude: selectedSpot.latitude,
                      longitude: selectedSpot.longitude,
                      zoom: 17,
                      key: Date.now(),
                    })
                  }
                  accessibilityRole="button"
                  accessibilityLabel="Focus destination store"
                  className="w-10 h-10 rounded-full bg-white border border-gray-200 shadow-md items-center justify-center active:bg-gray-50 cursor-pointer"
                >
                  <Ionicons name="storefront" size={17} color="#EA5410" />
                </Pressable>
              </View>
            </View>

            {/* Compact Bottom Destination Bar */}
            <View className="bg-white border-t border-gray-200 px-4 py-3">
              <View className="flex-row items-center gap-3 mb-2.5">
                {selectedSpot.imageUrl ? (
                  <Image
                    source={{ uri: selectedSpot.imageUrl }}
                    className="w-11 h-11 rounded-xl bg-gray-100 shrink-0"
                    resizeMode="cover"
                  />
                ) : (
                  <View className="w-11 h-11 rounded-xl bg-gray-100 border border-gray-200 items-center justify-center shrink-0">
                    <Ionicons name="storefront-outline" size={18} color="#9CA3AF" />
                  </View>
                )}
                <View className="flex-1 min-w-0">
                  <View className="flex-row items-center gap-2">
                    <Text className="text-sm font-black text-gray-900 flex-1" numberOfLines={1}>
                      {selectedSpot.name}
                    </Text>
                    <Text
                      className={`text-[11px] font-bold shrink-0 ${
                        selectedSpot.isOpenNow ? "text-emerald-700" : "text-gray-500"
                      }`}
                    >
                      {selectedSpot.isOpenNow ? "Open" : "Closed"}
                    </Text>
                  </View>
                  <Text className="text-xs text-gray-500 font-medium mt-0.5" numberOfLines={1}>
                    {selectedSpot.category} · {selectedSpot.area}
                  </Text>
                </View>
              </View>

              <View className="flex-row gap-2">
                <Pressable
                  onPress={handleClearDirections}
                  accessibilityRole="button"
                  accessibilityLabel="Clear route and exit directions"
                  className="flex-1 py-2.5 px-2 rounded-xl bg-blue-50 border border-[#2563EB] flex-row items-center justify-center gap-1 active:opacity-90 cursor-pointer"
                >
                  <Ionicons name="close-circle-outline" size={14} color="#2563EB" />
                  <Text className="text-[11px] font-bold text-[#2563EB]" numberOfLines={1}>
                    Clear Route
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    setIsDirectionsFullscreen(false);
                    handleOpenReservation(selectedSpot.name);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Reserve a table at this store"
                  className="flex-1 py-2.5 px-2 rounded-xl bg-white border border-gray-200 flex-row items-center justify-center gap-1 active:bg-gray-50 cursor-pointer"
                >
                  <Ionicons name="calendar-outline" size={14} color="#374151" />
                  <Text className="text-[11px] font-bold text-gray-800" numberOfLines={1}>
                    Reserve Table
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    setIsDirectionsFullscreen(false);
                    router.push({
                      pathname: "/(mobile)/store/[id]",
                      params: { id: selectedSpot.storeId, name: selectedSpot.name },
                    });
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Open store profile"
                  className="flex-1 py-2.5 px-2 rounded-xl bg-[#EA5410] flex-row items-center justify-center gap-1 active:opacity-95 cursor-pointer"
                >
                  <Ionicons name="storefront-outline" size={14} color="white" />
                  <Text className="text-[11px] font-bold text-white" numberOfLines={1}>
                    Store Profile
                  </Text>
                </Pressable>
              </View>
            </View>
          </SafeAreaView>
        ) : null}
      </Modal>

      {/* Anchored Category Dropdown Menu */}
      <Modal
        visible={showCategoryDropdown}
        transparent
        animationType="fade"
        onRequestClose={() => setShowCategoryDropdown(false)}
        statusBarTranslucent
      >
        <View className="flex-1 bg-black/15">
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setShowCategoryDropdown(false)}
            accessibilityRole="button"
            accessibilityLabel="Close category selector"
          />
          <View
            style={categoryMenuStyle}
            className="bg-white rounded-2xl border border-gray-200 shadow-xl overflow-hidden"
          >
            <View className="px-3 py-2 border-b border-gray-100 bg-gray-50/70">
              <Text className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">
                Filter by Category
              </Text>
            </View>
            <ScrollView style={{ maxHeight: 280 }} showsVerticalScrollIndicator={false}>
              <View className="p-1.5 gap-0.5">
                {CATEGORIES.map((cat) => {
                  const isSelected = selectedCategory === cat;
                  const label = cat === "All" ? "All Categories" : cat;
                  const catCount =
                    cat === "All"
                      ? spotsWithEvaluation.length
                      : spotsWithEvaluation.filter((s) =>
                          s.categories.some((c) => c.trim().toLowerCase() === cat.toLowerCase())
                        ).length;

                  return (
                    <Pressable
                      key={cat}
                      accessibilityRole="button"
                      onPress={() => {
                        setSelectedCategory(cat);
                        setShowCategoryDropdown(false);
                      }}
                      className={`flex-row items-center justify-between px-3 py-2.5 rounded-xl cursor-pointer ${
                        isSelected ? "bg-orange-50/80" : "hover:bg-gray-50 active:bg-gray-100"
                      }`}
                    >
                      <View className="flex-row items-center gap-2.5 flex-1 min-w-0">
                        <Ionicons
                          name={CATEGORY_ICONS[cat] || "grid-outline"}
                          size={15}
                          color={isSelected ? "#EA5410" : "#6B7280"}
                        />
                        <Text
                          className={`text-xs ${
                            isSelected ? "font-bold text-[#EA5410]" : "font-medium text-gray-700"
                          }`}
                          numberOfLines={1}
                        >
                          {label}
                        </Text>
                      </View>
                      <View className="flex-row items-center gap-2 shrink-0">
                        <Text className="text-[11px] font-semibold text-gray-400 tabular-nums">
                          {catCount}
                        </Text>
                        {isSelected ? (
                          <Ionicons name="checkmark" size={15} color="#EA5410" />
                        ) : null}
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Floating Bottom Basket Pill (only when store preview card is closed) */}
      {!selectedSpot ? (
        <FloatingCartBar
          onPress={() => setShowCheckoutModal(true)}
          bottomOffset={12}
        />
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  dropdownBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.55)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
    zIndex: 9999,
  },
  dropdownCard: {
    width: "100%",
    maxWidth: 340,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.25,
    shadowRadius: 24,
    elevation: 16,
  },
});
