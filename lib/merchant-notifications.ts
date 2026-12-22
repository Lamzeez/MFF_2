import { formatReservationDate } from "./reservation-dates";
import { formatReservationNoteDisplay } from "./merchant-ops";
import type { StoreSubscriptionSummary } from "./subscription-tiers";
import type { LiveOrder } from "../services/orders";
import type { StoreSubscriptionInvoice } from "../services/paymongo";
import type { ReservationRow } from "../services/reservations";
import type { MerchantNotificationItem } from "../components/merchant/MerchantNotificationsModal";

const READ_NOTIFS_PREFIX = "mff_merchant_read_notifs_";
const inMemoryReadNotifsByStore = new Map<string, Record<string, boolean>>();

function getPersistentStorage(): Storage | null {
  try {
    if (typeof globalThis !== "undefined" && (globalThis as { localStorage?: Storage }).localStorage) {
      return (globalThis as { localStorage?: Storage }).localStorage ?? null;
    }
  } catch {
    // Fallback to in-memory cache if storage access is restricted
  }
  return null;
}

/**
 * Loads persisted read notification IDs for a store from cross-platform persistent storage
 * (Expo SQLite localStorage on Android/iOS, browser localStorage on Web) with in-memory fallback.
 */
export function loadMerchantReadNotifIds(storeId: string): Record<string, boolean> {
  if (!storeId) return {};
  const cached = inMemoryReadNotifsByStore.get(storeId);
  const storage = getPersistentStorage();

  if (storage) {
    try {
      const raw = storage.getItem(`${READ_NOTIFS_PREFIX}${storeId}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          const normalized: Record<string, boolean> = {};
          for (const [k, v] of Object.entries(parsed)) {
            if (v === true) normalized[k] = true;
          }
          const merged = cached ? { ...normalized, ...cached } : normalized;
          inMemoryReadNotifsByStore.set(storeId, merged);
          return merged;
        }
      }
    } catch {
      // Ignore corrupt storage payload
    }
  }

  return cached ? { ...cached } : {};
}

/**
 * Saves read notification IDs for a store to persistent storage (survives tab unmounts & app restarts).
 */
export function saveMerchantReadNotifIds(
  storeId: string,
  readIds: Record<string, boolean>
): Record<string, boolean> {
  if (!storeId) return readIds;
  const clean: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(readIds)) {
    if (v === true) clean[k] = true;
  }
  inMemoryReadNotifsByStore.set(storeId, clean);

  const storage = getPersistentStorage();
  if (storage) {
    try {
      storage.setItem(`${READ_NOTIFS_PREFIX}${storeId}`, JSON.stringify(clean));
    } catch {
      // Non-fatal if storage quota exceeded
    }
  }
  return clean;
}

export interface BuildMerchantNotificationsInput {
  orders: LiveOrder[];
  reservations: ReservationRow[];
  pendingRemittanceOrders: LiveOrder[];
  pendingRemittanceTotal: number;
  subscriptionSummary: Pick<
    StoreSubscriptionSummary,
    | "isExpiringSoon"
    | "isGracePeriod"
    | "isTemporarilyOffline"
    | "expiryWarningMessage"
    | "endDateLabel"
    | "daysRemaining"
  >;
  subscriptionInvoices?: StoreSubscriptionInvoice[];
}

/**
 * Builds the canonical Store Admin notification feed shared across all Merchant Portal tabs.
 */
export function buildMerchantNotifications({
  orders,
  reservations,
  pendingRemittanceOrders,
  pendingRemittanceTotal,
  subscriptionSummary,
  subscriptionInvoices = [],
}: BuildMerchantNotificationsInput): MerchantNotificationItem[] {
  const list: MerchantNotificationItem[] = [];

  if (
    (subscriptionSummary.isExpiringSoon ||
      subscriptionSummary.isGracePeriod ||
      subscriptionSummary.isTemporarilyOffline) &&
    subscriptionSummary.expiryWarningMessage
  ) {
    list.push({
      id: `sub-expiry-${subscriptionSummary.endDateLabel}-${subscriptionSummary.daysRemaining ?? 0}`,
      category: "billing",
      title: subscriptionSummary.isTemporarilyOffline
        ? "Subscription Expired"
        : "Subscription Ending Soon",
      body: subscriptionSummary.expiryWarningMessage,
      timestamp: new Date().toISOString(),
      priority: "warning",
      actionTab: "billing",
      actionLabel: "Open Billing & Plans",
    });
  }

  for (const inv of subscriptionInvoices) {
    if (!inv.payment_reference_number) continue;
    const tierLabel = inv.tier.toUpperCase();
    const refLabel = `Ref #${inv.payment_reference_number}`;
    if (inv.status === "paid") {
      list.push({
        id: `sub-paid-${inv.id}-${inv.updated_at}`,
        category: "billing",
        title: "Subscription Approved",
        body: `Your ${tierLabel} Plan payment (${refLabel}) is approved. Your plan is now active.`,
        timestamp: inv.reviewed_at || inv.updated_at || inv.created_at,
        actionTab: "billing",
        actionLabel: "Open Billing",
      });
    } else if (inv.status === "resubmission_requested") {
      list.push({
        id: `sub-resub-${inv.id}-${inv.updated_at}`,
        category: "billing",
        title: "Resubmission Requested",
        body: `${tierLabel} Plan (${refLabel}): ${
          inv.rejection_reason || "Fix your Reference Number or Receipt Screenshot."
        }`,
        timestamp: inv.reviewed_at || inv.updated_at || inv.created_at,
        priority: "warning",
        actionTab: "billing",
        actionLabel: "Resubmit Payment",
      });
    } else if (inv.status === "rejected") {
      list.push({
        id: `sub-rejected-${inv.id}-${inv.updated_at}`,
        category: "billing",
        title: "Subscription Payment Rejected",
        body: `${tierLabel} Plan (${refLabel}): ${
          inv.rejection_reason || "Payment could not be verified."
        }`,
        timestamp: inv.reviewed_at || inv.updated_at || inv.created_at,
        priority: "warning",
        actionTab: "billing",
        actionLabel: "Open Billing",
      });
    }
  }

  for (const order of orders) {
    if (order.status === "placed") {
      list.push({
        id: `order-placed-${order.id}`,
        category: "orders",
        title: `New Order ${order.orderNumber}`,
        body: `${order.customerName} placed a ${
          order.fulfillmentType === "pickup" ? "self-pickup" : "delivery"
        } order (₱${order.total.toFixed(2)}).`,
        timestamp: order.createdAt,
        actionTab: "overview",
        actionLabel: "View Order",
        entityId: order.id,
      });
    } else if (order.status === "cancelled") {
      const isStoreDecline = Boolean(order.notes?.startsWith("[Store Declined:"));
      list.push({
        id: `order-cancelled-${order.id}-${order.updatedAt}`,
        category: "orders",
        title: isStoreDecline
          ? `Order ${order.orderNumber} Declined`
          : `Order ${order.orderNumber} Cancelled by Customer`,
        body: isStoreDecline
          ? order.notes.replace("[Store Declined:", "Reason:").replace(/\]$/, "")
          : `${order.customerName} cancelled this order.`,
        timestamp: order.updatedAt || order.createdAt,
        actionTab: "overview",
        actionLabel: "View Order",
        entityId: order.id,
      });
    }
  }

  if (pendingRemittanceOrders.length > 0) {
    list.push({
      id: `rider-cash-${pendingRemittanceOrders.length}-${pendingRemittanceTotal.toFixed(0)}`,
      category: "billing",
      title: "Rider Cash Settlement Pending",
      body: `${pendingRemittanceOrders.length} completed COD ${
        pendingRemittanceOrders.length === 1 ? "delivery has" : "deliveries have"
      } ₱${pendingRemittanceTotal.toFixed(2)} awaiting confirmation.`,
      timestamp: pendingRemittanceOrders[0]?.updatedAt || new Date().toISOString(),
      actionTab: "revenue",
      actionLabel: "Open Revenue",
    });
  }

  for (const res of reservations) {
    if (res.status === "pending") {
      list.push({
        id: `res-pending-${res.id}`,
        category: "bookings",
        title: `Table Booking Request (${res.party_size} guests)`,
        body: `${res.customer_name || "Guest"} requested ${formatReservationDate(
          res.reservation_date
        )} at ${res.reservation_time}.`,
        timestamp: res.created_at,
        actionTab: "overview",
        actionLabel: "View Booking",
        entityId: res.id,
      });
    } else if (res.status === "cancelled") {
      const noteDisplay = formatReservationNoteDisplay(res.status, res.store_notes);
      list.push({
        id: `res-cancelled-${res.id}-${res.updated_at}`,
        category: "bookings",
        title: "Table Booking Cancelled by Customer",
        body: `${res.customer_name || "Guest"} (${formatReservationDate(
          res.reservation_date
        )} at ${res.reservation_time})${noteDisplay ? ` · ${noteDisplay.body}` : ""}`,
        timestamp: res.updated_at || res.created_at,
        actionTab: "overview",
        actionLabel: "View Booking",
        entityId: res.id,
      });
    }
  }

  return list.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)).slice(0, 40);
}

/**
 * Removes internal dispatch/audit bracket tags from order notes before rendering
 * customer cooking instructions on kitchen cards.
 */
export function extractCustomerOrderNote(notes?: string | null): string | null {
  if (!notes) return null;
  const cleaned = notes
    .replace(/\[Merchant Re-broadcasted[^\]]*\]/gi, "")
    .replace(/\[Store Staff Self-Delivery[^\]]*\]/gi, "")
    .replace(/\[Store Declined:[^\]]*\]/gi, "")
    .replace(/\[Customer switched to Self-Pickup[^\]]*\]/gi, "")
    .replace(/\[(?:Promo|Cancelled|System|Courier Released|Auto-Reassigned|COD Remitted)[^\]]*\]/gi, "")
    .replace(/\(?-?\d+\.\d+°\s*[NS],?\s*-?\d+\.\d+°\s*[EW]\)?/gi, "")
    .replace(/\s*\|\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length > 0 ? cleaned : null;
}
