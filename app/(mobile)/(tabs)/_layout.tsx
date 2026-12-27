import React, { useCallback, useEffect, useRef, useState } from "react";
import { Tabs, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useAuth } from "../../../context/AuthContext";
import { useCart } from "../../../context/CartContext";
import { usePrompt } from "../../../context/PromptContext";
import { useSession } from "../../../context/SessionContext";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppState, View, Platform, useWindowDimensions } from "react-native";
import * as Location from "expo-location";
import { ENFORCE_STRICT_PLATFORM_GUARDS, isDesktopDevice } from "../../../lib/platform-policy";
import {
  initializeNotificationChannels,
  registerForPushNotificationsAsync,
  setupNotificationResponseListener,
} from "../../../services/device-notifications";
import {
  DINE_IN_EXIT_RADIUS_METERS,
  completeDineInVisit,
  fetchActiveDineInVisits,
  isWithinStoreRadiusMeters,
} from "../../../services/visits";
import { createOrder, fetchCustomerOrders, subscribeToOrders, type LiveOrder } from "../../../services/orders";
import { fetchLiveStores } from "../../../services/catalog";
import { MATI_BARANGAYS } from "../../../mock/barangays";
import { isOrderActiveStatus } from "../../../lib/orders-lifecycle";

const isUuid = (val?: string | null): val is string =>
  typeof val === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
import { fetchOrderReview } from "../../../services/reviews";
import { PostDeliveryRatingModal } from "../../../components/orders/PostDeliveryRatingModal";
import { CheckoutSheet, type CheckoutConfirmedPayload } from "../../../components/checkout/CheckoutSheet";

