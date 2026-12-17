import { getSupabaseClient } from "../lib/supabase/client";
import type { AuthPortalScope } from "../types/auth";
import type { OrderStatus } from "../types/order";
import { createNotification } from "./notifications";
import { getDeviceNotificationsRuntime } from "./device-notifications-runtime";

const getPlatform = () => ({ OS: getDeviceNotificationsRuntime().platformOS });
const getNotifications = () => getDeviceNotificationsRuntime().notifications;
const getDevice = () => getDeviceNotificationsRuntime().device;
const getEasProjectId = () => getDeviceNotificationsRuntime().easProjectId;

// Configure presentation behavior in native app runtime
const rnPlatform = getPlatform();
const Notifications = getNotifications();

if (rnPlatform && rnPlatform.OS !== "web" && Notifications?.setNotificationHandler) {
  try {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowAlert: true,
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: true,
        priority: Notifications.AndroidNotificationPriority?.MAX,
      }),
    });
  } catch {
    // Graceful fallback
  }
}

/**
 * Initializes Android notification channels and device handler.
 */
export async function initializeNotificationChannels(): Promise<void> {
  const platform = getPlatform();
  const notifs = getNotifications();

  if (platform?.OS === "android" && notifs?.setNotificationChannelAsync) {
    try {
      await notifs.setNotificationChannelAsync("orders-channel", {
        name: "Mati Order Lifecycle Updates",
        importance: notifs.AndroidImportance?.MAX || 5,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: "#EA5410",
        enableVibrate: true,
        enableLights: true,
        showBadge: true,
      });
    } catch (err) {
      console.warn("[device-notifications] Failed to set Android notification channel:", err);
    }
  }
}

/**
 * Validates Expo Push Token format.
 */
export function isValidExpoPushToken(token?: string | null): boolean {
  if (!token || typeof token !== "string") return false;
  return (
    token.startsWith("ExponentPushToken[") &&
    token.endsWith("]") &&
    token.length > 25
  );
}

/**
 * Requests device permission and registers for Expo Push Notifications.
 * Saves the token to Supabase profiles table for the authenticated user.
 */
export async function registerForPushNotificationsAsync(
  userId?: string
): Promise<string | null> {
  const platform = getPlatform();
  const notifs = getNotifications();
  const device = getDevice();

  if (platform?.OS === "web" || !notifs) {
    return null;
  }

  try {
    await initializeNotificationChannels();

    if (device && !device.isDevice) {
      console.log("[device-notifications] Running on simulator/emulator; push tokens require physical device.");
    }

    if (!notifs.getPermissionsAsync || !notifs.requestPermissionsAsync) {
      return null;
    }

    const { status: existingStatus } = await notifs.getPermissionsAsync();
    let finalStatus = existingStatus;

    if (existingStatus !== "granted") {
      const { status } = await notifs.requestPermissionsAsync();
      finalStatus = status;
    }

    if (finalStatus !== "granted") {
      console.log("[device-notifications] Notification permission not granted.");
      return null;
    }

    // Generate Expo Push Token
    let token: string | null = null;
    if (notifs.getExpoPushTokenAsync) {
      try {
        const projectId = getEasProjectId();
        const pushTokenData = projectId
          ? await notifs.getExpoPushTokenAsync({ projectId })
          : await notifs.getExpoPushTokenAsync();
        token = pushTokenData?.data || null;
      } catch (tokenErr) {
        console.warn("[device-notifications] Could not retrieve Expo push token:", tokenErr);
      }
    }

    // Save push token to user profile if signed in
    if (token && userId) {
      try {
        const client = getSupabaseClient();
        await client
          .from("profiles")
          .update({ expo_push_token: token })
          .eq("id", userId);
      } catch (saveErr) {
        console.warn("[device-notifications] Failed to persist push token to Supabase:", saveErr);
      }
    }

    return token;
  } catch (error) {
    console.warn("[device-notifications] Error in registerForPushNotificationsAsync:", error);
    return null;
  }
}

/**
 * Dispatches an immediate in-system device notification (lock-screen banner, sound, vibration).
 */
