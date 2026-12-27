/**
 * Mati FoodFinder — Merchant Operations, Anti-Spam & Revenue Rules
 *
 * Pure, deterministic helpers shared across Merchant Portal and Customer Orders:
 * - 3 cancellations per hour rolling rate limit (customer & store admin)
 * - 5-minute No-Show lock after reservation approval
 * - Human-readable reservation/order note labeling (never "Store reply: Cancelled by customer")
 * - Completed-only Gross Sales & Revenue summary (Asia/Manila local day)
 * - Numerical table capacity validator (1–200)
 * - 15-minute pending subscription payment auto-cancellation
 */

import { CANCEL_GRACE_WINDOW_MS, formatRemainingGraceLabel } from "./orders-lifecycle";
import type { LiveOrder } from "../services/orders";
import type { StoreSubscriptionInvoice } from "../services/paymongo";

export const MAX_CANCELLATIONS_PER_HOUR = 3;
export const CANCELLATION_WINDOW_MS = 60 * 60 * 1000;
export const SUBSCRIPTION_PENDING_TIMEOUT_MINUTES = 15;
export const SUBSCRIPTION_PENDING_TIMEOUT_MS = SUBSCRIPTION_PENDING_TIMEOUT_MINUTES * 60 * 1000;
export const MIN_TABLE_CAPACITY = 1;
export const MAX_TABLE_CAPACITY = 200;

export interface CancellationRateLimitStatus {
  allowed: boolean;
  usedInWindow: number;
  remaining: number;
  limit: number;
  retryAfterMs: number;
  retryAfterLabel: string;
}

/**
 * Evaluates whether an actor (customer or store admin) can cancel another order/booking
 * under the 3 cancellations per hour rolling window (measured from the earliest cancellation in window).
 */
export function evaluateCancellationRateLimit(
  cancellationTimestampsMs: number[],
  nowMs: number = Date.now(),
  maxPerHour: number = MAX_CANCELLATIONS_PER_HOUR,
  windowMs: number = CANCELLATION_WINDOW_MS
): CancellationRateLimitStatus {
  const recent = cancellationTimestampsMs
    .filter((ts) => Number.isFinite(ts) && ts <= nowMs && nowMs - ts < windowMs)
    .sort((a, b) => a - b);

  const usedInWindow = recent.length;
  const remaining = Math.max(0, maxPerHour - usedInWindow);
  const allowed = usedInWindow < maxPerHour;

  if (allowed || recent.length === 0) {
    return {
      allowed: true,
      usedInWindow,
      remaining,
      limit: maxPerHour,
      retryAfterMs: 0,
      retryAfterLabel: "",
    };
  }

  // Rolling window unlocks when the oldest counted cancellation ages past 60 minutes
  const oldestRelevant = recent[recent.length - maxPerHour] ?? recent[0];
  const retryAfterMs = Math.max(1000, windowMs - (nowMs - oldestRelevant));
  const mins = Math.ceil(retryAfterMs / 60000);
  const retryAfterLabel = mins <= 1 ? "about 1 minute" : `${mins} minutes`;

  return {
    allowed: false,
    usedInWindow,
    remaining: 0,
    limit: maxPerHour,
    retryAfterMs,
    retryAfterLabel,
  };
}

const CANCEL_STORAGE_PREFIX = "mff_cancel_timestamps_";

