export type StoreTaxClassification = "non_vat" | "vat_registered";

export const PLATFORM_FEE_RATE = 0.03; // Uncapped 3% of food subtotal
export const LARGE_ORDER_THRESHOLD_CENTAVOS = 100_000; // ₱1,000.00
export const LARGE_ORDER_STEP_FEE_CENTAVOS = 2_500; // +₱25.00 per ₱1,000.00 tier
export const RIDER_PLATFORM_FEE_CAP_CENTAVOS = 20_000; // ₱200.00 unpaid cap before dispatch pause
export const RIDER_REMIT_WINDOW_START_HOUR = 20; // 8:00 PM local time
export const RIDER_REMIT_WINDOW_END_HOUR = 23; // 11:59 PM local time
export const BIR_CWT_THRESHOLD_CENTAVOS = 50_000_000; // ₱500,000.00 annual remittance threshold (RR 5-2025)
export const BIR_CWT_RATE = 0.005; // 0.5% Creditable Withholding Tax (BIR RR 5-2025)
export const NON_VAT_PERCENTAGE_TAX_RATE = 0.03; // 3% Section 116 Percentage Tax memo

export const PLATFORM_VAT_REGISTERED =
  (process.env.EXPO_PUBLIC_PLATFORM_VAT_REGISTERED || "").trim().toLowerCase() === "true";

export function normalizeStoreTaxClassification(raw?: string | null): StoreTaxClassification {
  return (raw || "").trim().toLowerCase() === "vat_registered"
    ? "vat_registered"
    : "non_vat";
}

export function getStoreTaxClassificationLabel(
  classification: StoreTaxClassification,
  taxVerified: boolean
): string {
  if (classification === "vat_registered" && taxVerified) {
    return "VAT-Registered (12% VAT-Inclusive)";
  }
  if (classification === "vat_registered" && !taxVerified) {
    return "VAT Claim Pending Verification (Treated as Non-VAT)";
  }
  return "Non-VAT Registered (Exempt from 12% VAT)";
}

/**
 * Uncapped 3% MFF Platform Service Fee based on food subtotal.
 * When PLATFORM_VAT_REGISTERED is enabled, 12/112 VAT is extracted under RA 12023.
 */
export function calculatePlatformFeeBreakdown(
  subtotalCentavos: number,
  platformVatRegistered: boolean = PLATFORM_VAT_REGISTERED
): {
  platformFeeCentavos: number;
  platformFeeVatCentavos: number;
  platformFeeNetCentavos: number;
} {
  const safeSubtotal = Math.max(0, Math.round(subtotalCentavos));
  const platformFeeCentavos = Math.round(safeSubtotal * PLATFORM_FEE_RATE);
  const platformFeeVatCentavos = platformVatRegistered
    ? Math.round((platformFeeCentavos * 12) / 112)
    : 0;
  return {
    platformFeeCentavos,
    platformFeeVatCentavos,
    platformFeeNetCentavos: Math.max(0, platformFeeCentavos - platformFeeVatCentavos),
  };
}

/**
 * Large-Order Rider Handling Fee added to Delivery Fee when subtotal >= ₱1,000.00.
 * 100% of Delivery Fee (distance + handling) belongs to the Rider.
 */
export function calculateLargeOrderHandlingCentavos(
  subtotalCentavos: number,
  fulfillmentType: "delivery" | "pickup" | "dine_in"
): number {
  if (fulfillmentType !== "delivery") return 0;
  const safeSubtotal = Math.max(0, Math.round(subtotalCentavos));
  if (safeSubtotal < LARGE_ORDER_THRESHOLD_CENTAVOS) return 0;
  const tiers = Math.floor(safeSubtotal / LARGE_ORDER_THRESHOLD_CENTAVOS);
  return tiers * LARGE_ORDER_STEP_FEE_CENTAVOS;
}

/**
 * Computes store-level tax breakdown on taxable food subtotal (subtotal - discount).
 * Only verified VAT-registered stores extract 12% VAT-inclusive amounts.
 * Non-VAT stores keep 0 VAT on customer receipts and track a 3% Percentage Tax memo.
 */
export function calculateOrderTaxBreakdown(params: {
  subtotalCentavos: number;
  discountCentavos: number;
  taxClassification?: string | null;
  taxVerified?: boolean;
}): {
  effectiveClassification: StoreTaxClassification;
  vatCentavos: number;
  netOfVatCentavos: number;
  percentageTaxMemoCentavos: number;
} {
  const declared = normalizeStoreTaxClassification(params.taxClassification);
  const isVerifiedVat = declared === "vat_registered" && Boolean(params.taxVerified);
  const taxableFoodCentavos = Math.max(
    0,
    Math.round(params.subtotalCentavos) - Math.max(0, Math.round(params.discountCentavos))
  );

  if (isVerifiedVat) {
    const vatCentavos = Math.round((taxableFoodCentavos * 12) / 112);
    return {
      effectiveClassification: "vat_registered",
      vatCentavos,
      netOfVatCentavos: Math.max(0, taxableFoodCentavos - vatCentavos),
      percentageTaxMemoCentavos: 0,
    };
  }

  return {
    effectiveClassification: "non_vat",
    vatCentavos: 0,
    netOfVatCentavos: taxableFoodCentavos,
    percentageTaxMemoCentavos: Math.round(taxableFoodCentavos * NON_VAT_PERCENTAGE_TAX_RATE),
  };
}

