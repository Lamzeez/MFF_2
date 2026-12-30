import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  View,
  Text,
  ScrollView,
  FlatList,
  Linking,
  Pressable,
  Image,
  ActivityIndicator,
  Platform,
  useWindowDimensions,
  Modal,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import {
  getSubscriptionTierDefinition,
  normalizeSubscriptionTier,
} from "../../../lib/subscription-tiers";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useAuth } from "../../../context/AuthContext";
import { useCart } from "../../../context/CartContext";
import { usePrompt } from "../../../context/PromptContext";

const mffLogo = require("../../../assets/logo.jpg");
const defaultStoreCover = require("../../../assets/restaurant_default_cover_2.png");
import { RestaurantProfile, FoodItem } from "../../../types/restaurant";
import { MATI_RESTAURANTS_DATA } from "../../../mock/restaurants";
import { FOOD_ITEMS } from "../../../mock/dishes";
import { MATI_BARANGAYS } from "../../../mock/barangays";
import {
  fetchLiveStores,
  fetchLiveMenuItems,
  subscribeToStores,
  subscribeToAllMenuItems,
  LiveStoreProfile,
} from "../../../services/catalog";
import {
  fetchCustomerPurchasedMenuItemIds,
  fetchCustomerMenuItemRatings,
  fetchStoreReviews,
  fetchStoreDetailedRatingSummary,
  fetchMenuItemReviews,
  type MenuItemReviewItem,
  StoreReviewItem,
  StoreDetailedRatingSummary,
} from "../../../services/reviews";
import { createOrder } from "../../../services/orders";
import { hasActiveStoreQrCheckIn } from "../../../services/visits";
import { createReservation as createBackendReservation } from "../../../services/reservations";
import { callPhoneNumber } from "../../../lib/phone";
import { FloatingCartBar } from "../../../components/cart/FloatingCartBar";
import { ReservationSheet } from "../../../components/reservation/ReservationSheet";
import { CheckoutSheet, CheckoutConfirmedPayload } from "../../../components/checkout/CheckoutSheet";
import { GuestGateModal } from "../../../components/auth/GuestGateModal";
import { DishRatingModal } from "../../../components/reviews/DishRatingModal";
import { DishDetailsSheet } from "../../../components/restaurant/DishDetailsSheet";
import MatiInteractiveMap from "../../../components/map/MatiInteractiveMap";
import { isStoreCurrentlyOpen, MATI_CITY_HALL_COORDS } from "../../../lib/geo-serviceability";
import { formatServingSizeLabel } from "../../../lib/merchant-validation";

