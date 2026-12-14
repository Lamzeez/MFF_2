/**
 * Store-funded no-show trip compensation policy.
 *
 * Keep these values in sync with:
 * - supabase/migrations/20261213000100_support_case_tables.sql
 * - supabase/migrations/20261213000200_support_case_rpcs.sql
 *
 * Policy: the STORE funds the rider the order's full delivery fee after a
 * verified customer no-show. There is no customer fee and no rider refund.
 * Cash payout needs BOTH a fresh rider GPS check-in at the store AND the
 * merchant's "Paid" tap — neither side can settle it alone.
 */

/** Server-side GPS radius (metres) for return/payout check-ins at a store. */
export const NO_SHOW_STORE_RADIUS_M = 100;

/** Hours of merchant silence after a return before the fee auto-confirms. */
export const NO_SHOW_AUTO_CONFIRM_HOURS = 24;

/** Days a confirmed payable stays collectable before it expires. */
export const NO_SHOW_PAYABLE_EXPIRY_DAYS = 30;

/** Days before expiry at which the rider is warned (day 23 of 30). */
export const NO_SHOW_PAYABLE_WARN_BEFORE_EXPIRY_DAYS = 7;

/** How fresh a rider payout check-in must be for the merchant "Paid" tap. */
export const NO_SHOW_PAYOUT_CHECKIN_FRESH_MINUTES = 15;

export type NoShowCompensationStatus =
  | "pending_return"
  | "pending_merchant_confirmation"
  | "payable"
  | "disputed"
  | "settled_cash"
  | "settled_food"
  | "denied"
  | "expired_uncollected";

export const NO_SHOW_COMPENSATION_STATUSES: readonly NoShowCompensationStatus[] = [
  "pending_return",
  "pending_merchant_confirmation",
  "payable",
  "disputed",
  "settled_cash",
  "settled_food",
  "denied",
  "expired_uncollected",
];

/** Statuses after which no further lifecycle movement is expected. */
export const NO_SHOW_COMPENSATION_TERMINAL_STATUSES: readonly NoShowCompensationStatus[] = [
  "settled_cash",
  "settled_food",
  "denied",
  "expired_uncollected",
];

/**
 * Legal next statuses. `disputed` is entered from confirmation/payable and
 * resolved only by an admin ruling back to `payable` or `denied`.
 */
const ALLOWED_TRANSITIONS: Record<NoShowCompensationStatus, readonly NoShowCompensationStatus[]> = {
  pending_return: ["pending_merchant_confirmation", "disputed"],
  pending_merchant_confirmation: ["payable", "settled_food", "disputed"],
  payable: ["settled_cash", "disputed", "expired_uncollected"],
  disputed: ["payable", "denied"],
  settled_cash: [],
  settled_food: [],
  denied: [],
  expired_uncollected: [],
};

export function isNoShowCompensationTerminal(status: string): boolean {
  return (NO_SHOW_COMPENSATION_TERMINAL_STATUSES as readonly string[]).includes(status);
}

export function canTransitionNoShowCompensation(
  from: NoShowCompensationStatus,
  to: NoShowCompensationStatus,
): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

/**
 * Driver-keeps-food-instead-of-fee ("food election") is only offered when
 * the food total does not exceed the trip fee.
 */
export function isFoodElectionAvailable(
  foodTotalCentavos: number,
  deliveryFeeCentavos: number,
): boolean {
  return deliveryFeeCentavos > 0 && foodTotalCentavos <= deliveryFeeCentavos;
}

/** Expiry instant for a payable created at `payableCreatedAt`. */
export function computePayableExpiry(payableCreatedAt: Date): Date {
  const expiry = new Date(payableCreatedAt);
  expiry.setDate(expiry.getDate() + NO_SHOW_PAYABLE_EXPIRY_DAYS);
  return expiry;
}

/** True once a payable enters its final warning window (day 23+). */
export function isPayableInWarningWindow(
  payableCreatedAt: Date,
  now: Date = new Date(),
): boolean {
  const ageMs = now.getTime() - payableCreatedAt.getTime();
  const warnAfterMs =
    (NO_SHOW_PAYABLE_EXPIRY_DAYS - NO_SHOW_PAYABLE_WARN_BEFORE_EXPIRY_DAYS) * 24 * 60 * 60 * 1000;
  const expireAfterMs = NO_SHOW_PAYABLE_EXPIRY_DAYS * 24 * 60 * 60 * 1000;
  return ageMs >= warnAfterMs && ageMs < expireAfterMs;
}

