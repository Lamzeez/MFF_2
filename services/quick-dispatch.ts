import { getSupabaseClient } from "../lib/supabase/client";
import type { AuthPortalScope } from "../types/auth";
import { createNotification } from "./notifications";

export const COURIER_QUICK_MESSAGES = [
  "Padulong na ko sa inyong drop-off location",
  "Naa na ko sa gawas / gate",
  "Palihug i-andam ang 4-digit PIN ug COD cash",
  "Naa koy sukli sa ₱500 / ₱1,000",
  "Kadiyot lang, medyo trapik / naay gamayng aberya",
] as const;

export const BISAYA_RIDER_DISPATCH_CHIPS = [
  "Padulong na sa kan-anan",
  "Naghulat pa gi-pack ang pagkaon",
  "Nakuha na ang order, padulong na diha",
  "Naa nako sa gawas sa inyong balay/gate",
  "Palihug andam sa saktong bayad",
  "Palihug i-andam ang 4-digit PIN",
] as const;

export const CUSTOMER_QUICK_MESSAGES = [
  "Naa na ko sa gawas / gate naghulat",
  "Naa kay sukli sa ₱1,000 / ₱500?",
  "Palihug tawag o busina pag-abot",
  "Palihug ibilin lang sa guard house / reception",
  "Tapad ra sa tindahan / landmark ang balay",
] as const;

export const BISAYA_CUSTOMER_RESPONSES = [
  ...CUSTOMER_QUICK_MESSAGES,
  "Salamat! Naka-receive na ko sa message.",
  "Padulong na ko diha, dali lang.",
  "Nakuha na ang order, salamat!",
  "Palihug i-andam ang saktong bayad.",
  "Naa nako sa tapad sa tindahan / landmark.",
] as const;

export interface QuickDispatchMessage {
  id: string;
  orderId: string;
  orderNumber?: string;
  senderId: string;
  senderName: string;
  senderRole: "rider" | "customer";
  recipientId?: string | null;
  message: string;
  timestamp: string;
  createdAtMs: number;
}

export interface SendQuickDispatchInput {
  orderId: string;
  orderNumber?: string;
  senderId: string;
  senderName: string;
  senderRole: "rider" | "customer";
  recipientId?: string | null;
  message: string;
}

type SupabaseLikeError = {
  message?: string;
  code?: string;
  details?: string;
  hint?: string;
};

function isMissingOrderMessagesTableError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const supabaseError = error as SupabaseLikeError;
  const combined = [supabaseError.message, supabaseError.code, supabaseError.details, supabaseError.hint]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return (
    combined.includes("order_messages") &&
    (combined.includes("schema cache") ||
      combined.includes("does not exist") ||
      supabaseError.code === "PGRST205" ||
      supabaseError.code === "42P01")
  );
}

/**
 * Sends a pre-defined one-tap dispatch update over Supabase Realtime broadcast
 * and records an in-app notification for the recipient.
 */
