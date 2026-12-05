import type { OrderStatus } from "../types/order";
import { estimateRoadRouteMinutes } from "./geo-serviceability";
import {
  formatMinutesTo12Hour,
  formatReservationDate,
  parseTimeToMinutes,
} from "./reservation-dates";

export const EXPIRED_PENDING_RESERVATION_NOTE =
  "Expired: Scheduled reservation time elapsed without store confirmation.";

export const EXPIRED_ABANDONED_ORDER_NOTE =
  "Expired: Order was not accepted by the restaurant within 12 hours.";

export const RESERVATION_HOLD_GRACE_MINUTES = 15;
export const CANCEL_GRACE_WINDOW_MINUTES = 5;
export const CANCEL_GRACE_WINDOW_MS = CANCEL_GRACE_WINDOW_MINUTES * 60 * 1000;
export const STALE_UNACCEPTED_ORDER_MINUTES = 30;
export const ABANDONED_PLACED_ORDER_HOURS = 12;

export type ReservationFilterKey =
  | "all"
  | "pending"
  | "approved"
  | "declined"
  | "expired"
  | "cancelled";

export interface ReservationFilterCounts {
  all: number;
  pending: number;
  approved: number;
  declined: number;
  expired: number;
  cancelled: number;
}

const DROPOFF_GPS_TAG_REGEX = /\[GPS:(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)\]/i;

export interface ReservationLifecycleInput {
  status: string;
  reservation_date: string;
  reservation_time: string;
  created_at?: string | null;
  store_notes?: string | null;
}

export interface ReservationLifecycleState {
  resolvedIsoDate: string | null;
  scheduledTimestampMs: number | null;
  displayDate: string;
  displayTime: string;
  isExpiredPending: boolean;
  isPastConfirmed: boolean;
  isAutoExpiredCancelled: boolean;
  isActiveBooking: boolean;
}

/**
 * Formats a stored reservation time (24h like "19:00" or 12h like "6:45 PM")
 * into consistent 12-hour display copy (e.g. "7:00 PM").
 */
export function formatReservationTimeDisplay(rawTime?: string | null): string {
  if (!rawTime) return "";
  const trimmed = rawTime.trim();
  const minutes = parseTimeToMinutes(trimmed);
  if (minutes === null) return trimmed;
  return formatMinutesTo12Hour(minutes);
}

/**
 * Converts a Date into YYYY-MM-DD in Mati City local time (Asia/Manila, UTC+8).
 */
