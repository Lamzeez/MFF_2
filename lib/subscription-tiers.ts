import type {
  StoreSubscriptionStatus,
  StoreSubscriptionTier,
} from "../types/restaurant";
import { PLATFORM_VAT_REGISTERED } from "./tax-policy";

export interface SubscriptionTierDefinition {
  id: StoreSubscriptionTier;
  name: string;
  pricePhp: number;
  periodLabel: string;
  headerBgHex: string;
  badgeText: string;
  maxMenuItems: number | null;
  maxGalleryPhotos: number | null;
  features: readonly string[];
}

export const SUBSCRIPTION_TRIAL_MONTHS = 2;
export const SUBSCRIPTION_GRACE_PERIOD_DAYS = 7;
export const SUBSCRIPTION_EXPIRY_WARNING_DAYS = 7;

export const SUBSCRIPTION_TIERS: readonly SubscriptionTierDefinition[] = [
  {
    id: "basic",
    name: "Basic",
    pricePhp: 99,
    periodLabel: "/month",
    headerBgHex: "#5D6D7E",
    badgeText: "Free for first 2 months upon approval",
    maxMenuItems: 15,
    maxGalleryPhotos: 3,
    features: [
      "Up to 15 menu items",
      "3 gallery photos",
      "Store profile + open/closed status",
      "Manual availability toggle",
      "Scheduled open/close hours",
      "No delivery integration",
    ],
  },
  {
    id: "standard",
    name: "Standard",
    pricePhp: 299,
    periodLabel: "/month",
    headerBgHex: "#A16207",
    badgeText: "Popular for active Mati eateries",
    maxMenuItems: 40,
    maxGalleryPhotos: 10,
    features: [
      "Up to 40 menu items",
      "10 gallery photos",
      "Everything in Basic Plan",
      "Delivery toggle + details",
      "Item-level sold-out toggle",
      "Customer ratings & reviews visible",
    ],
  },
  {
    id: "commercial",
    name: "Commercial",
    pricePhp: 699,
    periodLabel: "/month",
    headerBgHex: "#EA9300",
    badgeText: "Built for multi-branch restaurants",
    maxMenuItems: 100,
    maxGalleryPhotos: 40,
    features: [
      "Up to 100 menu items",
      "Up to 40 gallery photos",
      "Everything in Standard Plan",
      "Foodie Community Access",
      "Priority placement in search results",
      "Multiple branches + Verified badge",
    ],
  },
] as const;

export function normalizeSubscriptionTier(raw?: string | null): StoreSubscriptionTier {
  const clean = (raw || "").trim().toLowerCase();
  if (clean === "standard" || clean === "commercial") return clean;
  return "basic";
}

export function getSubscriptionTierDefinition(
  raw?: string | null
): SubscriptionTierDefinition {
  const tier = normalizeSubscriptionTier(raw);
  return SUBSCRIPTION_TIERS.find((item) => item.id === tier) || SUBSCRIPTION_TIERS[0];
}

export function normalizeSubscriptionStatus(raw?: string | null): StoreSubscriptionStatus {
  const clean = (raw || "").trim().toLowerCase();
  if (clean === "active" || clean === "expired") return clean;
  return "trial";
}

export interface SubscriptionTierTheme {
  accentHex: string;
  titleHex: string;
  badgeBgHex: string;
  badgeBorderHex: string;
  badgeTextHex: string;
  cardBorderHex: string;
  cardActiveBorderHex: string;
  cardHeaderBgHex: string;
  cardHeaderBorderHex: string;
  actionButtonBgHex: string;
}

export function getSubscriptionTierTheme(tier: StoreSubscriptionTier): SubscriptionTierTheme {
  if (tier === "standard") {
    return {
      accentHex: "#A16207",
      titleHex: "#854D0E",
      badgeBgHex: "#FEF9C3",
      badgeBorderHex: "#CA8A04",
      badgeTextHex: "#854D0E",
      cardBorderHex: "#CA8A04",
      cardActiveBorderHex: "#A16207",
      cardHeaderBgHex: "#FEF9C3",
      cardHeaderBorderHex: "#CA8A04",
      actionButtonBgHex: "#A16207",
    };
  }
  if (tier === "commercial") {
    return {
      accentHex: "#EA5410",
      titleHex: "#EA5410",
      badgeBgHex: "#FFF7ED",
      badgeBorderHex: "#FDBA74",
      badgeTextHex: "#EA5410",
      cardBorderHex: "#FB923C",
      cardActiveBorderHex: "#EA5410",
      cardHeaderBgHex: "#FDBA74",
      cardHeaderBorderHex: "#EA5410",
      actionButtonBgHex: "#EA5410",
    };
  }
  return {
    accentHex: "#6B7280",
    titleHex: "#111827",
    badgeBgHex: "#F3F4F6",
    badgeBorderHex: "#D1D5DB",
    badgeTextHex: "#4B5563",
    cardBorderHex: "#D1D5DB",
    cardActiveBorderHex: "#9CA3AF",
    cardHeaderBgHex: "#E5E7EB",
    cardHeaderBorderHex: "#D1D5DB",
    actionButtonBgHex: "#EA5410",
  };
}