/**
 * Computes BIR RR 5-2025 0.5% Creditable Withholding Tax (CWT) memo.
 * Gross remittance excludes delivery fees, platform fees, VAT pass-through, and discounts.
 */
export function calculateMarketplaceWithholdingMemo(params: {
  cumulativeAnnualNetRemittanceCentavos: number;
}): {
  grossRemittanceBaseCentavos: number;
  exceedsThreshold: boolean;
  cwtMemoCentavos: number;
  remainingBeforeThresholdCentavos: number;
} {
  const base = Math.max(0, Math.round(params.cumulativeAnnualNetRemittanceCentavos));
  const exceedsThreshold = base > BIR_CWT_THRESHOLD_CENTAVOS;
  const taxableExcess = exceedsThreshold ? base - BIR_CWT_THRESHOLD_CENTAVOS : 0;
  return {
    grossRemittanceBaseCentavos: base,
    exceedsThreshold,
    cwtMemoCentavos: Math.round(taxableExcess * BIR_CWT_RATE),
    remainingBeforeThresholdCentavos: Math.max(0, BIR_CWT_THRESHOLD_CENTAVOS - base),
  };
}

/**
 * Evaluates whether a rider can activate the "Remit MFF Fee" button.
 * Active only when unpaid balance > 0 AND (cap >= ₱200.00, 8:00 PM–11:59 PM window, or overdue from an earlier day).
 */
export function evaluateRiderPlatformFeeRemitEligibility(params: {
  unpaidOrders: { platformFee?: number; updatedAt?: string; createdAt?: string }[];
  now?: Date;
}): {
  canRemit: boolean;
  totalPendingCentavos: number;
  hasReachedCap: boolean;
  isWithinDailyWindow: boolean;
  hasOverdueFromPreviousDay: boolean;
  earliestDueAt: string | null;
  reasonLabel: string;
} {
  const now = params.now ?? new Date();
  const totalPendingCentavos = params.unpaidOrders.reduce(
    (sum, o) => sum + Math.round((o.platformFee ?? 0) * 100),
    0
  );

  if (totalPendingCentavos <= 0) {
    return {
      canRemit: false,
      totalPendingCentavos: 0,
      hasReachedCap: false,
      isWithinDailyWindow: false,
      hasOverdueFromPreviousDay: false,
      earliestDueAt: null,
      reasonLabel: "All MFF Platform Fees are settled.",
    };
  }

  const hasReachedCap = totalPendingCentavos >= RIDER_PLATFORM_FEE_CAP_CENTAVOS;
  const hour = now.getHours();
  const isWithinDailyWindow =
    hour >= RIDER_REMIT_WINDOW_START_HOUR && hour <= RIDER_REMIT_WINDOW_END_HOUR;

  const startOfTodayMs = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  let earliestOrderMs: number | null = null;
  let hasOverdueFromPreviousDay = false;
  for (const o of params.unpaidOrders) {
    const rawDate = o.updatedAt || o.createdAt;
    if (!rawDate) continue;
    const ts = Date.parse(rawDate);
    if (!Number.isFinite(ts)) continue;
    if (earliestOrderMs === null || ts < earliestOrderMs) {
      earliestOrderMs = ts;
    }
    if (ts < startOfTodayMs) {
      hasOverdueFromPreviousDay = true;
    }
  }

  let earliestDueAt: string | null = null;
  if (earliestOrderMs !== null) {
    const d = new Date(earliestOrderMs);
    earliestDueAt = new Date(
      d.getFullYear(),
      d.getMonth(),
      d.getDate(),
      23,
      59,
      59,
      999
    ).toISOString();
  }

  const canRemit = hasReachedCap || isWithinDailyWindow || hasOverdueFromPreviousDay;
  const reasonLabel = hasReachedCap
    ? "₱200.00 cap reached. Remit via InstaPay QR before accepting new jobs."
    : hasOverdueFromPreviousDay
      ? "Previous-day MFF Platform Fee due. Remit via InstaPay QR now."
      : isWithinDailyWindow
        ? "Daily remittance window open (8:00 PM – 11:59 PM)."
        : "Remit opens daily 8:00 PM – 11:59 PM, or at ₱200.00.";

  return {
    canRemit,
    totalPendingCentavos,
    hasReachedCap,
    isWithinDailyWindow,
    hasOverdueFromPreviousDay,
    earliestDueAt,
    reasonLabel,
  };
}

export function formatRemittanceDeadline(iso?: string | null): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  return new Date(ms).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