export default function MobileTabsLayout() {
  const { width } = useWindowDimensions();
  const router = useRouter();
  const { isLoggedIn, user } = useAuth();
  const { isCartOpen, setIsCartOpen } = useCart();
  const { showError, showSuccess } = usePrompt();
  const { identity } = useSession();
  const insets = useSafeAreaInsets();
  const [dineInPromptOrder, setDineInPromptOrder] = useState<LiveOrder | null>(null);
  const [hasActiveDelivery, setHasActiveDelivery] = useState(false);
  const checkingGeofenceRef = useRef(false);

  const personalizationEnabled = identity?.profile?.personalization_consent !== false;

  const evaluateDineInExitGeofence = useCallback(
    async (coords?: { latitude: number; longitude: number } | null) => {
      if (!isLoggedIn || !user?.id || !personalizationEnabled || checkingGeofenceRef.current) {
        return;
      }
      checkingGeofenceRef.current = true;
      try {
        const activeVisits = await fetchActiveDineInVisits();
        if (activeVisits.length === 0) return;

        let liveCoords = coords || null;
        if (!liveCoords) {
          if (Platform.OS === "web" && typeof navigator !== "undefined" && navigator.geolocation) {
            liveCoords = await new Promise<{ latitude: number; longitude: number } | null>(
              (resolve) => {
                navigator.geolocation.getCurrentPosition(
                  (pos) =>
                    resolve({
                      latitude: pos.coords.latitude,
                      longitude: pos.coords.longitude,
                    }),
                  () => resolve(null),
                  { enableHighAccuracy: false, timeout: 4000, maximumAge: 30000 }
                );
              }
            );
          } else {
            const perm = await Location.getForegroundPermissionsAsync();
            if (perm.status === "granted") {
              const pos = await Location.getCurrentPositionAsync({
                accuracy: Location.Accuracy.Balanced,
              });
              liveCoords = {
                latitude: pos.coords.latitude,
                longitude: pos.coords.longitude,
              };
            }
          }
        }
        if (!liveCoords) return;

        for (const visit of activeVisits) {
          if (!visit.storeCoords) continue;
          const { within } = isWithinStoreRadiusMeters(
            liveCoords,
            visit.storeCoords,
            DINE_IN_EXIT_RADIUS_METERS
          );
          if (within) continue;

          // User has left the store's 100m+ geofence
          const orders = await fetchCustomerOrders();
          const candidateOrder = orders.find(
            (o) =>
              o.storeId === visit.storeId &&
              o.fulfillmentType === "dine_in" &&
              o.status === "delivered"
          );

          await completeDineInVisit(visit.id);

          if (candidateOrder) {
            const existingReview = await fetchOrderReview(candidateOrder.id).catch(() => null);
            if (!existingReview) {
              setDineInPromptOrder(candidateOrder);
              break;
            }
          }
        }
      } catch {
        // Silent non-blocking geofence check
      } finally {
        checkingGeofenceRef.current = false;
      }
    },
    [isLoggedIn, user?.id, personalizationEnabled]
  );

  const refreshActiveDelivery = useCallback(async () => {
    if (!isLoggedIn) {
      setHasActiveDelivery(false);
      return;
    }
    try {
      const orders = await fetchCustomerOrders();
      setHasActiveDelivery(
        orders.some(
          (order) =>
            order.fulfillmentType === "delivery" && isOrderActiveStatus(order.status)
        )
      );
    } catch {
      setHasActiveDelivery(false);
    }
  }, [isLoggedIn]);

  useEffect(() => {
    if (!isLoggedIn || !user?.id || !personalizationEnabled) return;

    void evaluateDineInExitGeofence();

    const appStateSub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        void evaluateDineInExitGeofence();
      }
    });

    let locationSub: Location.LocationSubscription | null = null;
    if (Platform.OS !== "web") {
      Location.getForegroundPermissionsAsync()
        .then((perm) => {
          if (perm.status !== "granted") return null;
          return Location.watchPositionAsync(
            {
              accuracy: Location.Accuracy.Balanced,
              distanceInterval: 35,
              timeInterval: 20000,
            },
            (pos) => {
              void evaluateDineInExitGeofence({
                latitude: pos.coords.latitude,
                longitude: pos.coords.longitude,
              });
            }
          );
        })
        .then((sub) => {
          locationSub = sub;
        })
        .catch(() => {});
    }

    return () => {
      appStateSub.remove();
      locationSub?.remove();
    };
  }, [isLoggedIn, user?.id, personalizationEnabled, evaluateDineInExitGeofence]);

  useEffect(() => {
    void refreshActiveDelivery();
  }, [refreshActiveDelivery, user?.id]);

  useEffect(() => {
    if (!isLoggedIn) return;
    return subscribeToOrders(
      user?.id ? { customerId: user.id } : null,
      () => {
        void refreshActiveDelivery();
      },
      "customer"
    );
  }, [isLoggedIn, user?.id, refreshActiveDelivery]);

  useEffect(() => {
    initializeNotificationChannels();
    if (isLoggedIn && user?.id) {
      registerForPushNotificationsAsync(user.id);
    }
    const unsub = setupNotificationResponseListener(() => {
      router.push("/(mobile)/(tabs)/orders");
    });
    return () => unsub();
  }, [isLoggedIn, user?.id]);

  useEffect(() => {
    if (ENFORCE_STRICT_PLATFORM_GUARDS && isDesktopDevice(width)) {
      router.replace("/");
    }
  }, [width, router]);

  // Ensure ample bottom clearance so mobile web, iOS home indicator, and Android 3-button nav never clip labels
  const bottomInset = insets.bottom > 0 ? insets.bottom : Platform.OS === "android" ? 14 : 10;
  const tabHeight = 68 + bottomInset;
  const wideHorizontalPadding =
    Platform.OS === "web" && width >= 900 ? Math.max(0, Math.round((width - 720) / 2)) : 0;

  return (
    <>
    <Tabs
      initialRouteName="discover"
      backBehavior="history"
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: "#EA5410", // prototype --brand
        tabBarInactiveTintColor: "#98A2B3", // prototype --ink-3
        tabBarStyle: {
          backgroundColor: "#ffffff",
          borderTopWidth: 1,
          borderTopColor: "#E7EAEF",
          height: tabHeight,
          paddingBottom: bottomInset,
          paddingTop: 6,
          paddingHorizontal: wideHorizontalPadding,
          elevation: 8,
          shadowColor: "#101828",
          shadowOffset: { width: 0, height: -2 },
          shadowOpacity: 0.06,
          shadowRadius: 4,
        },
        tabBarItemStyle: {
          paddingVertical: 2,
          justifyContent: "center",
          alignItems: "center",
        },
        tabBarIconStyle: {
          marginBottom: 0,
        },
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: "700",
          lineHeight: 14,
          marginTop: 2,
          marginBottom: 0,
        },
      }}
    >
      <Tabs.Screen
        name="discover"
        options={{
          title: "Home",
          tabBarIcon: ({ focused }) => (
            <View
              style={{
                alignItems: "center",
                justifyContent: "center",
                width: 44,
                height: 28,
                borderRadius: 14,
                backgroundColor: focused ? "#FEF1E8" : "transparent",
              }}
            >
              <Ionicons
                name={focused ? "home" : "home-outline"}
                size={20}
                color={focused ? "#EA5410" : "#98A2B3"}
              />
            </View>
          ),
        }}
      />

      <Tabs.Screen
        name="community"
        options={{
          title: "Feed",
          tabBarIcon: ({ focused }) => (
            <View
              style={{
                alignItems: "center",
                justifyContent: "center",
                width: 44,
                height: 28,
                borderRadius: 14,
                backgroundColor: focused ? "#FEF1E8" : "transparent",
              }}
            >
              <Ionicons
                name={focused ? "chatbubbles" : "chatbubbles-outline"}
                size={20}
                color={focused ? "#EA5410" : "#98A2B3"}
              />
            </View>
          ),
        }}
      />

      <Tabs.Screen
        name="map"
        options={{
          title: "Explore",
          tabBarIcon: ({ focused }) => (
            <View
              style={{
                alignItems: "center",
                justifyContent: "center",
                width: 44,
                height: 28,
                borderRadius: 14,
                backgroundColor: focused ? "#FEF1E8" : "transparent",
              }}
            >
              <Ionicons
                name={focused ? "map" : "map-outline"}
                size={20}
                color={focused ? "#EA5410" : "#98A2B3"}
              />
            </View>
          ),
        }}
      />

      <Tabs.Screen
        name="orders"
        options={{
          href: isLoggedIn ? undefined : null,
          title: "Orders",
          tabBarIcon: ({ focused }) => (
            <View
              style={{
                alignItems: "center",
                justifyContent: "center",
                width: 44,
                height: 28,
                borderRadius: 14,
                backgroundColor: focused ? "#FEF1E8" : "transparent",
                position: "relative",
              }}
            >
              <Ionicons
                name={focused ? "receipt" : "receipt-outline"}
                size={20}
                color={focused ? "#EA5410" : "#98A2B3"}
              />
              {hasActiveDelivery && (
                <View
                  style={{
                    position: "absolute",
                    top: 1,
                    right: 3,
                    width: 8,
                    height: 8,
                    borderRadius: 4,
                    backgroundColor: "#EA5410",
                  }}
                />
              )}
            </View>
          ),
        }}
      />

      <Tabs.Screen
        name="profile"
        options={{
          title: "Profile",
          tabBarIcon: ({ focused }) => (
            <View
              style={{
                alignItems: "center",
                justifyContent: "center",
                width: 44,
                height: 28,
                borderRadius: 14,
                backgroundColor: focused ? "#FEF1E8" : "transparent",
              }}
            >
              <Ionicons
                name={focused ? "person" : "person-outline"}
                size={20}
                color={focused ? "#EA5410" : "#98A2B3"}
              />
            </View>
          ),
        }}
      />
    </Tabs>

    {dineInPromptOrder ? (
      <PostDeliveryRatingModal
        visible={Boolean(dineInPromptOrder)}
        onClose={() => setDineInPromptOrder(null)}
        orderId={dineInPromptOrder.id}
        orderNumber={dineInPromptOrder.orderNumber}
        storeId={dineInPromptOrder.storeId}
        storeName={dineInPromptOrder.storeName}
        orderItems={dineInPromptOrder.items}
        onReviewSubmitted={() => {
          setDineInPromptOrder(null);
        }}
      />
    ) : null}

    <CheckoutSheet
      visible={isCartOpen}
      onClose={() => setIsCartOpen(false)}
      dish={null}
      barangays={MATI_BARANGAYS}
      onConfirmOrder={async (orderPayload: CheckoutConfirmedPayload) => {
        let targetStoreId =
          (orderPayload.storeId && isUuid(orderPayload.storeId) ? orderPayload.storeId : null) ||
          (orderPayload.dish?.storeId && isUuid(orderPayload.dish.storeId)
            ? orderPayload.dish.storeId
            : null);
        const targetStoreName = orderPayload.storeName || orderPayload.dish?.store || "";
        if (!targetStoreId && targetStoreName) {
          const liveStores = await fetchLiveStores().catch(() => []);
          const normalized = targetStoreName.toLowerCase().trim();
          const match = liveStores.find(
            (r) =>
              (r.name && r.name.toLowerCase().trim() === normalized) ||
              (r.name && r.name.toLowerCase().includes(normalized))
          );
          targetStoreId = match?.id && isUuid(match.id) ? match.id : null;
        }
        if (!targetStoreId) {
          showError("Order Error", "Could not identify the store for this order.");
          return false;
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

          setIsCartOpen(false);
          router.push({
            pathname: "/(mobile)/(tabs)/orders",
            params: {
              tab: "deliveries",
              trackOrderId: createdOrder.id,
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
      }}
    />
    </>
  );
}