export interface StoreSubscriptionSummary {
  tier: StoreSubscriptionTier;
  tierDef: SubscriptionTierDefinition;
  status: StoreSubscriptionStatus;
  isActivePaid: boolean;
  isTrialActive: boolean;
  isGracePeriod: boolean;
  isTrialExpired: boolean;
  isTemporarilyOffline: boolean;
  isExpiringSoon: boolean;
  daysRemaining: number | null;
  graceDaysRemaining: number | null;
  startDateLabel: string | null;
  endDateLabel: string | null;
  trialEndDateLabel: string | null;
  expiryWarningMessage: string | null;
  shortBadgeLabel: string;
  headline: string;
  detailMessage: string;
}

function formatShortDate(iso?: string | null): string | null {
  if (!iso) return null;
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function resolveStoreSubscriptionSummary(
  input: {
    subscriptionTier?: string | null;
    subscriptionStatus?: string | null;
    trialStartedAt?: string | null;
    trialEndsAt?: string | null;
    subscribedAt?: string | null;
    billingCycleStart?: string | null;
    billingCycleEnd?: string | null;
  },
  nowMs: number = Date.now()
): StoreSubscriptionSummary {
  const tier = normalizeSubscriptionTier(input.subscriptionTier);
  const status = normalizeSubscriptionStatus(input.subscriptionStatus);
  const tierDef =
    SUBSCRIPTION_TIERS.find((item) => item.id === tier) || SUBSCRIPTION_TIERS[0];

  const isActivePaid = status === "active";

  if (isActivePaid) {
    const startIso = input.billingCycleStart || input.subscribedAt || input.trialStartedAt || null;
    let endIso = input.billingCycleEnd || null;
    if (!endIso && startIso) {
      const startMs = Date.parse(startIso);
      if (Number.isFinite(startMs)) {
        endIso = new Date(startMs + 30 * 24 * 60 * 60 * 1000).toISOString();
      }
    }

    const endMs = endIso ? Date.parse(endIso) : NaN;
    const hasValidEnd = Number.isFinite(endMs);
    const daysRemaining = hasValidEnd
      ? Math.max(0, Math.ceil((endMs - nowMs) / (24 * 60 * 60 * 1000)))
      : null;

    const startDateLabel = formatShortDate(startIso);
    const endDateLabel = formatShortDate(endIso);
    const isExpiringSoon =
      daysRemaining !== null &&
      daysRemaining > 0 &&
      daysRemaining <= SUBSCRIPTION_EXPIRY_WARNING_DAYS;

    const expiryWarningMessage = isExpiringSoon
      ? `Your ${tierDef.name} Plan ends in ${daysRemaining} day${daysRemaining === 1 ? "" : "s"}${
          endDateLabel ? ` (${endDateLabel})` : ""
        }. Renew early to keep your store active without interruption.`
      : null;

    return {
      tier,
      tierDef,
      status,
      isActivePaid: true,
      isTrialActive: false,
      isGracePeriod: false,
      isTrialExpired: false,
      isTemporarilyOffline: false,
      isExpiringSoon,
      daysRemaining,
      graceDaysRemaining: null,
      startDateLabel,
      endDateLabel,
      trialEndDateLabel: endDateLabel,
      expiryWarningMessage,
      shortBadgeLabel: `${tierDef.name} Plan • ₱${tierDef.pricePhp}/mo`,
      headline: `${tierDef.name} Plan (₱${tierDef.pricePhp}/month)`,
      detailMessage: endDateLabel
        ? `Active with zero commission. Current cycle runs ${startDateLabel || "today"} to ${endDateLabel}.`
        : "Your store subscription is active with zero commission on orders or bookings.",
    };
  }

  const endMs = input.trialEndsAt ? Date.parse(input.trialEndsAt) : NaN;
  const hasValidEnd = Number.isFinite(endMs);
  const daysRemaining = hasValidEnd
    ? Math.max(0, Math.ceil((endMs - nowMs) / (24 * 60 * 60 * 1000)))
    : null;
  const startDateLabel = formatShortDate(input.trialStartedAt);
  const trialEndDateLabel = formatShortDate(input.trialEndsAt);

  const isTrialExpired =
    !isActivePaid &&
    (status === "expired" || (hasValidEnd && endMs <= nowMs));

  if (isTrialExpired) {
    const msSinceEnd = hasValidEnd ? Math.max(0, nowMs - endMs) : 0;
    const daysSinceEnd = Math.floor(msSinceEnd / (24 * 60 * 60 * 1000));
    const inGracePeriod = status !== "expired" && daysSinceEnd < SUBSCRIPTION_GRACE_PERIOD_DAYS;
    const graceDaysRemaining = inGracePeriod
      ? Math.max(1, SUBSCRIPTION_GRACE_PERIOD_DAYS - daysSinceEnd)
      : null;

    if (inGracePeriod) {
      return {
        tier,
        tierDef,
        status: "trial",
        isActivePaid: false,
        isTrialActive: false,
        isGracePeriod: true,
        isTrialExpired: true,
        isTemporarilyOffline: false,
        isExpiringSoon: true,
        daysRemaining: 0,
        graceDaysRemaining,
        startDateLabel,
        endDateLabel: trialEndDateLabel,
        trialEndDateLabel,
        expiryWarningMessage: `Your trial ended${trialEndDateLabel ? ` on ${trialEndDateLabel}` : ""}. ${graceDaysRemaining} grace day${graceDaysRemaining === 1 ? "" : "s"} left before storefront goes offline.`,
        shortBadgeLabel: `Grace Period (${graceDaysRemaining}d left)`,
        headline: `Subscription Expired • 7-Day Grace Period (${graceDaysRemaining} Days Left)`,
        detailMessage: trialEndDateLabel
          ? `Your 2-month free trial ended on ${trialEndDateLabel}. ${graceDaysRemaining} grace day${graceDaysRemaining === 1 ? "" : "s"} remaining. Select a plan to keep your storefront online.`
          : `Your trial has ended. ${graceDaysRemaining} grace days left to select a plan.`,
      };
    }

    return {
      tier,
      tierDef,
      status: "expired",
      isActivePaid: false,
      isTrialActive: false,
      isGracePeriod: false,
      isTrialExpired: true,
      isTemporarilyOffline: true,
      isExpiringSoon: false,
      daysRemaining: 0,
      graceDaysRemaining: 0,
      startDateLabel,
      endDateLabel: trialEndDateLabel,
      trialEndDateLabel,
      expiryWarningMessage: "Your subscription has expired. Select a plan to bring your store back online.",
      shortBadgeLabel: "Temporarily Offline • Subscribe to Reactivate",
      headline: "Storefront Temporarily Offline",
      detailMessage:
        "Your 2-month free trial and 7-day grace period have ended. All menu items, photos, and records are preserved. Select a plan below to bring your store back online immediately.",
    };
  }

  const remainingText =
    daysRemaining !== null ? `${daysRemaining} day${daysRemaining === 1 ? "" : "s"} left` : "2-month free trial";
  const isExpiringSoon =
    daysRemaining !== null &&
    daysRemaining > 0 &&
    daysRemaining <= SUBSCRIPTION_EXPIRY_WARNING_DAYS;
  const expiryWarningMessage = isExpiringSoon
    ? `Your free trial ends in ${daysRemaining} day${daysRemaining === 1 ? "" : "s"}${
        trialEndDateLabel ? ` (${trialEndDateLabel})` : ""
      }. Choose a plan before it expires to avoid interruption.`
    : null;

  return {
    tier,
    tierDef,
    status: "trial",
    isActivePaid: false,
    isTrialActive: true,
    isGracePeriod: false,
    isTrialExpired: false,
    isTemporarilyOffline: false,
    isExpiringSoon,
    daysRemaining,
    graceDaysRemaining: null,
    startDateLabel,
    endDateLabel: trialEndDateLabel,
    trialEndDateLabel,
    expiryWarningMessage,
    shortBadgeLabel: `${tierDef.name} • Free Trial (${remainingText})`,
    headline: `${tierDef.name} Plan (2-Month Free Trial)`,
    detailMessage: trialEndDateLabel
      ? `Free trial active (${remainingText}, ends ${trialEndDateLabel}). Subscribe before ${trialEndDateLabel} to prevent interruption.`
      : "Your store includes the Basic plan free for 2 months after approval.",
  };
}

/**
 * Evaluates whether a store's subscription tier entitles them to view detailed customer reviews,
 * comment feedback, and star rating analytics (Standard and Commercial plans).
 */
export function canStoreViewCustomerReviews(tier?: string | null): boolean {
  const normalized = normalizeSubscriptionTier(tier);
  return normalized === "standard" || normalized === "commercial";
}

/**
 * Evaluates whether a store's subscription tier unlocks Foodie Community Access (Commercial plan).
 */
export function canStoreAccessCommunity(tier?: string | null): boolean {
  return normalizeSubscriptionTier(tier) === "commercial";
}

/**
 * Computes subscription VAT status under RA 12023 based on PLATFORM_VAT_REGISTERED.
 */
export function calculateSubscriptionVatBreakdown(
  pricePhp: number,
  platformVatRegistered: boolean = PLATFORM_VAT_REGISTERED
): {
  grossCentavos: number;
  vatCentavos: number;
  netCentavos: number;
  label: string;
} {
  const grossCentavos = Math.max(0, Math.round(pricePhp * 100));
  const vatCentavos = platformVatRegistered ? Math.round((grossCentavos * 12) / 112) : 0;
  return {
    grossCentavos,
    vatCentavos,
    netCentavos: Math.max(0, grossCentavos - vatCentavos),
    label: platformVatRegistered
      ? "12% VAT-Inclusive (RA 12023)"
      : "Non-VAT Operator (Exempt from 12% VAT)",
  };
}