export async function sendQuickDispatchMessage(
  input: SendQuickDispatchInput
): Promise<QuickDispatchMessage> {
  const scope: AuthPortalScope = input.senderRole === "rider" ? "rider" : "customer";
  const client = getSupabaseClient(scope);

  // Delivery chat only opens once food is actually on the way. Enforce this in
  // the shared service too, not only in button disabled states.
  const { data: orderStatusRow, error: orderStatusError } = await client
    .from("orders")
    .select("status")
    .eq("id", input.orderId)
    .maybeSingle();
  if (orderStatusError) {
    throw new Error(orderStatusError.message || "Could not verify delivery status.");
  }
  const currentOrderStatus = orderStatusRow?.status;
  if (currentOrderStatus !== "out_for_delivery") {
    throw new Error("Messages can only be sent while food is out for delivery.");
  }

  const messageText = input.message.trim();
  if (!messageText) throw new Error("Message cannot be empty.");
  if (!input.senderId) throw new Error("Signed-in user is required to send a message.");
  if (messageText.length > 500) throw new Error("Messages can be at most 500 characters.");

  // Persist first so chat history survives refreshes, then broadcast for instant
  // delivery. Until the order_messages migration is applied, keep realtime chat
  // working in-session instead of blocking every message.
  const insertResult = await client
    .from("order_messages")
    .insert({
      order_id: input.orderId,
      sender_id: input.senderId,
      sender_name: input.senderName || (input.senderRole === "rider" ? "Courier" : "Customer"),
      sender_role: input.senderRole,
      recipient_id: input.recipientId || null,
      message: messageText,
    })
    .select("id, created_at")
    .single();

  if (insertResult.error && !isMissingOrderMessagesTableError(insertResult.error)) {
    throw new Error(insertResult.error.message || "Could not save chat message.");
  }

  const insertedMessage = insertResult.data;
  const createdAtMs = insertedMessage?.created_at
    ? new Date(insertedMessage.created_at).getTime()
    : Date.now();
  const safeCreatedAtMs = Number.isFinite(createdAtMs) ? createdAtMs : Date.now();
  const timestamp = new Date(safeCreatedAtMs).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });

  const messagePayload: QuickDispatchMessage = {
    id:
      insertedMessage?.id ||
      `msg-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
    orderId: input.orderId,
    orderNumber: input.orderNumber,
    senderId: input.senderId,
    senderName: input.senderName || (input.senderRole === "rider" ? "Courier" : "Customer"),
    senderRole: input.senderRole,
    recipientId: input.recipientId,
    message: messageText,
    timestamp,
    createdAtMs: safeCreatedAtMs,
  };

  // 1. Broadcast over Supabase Realtime. Reuse an existing order channel instead
  // of removing it; closing a sender must not tear down the receiver listener.
  const channelTopic = `order-dispatch-${input.orderId}`;
  const realtimeTopic = `realtime:${channelTopic}`;
  const existingChannel = client.getChannels().find((candidate) => candidate.topic === realtimeTopic);
  const temporaryChannel = existingChannel ? null : client.channel(channelTopic);
  const channel = existingChannel ?? temporaryChannel!;

  try {
    if (temporaryChannel) {
      await new Promise<void>((resolve) => {
        const timeout = setTimeout(() => resolve(), 1200);
        temporaryChannel.subscribe((status) => {
          if (status === "SUBSCRIBED" || status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
            clearTimeout(timeout);
            resolve();
          }
        });
      });
    }

    const sendResult = await channel.send({
      type: "broadcast",
      event: "quick_dispatch_message",
      payload: messagePayload,
    });
    if (sendResult !== "ok") {
      throw new Error(`Realtime message was not delivered (${sendResult}).`);
    }
  } catch (err) {
    console.warn("[services/quick-dispatch] Realtime broadcast error:", err);
    throw err;
  } finally {
    if (temporaryChannel) {
      try {
        await client.removeChannel(temporaryChannel);
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  // 2. Persist in-app notification using the sender's authenticated portal scope
  if (input.recipientId) {
    try {
      const orderRef = input.orderNumber ? ` #${input.orderNumber}` : "";
      const senderTag = input.senderRole === "rider" ? "Courier" : "Customer";
      await createNotification(
        {
          userId: input.recipientId,
          title: `Order${orderRef} Update (${senderTag})`,
          message: `${input.senderName}: "${messageText}"`,
          type: "order",
        },
        scope
      );
    } catch (notifErr) {
      console.warn("[services/quick-dispatch] Failed to save in-app notification:", notifErr);
    }
  }

  return messagePayload;
}

/** Loads persisted courier/customer messages for an order, oldest first. */
export async function fetchOrderMessages(
  orderId: string,
  scope: AuthPortalScope = "customer",
  orderNumber?: string
): Promise<QuickDispatchMessage[]> {
  const client = getSupabaseClient(scope);
  const { data, error } = await client
    .from("order_messages")
    .select("*")
    .eq("order_id", orderId)
    .order("created_at", { ascending: true });

  if (error) {
    if (isMissingOrderMessagesTableError(error)) return [];
    throw new Error(error.message || "Could not load chat history.");
  }

  return (data || []).map((row) => {
    const createdAtMs = row.created_at ? new Date(row.created_at).getTime() : 0;
    const safeCreatedAtMs = Number.isFinite(createdAtMs) ? createdAtMs : 0;
    return {
      id: row.id,
      orderId: row.order_id,
      orderNumber,
      senderId: row.sender_id || "",
      senderName: row.sender_name || (row.sender_role === "rider" ? "Courier" : "Customer"),
      senderRole: row.sender_role === "rider" ? "rider" : "customer",
      recipientId: row.recipient_id || null,
      message: row.message,
      timestamp: safeCreatedAtMs
        ? new Date(safeCreatedAtMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
        : "",
      createdAtMs: safeCreatedAtMs,
    };
  });
}

/**
 * Subscribes to real-time quick dispatch broadcasts for an active order.
 */
export function subscribeToQuickDispatch(
  orderId: string,
  onMessage: (msg: QuickDispatchMessage) => void,
  scope: AuthPortalScope = "customer"
): () => void {
  const client = getSupabaseClient(scope);
  const channel = client.channel(`order-dispatch-${orderId}`);

  channel
    .on("broadcast", { event: "quick_dispatch_message" }, (event: any) => {
      if (event?.payload) {
        onMessage(event.payload as QuickDispatchMessage);
      }
    })
    .subscribe();

  return () => {
    client.removeChannel(channel);
  };
}