/** True when an uncollected payable has passed its 30-day expiry. */
export function isPayableExpired(
  payableCreatedAt: Date,
  now: Date = new Date(),
): boolean {
  return now.getTime() >= computePayableExpiry(payableCreatedAt).getTime();
}

/**
 * Parses the opening time (minutes from Manila midnight) from a store
 * operating-hours string. Mirrors the SQL parser in migration
 * 20261213000500 — keep both in sync. Returns null when unparseable.
 * Handles "7:30 AM - 9:00 PM Daily", "7AM-8PM", "07:00 - 20:00",
 * and "Mon-Sun 7:00 AM - 8:00 PM".
 */
export function parseStoreOpenMinutes(operatingHours?: string | null): number | null {
  const raw = operatingHours?.trim();
  if (!raw) return null;
  if (/24\s*hours?/i.test(raw)) return 0;

  const rangeMatch = raw.match(
    /(\d{1,2}(?::\d{2})?\s*(?:AM|PM)?)\s*(?:[-–—]|\bto\b)\s*(\d{1,2}(?::\d{2})?\s*(?:AM|PM)?)/i,
  );
  if (!rangeMatch) return null;

  const parseToken = (token: string): { hour: number; minute: number; period?: "AM" | "PM" } | null => {
    const match = token.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?$/i);
    if (!match) return null;
    return {
      hour: Number(match[1]),
      minute: match[2] ? Number(match[2]) : 0,
      period: match[3] ? (match[3].toUpperCase() as "AM" | "PM") : undefined,
    };
  };

  const start = parseToken(rangeMatch[1]);
  const end = parseToken(rangeMatch[2]);
  if (!start) return null;

  const toMinutes = (
    parsed: { hour: number; minute: number; period?: "AM" | "PM" },
    fallbackPeriod?: "AM" | "PM",
  ): number | null => {
    const period = parsed.period ?? fallbackPeriod;
    if (period) {
      if (parsed.hour < 1 || parsed.hour > 12) return null;
      const hour24 = (parsed.hour % 12) + (period === "PM" ? 12 : 0);
      return hour24 * 60 + parsed.minute;
    }
    if (parsed.hour > 23) return null;
    return parsed.hour * 60 + parsed.minute;
  };

  // AM/PM on either side implies a 12-hour range; a bare start inherits
  // AM (e.g. "7AM-8PM" style without minutes on the end token).
  const hasPeriod = Boolean(start.period || end?.period);
  return toMinutes(start, hasPeriod ? "AM" : undefined);
}

/**
 * Auto-confirm deadline for a returned no-show compensation: 24 hours
 * after the store's NEXT opening strictly after the return check-in
 * (Asia/Manila). Falls back to return + 24h for 24-hour stores and
 * unparseable hours. Mirrors
 * private.store_auto_confirm_deadline in migration 20261213000500.
 */
export function computeNoShowAutoConfirmDeadline(
  returnedAt: Date,
  operatingHours?: string | null,
): Date {
  const fallback = new Date(returnedAt.getTime() + NO_SHOW_AUTO_CONFIRM_HOURS * 3600 * 1000);
  const raw = operatingHours?.trim();
  if (raw && /24\s*hours?/i.test(raw)) return fallback;

  const openMinutes = parseStoreOpenMinutes(raw);
  if (openMinutes === null) return fallback;

  // Asia/Manila is fixed UTC+8 (no DST): do wall-clock math in UTC fields
  // of the shifted instant, then shift back.
  const OFFSET_MS = 8 * 3600 * 1000;
  const local = new Date(returnedAt.getTime() + OFFSET_MS);
  const todayOpenWallMs =
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) +
    openMinutes * 60000;
  const nextOpenWallMs =
    todayOpenWallMs > local.getTime() ? todayOpenWallMs : todayOpenWallMs + 24 * 3600 * 1000;

  return new Date(nextOpenWallMs - OFFSET_MS + NO_SHOW_AUTO_CONFIRM_HOURS * 3600 * 1000);
}

/** Rider-facing status labels. `expired_uncollected` reads "Claim expired". */
export const NO_SHOW_COMPENSATION_STATUS_LABELS: Record<NoShowCompensationStatus, string> = {
  pending_return: "Return food to store",
  pending_merchant_confirmation: "Waiting for store confirmation",
  payable: "Ready to collect",
  disputed: "Support review in progress",
  settled_cash: "Paid",
  settled_food: "Settled with food",
  denied: "Denied by the Support Team",
  expired_uncollected: "Claim expired",
};
