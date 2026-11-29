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
export const STALE_UNACCEPTED_ORDER_MINUTES = 30;
export const ABANDONED_PLACED_ORDER_HOURS = 12;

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
  mode: "direct" | "pre_prep" | "call_store" | "none";
  canDirectCancel: boolean;
  hint: string;
}

/**
 * Determines customer cancellation capability by order lifecycle stage:
 * - placed: direct cancellation while awaiting kitchen acceptance
 * - accepted: pre-prep cancellation before kitchen moves to preparing
 * - preparing: kitchen is already cooking; direct customer to call the store
 */
export function getCustomerCancelPolicy(status: OrderStatus | string): CustomerCancelPolicy {
  if (status === "placed") {
    return {
      mode: "direct",
      canDirectCancel: true,
      hint: "Awaiting store kitchen acceptance",
    };
  }
  if (status === "accepted") {
    return {
      mode: "pre_prep",
      canDirectCancel: true,
      hint: "Accepted · You can still cancel before kitchen starts preparing",
    };
  }
  if (status === "preparing") {
    return {
      mode: "call_store",
      canDirectCancel: false,
      hint: "Kitchen is already preparing · Call store to request changes",
    };
  }
  return {
    mode: "none",
    canDirectCancel: false,
    hint: "",
  };
}

/**
 * Produces truthful, status-accurate ETA/progress text for both Delivery and Self-Pickup orders.
 */
export function getLiveOrderEtaLabel(
  status: OrderStatus | string,
  distToCustomerKm: number | null,
  fulfillmentType: "delivery" | "pickup" = "delivery"
): string {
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