export default function StoreProfileScreen() {
  const params = useLocalSearchParams<{
    id?: string;
    name?: string;
    dishId?: string;
    defaultFulfillment?: string;
  }>();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const isWide = width >= 768;

  const { isLoggedIn, user } = useAuth();
  const { addItem, updateQuantity, getItemQuantity, items: cartItems } = useCart();
  const { showError, showSuccess, showPrompt } = usePrompt();

  const [store, setStore] = useState<RestaurantProfile | LiveStoreProfile | null>(null);
  const [menuItems, setMenuItems] = useState<FoodItem[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>("All");
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const insets = useSafeAreaInsets();
  // Some Android devices report 0 bottom inset despite a visible system nav
  // bar — floor it so floating bars/scroll content never sit under it.
  const bottomInset = insets.bottom > 0 ? insets.bottom : Platform.OS === "android" ? 24 : 12;

  // Reviews & Ratings State
  const [reviews, setReviews] = useState<StoreReviewItem[]>([]);
  const [detailedRatings, setDetailedRatings] = useState<StoreDetailedRatingSummary | null>(null);

  // Sheets & Modals
  const [showReservationSheet, setShowReservationSheet] = useState<boolean>(false);
  const [showCheckoutSheet, setShowCheckoutSheet] = useState<boolean>(false);
  const [checkoutDish, setCheckoutDish] = useState<FoodItem | null>(null);
  const [showGuestGate, setShowGuestGate] = useState<boolean>(false);
  const [guestGateAction, setGuestGateAction] = useState<string>("order food or reserve tables");
  const [ratingDish, setRatingDish] = useState<FoodItem | null>(null);
  const [viewingGalleryDish, setViewingGalleryDish] = useState<FoodItem | null>(null);
  const [dishReviews, setDishReviews] = useState<MenuItemReviewItem[]>([]);
  const [loadingDishReviews, setLoadingDishReviews] = useState(false);
  const handledInitialDishRef = useRef<string | null>(null);
  const [viewingStorePhotoIndex, setViewingStorePhotoIndex] = useState<number | null>(null);
  const galleryFlatListRef = useRef<FlatList<string> | null>(null);
  const [purchasedMenuItemIds, setPurchasedMenuItemIds] = useState<Set<string>>(new Set());
  const [myDishRatings, setMyDishRatings] = useState<Record<string, number>>({});
  const [isCheckedInAtStore, setIsCheckedInAtStore] = useState(false);

  useEffect(() => {
    const targetStoreId = store?.id || (params.id && params.id !== "undefined" ? String(params.id) : "");
    if (!isLoggedIn || !targetStoreId) {
      setIsCheckedInAtStore(false);
      return;
    }
    let cancelled = false;
    hasActiveStoreQrCheckIn(targetStoreId)
      .then((checkedIn) => {
        if (!cancelled) setIsCheckedInAtStore(checkedIn);
      })
      .catch(() => {
        if (!cancelled) setIsCheckedInAtStore(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isLoggedIn, store?.id, params.id]);

  // Customization Modal State for Dishes
  const [customizingDish, setCustomizingDish] = useState<FoodItem | null>(null);
  const [selectedSpice, setSelectedSpice] = useState<string>("Regular");
  const [selectedAddon, setSelectedAddon] = useState<string>("None");

  // Load store details, menu items, and customer reviews
  useEffect(() => {
    let isMounted = true;
    async function loadStoreData() {
      setIsLoading(true);
      try {
        const [liveStores, allMenuItems] = await Promise.all([
          fetchLiveStores(),
          fetchLiveMenuItems(),
        ]);

        if (!isMounted) return;

        const targetId = params.id;
        const targetName = params.name ? decodeURIComponent(params.name).trim().toLowerCase() : "";

        // 1. Match from live backend stores
        let matched = liveStores.find(
          (s) =>
            (targetId && s.id === targetId) ||
            (targetId && s.slug === targetId) ||
            (targetName && s.name.toLowerCase().trim() === targetName)
        );

        // 2. Fallback to mock restaurants if not yet approved or seeded locally
        if (!matched) {
          const fallbackEntry = Object.values(MATI_RESTAURANTS_DATA).find(
            (r) =>
              (targetName && r.name.toLowerCase().trim() === targetName) ||
              (targetId && r.name.toLowerCase().replace(/[^a-z0-9]/g, "").includes(targetId.toLowerCase().replace(/[^a-z0-9]/g, "")))
          );
          if (fallbackEntry) {
            matched = fallbackEntry as any;
          }
        }

        if (matched) {
          setStore(matched);

          // Resolve store menu items
          const storeDishes = allMenuItems.filter(
            (dish) =>
              dish.store?.toLowerCase().trim() === matched?.name.toLowerCase().trim() ||
              (dish.storeId && (dish.storeId === matched?.id || dish.storeId === (matched as any).storeId))
          );
          setMenuItems(storeDishes);

          // Resolve reviews & ratings
          if (matched.id) {
            try {
              const [revList, detailed, purchasedIds, myRatings] = await Promise.all([
                fetchStoreReviews(matched.id),
                fetchStoreDetailedRatingSummary(matched.id),
                isLoggedIn
                  ? fetchCustomerPurchasedMenuItemIds(matched.id)
                  : Promise.resolve([]),
                isLoggedIn
                  ? fetchCustomerMenuItemRatings().catch(() => [])
                  : Promise.resolve([]),
              ]);
              if (isMounted) {
                setReviews(revList);
                setDetailedRatings(detailed);
                setPurchasedMenuItemIds(new Set(purchasedIds));
                setMyDishRatings(
                  Object.fromEntries(myRatings.map((r) => [r.menuItemId, r.rating]))
                );
              }
            } catch (revErr) {
              console.warn("Reviews load notice:", revErr);
            }
          }
        }
      } catch (err) {
        console.warn("Store load error:", err);
      } finally {
        if (isMounted) setIsLoading(false);
      }
    }

    loadStoreData();
    const unsubStores = subscribeToStores(loadStoreData);
    const unsubMenu = subscribeToAllMenuItems(loadStoreData);

    return () => {
      isMounted = false;
      unsubStores();
      unsubMenu();
    };
  }, [params.id, params.name]);

  useEffect(() => {
    const rawDishId = Array.isArray(params.dishId) ? params.dishId[0] : params.dishId;
    const targetDishId = rawDishId ? String(rawDishId) : undefined;
    if (!targetDishId || handledInitialDishRef.current === targetDishId || menuItems.length === 0) {
      return;
    }
    const found = menuItems.find(
      (item) =>
        (item.id != null && String(item.id) === targetDishId) ||
        (item.menuItemId != null && String(item.menuItemId) === targetDishId)
    );
    if (found) {
      handledInitialDishRef.current = targetDishId;
      setViewingGalleryDish(found);
    }
  }, [params.dishId, menuItems]);

  // Reviews for the dish details sheet (same fetch Discover uses)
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

  // Categories extracted from store's registered categories and added menu items
  const menuCategories = useMemo(() => {
    const set = new Set<string>(["All"]);
    if (store) {
      const storeCats = Array.isArray((store as any).categories)
        ? (store as any).categories
        : typeof store.category === "string"
          ? store.category.split(/[·,]/).map((c) => c.trim()).filter(Boolean)
          : [];
      for (const cat of storeCats) {
        if (typeof cat === "string" && cat.trim()) {
          set.add(cat.trim());
        }
      }
    }
    for (const item of menuItems) {
      if (item.category && item.category.trim()) {
        set.add(item.category.trim());
      }
    }
    return Array.from(set);
  }, [store, menuItems]);

  const filteredDishes = useMemo(() => {
    if (selectedCategory === "All") return menuItems;
    const target = selectedCategory.toLowerCase().trim().replace(/s$/, "");
    return menuItems.filter((dish) => {
      const cat = (dish.category || "").toLowerCase().trim().replace(/s$/, "");
      return cat === target || cat.includes(target) || target.includes(cat);
    });
  }, [menuItems, selectedCategory]);

  const verifyRegisteredUser = (actionDescription: string): boolean => {
    if (!isLoggedIn) {
      setGuestGateAction(actionDescription);
      setShowGuestGate(true);
      return false;
    }
    return true;
  };

  const handleOpenReservation = () => {
    if (!verifyRegisteredUser("book dining tables")) return;
    setShowReservationSheet(true);
  };

  const handleConfirmReservation = async (data: {
    restaurantName: string;
    partySize: number;
    date: string;
    time: string;
    seatingPreference: string;
    specialNotes?: string;
  }) => {
    try {
      const isUuid = (val?: string | null) =>
        typeof val === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
      const storeId =
        (store?.id && isUuid(store.id) ? store.id : null) ||
        (isUuid(params.id) ? params.id : null);
      if (!storeId) {
        showError("Reservation Error", "This restaurant is currently unavailable for table bookings.");
        return false;
      }

      await createBackendReservation({
        storeId,
        partySize: data.partySize,
        reservationDate: data.date,
        reservationTime: data.time,
        seatingPreference: data.seatingPreference,
        specialNotes: data.specialNotes,
      });

      setShowReservationSheet(false);
      setTimeout(() => {
        showSuccess(
          "Booking Request Sent",
          `Your table request for ${data.partySize} at ${store?.name || data.restaurantName} on ${data.date} (${data.time}) is pending store confirmation.`,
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
      const message = err instanceof Error ? err.message : "Failed to submit booking.";
      showError("Reservation Error", message);
      return false;
    }
  };

  const handleOpenCheckout = (dish: FoodItem) => {
    if (!verifyRegisteredUser("order food with Cash on Delivery")) return;
    setCheckoutDish(dish);
    setShowCheckoutSheet(true);
  };

  const handlePlaceOrder = async (payload: CheckoutConfirmedPayload) => {
    try {
      const isUuid = (val?: string | null) =>
        typeof val === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
      const storeId =
        (store?.id && isUuid(store.id) ? store.id : null) ||
        (payload.storeId && isUuid(payload.storeId) ? payload.storeId : null) ||
        (isUuid(params.id) ? params.id : null);
      if (!storeId) {
        showError("Order Error", "Could not identify the restaurant for this order.");
        return;
      }

      const itemsToOrder =
        payload.items && payload.items.length > 0
          ? payload.items
          : [
              {
                menuItemId: payload.dish?.menuItemId,
                name: payload.dish?.name || "Mati Special",
                price: payload.dish?.price || payload.total,
                quantity: payload.qty || 1,
              },
            ];

      const created = await createOrder({
        storeId,
        items: itemsToOrder,
        fulfillmentType: payload.fulfillment,
        paymentMethod: "cod",
        deliveryAddress:
          payload.address.trim() ||
          (payload.fulfillment === "pickup" ? "Store Counter Pickup" : "Mati City"),
        barangay: payload.barangay,
        notes: payload.notes,
        voucherCode: payload.voucherCode,
        voucherId: payload.voucherId,
        discount: payload.discount,
        customerCoordinates: payload.customerCoordinates,
        storeHours: store?.hours,
      });

      setShowCheckoutSheet(false);
      router.push({
        pathname: "/(mobile)/(tabs)/orders",
        params: {
          tab: "deliveries",
          trackOrderId: created.id,
          orderPlaced: "1",
          orderNumber: created.orderNumber,
          ts: String(Date.now()),
        },
      });
      return true;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Could not complete order.";
      showError("Order Failed", message);
      return false;
    }
  };

  // Fail-closed: a closed (or unresolved) store must never reach the basket.
  const ensureStoreOpenForBasket = (): boolean => {
    const open = store
      ? (store as any).isOpen !== false && isStoreCurrentlyOpen(store.hours).isOpen
      : false;
    if (!open) {
      showError(
        "Store Closed",
        `${store?.name || "This store"} is currently closed and cannot accept new orders right now. Please try again during its opening hours.`
      );
      return false;
    }
    return true;
  };

  const addToCartWithConflictPrompt = (target: FoodItem) => {
    if (!ensureStoreOpenForBasket()) return;
    const result = addItem(target, 1);
    if (!result.success && result.conflictStore) {
      showPrompt({
        title: "Replace Basket?",
        message: `Your basket has items from ${result.conflictStore}. Replace it with ${target.name} from ${target.store}?`,
        actionLabel: "Replace Basket",
        cancelLabel: "Keep Basket",
        onAction: () => {
          if (!ensureStoreOpenForBasket()) return;
          addItem(target, 1, true);
          showSuccess("Basket Updated", `${target.name} replaced your previous basket.`);
        },
      });
    }
  };

  const handleQuickAddDish = (dish: FoodItem) => {
    if (!ensureStoreOpenForBasket()) return;
    if (dish.modifiers && dish.modifiers.length > 0) {
      setCustomizingDish(dish);
      setSelectedSpice("Regular");
      setSelectedAddon("None");
      return;
    }
    addToCartWithConflictPrompt(dish);
  };

  const handleConfirmCustomize = (directCheckout: boolean) => {
    if (!customizingDish) return;
    if (!ensureStoreOpenForBasket()) {
      setCustomizingDish(null);
      return;
    }
    let customPrice = customizingDish.price;
    const notesParts: string[] = [];

    if (selectedSpice !== "Regular") {
      notesParts.push(selectedSpice);
      if (selectedSpice === "Extra Spicy") customPrice += 10;
    }
    if (selectedAddon !== "None") {
      notesParts.push(selectedAddon);
      if (selectedAddon.includes("+₱20")) customPrice += 20;
      if (selectedAddon.includes("+₱15")) customPrice += 15;
    }

    const customizedItem: FoodItem = {
      ...customizingDish,
      price: customPrice,
      description: notesParts.length > 0 ? `${customizingDish.description || ""} (${notesParts.join(", ")})` : customizingDish.description,
    };

    setCustomizingDish(null);

    if (directCheckout) {
      handleOpenCheckout(customizedItem);
    } else {
      addToCartWithConflictPrompt(customizedItem);
    }
  };

  const isCurrentlyOpen = useMemo(() => {
    if (!store) return true;
    if ((store as any).isOpen === false) return false;
    return isStoreCurrentlyOpen(store.hours).isOpen;
  }, [store]);

  const handleOpenInMap = () => {
    if (!store) return;
    router.push({
      pathname: "/(mobile)/(tabs)/map",
      params: { storeId: store.id, storeName: store.name },
    });
  };

  const handleOpenInGoogleMaps = async () => {
    if (!store) return;

    const hasExactCoordinates =
      typeof store.latitude === "number" &&
      Number.isFinite(store.latitude) &&
      typeof store.longitude === "number" &&
      Number.isFinite(store.longitude);
    const query = hasExactCoordinates
      ? `${store.latitude},${store.longitude}`
      : store.address || `${store.name} Mati City Davao Oriental`;
    const googleMapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;

    try {
      if (Platform.OS === "web") {
        if (typeof window !== "undefined" && typeof window.open === "function") {
          window.open(googleMapsUrl, "_blank", "noopener,noreferrer");
        } else {
          await Linking.openURL(googleMapsUrl);
        }
      } else {
        // Google Maps uses this universal link to open its phone app when installed,
        // otherwise it falls back to the Google Maps website.
        await Linking.openURL(googleMapsUrl);
      }
    } catch (err: unknown) {
      showError(
        "Could Not Open Google Maps",
        err instanceof Error ? err.message : "Please try again."
      );
    }
  };

  const handleGoBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/(mobile)/(tabs)/discover");
    }
  };

  if (isLoading) {
    return (
      <SafeAreaView edges={["top"]} className="flex-1 bg-[#F8FAFC] items-center justify-center">
        <ActivityIndicator size="large" color="#EA5410" />
        <Text className="text-xs font-bold text-gray-500 mt-2.5">
          Loading Store Profile...
        </Text>
      </SafeAreaView>
    );
  }

  if (!store) {
    return (
      <SafeAreaView edges={["top"]} className="flex-1 bg-[#F8FAFC] items-center justify-center p-6">
        <View className="w-16 h-16 rounded-2xl bg-white border border-gray-200 p-1 items-center justify-center mb-3 shadow-xs overflow-hidden">
          <Image
            source={mffLogo}
            style={{ width: 52, height: 52, borderRadius: 10 }}
            resizeMode="contain"
            accessibilityLabel="Mati FoodFinder logo"
          />
        </View>
        <Text className="text-lg font-black text-gray-900 text-center mb-1">
          Store Not Found
        </Text>
        <Text className="text-xs text-gray-500 text-center mb-4">
          This store might be currently unlisted or undergoing verification.
        </Text>
        <Pressable
          onPress={handleGoBack}
          className="px-4 py-2 bg-[#EA5410] rounded-xl flex-row items-center gap-1.5 shadow-xs"
        >
          <Ionicons name="arrow-back" size={14} color="white" />
          <Text className="text-xs font-bold text-white">Back to Explore</Text>
        </Pressable>
      </SafeAreaView>
    );
  }

  const coverUrl = (store as any).cover_image_url || null;

  const logoUrl = (store as any).logo_url || (store as any).logoUrl || null;

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-[#F8FAFC]">
      <ScrollView
        className="flex-1"
        style={{ marginBottom: bottomInset }}
        contentContainerStyle={{ paddingBottom: 110 }}
        showsVerticalScrollIndicator={false}
      >
        <View className="w-full max-w-4xl self-center">
          {/* 1. HERO COVER BANNER & FLOATING APP BAR ACTIONS */}
          <View className="relative w-full overflow-hidden md:rounded-3xl md:mt-3 md:px-4">
            <View
              style={{ width: "100%", height: isWide ? 260 : 200 }}
              className="relative overflow-hidden bg-gray-100 md:rounded-3xl"
            >
              {coverUrl ? (
                <Image
                  source={{ uri: coverUrl }}
                  style={{ width: "100%", height: "100%" }}
                  resizeMode="cover"
                />
              ) : (
                <Image
                  source={defaultStoreCover}
                  style={{ width: "100%", height: "100%" }}
                  resizeMode="cover"
                />
              )}

              {/* Floating Top Nav Bar Buttons on Cover */}
              <View className="absolute top-3.5 left-3.5 right-3.5 flex-row items-center justify-between z-10">
                <View className="flex-row items-center gap-2">
                  <Pressable
                    onPress={handleGoBack}
                    accessibilityRole="button"
                    accessibilityLabel="Back to previous screen"
                    className="w-9 h-9 rounded-full bg-white/95 backdrop-blur-md items-center justify-center shadow-md active:bg-white border border-white/60"
                  >
                    <Ionicons name="arrow-back" size={18} color="#111827" />
                  </Pressable>
                </View>

                <View className="flex-row items-center gap-2">
                  {/* Status Pill on Cover */}
                  <View className="bg-white/95 backdrop-blur-md px-3 py-1 rounded-full shadow-md border border-white/60">
                    <Text
                      className={`text-[10px] font-black uppercase tracking-wider ${
                        isCurrentlyOpen ? "text-emerald-800" : "text-rose-700"
                      }`}
                    >
                      {isCurrentlyOpen ? "Open Now" : "Closed now"}
                    </Text>
                  </View>

                  {/* Live Map Link Pill */}
                  <Pressable
                    onPress={handleOpenInMap}
                    accessibilityRole="button"
                    accessibilityLabel="View store on live map"
                    className="px-3 py-1 bg-[#EA5410] rounded-full flex-row items-center gap-1 shadow-md active:opacity-90"
                  >
                    <Ionicons name="navigate" size={12} color="white" />
                    <Text className="text-[10px] font-black text-white">Live Map</Text>
                  </Pressable>
                </View>
              </View>
            </View>
          </View>

          {/* 2. STORE IDENTITY CARD (Floating Overlap) */}
          <View className="mx-3.5 -mt-8 bg-white rounded-2xl md:rounded-3xl border border-gray-100 shadow-sm p-4 relative z-10">
            {/* Avatar & Verification Row */}
            <View className="flex-row items-end justify-between -mt-12 mb-2">
              {/* Store Avatar Logo */}
              <View className="w-20 h-20 rounded-2xl border-4 border-white bg-white overflow-hidden shadow-md items-center justify-center">
                {logoUrl ? (
                  <Image
                    source={{ uri: logoUrl }}
                    style={{ width: "100%", height: "100%" }}
                    resizeMode="cover"
                  />
                ) : (
                  <View className="w-full h-full bg-gray-100 items-center justify-center">
                    <Ionicons name="storefront-outline" size={30} color="#9CA3AF" />
                  </View>
                )}
              </View>

              {/* Star Rating on the right of avatar */}
              <View className="flex-row items-center gap-1 pb-1">
                <Ionicons name="star" size={15} color="#D97706" />
                <Text className="text-sm font-black text-gray-900">
                  {store.rating}
                </Text>
                <Text className="text-xs font-medium text-gray-500">
                  ({store.reviews || 0})
                </Text>
              </View>
            </View>

            {/* Store Name & Category */}
            <View className="mt-1">
              <Text className="text-xl md:text-2xl font-black text-gray-900 tracking-tight">
                {store.name}
              </Text>
              <Text className="text-xs text-gray-500 font-medium mt-0.5">
                {store.category}
              </Text>
            </View>

            {/* Story / Description */}
            <Text className="text-xs text-gray-600 leading-relaxed mt-2.5">
              {store.description ||
                "Authentic culinary destination proudly serving Mati foodies with local specialties and warm hospitality."}
            </Text>

            {/* CONSOLIDATED SINGLE QUICK-ACTION BAR (Zero Duplication!) */}
            <View className="flex-row items-center gap-2 mt-3.5 pt-3 border-t border-gray-100">
              {/* Primary CTA: Make Reservation */}
              <Pressable
                onPress={handleOpenReservation}
                accessibilityRole="button"
                accessibilityLabel="Make a dining table reservation"
                className="flex-1 py-2.5 bg-[#EA5410] rounded-xl flex-row items-center justify-center gap-1.5 shadow-xs active:opacity-90"
              >
                <Ionicons name="calendar-outline" size={14} color="white" />
                <Text className="text-xs font-black text-white">Make Reservation</Text>
              </Pressable>

              {/* Secondary CTA: Directions to In-App Map */}
              <Pressable
                onPress={handleOpenInMap}
                accessibilityRole="button"
                accessibilityLabel="Get live directions on map"
                className="px-3.5 py-2.5 bg-orange-50 border border-orange-200 rounded-xl flex-row items-center justify-center gap-1.5 active:bg-orange-100"
              >
                <Ionicons name="navigate-outline" size={14} color="#EA5410" />
                <Text className="text-xs font-bold text-[#EA5410]">Directions</Text>
              </Pressable>

              {/* Tertiary CTA: Direct Call */}
              <Pressable
                onPress={() => callPhoneNumber(store.phone, store.name)}
                accessibilityRole="button"
                accessibilityLabel="Call store phone number"
                className="w-10 h-10 bg-gray-100 border border-gray-200 rounded-xl items-center justify-center active:bg-gray-200"
              >
                <Ionicons name="call" size={15} color="#374151" />
              </Pressable>
            </View>
          </View>

          {params.defaultFulfillment === "dine_in" || isCheckedInAtStore ? (
            <View className="mx-3.5 mt-3 p-3 rounded-2xl bg-emerald-50 border border-emerald-200 flex-row items-center gap-2.5">
              <View className="w-8 h-8 rounded-xl bg-emerald-100 items-center justify-center shrink-0">
                <Ionicons name="restaurant" size={16} color="#059669" />
              </View>
              <View className="flex-1 min-w-0">
                <Text className="text-xs font-extrabold text-emerald-900">
                  Checked In · Dine-In Unlocked
                </Text>
                <Text className="text-[11px] text-emerald-700 mt-0.5">
                  Add items to your basket to place your Dine-In order.
                </Text>
              </View>
            </View>
          ) : null}

          {/* 2b. STORE GALLERY PREVIEW (Plan-Capped) */}
          {(() => {
            const rawGallery =
              "gallery_urls" in store && Array.isArray((store as LiveStoreProfile).gallery_urls)
                ? ((store as LiveStoreProfile).gallery_urls || []).filter(Boolean)
                : [];
            const isExpired =
              "subscription_status" in store &&
              (store as LiveStoreProfile).subscription_status === "expired";
            const tier = isExpired
              ? "basic"
              : normalizeSubscriptionTier(
                  "subscription_tier" in store
                    ? (store as LiveStoreProfile).subscription_tier
                    : "basic"
                );
            const limit = getSubscriptionTierDefinition(tier).maxGalleryPhotos ?? 3;
            const visibleGallery = rawGallery.slice(0, limit);

            return (
              <View className="m-3.5 mt-3 mb-0 p-3.5 bg-white rounded-2xl border border-gray-100 shadow-2xs">
                <View className="flex-row items-center justify-between mb-2.5">
                  <Text className="text-[11px] font-black text-gray-900 uppercase tracking-wider">
                    Store Gallery ({visibleGallery.length})
                  </Text>
                  {visibleGallery.length > 0 ? (
                    <Text className="text-[10px] font-semibold text-gray-400">
                      Tap photo to view
                    </Text>
                  ) : null}
                </View>
                {visibleGallery.length > 0 ? (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={{ gap: 8 }}
                  >
                    {visibleGallery.map((photoUrl, idx) => (
                      <Pressable
                        key={`${photoUrl}-${idx}`}
                        onPress={() => setViewingStorePhotoIndex(idx)}
                        className="w-24 h-24 rounded-xl overflow-hidden border border-gray-200 bg-gray-100 active:opacity-85"
                      >
                        <Image
                          source={{ uri: photoUrl }}
                          style={{ width: "100%", height: "100%" }}
                          resizeMode="cover"
                        />
                      </Pressable>
                    ))}
                  </ScrollView>
                ) : (
                  <View className="py-5 px-4 rounded-xl bg-gray-50 border border-dashed border-gray-200 items-center justify-center">
                    <Ionicons name="images-outline" size={24} color="#9CA3AF" />
                    <Text className="text-xs font-semibold text-gray-500 mt-1.5 text-center">
                      No gallery photos uploaded yet.
                    </Text>
                  </View>
                )}
              </View>
            );
          })()}

          {/* 3. STORE OPERATIONAL DETAILS & HOURS CARD */}
          <View className="m-3.5 mt-3 p-3.5 bg-white rounded-2xl border border-gray-100 shadow-2xs">
            <Text className="text-[11px] font-black text-gray-900 uppercase tracking-wider mb-2.5">
              Establishment Info & Hours
            </Text>

            <View className="gap-2.5">
              {/* Address Row */}
              <View className="flex-row items-center justify-between">
                <View className="flex-row items-center gap-2 flex-1 pr-2">
                  <View className="w-6 h-6 rounded-md bg-orange-50 items-center justify-center shrink-0">
                    <Ionicons name="location" size={12} color="#EA5410" />
                  </View>
                  <Text className="text-xs font-semibold text-gray-800 flex-1" numberOfLines={1}>
                    {store.address || "Mati City, Davao Oriental"}
                  </Text>
                </View>
                <View className="flex-row items-center justify-end gap-1.5 shrink-0 flex-wrap">
                  <Pressable
                    onPress={handleOpenInMap}
                    accessibilityRole="button"
                    accessibilityLabel="View store on in-app map"
                    className="px-2.5 py-1 rounded-lg bg-orange-50 border border-orange-200 active:bg-orange-100"
                  >
                    <Text className="text-[11px] font-bold text-[#EA5410]">View on Map</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => void handleOpenInGoogleMaps()}
                    accessibilityRole="button"
                    accessibilityLabel="Open store address in Google Maps"
                    className="px-2.5 py-1 rounded-lg bg-orange-50 border border-orange-200 active:bg-orange-100 flex-row items-center gap-1"
                  >
                    <Ionicons name="open-outline" size={11} color="#EA5410" />
                    <Text className="text-[11px] font-bold text-[#EA5410]">Open in Google Maps</Text>
                  </Pressable>
                </View>
              </View>

              {/* Hours Row */}
              <View className="flex-row items-center justify-between pt-2 border-t border-gray-50">
                <View className="flex-row items-center gap-2">
                  <View className="w-6 h-6 rounded-md bg-gray-100 items-center justify-center shrink-0">
                    <Ionicons name="time-outline" size={12} color="#4B5563" />
                  </View>
                  <Text className="text-xs font-semibold text-gray-800">
                    {store.hours}
                  </Text>
                </View>
                <Text
                  className={`text-[11px] font-bold ${
                    isCurrentlyOpen ? "text-emerald-700" : "text-rose-600"
                  }`}
                >
                  {isCurrentlyOpen ? "Open Now" : "Closed now"}
                </Text>
              </View>

              {/* Phone Row */}
              <View className="flex-row items-center pt-2 border-t border-gray-50">
                <View className="flex-row items-center gap-2">
                  <View className="w-6 h-6 rounded-md bg-emerald-50 items-center justify-center shrink-0">
                    <Ionicons name="call-outline" size={12} color="#047857" />
                  </View>
                  <Text className="text-xs font-semibold text-gray-800">
                    {store.phone || "+63 917 234 5678"}
                  </Text>
                </View>
              </View>

              {/* Pinned Store Location Map Preview */}
              {(() => {
                const pinLat =
                  typeof store.latitude === "number" && Number.isFinite(store.latitude)
                    ? store.latitude
                    : MATI_CITY_HALL_COORDS.latitude;
                const pinLng =
                  typeof store.longitude === "number" && Number.isFinite(store.longitude)
                    ? store.longitude
                    : MATI_CITY_HALL_COORDS.longitude;
                const pinId = store.id || store.name;
                return (
                  <View className="pt-2.5 border-t border-gray-50">
                    <View className="flex-row items-center justify-between mb-2">
                      <Text className="text-[11px] font-bold text-gray-700">
                        Pinned Store Location
                      </Text>
                      <Text className="text-[10px] font-mono text-gray-400">
                        {pinLat.toFixed(5)}, {pinLng.toFixed(5)}
                      </Text>
                    </View>
                    <View className="rounded-xl overflow-hidden border border-gray-200 bg-gray-100">
                      <MatiInteractiveMap
                        initialCenter={{ latitude: pinLat, longitude: pinLng }}
                        focusCoords={{ latitude: pinLat, longitude: pinLng, zoom: 16, key: pinId }}
                        zoom={16}
                        interactive={false}
                        showLandmarks={false}
                        borderless
                        height={170}
                        selectedMarkerId={pinId}
                        markers={[
                          {
                            id: pinId,
                            latitude: pinLat,
                            longitude: pinLng,
                            title: store.name,
                            subtitle: store.address || "Mati City, Davao Oriental",
                            type: "store",
                          },
                        ]}
                      />
                    </View>
                  </View>
                );
              })()}
            </View>
          </View>

          {/* 5. FULL CATEGORIZED STORE MENU */}
          <View className="mx-3.5 mb-4">
            <View className="flex-row items-center justify-between mb-2">
              <View>
                <Text className="text-base font-black text-gray-900 tracking-tight">
                  Store Menu & Specialties
                </Text>
                <Text className="text-[11px] text-gray-500 font-medium">
                  Fresh dishes and beverages from {store.name}
                </Text>
              </View>
              <Text className="text-[11px] font-black text-[#EA5410]">
                {filteredDishes.length} Items
              </Text>
            </View>

            {/* Category Filter Tabs */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              className="mb-3 -mx-1"
              contentContainerStyle={{ paddingHorizontal: 4, gap: 6 }}
            >
              {menuCategories.map((cat) => {
                const active = selectedCategory === cat;
                return (
                  <Pressable
                    key={cat}
                    onPress={() => setSelectedCategory(cat)}
                    accessibilityRole="button"
                    accessibilityLabel={`Filter by ${cat}`}
                    className={`px-3.5 py-1.5 rounded-full border ${
                      active
                        ? "bg-[#EA5410] border-[#EA5410] shadow-xs"
                        : "bg-white border-gray-200"
                    }`}
                  >
                    <Text
                      className={`text-[11px] font-bold ${
                        active ? "text-white" : "text-gray-700"
                      }`}
                    >
                      {cat}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {/* Responsive Menu Items Grid (2 columns on wide screens, 1 column on mobile) */}
            {filteredDishes.length > 0 ? (
              <View className={isWide ? "flex-row flex-wrap gap-3" : "gap-3"}>
                {filteredDishes.map((dish) => {
                  const qty = getItemQuantity(dish.id);
                  const isSingle = filteredDishes.length === 1;
                  return (
                    <View
                      key={dish.id}
                      style={isWide && !isSingle ? { width: "48.8%" } : { width: "100%" }}
                      className={`bg-white rounded-2xl border p-3.5 md:p-4 shadow-xs transition-all ${
                        qty > 0 ? "border-[#EA5410]/50 bg-orange-50/15" : "border-gray-200/80"
                      }`}
                    >
                      <View className="flex-row items-start gap-3.5">
                        {/* Appetizing Dish Thumbnail (Tap to view all angles & serving/allergy info) */}
                        <Pressable
                          onPress={() => setViewingGalleryDish(dish)}
                          accessibilityRole="button"
                          accessibilityLabel={`View photos and details for ${dish.name}`}
                          className="relative shrink-0 active:opacity-90"
                        >
                          <Image
                            source={{
                              uri:
                                dish.imageUrl ||
                                "https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=500&auto=format&fit=crop&q=80",
                            }}
                            style={{ width: 88, height: 88, borderRadius: 14 }}
                            className="bg-gray-100 shadow-2xs"
                            resizeMode="cover"
                          />
                          {dish.category ? (
                            <View className="absolute top-1.5 left-1.5 bg-black/65 backdrop-blur-md px-1.5 py-0.5 rounded-md">
                              <Text className="text-[9px] font-black text-white uppercase tracking-wider">
                                {dish.category}
                              </Text>
                            </View>
                          ) : null}
                          {Array.isArray(dish.imageUrls) && dish.imageUrls.length > 1 ? (
                            <View className="absolute bottom-1.5 right-1.5 bg-black/70 px-1.5 py-0.5 rounded-md flex-row items-center gap-0.5">
                              <Ionicons name="images-outline" size={9} color="white" />
                              <Text className="text-[9px] font-bold text-white">
                                +{dish.imageUrls.length - 1}
                              </Text>
                            </View>
                          ) : null}
                        </Pressable>

                        {/* Dish Details & Dedicated Actions */}
                        <View className="flex-1 justify-between min-h-[88px]">
                          <View>
                            <Text
                              className="text-sm md:text-base font-black text-gray-900 tracking-tight leading-snug"
                              numberOfLines={1}
                            >
                              {dish.name}
                            </Text>
                            {/* Per-Dish Rating (Tap to view diner reviews & rate this dish) */}
                            {dish.menuItemId ? (
                              <Pressable
                                onPress={() => setRatingDish(dish)}
                                accessibilityRole="button"
                                accessibilityLabel={`View or submit rating for ${dish.name}`}
                                className="self-start mt-1 flex-row items-center gap-1 active:opacity-70"
                              >
                                <Ionicons
                                  name={(dish.reviewCount ?? 0) > 0 && dish.rating ? "star" : "star-outline"}
                                  size={12}
                                  color={(dish.reviewCount ?? 0) > 0 && dish.rating ? "#F59E0B" : "#9CA3AF"}
                                />
                                <Text
                                  className={`text-[11px] font-semibold tabular-nums ${
                                    (dish.reviewCount ?? 0) > 0 && dish.rating
                                      ? "text-gray-800"
                                      : "text-gray-500"
                                  }`}
                                >
                                  {(dish.reviewCount ?? 0) > 0 && dish.rating
                                    ? `${dish.rating} (${dish.reviewCount})${
                                        purchasedMenuItemIds.has(dish.menuItemId) ? " · Rate" : ""
                                      }`
                                    : purchasedMenuItemIds.has(dish.menuItemId)
                                      ? "0.0 (0) · Rate dish"
                                      : "0.0 (0)"}
                                </Text>
                              </Pressable>
                            ) : null}
                            {dish.menuItemId && myDishRatings[dish.menuItemId] ? (
                              <View className="self-start bg-orange-100 px-1.5 py-0.5 rounded mt-1">
                                <Text className="text-[10px] font-bold text-[#EA5410]">
                                  Your ★{myDishRatings[dish.menuItemId]} favorite
                                </Text>
                              </View>
                            ) : null}
                            {dish.servingSize || dish.allergyCaution ? (
                              <View className="mt-1 gap-0.5">
                                {dish.servingSize ? (
                                  <Text className="text-[11px] font-semibold text-gray-600" numberOfLines={1}>
                                    Serving: {formatServingSizeLabel(dish.servingSize)}
                                  </Text>
                                ) : null}
                                {dish.allergyCaution ? (
                                  <Text className="text-[11px] font-medium text-amber-800" numberOfLines={2}>
                                    Caution: {dish.allergyCaution}
                                  </Text>
                                ) : null}
                              </View>
                            ) : (
                              <Text
                                className="text-xs text-gray-500 font-medium mt-1 leading-relaxed"
                                numberOfLines={2}
                              >
                                {dish.description ||
                                  `${dish.category || "Specialty"} freshly prepared with authentic ingredients.`}
                              </Text>
                            )}
                          </View>

                          {/* Dedicated Bottom Row: Price on Left, Stepper/Add on Right */}
                          <View className="flex-row items-center justify-between mt-2.5 pt-2 border-t border-gray-100">
                            <View className="flex-row items-baseline gap-1">
                              <Text className="text-base font-black text-[#EA5410]">
                                ₱{dish.price.toFixed(2)}
                              </Text>
                              <Text className="text-[10px] font-medium text-gray-400">
                                / serving
                              </Text>
                            </View>

                            {/* Stepper / Add Controls */}
                            <View className="shrink-0">
                              {qty > 0 ? (
                                <View className="flex-row items-center bg-orange-50 border border-orange-200 rounded-xl p-0.5 shadow-2xs">
                                  <Pressable
                                    onPress={() => updateQuantity(dish.id, qty - 1)}
                                    accessibilityRole="button"
                                    accessibilityLabel={`Remove one ${dish.name}`}
                                    className="w-7 h-7 items-center justify-center rounded-lg bg-white shadow-2xs active:bg-orange-100"
                                  >
                                    <Ionicons name={qty === 1 ? "trash-outline" : "remove"} size={13} color="#EA5410" />
                                  </Pressable>
                                  <Text className="px-2.5 text-xs font-black text-[#EA5410]">{qty}</Text>
                                  <Pressable
                                    onPress={() => {
                                      if (!ensureStoreOpenForBasket()) return;
                                      addItem(dish, 1);
                                    }}
                                    accessibilityRole="button"
                                    accessibilityLabel={`Add another ${dish.name}`}
                                    className="w-7 h-7 items-center justify-center rounded-lg bg-[#EA5410] active:opacity-90"
                                  >
                                    <Ionicons name="add" size={13} color="white" />
                                  </Pressable>
                                </View>
                              ) : (
                                <Pressable
                                  onPress={() => handleQuickAddDish(dish)}
                                  accessibilityRole="button"
                                  accessibilityLabel={`Add ${dish.name} to basket`}
                                  className="px-3.5 py-1.5 bg-[#EA5410] rounded-xl flex-row items-center gap-1 shadow-xs active:opacity-90"
                                >
                                  <Ionicons name="add" size={14} color="white" />
                                  <Text className="text-xs font-black text-white">Add</Text>
                                </Pressable>
                              )}
                            </View>
                          </View>
                        </View>
                      </View>
                    </View>
                  );
                })}
              </View>
            ) : (
              <View className="bg-white rounded-2xl border border-gray-200 p-6 items-center">
                <Ionicons name="restaurant-outline" size={28} color="#9CA3AF" />
                <Text className="text-xs font-bold text-gray-700 mt-2">
                  No items listed under {selectedCategory}
                </Text>
                <Pressable
                  onPress={() => setSelectedCategory("All")}
                  className="mt-2.5 px-3 py-1 bg-gray-100 rounded-lg"
                >
                  <Text className="text-[11px] font-bold text-gray-700">View All Items</Text>
                </Pressable>
              </View>
            )}
          </View>

          {/* 6. CUSTOMER REVIEWS & RATINGS */}
          <View className="mx-3.5 mb-4 p-3.5 bg-white rounded-2xl border border-gray-100 shadow-2xs">
            <View className="flex-row items-center justify-between mb-2">
              <Text className="text-[11px] font-black text-gray-900 uppercase tracking-wider">
                Customer Ratings & Feedback
              </Text>
              {(detailedRatings?.totalReviews ?? 0) > 0 ? (
                <View className="bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md flex-row items-center gap-1">
                  <Ionicons name="star" size={11} color="#D97706" />
                  <Text className="text-[11px] font-black text-amber-900">
                    {detailedRatings?.averageRating || store.rating}
                  </Text>
                </View>
              ) : (
                <Text className="text-[11px] font-semibold text-gray-400">
                  No ratings yet
                </Text>
              )}
            </View>

            {detailedRatings && detailedRatings.totalReviews > 0 ? (
              <Text className="text-xs text-gray-600 font-medium mb-3">
                {detailedRatings.positivePercentage}% positive sentiment across {detailedRatings.totalReviews} verified foodie orders.
              </Text>
            ) : (
              <Text className="text-xs text-gray-500 font-medium mb-3">
                No ratings yet. Sentiment will appear once customers rate this store.
              </Text>
            )}

            {reviews.length > 0 ? (
              <View className="gap-2 pt-2 border-t border-gray-100">
                {reviews.slice(0, 3).map((rev) => (
                  <View key={rev.id} className="p-2.5 bg-gray-50/80 rounded-xl border border-gray-100">
                    <View className="flex-row items-center justify-between mb-1">
                      <Text className="text-xs font-bold text-gray-900">{rev.customerName}</Text>
                      <View className="flex-row items-center gap-0.5">
                        <Ionicons name="star" size={10} color="#D97706" />
                        <Text className="text-[10px] font-bold text-amber-900">{rev.foodRating}</Text>
                      </View>
                    </View>
                    {rev.reviewText ? (
                      <Text className="text-[11px] text-gray-600 italic leading-snug">
                        "{rev.reviewText}"
                      </Text>
                    ) : (
                      <Text className="text-[10px] text-gray-400">Rated {rev.foodRating} stars for food quality.</Text>
                    )}
                  </View>
                ))}
              </View>
            ) : (
              <Text className="text-[11px] text-gray-400 italic">
                No customer text reviews yet. Be the first to order and review {store.name}!
              </Text>
            )}
          </View>
        </View>
      </ScrollView>

      {/* 7. DISH CUSTOMIZATION MODAL (When dish has modifiers) */}
      <Modal
        visible={Boolean(customizingDish)}
        transparent
        animationType="fade"
        onRequestClose={() => setCustomizingDish(null)}
      >
        <View className="flex-1 bg-black/50 justify-center items-center p-4">
          <View className="bg-white rounded-2xl p-4 w-full max-w-sm shadow-xl">
            <View className="flex-row items-center justify-between mb-2">
              <Text className="text-sm font-black text-gray-900">
                Customize {customizingDish?.name}
              </Text>
              <Pressable
                onPress={() => setCustomizingDish(null)}
                className="w-6 h-6 items-center justify-center rounded-full bg-gray-100"
              >
                <Ionicons name="close" size={14} color="#4B5563" />
              </Pressable>
            </View>

            <Text className="text-xs text-gray-500 mb-3">
              Tailor your spice level and delicious add-ons before ordering.
            </Text>

            {/* Spice Options */}
            <Text className="text-[11px] font-black text-gray-700 uppercase tracking-wider mb-1.5">
              Spice Level
            </Text>
            <View className="flex-row gap-1.5 mb-3">
              {["Mild", "Regular", "Extra Spicy (+₱10)"].map((spice) => {
                const isSelected = selectedSpice === spice;
                return (
                  <Pressable
                    key={spice}
                    onPress={() => setSelectedSpice(spice)}
                    className={`flex-1 py-1.5 rounded-xl border items-center ${
                      isSelected ? "bg-orange-50 border-[#EA5410]" : "bg-gray-50 border-gray-200"
                    }`}
                  >
                    <Text
                      className={`text-[10px] font-bold ${
                        isSelected ? "text-[#EA5410]" : "text-gray-700"
                      }`}
                    >
                      {spice}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {/* Add-on Options */}
            <Text className="text-[11px] font-black text-gray-700 uppercase tracking-wider mb-1.5">
              Add-ons & Sides
            </Text>
            <View className="gap-1.5 mb-4">
              {["None", "Extra Rice (+₱15)", "Sunny Side Egg (+₱20)"].map((addon) => {
                const isSelected = selectedAddon === addon;
                return (
                  <Pressable
                    key={addon}
                    onPress={() => setSelectedAddon(addon)}
                    className={`py-2 px-3 rounded-xl border flex-row items-center justify-between ${
                      isSelected ? "bg-orange-50 border-[#EA5410]" : "bg-gray-50 border-gray-200"
                    }`}
                  >
                    <Text
                      className={`text-xs font-semibold ${
                        isSelected ? "text-[#EA5410]" : "text-gray-700"
                      }`}
                    >
                      {addon}
                    </Text>
                    {isSelected && <Ionicons name="checkmark-circle" size={14} color="#EA5410" />}
                  </Pressable>
                );
              })}
            </View>

            <View className="flex-row gap-2">
              <Pressable
                onPress={() => handleConfirmCustomize(false)}
                className="flex-1 py-2.5 bg-gray-100 border border-gray-200 rounded-xl items-center"
              >
                <Text className="text-xs font-bold text-gray-800">Add to Basket</Text>
              </Pressable>
              <Pressable
                onPress={() => handleConfirmCustomize(true)}
                className="flex-1 py-2.5 bg-[#EA5410] rounded-xl items-center shadow-xs"
              >
                <Text className="text-xs font-black text-white">Order Now</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* 8. STICKY FLOATING CART BAR */}
      <FloatingCartBar
        onPress={() => setShowCheckoutSheet(true)}
        bottomOffset={Math.max(bottomInset, 12) + 12}
      />

      {/* 9. TABLE RESERVATION SHEET */}
      <ReservationSheet
        visible={showReservationSheet}
        onClose={() => setShowReservationSheet(false)}
        initialRestaurant={store.name}
        restaurants={store ? { [store.name]: store as RestaurantProfile } : MATI_RESTAURANTS_DATA}
        onConfirmReservation={handleConfirmReservation}
      />

      {/* 10. DISH CHECKOUT SHEET */}
      <CheckoutSheet
        visible={showCheckoutSheet}
        onClose={() => setShowCheckoutSheet(false)}
        dish={checkoutDish}
        barangays={MATI_BARANGAYS}
        defaultFulfillment={
          params.defaultFulfillment === "dine_in" || isCheckedInAtStore ? "dine_in" : undefined
        }
        onConfirmOrder={handlePlaceOrder}
      />

      {/* 11. DISH RATING & FEEDBACK MODAL */}
      <DishRatingModal
        visible={Boolean(ratingDish)}
        dish={ratingDish}
        storeId={store.id || ""}
        isLoggedIn={isLoggedIn}
        canRate={Boolean(ratingDish?.menuItemId && purchasedMenuItemIds.has(ratingDish.menuItemId))}
        currentUserId={user?.id}
        onClose={() => setRatingDish(null)}
        onRequireLogin={() => {
          setGuestGateAction("rate this dish");
          setShowGuestGate(true);
        }}
        onRatingUpdated={(menuItemId, summary) => {
          setMenuItems((prev) =>
            prev.map((item) =>
              item.menuItemId === menuItemId
                ? {
                    ...item,
                    rating: summary.totalReviews > 0 ? summary.averageRating.toFixed(1) : "",
                    reviewCount: summary.totalReviews,
                  }
                : item
            )
          );
          setRatingDish((prev) =>
            prev && prev.menuItemId === menuItemId
              ? {
                  ...prev,
                  rating: summary.totalReviews > 0 ? summary.averageRating.toFixed(1) : "",
                  reviewCount: summary.totalReviews,
                }
              : prev
          );
        }}
      />

      {/* 11b. DISH MULTI-ANGLE GALLERY & DETAILS MODAL (shared sheet) */}
      <DishDetailsSheet
        dish={viewingGalleryDish}
        visible={Boolean(viewingGalleryDish)}
        onClose={() => setViewingGalleryDish(null)}
        reviews={dishReviews}
        loadingReviews={loadingDishReviews}
        onAddToBasket={() => {
          if (!viewingGalleryDish) return;
          const target = viewingGalleryDish;
          setViewingGalleryDish(null);
          handleQuickAddDish(target);
        }}
      />

      {/* 12. GUEST GATE MODAL */}
      <GuestGateModal
        visible={showGuestGate}
        onClose={() => setShowGuestGate(false)}
        actionDescription={guestGateAction}
        onQuickSignIn={() => {
          setShowGuestGate(false);
          router.push("/login");
        }}
        onNavigateToAuth={() => {
          setShowGuestGate(false);
          router.push("/(mobile)/auth/customer-register");
        }}
      />

      {/* 13. STORE GALLERY LIGHTBOX MODAL */}
      {(() => {
        const rawGallery =
          store && "gallery_urls" in store && Array.isArray((store as LiveStoreProfile).gallery_urls)
            ? ((store as LiveStoreProfile).gallery_urls || []).filter(Boolean)
            : [];
        const isExpired =
          Boolean(store) &&
          "subscription_status" in store! &&
          (store as LiveStoreProfile).subscription_status === "expired";
        const tier = isExpired
          ? "basic"
          : normalizeSubscriptionTier(
              store && "subscription_tier" in store
                ? (store as LiveStoreProfile).subscription_tier
                : "basic"
            );
        const limit = getSubscriptionTierDefinition(tier).maxGalleryPhotos ?? 3;
        const visibleGallery = rawGallery.slice(0, limit);
        const isOpen =
          viewingStorePhotoIndex !== null &&
          viewingStorePhotoIndex >= 0 &&
          viewingStorePhotoIndex < visibleGallery.length;

        const goToPhoto = (nextIndex: number) => {
          const clamped = Math.max(0, Math.min(visibleGallery.length - 1, nextIndex));
          setViewingStorePhotoIndex(clamped);
          galleryFlatListRef.current?.scrollToIndex({ index: clamped, animated: true });
        };

        return (
          <Modal
            visible={isOpen}
            transparent
            animationType="fade"
            onRequestClose={() => setViewingStorePhotoIndex(null)}
            statusBarTranslucent
          >
            <View className="flex-1 bg-black/95 justify-center">
              {/* Click backdrop to close */}
              <Pressable
                onPress={() => setViewingStorePhotoIndex(null)}
                className="absolute inset-0"
              />

              {/* Top bar: counter & close */}
              <View className="absolute top-10 left-5 right-5 flex-row items-center justify-between z-20 pointer-events-box-none">
                <View className="px-3 py-1.5 rounded-full bg-white/15">
                  <Text className="text-xs font-bold text-white tabular-nums">
                    {(viewingStorePhotoIndex ?? 0) + 1} / {visibleGallery.length}
                  </Text>
                </View>
                <Pressable
                  onPress={() => setViewingStorePhotoIndex(null)}
                  accessibilityRole="button"
                  accessibilityLabel="Close gallery viewer"
                  className="w-10 h-10 rounded-full bg-white/15 items-center justify-center active:bg-white/25"
                >
                  <Ionicons name="close" size={22} color="white" />
                </Pressable>
              </View>

              {isOpen && viewingStorePhotoIndex !== null ? (
                <FlatList
                  ref={galleryFlatListRef}
                  data={visibleGallery}
                  keyExtractor={(item, index) => `${item}-${index}`}
                  horizontal
                  pagingEnabled
                  showsHorizontalScrollIndicator={false}
                  initialScrollIndex={viewingStorePhotoIndex}
                  getItemLayout={(_, index) => ({
                    length: width,
                    offset: width * index,
                    index,
                  })}
                  onMomentumScrollEnd={(e) => {
                    const nextIdx = Math.round(e.nativeEvent.contentOffset.x / Math.max(1, width));
                    if (nextIdx >= 0 && nextIdx < visibleGallery.length) {
                      setViewingStorePhotoIndex(nextIdx);
                    }
                  }}
                  renderItem={({ item }) => (
                    <Pressable
                      onPress={() => setViewingStorePhotoIndex(null)}
                      style={{
                        width,
                        height: "100%",
                        justifyContent: "center",
                        alignItems: "center",
                        paddingHorizontal: 16,
                      }}
                    >
                      <Pressable
                        onPress={(e) => e.stopPropagation?.()}
                        style={{ width: "100%", maxWidth: 720, height: 420 }}
                      >
                        <Image
                          source={{ uri: item }}
                          style={{ width: "100%", height: "100%" }}
                          resizeMode="contain"
                        />
                      </Pressable>
                    </Pressable>
                  )}
                />
              ) : null}

              {/* Left / Right chevron controls for desktop & quick tap */}
              {isOpen && viewingStorePhotoIndex !== null && visibleGallery.length > 1 ? (
                <>
                  {viewingStorePhotoIndex > 0 ? (
                    <Pressable
                      onPress={() => goToPhoto(viewingStorePhotoIndex - 1)}
                      accessibilityRole="button"
                      accessibilityLabel="Previous photo"
                      className="absolute left-4 top-1/2 -mt-5 w-10 h-10 rounded-full bg-white/15 items-center justify-center z-20 active:bg-white/25"
                    >
                      <Ionicons name="chevron-back" size={22} color="white" />
                    </Pressable>
                  ) : null}
                  {viewingStorePhotoIndex < visibleGallery.length - 1 ? (
                    <Pressable
                      onPress={() => goToPhoto(viewingStorePhotoIndex + 1)}
                      accessibilityRole="button"
                      accessibilityLabel="Next photo"
                      className="absolute right-4 top-1/2 -mt-5 w-10 h-10 rounded-full bg-white/15 items-center justify-center z-20 active:bg-white/25"
                    >
                      <Ionicons name="chevron-forward" size={22} color="white" />
                    </Pressable>
                  ) : null}
                </>
              ) : null}
            </View>
          </Modal>
        );
      })()}
    </SafeAreaView>
  );
}