export async function sendSystemNotification(
  title: string,
  body: string,
  data?: Record<string, any>
): Promise<string | null> {
  const platform = getPlatform();
  const notifs = getNotifications();

  if (platform?.OS === "web" || !notifs?.scheduleNotificationAsync) {
    // Web fallback notification if supported
    if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted") {
      try {
        new Notification(title, { body, icon: "/assets/icon.png" });
      } catch {
        // Ignore web browser restrictions
      }
    }
    return null;
  }

  try {
    await initializeNotificationChannels();

    const notificationId = await notifs.scheduleNotificationAsync({
      content: {
        title,
        body,
        data: data || {},
        sound: true,
        channelId: "orders-channel",
        priority: notifs.AndroidNotificationPriority?.MAX || 2,
      },
      trigger: null, // null trigger = fires immediately
    });

    return notificationId;
  } catch (err) {
    console.warn("[device-notifications] Failed to schedule system notification:", err);
    return null;
  }
}

export interface OrderStatusNotificationCopy {
  title: string;
  body: string;
}

/**
 * Returns canonical Mati customer notification copy for each order lifecycle transition.
 */
export function getOrderStatusNotificationCopy(
  status: OrderStatus,
  storeName: string,
  handshakePin?: string,
  orderNumber?: string,
  fulfillmentType: "delivery" | "pickup" | "dine_in" = "delivery"
): OrderStatusNotificationCopy | null {
  const cleanStore = storeName || "Restaurant";
  const numLabel = orderNumber ? ` #${orderNumber}` : "";
  const isDineIn = fulfillmentType === "dine_in";
  const isPickup = fulfillmentType === "pickup";

  switch (status) {
    case "placed":
      return {
        title: isDineIn ? "Dine-In Order Placed! 🍽️" : "Order Placed! 🛵",
        body: `Order${numLabel} sent to ${cleanStore}. Waiting for store confirmation.`,
      };
    case "accepted":
      return {
        title: "Order Confirmed! 👨‍🍳",
        body: `${cleanStore} has accepted your order and started food preparation.`,
      };
    case "preparing":
      return {
        title: "Cooking in Progress! 🔥",
        body: `Your meal is being freshly prepared in ${cleanStore}'s kitchen.`,
      };
    case "ready_for_pickup":
      return {
        title: isDineIn ? "Dine-In Order Ready! 🍽️" : "Order Ready! 📦",
        body: isDineIn
          ? `Your dine-in meal at ${cleanStore} is ready to be served!`
          : isPickup
          ? `Your food is freshly packed and ready for pickup at ${cleanStore}.`
          : `Your food is freshly packed! A Mati rider is on their way to pick it up.`,
      };
    case "out_for_delivery":
      return {
        title: "Out for Delivery! 🚀",
        body: `Your rider is on the way! Prepare exact cash and your Handshake PIN: [${handshakePin || "----"}].`,
      };
    case "delivered":
      return {
        title: isDineIn ? "Dine-In Completed! 🍽️" : isPickup ? "Picked Up! 🛍️" : "Delivered! 🍽️",
        body: isDineIn
          ? `Your dine-in order at ${cleanStore} has been served. Enjoy your meal in Mati City!`
          : isPickup
          ? `Your pickup order from ${cleanStore} is complete. Enjoy your meal in Mati City!`
          : `Your order from ${cleanStore} has arrived. Enjoy your meal in Mati City!`,
      };
    case "cancelled":
      return {
        title: "Order Cancelled ❌",
        body: `Your order${numLabel} from ${cleanStore} was cancelled.`,
      };
    default:
      return null;
  }
}

/**
 * Records the in-app notification in Supabase (bell history) AND dispatches
 * a remote push to the customer's device (the single OS banner path).
 * This must NOT schedule a local notification: sendSystemNotification fires
 * on the actor's device (merchant/rider), which duplicated banners whenever
 * the same device was used for both roles.
 */