export function loadActorCancellationTimestamps(actorKey: string): number[] {
  if (!actorKey || typeof globalThis === "undefined") return [];
  try {
    const storage = (globalThis as { localStorage?: Storage }).localStorage;
    if (!storage) return [];
    const raw = storage.getItem(`${CANCEL_STORAGE_PREFIX}${actorKey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed
      .map((n) => Number(n))
      .filter((n) => Number.isFinite(n) && now - n < CANCELLATION_WINDOW_MS);
  } catch {
    return [];
  }
}

export function recordActorCancellationTimestamp(
  actorKey: string,
  timestampMs: number = Date.now()
): number[] {
  const existing = loadActorCancellationTimestamps(actorKey);
  const next = [...existing, timestampMs].filter(
    (n) => Number.isFinite(n) && timestampMs - n < CANCELLATION_WINDOW_MS
  );
  try {
    const storage = (globalThis as { localStorage?: Storage }).localStorage;
    if (storage) {
      storage.setItem(`${CANCEL_STORAGE_PREFIX}${actorKey}`, JSON.stringify(next));
    }
  } catch {
    // Non-fatal if storage unavailable
  }
  return next;
}

export interface NoShowEligibility {
  allowed: boolean;
  remainingMs: number;
  label: string;
}

/**
 * Store Admin cannot mark an approved reservation as No-Show while the 5-minute
 * post-approval countdown window is still active.
 */
export function canMerchantMarkNoShow(
  reservation: { status: string; updated_at?: string | null; created_at?: string | null },
  nowMs: number = Date.now()
): NoShowEligibility {
  if (reservation.status !== "confirmed") {
    return { allowed: false, remainingMs: 0, label: "Unavailable" };
  }
  const refIso = reservation.updated_at || reservation.created_at;
  if (!refIso) {
    return { allowed: true, remainingMs: 0, label: "Mark No-Show" };
  }
  const approvedMs = Date.parse(refIso);
  if (Number.isNaN(approvedMs)) {
    return { allowed: true, remainingMs: 0, label: "Mark No-Show" };
  }
  const elapsed = Math.max(0, nowMs - approvedMs);
  const remainingMs = Math.max(0, CANCEL_GRACE_WINDOW_MS - elapsed);
  if (remainingMs > 0) {
    return {
      allowed: false,
      remainingMs,
      label: `Wait ${formatRemainingGraceLabel(remainingMs)}`,
    };
  }
  return { allowed: true, remainingMs: 0, label: "Mark No-Show" };
}

export interface FormattedReservationNote {
  label: string;
  body: string;
  tone: "neutral" | "danger" | "warning";
}

/**
 * Produces accurate, human-friendly note labels so customer cancellations never say
 * "Store reply: Cancelled by customer".
 */
export function formatReservationNoteDisplay(
  status: string,
  storeNotes?: string | null
): FormattedReservationNote | null {
  const trimmed = (storeNotes || "").trim();
  if (!trimmed) return null;

  const lower = trimmed.toLowerCase();
  if (lower.startsWith("cancelled by customer")) {
    return {
      label: "Cancellation notice",
      body: trimmed,
      tone: "neutral",
    };
  }
  if (lower.startsWith("expired:")) {
    return {
      label: "System notice",
      body: trimmed.replace(/^expired:\s*/i, ""),
      tone: "warning",
    };
  }
  if (status === "declined") {
    return {
      label: "Decline reason",
      body: trimmed,
      tone: "danger",
    };
  }
  return {
    label: "Note",
    body: trimmed,
    tone: "neutral",
  };
}

/**
 * Formats a Mati City (Asia/Manila) ISO date key YYYY-MM-DD for accurate daily sales bucketing.
 */
function getMatiDayKey(dateInput: Date | string | number): string {
  const dt = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(dt.getTime())) return "";
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Manila",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(dt);
    const y = parts.find((p) => p.type === "year")?.value;
    const m = parts.find((p) => p.type === "month")?.value;
    const d = parts.find((p) => p.type === "day")?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // fallback below
  }
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(
    dt.getDate()
  ).padStart(2, "0")}`;
}

export interface MerchantRevenueSummary {
  todayGrossSales: number;
  todayCompletedOrders: number;
  allTimeGrossSales: number;
  allTimeCompletedOrders: number;
  averageOrderValue: number;
  deliverySales: number;
  pickupSales: number;
  completedOrders: LiveOrder[];
}

/**
 * Computes truthful real-time store revenue strictly from COMPLETED (`delivered`) orders.
 * Pending, preparing, out_for_delivery, and cancelled orders are NEVER counted in Gross Sales.
 */
export function computeMerchantRevenueSummary(
  orders: LiveOrder[],
  nowDate: Date = new Date()
): MerchantRevenueSummary {
  const todayKey = getMatiDayKey(nowDate);
  const completedOrders = orders.filter((o) => o.status === "delivered");

  let todayGrossSales = 0;
  let todayCompletedOrders = 0;
  let allTimeGrossSales = 0;
  let deliverySales = 0;
  let pickupSales = 0;

  for (const order of completedOrders) {
    const subtotal = Number.isFinite(order.subtotal) ? order.subtotal : 0;
    const discount = Number.isFinite(order.discount) ? (order.discount ?? 0) : 0;
    const amount = Math.max(0, Number((subtotal - discount).toFixed(2)));
    allTimeGrossSales = Number((allTimeGrossSales + amount).toFixed(2));

    if (order.fulfillmentType === "pickup") {
      pickupSales += amount;
    } else {
      deliverySales += amount;
    }

    const completedRef = order.updatedAt || order.createdAt;
    if (completedRef && getMatiDayKey(completedRef) === todayKey) {
      todayGrossSales = Number((todayGrossSales + amount).toFixed(2));
      todayCompletedOrders += 1;
    }
  }

  const allTimeCompletedOrders = completedOrders.length;
  const averageOrderValue =
    allTimeCompletedOrders > 0 ? allTimeGrossSales / allTimeCompletedOrders : 0;

  return {
    todayGrossSales,
    todayCompletedOrders,
    allTimeGrossSales,
    allTimeCompletedOrders,
    averageOrderValue,
    deliverySales,
    pickupSales,
    completedOrders,
  };
}

/**
 * Validates Store Admin numerical table capacity input (digits only, 1–200).
 */
export function filterTableCapacityInput(raw: string): string {
  return raw.replace(/[^0-9]/g, "").slice(0, 3);
}

export function validateTableCapacityInput(raw: string): {
  value: number | null;
  error: string | null;
} {
  const clean = raw.trim();
  if (!clean) {
    return { value: null, error: "Enter a number of tables." };
  }
  if (!/^\d+$/.test(clean)) {
    return { value: null, error: "Table count must be a whole number." };
  }
  const parsed = Number.parseInt(clean, 10);
  if (parsed < MIN_TABLE_CAPACITY || parsed > MAX_TABLE_CAPACITY) {
    return {
      value: null,
      error: `Enter between ${MIN_TABLE_CAPACITY} and ${MAX_TABLE_CAPACITY} tables.`,
    };
  }
  return { value: parsed, error: null };
}

/**
 * Checks whether a pending subscription payment invoice has exceeded the 15-minute checkout timeout.
 */
export function isSubscriptionInvoiceExpiredPending(
  invoice: Pick<StoreSubscriptionInvoice, "status" | "created_at"> & {
    payment_reference_number?: string | null;
  },
  nowMs: number = Date.now()
): boolean {
  if (invoice.status !== "pending") return false;
  if (invoice.payment_reference_number) return false;
  const createdMs = Date.parse(invoice.created_at);
  if (Number.isNaN(createdMs)) return false;
  return nowMs - createdMs >= SUBSCRIPTION_PENDING_TIMEOUT_MS;
}

/**
 * Normalizes invoice rows so any pending payment older than 15 minutes is immediately presented as 'cancelled'.
 */
export function normalizeSubscriptionInvoices(
  invoices: StoreSubscriptionInvoice[],
  nowMs: number = Date.now()
): StoreSubscriptionInvoice[] {
  return invoices.map((inv) =>
    isSubscriptionInvoiceExpiredPending(inv, nowMs)
      ? { ...inv, status: "cancelled" }
      : inv
  );
}