function toMatiIsoDate(date: Date): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Manila",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    const y = parts.find((p) => p.type === "year")?.value;
    const m = parts.find((p) => p.type === "month")?.value;
    const d = parts.find((p) => p.type === "day")?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // Fallback below
  }
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate()
  ).padStart(2, "0")}`;
}

/**
 * Resolves a reservation's ISO date (`YYYY-MM-DD`) and exact scheduled Mati City (+08:00) timestamp.
 * Handles legacy non-ISO values like "Today" / "Tomorrow" by anchoring them to `created_at`
 * so old bookings never remain stuck displaying "Today".
 */
export function resolveReservationSchedule(
  reservationDate: string,
  reservationTime: string,
  createdAt?: string | null
): { isoDate: string | null; scheduledTimestampMs: number | null } {
  const rawDate = (reservationDate || "").trim();
  let isoDate: string | null = null;

  if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
    isoDate = rawDate;
  } else if (
    (rawDate.toLowerCase() === "today" ||
      rawDate.toLowerCase() === "tonight" ||
      rawDate.toLowerCase() === "tomorrow") &&
    createdAt
  ) {
    const created = new Date(createdAt);
    if (!Number.isNaN(created.getTime())) {
      const offsetMs = rawDate.toLowerCase() === "tomorrow" ? 24 * 60 * 60 * 1000 : 0;
      isoDate = toMatiIsoDate(new Date(created.getTime() + offsetMs));
    }
  }

  if (!isoDate) {
    return { isoDate: null, scheduledTimestampMs: null };
  }

  const timeMinutes = parseTimeToMinutes(reservationTime || "");
  const safeMinutes = timeMinutes !== null ? timeMinutes : 23 * 60 + 59;
  const hh = String(Math.floor(safeMinutes / 60) % 24).padStart(2, "0");
  const mm = String(safeMinutes % 60).padStart(2, "0");

  // Always interpret Mati City bookings in Philippine Standard Time (+08:00)
  const parsedMs = Date.parse(`${isoDate}T${hh}:${mm}:00+08:00`);
  return {
    isoDate,
    scheduledTimestampMs: Number.isNaN(parsedMs) ? null : parsedMs,
  };
}

/**
 * Evaluates a reservation's real-time lifecycle state:
 * - Pending reservations whose scheduled time has passed are flagged `isExpiredPending`.
 * - Confirmed reservations past their scheduled time + 15-min hold grace period are flagged `isPastConfirmed`.
 * - Auto-expired cancelled rows are clearly distinguished from manual cancellations.
 */
export function evaluateReservationLifecycle(
  res: ReservationLifecycleInput,
  nowDate: Date = new Date()
): ReservationLifecycleState {
  const nowMs = nowDate.getTime();
  const { isoDate, scheduledTimestampMs } = resolveReservationSchedule(
    res.reservation_date,
    res.reservation_time,
    res.created_at
  );

  const isExpiredPending =
    res.status === "pending" &&
    scheduledTimestampMs !== null &&
    nowMs > scheduledTimestampMs;

  const isPastConfirmed =
    res.status === "confirmed" &&
    scheduledTimestampMs !== null &&
    nowMs > scheduledTimestampMs + RESERVATION_HOLD_GRACE_MINUTES * 60 * 1000;

  const isAutoExpiredCancelled =
    res.status === "cancelled" &&
    typeof res.store_notes === "string" &&
    res.store_notes.trim().toLowerCase().startsWith("expired:");

  const isActiveBooking =
    (res.status === "pending" && !isExpiredPending) ||
    (res.status === "confirmed" && !isPastConfirmed);

  const displayDate = isoDate
    ? formatReservationDate(isoDate, nowDate)
    : formatReservationDate(res.reservation_date, nowDate);

  return {
    resolvedIsoDate: isoDate,
    scheduledTimestampMs,
    displayDate,
    displayTime: formatReservationTimeDisplay(res.reservation_time),
    isExpiredPending,
    isPastConfirmed,
    isAutoExpiredCancelled,
    isActiveBooking,
  };
}

/**
 * Splits active deliveries/pickups from completed or cancelled history.
 */
export function isOrderActiveStatus(status: OrderStatus | string): boolean {
  return status !== "delivered" && status !== "cancelled";
}

/**
 * Detects a placed order that has waited too long without store kitchen acceptance.
 */
export function isOrderStaleUnaccepted(
  status: OrderStatus | string,
  createdAt?: string | null,
  nowMs: number = Date.now(),
  thresholdMinutes: number = STALE_UNACCEPTED_ORDER_MINUTES
): boolean {
  if (status !== "placed" || !createdAt) return false;
  const createdMs = new Date(createdAt).getTime();
  if (Number.isNaN(createdMs)) return false;
  return nowMs - createdMs >= thresholdMinutes * 60 * 1000;
}

/**
 * Detects a placed order abandoned for >= 12 hours so both Customer and Merchant views
 * can automatically close stale unaccepted orders.
 */
export function isOrderAbandonedPlaced(
  status: OrderStatus | string,
  createdAt?: string | null,
  nowMs: number = Date.now(),
  thresholdHours: number = ABANDONED_PLACED_ORDER_HOURS
): boolean {
  if (status !== "placed" || !createdAt) return false;
  const createdMs = new Date(createdAt).getTime();
  if (Number.isNaN(createdMs)) return false;
  return nowMs - createdMs >= thresholdHours * 60 * 60 * 1000;
}

/**
 * Resolves customer drop-off GPS coordinates from dedicated DB columns first,
 * falling back to an encoded `[GPS:lat,lng]` tag in order notes for zero-downtime compatibility.
 */
export function parseCustomerDropoffCoords(
  customerLatitude?: number | null,
  customerLongitude?: number | null,
  notes?: string | null
): { latitude: number; longitude: number } | null {
  if (
    typeof customerLatitude === "number" &&
    typeof customerLongitude === "number" &&
    Number.isFinite(customerLatitude) &&
    Number.isFinite(customerLongitude)
  ) {
    return { latitude: customerLatitude, longitude: customerLongitude };
  }
  if (typeof notes === "string") {
    const match = notes.match(DROPOFF_GPS_TAG_REGEX);
    if (match) {
      const lat = Number(match[1]);
      const lng = Number(match[2]);
      if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
        return { latitude: lat, longitude: lng };
      }
    }
  }
  return null;
}

/**
 * Strips the internal `[GPS:lat,lng]` metadata tag from customer-visible order notes.
 */
export function stripCustomerDropoffCoordsTag(notes?: string | null): string {
  if (!notes) return "";
  return notes.replace(DROPOFF_GPS_TAG_REGEX, "").replace(/\s{2,}/g, " ").trim();
}

/**
 * Encodes drop-off GPS coordinates into notes as a compact fallback tag when needed.
 */
export function appendCustomerDropoffCoordsTag(
  notes: string,
  coords?: { latitude: number; longitude: number } | null
): string {
  const clean = stripCustomerDropoffCoordsTag(notes);
  if (!coords || !Number.isFinite(coords.latitude) || !Number.isFinite(coords.longitude)) {
    return clean;
  }
  const tag = `[GPS:${coords.latitude.toFixed(6)},${coords.longitude.toFixed(6)}]`;
  return clean ? `${clean} ${tag}` : tag;
}

export interface CustomerCancelPolicy {
  mode: "direct" | "pre_prep" | "grace_expired" | "call_store" | "none";
  canDirectCancel: boolean;
  remainingMs: number | null;
  hint: string;
}

export interface ReservationCancelPolicy {
  mode: "direct" | "approved_grace" | "grace_expired" | "none";
  canDirectCancel: boolean;
  remainingMs: number | null;
  hint: string;
}

/**
 * Formats remaining milliseconds inside a cancellation grace window (e.g. "4m 18s", "42s").
 */
export function formatRemainingGraceLabel(remainingMs: number): string {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins > 0) {
    return `${mins}m ${String(secs).padStart(2, "0")}s`;
  }
  return `${secs}s`;
}

/**
 * Computes remaining milliseconds inside the 5-minute post-acceptance cancellation window.
 * Returns null if no valid timestamp was provided.
 */
export function getGraceWindowRemainingMs(
  acceptedAt?: string | null,
  nowMs: number = Date.now(),
  graceWindowMs: number = CANCEL_GRACE_WINDOW_MS
): number | null {
  if (!acceptedAt) return null;
  const acceptedMs = new Date(acceptedAt).getTime();
  if (Number.isNaN(acceptedMs)) return null;
  const elapsed = Math.max(0, nowMs - acceptedMs);
  return Math.max(0, graceWindowMs - elapsed);
}

/**
 * Checks whether a table reservation matches one of the customer filter chips.
 */
export function matchesReservationFilter(
  res: ReservationLifecycleInput,
  filter: ReservationFilterKey,
  nowDate: Date = new Date()
): boolean {
  if (filter === "all") return true;
  const lifecycle = evaluateReservationLifecycle(res, nowDate);
  const isExpired = lifecycle.isExpiredPending || lifecycle.isAutoExpiredCancelled;

  switch (filter) {
    case "pending":
      return res.status === "pending" && !lifecycle.isExpiredPending;
    case "approved":
      return res.status === "confirmed" || res.status === "completed";
    case "declined":
      return res.status === "declined";
    case "expired":
      return isExpired;
    case "cancelled":
      return res.status === "cancelled" && !lifecycle.isAutoExpiredCancelled;
    default:
      return true;
  }
}

/**
 * Computes live per-filter counts for the Table Bookings filter bar.
 */
export function getReservationFilterCounts(
  reservations: ReservationLifecycleInput[],
  nowDate: Date = new Date()
): ReservationFilterCounts {
  const counts: ReservationFilterCounts = {
    all: reservations.length,
    pending: 0,
    approved: 0,
    declined: 0,
    expired: 0,
    cancelled: 0,
  };

  for (const res of reservations) {
    const lifecycle = evaluateReservationLifecycle(res, nowDate);
    if (res.status === "pending" && !lifecycle.isExpiredPending) {
      counts.pending += 1;
    } else if (res.status === "confirmed" || res.status === "completed") {
      counts.approved += 1;
    } else if (res.status === "declined") {
      counts.declined += 1;
    } else if (lifecycle.isExpiredPending || lifecycle.isAutoExpiredCancelled) {
      counts.expired += 1;
    } else if (res.status === "cancelled" && !lifecycle.isAutoExpiredCancelled) {
      counts.cancelled += 1;
    }
  }

  return counts;
}

/**
 * Determines customer cancellation capability by order lifecycle stage:
 * - placed: direct cancellation while awaiting kitchen acceptance
 * - accepted: 5-minute grace window after store acceptance (before kitchen moves to preparing)
 * - accepted (>5 mins): direct cancel locked; customer must call store
 * - preparing: kitchen is already cooking; direct customer to call the store
 */
export function getCustomerCancelPolicy(
  status: OrderStatus | string,
  updatedAt?: string | null,
  nowMs: number = Date.now()
): CustomerCancelPolicy {
  if (status === "placed") {
    return {
      mode: "direct",
      canDirectCancel: true,
      remainingMs: null,
      hint: "Awaiting store kitchen acceptance",
    };
  }
  if (status === "accepted") {
    const remainingMs = getGraceWindowRemainingMs(updatedAt, nowMs);
    if (remainingMs !== null && remainingMs <= 0) {
      return {
        mode: "grace_expired",
        canDirectCancel: false,
        remainingMs: 0,
        hint: "5-min cancel window ended · Call store to request changes",
      };
    }
    return {
      mode: "pre_prep",
      canDirectCancel: true,
      remainingMs,
      hint:
        remainingMs !== null
          ? `Accepted · ${formatRemainingGraceLabel(remainingMs)} left to cancel`
          : "Accepted · 5-min cancel window active",
    };
  }
  if (status === "preparing") {
    return {
      mode: "call_store",
      canDirectCancel: false,
      remainingMs: null,
      hint: "Kitchen is already preparing · Call store to request changes",
    };
  }
  return {
    mode: "none",
    canDirectCancel: false,
    remainingMs: null,
    hint: "",
  };
}

/**
 * Determines customer cancellation capability for a table booking:
 * - pending (not expired): direct cancellation anytime
 * - confirmed (upcoming): 5-minute grace window after store owner approval (`updated_at`)
 * - confirmed (>5 mins after approval): direct cancel locked; customer must call store
 */
export function getReservationCancelPolicy(
  res: ReservationLifecycleInput & { updated_at?: string | null },
  nowMs: number = Date.now()
): ReservationCancelPolicy {
  const lifecycle = evaluateReservationLifecycle(res, new Date(nowMs));

  if (res.status === "pending" && !lifecycle.isExpiredPending) {
    return {
      mode: "direct",
      canDirectCancel: true,
      remainingMs: null,
      hint: "Pending restaurant confirmation",
    };
  }

  if (res.status === "confirmed" && !lifecycle.isPastConfirmed) {
    const remainingMs = getGraceWindowRemainingMs(res.updated_at || res.created_at, nowMs);
    if (remainingMs !== null && remainingMs > 0) {
      return {
        mode: "approved_grace",
        canDirectCancel: true,
        remainingMs,
        hint: `Approved · ${formatRemainingGraceLabel(remainingMs)} left to cancel`,
      };
    }
    return {
      mode: "grace_expired",
      canDirectCancel: false,
      remainingMs: 0,
      hint: "5-min cancel window ended · Call store to cancel or reschedule",
    };
  }

  return {
    mode: "none",
    canDirectCancel: false,
    remainingMs: null,
    hint: "",
  };
}

/**
 * Produces truthful, status-accurate ETA/progress text for both Delivery and Self-Pickup orders.
 */
export function getLiveOrderEtaLabel(
  status: OrderStatus | string,
  distToCustomerKm: number | null,
  fulfillmentType: "delivery" | "pickup" | "dine_in" = "delivery"
): string {
  if (fulfillmentType === "dine_in") {
    return status === "delivered"
      ? "Dine-in confirmed"
      : status === "cancelled"
        ? "Order cancelled"
        : "Awaiting store dine-in confirmation";
  }
  if (fulfillmentType === "pickup") {
    switch (status) {
      case "placed":
        return "Awaiting store confirmation";
      case "accepted":
        return "Accepted by store";
      case "preparing":
        return "Preparing for pickup";
      case "ready_for_pickup":
        return "Ready at counter";
      case "delivered":
        return "Picked up";
      case "cancelled":
        return "Cancelled";
      default:
        return "Updating status";
    }
  }

  switch (status) {
    case "placed":
      return "Awaiting store confirmation";
    case "accepted":
      return "Accepted by store";
    case "preparing":
      return "Kitchen preparing";
    case "ready_for_pickup":
      return "Ready for courier pickup";
    case "out_for_delivery":
    case "on_the_way":
      if (typeof distToCustomerKm === "number" && Number.isFinite(distToCustomerKm)) {
        const mins = Math.max(1, estimateRoadRouteMinutes(distToCustomerKm));
        return `~${mins} min away (${distToCustomerKm.toFixed(1)} km)`;
      }
      return "Courier en route";
    case "delivered":
      return "Delivered";
    case "cancelled":
      return "Cancelled";
    default:
      return "Updating status";
  }
}