export async function notifyCustomerOrderLifecycle(params: {
  status: OrderStatus;
  storeName: string;
  handshakePin?: string;
  orderNumber?: string;
  orderId: string;
  customerId?: string;
  scope?: AuthPortalScope;
  fulfillmentType?: "delivery" | "pickup" | "dine_in";
}): Promise<void> {
  const copy = getOrderStatusNotificationCopy(
    params.status,
    params.storeName,
    params.handshakePin,
    params.orderNumber,
    params.fulfillmentType
  );

  if (!copy) return;

  const callerScope: AuthPortalScope = params.scope ?? "customer";

  // 1. In-App Notification Record (Bell badge & history sheet) using caller's authenticated scope
  if (params.customerId) {
    try {
      await createNotification(
        {
          userId: params.customerId,
          title: copy.title,
          message: copy.body,
          type: "order",
        },
        callerScope
      );
    } catch (notifErr) {
      console.warn("[device-notifications] In-app notification logging note:", notifErr);
    }

    // 2. Remote In-System Push Notification (Delivers to phone even when app is locked/at home)
    dispatchRemotePushToRecipient(
      params.customerId,
      copy.title,
      copy.body,
      {
        orderId: params.orderId,
        screen: "orders",
        status: params.status,
      },
      callerScope
    ).catch((pushErr) => console.warn("[device-notifications] Remote push dispatch notice:", pushErr));
  }
}

/**
 * Sends a real remote push notification payload to Expo's Push API endpoint.
 * Works even when customer/rider is at home and phone is locked or app is closed.
 */
export async function sendExpoPushNotification(
  pushToken: string,
  title: string,
  body: string,
  data: Record<string, any> = {},
  collapseId?: string
): Promise<{ success: boolean; id?: string; error?: string }> {
  if (!isValidExpoPushToken(pushToken)) {
    return { success: false, error: "Invalid Expo push token format" };
  }

  const message = {
    to: pushToken,
    sound: "default",
    title,
    body,
    data,
    channelId: "orders-channel",
    priority: "high",
    // Collapses re-sends of the same event into one tray entry instead of
    // stacking duplicates (Android collapse_key / iOS collapse id).
    ...(collapseId ? { collapseId } : {}),
  };

  try {
    const res = await fetch("https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Accept-encoding": "gzip, deflate",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(message),
    });

    const json = (await res.json()) as any;
    if (json.data && json.data.status === "ok") {
      return { success: true, id: json.data.id };
    }
    return {
      success: false,
      error: json.data?.message || json.errors?.[0]?.message || "Expo push dispatch failed",
    };
  } catch (err: any) {
    return { success: false, error: err?.message || "Network error sending Expo push" };
  }
}

/**
 * Dispatches a remote push notification to a user by looking up their registered Expo Push Token.
 */
export async function dispatchRemotePushToRecipient(
  recipientId: string,
  title: string,
  body: string,
  data: Record<string, any> = {},
  scope: AuthPortalScope = "customer"
): Promise<{ success: boolean; token?: string; error?: string }> {
  const client = getSupabaseClient(scope);
  try {
    const { data: profile } = await client
      .from("profiles")
      .select("expo_push_token")
      .eq("id", recipientId)
      .maybeSingle();

    const pushToken = profile?.expo_push_token;
    if (!pushToken || !isValidExpoPushToken(pushToken)) {
      return { success: false, error: "Recipient has no registered Expo push token" };
    }

    const collapseId =
      typeof data?.orderId === "string" && typeof data?.status === "string"
        ? `${data.orderId}:${data.status}`
        : undefined;
    const pushRes = await sendExpoPushNotification(pushToken, title, body, data, collapseId);

    // Record into remote push outbox queue
    try {
      await client.from("remote_push_queue").insert({
        recipient_id: recipientId,
        title,
        body,
        data,
        status: pushRes.success ? "sent" : "failed",
        error_message: pushRes.error || null,
        sent_at: pushRes.success ? new Date().toISOString() : null,
      });
    } catch {
      // Non-blocking queue log
    }

    return { success: pushRes.success, token: pushToken, error: pushRes.error };
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to dispatch remote push" };
  }
}

/**
 * Sets up a listener that handles the customer tapping a system notification
 * from their lock screen or phone notification drawer.
 */
export function setupNotificationResponseListener(
  onSelectOrder: (orderId: string) => void
): () => void {
  const notifs = getNotifications();
  if (!notifs?.addNotificationResponseReceivedListener) {
    return () => {};
  }

  try {
    const subscription = notifs.addNotificationResponseReceivedListener((response: any) => {
      const data = response?.notification?.request?.content?.data;
      if (data && data.orderId) {
        onSelectOrder(data.orderId as string);
      }
    });

    return () => {
      subscription?.remove?.();
    };
  } catch {
    return () => {};
  }
}
