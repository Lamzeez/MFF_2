import { getSupabaseClient } from "../lib/supabase/client";
import type { AuthPortalScope } from "../types/auth";
import type { Database } from "../types/database";
import type { NoShowCompensationStatus } from "../lib/no-show-compensation-policy";

/**
 * Client for store-funded no-show trip compensations (Phase 1 schema,
 * migrations 20261213000100–00200). Read paths degrade gracefully when the
 * schema is absent (empty results, today's behavior intact); mutations
 * throw RPC errors so screens can show honest copy.
 */

type CompRow = Database["public"]["Tables"]["rider_no_show_compensations"]["Row"];

export interface NoShowCompensation {
  id: string;
  orderId: string;
  storeId: string;
  riderId: string;
  customerId: string;
  /** Full delivery fee snapshot, centavos. */
  amountCentavos: number;
  foodTotalCentavos: number;
  status: NoShowCompensationStatus;
  returnCheckinAt: string | null;
  returnPhotoUrl: string | null;
  returnPhotoSha256: string | null;
  dispositionAction: string | null;
  merchantConfirmedAt: string | null;
  payoutCheckinAt: string | null;
  riderPaidAt: string | null;
  disputeReason: string | null;
  disputeDetails: string | null;
  adminDecision: string | null;
  decisionNote: string | null;
  payableCreatedAt: string | null;
  expiresAt: string | null;
  expiryWarnedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

function mapCompensation(row: CompRow): NoShowCompensation {
  return {
    id: row.id,
    orderId: row.order_id,
    storeId: row.store_id,
    riderId: row.rider_id,
    customerId: row.customer_id,
    amountCentavos: row.amount_centavos,
    foodTotalCentavos: row.food_total_centavos,
    status: row.status as NoShowCompensationStatus,
    returnCheckinAt: row.return_checkin_at,
    returnPhotoUrl: row.return_photo_url,
    returnPhotoSha256: row.return_photo_sha256,
    dispositionAction: row.disposition_action,
    merchantConfirmedAt: row.merchant_confirmed_at,
    payoutCheckinAt: row.payout_checkin_at,
    riderPaidAt: row.rider_paid_at,
    disputeReason: row.dispute_reason,
    disputeDetails: row.dispute_details,
    adminDecision: row.admin_decision,
    decisionNote: row.decision_note,
    payableCreatedAt: row.payable_created_at,
    expiresAt: row.expires_at,
    expiryWarnedAt: row.expiry_warned_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapRpcCompensation(data: unknown): NoShowCompensation | null {
  if (!data || typeof data !== "object") return null;
  const row = data as Partial<CompRow>;
  if (!row.id) return null;
  return mapCompensation(row as CompRow);
}

/** True when the compensation schema is reachable in this environment. */
export async function isNoShowCompensationAvailable(
  scope: AuthPortalScope = "rider",
): Promise<boolean> {
  try {
    const client = getSupabaseClient(scope);
    const { error } = await client
      .from("rider_no_show_compensations")
      .select("id")
      .limit(1);
    return !error;
  } catch {
    return false;
  }
}

/**
 * Lazy lifecycle evaluation (auto-confirm after merchant silence, day-23
 * warnings, day-30 expiry), scoped by the caller. Best-effort: failures
 * never block list reads. Returns the RPC counters when available.
 */
export async function evaluatePayables(
  scope: AuthPortalScope = "rider",
): Promise<{
  autoConfirmed: number;
  warned: number;
  expired: number;
} | null> {
  try {
    const client = getSupabaseClient(scope);
    const { data, error } = await client.rpc("evaluate_payables");
    if (error || !data || typeof data !== "object") return null;
    const counters = data as Record<string, unknown>;
    return {
      autoConfirmed: Number(counters.auto_confirmed ?? 0),
      warned: Number(counters.warned ?? 0),
      expired: Number(counters.expired ?? 0),
    };
  } catch {
    return null;
  }
}

/** Rider's own compensation records (runs lazy evaluation first). */
export async function fetchMyNoShowCompensations(): Promise<NoShowCompensation[]> {
  await evaluatePayables();
  try {
    const client = getSupabaseClient("rider");
    const { data, error } = await client
      .from("rider_no_show_compensations")
      .select("*")
      .order("created_at", { ascending: false });
    if (error || !Array.isArray(data)) return [];
    return data.map(mapCompensation);
  } catch {
    return [];
  }
}

/** Compensations for one store (merchant dashboard). */
export async function fetchStoreNoShowCompensations(
  storeId: string,
): Promise<NoShowCompensation[]> {
  // Lazy lifecycle evaluation scoped to this store's members (best-effort).
  await evaluatePayables("merchant");
  try {
    const client = getSupabaseClient("merchant");
    const { data, error } = await client
      .from("rider_no_show_compensations")
      .select("*")
      .eq("store_id", storeId)
      .order("created_at", { ascending: false });
    if (error || !Array.isArray(data)) return [];
    return data.map(mapCompensation);
  } catch {
    return [];
  }
}

/**
 * Creates the compensation for a verified no-show order. Idempotent
 * server-side (one record per order), so the rider screen can retry
 * safely if the compensation creation step failed earlier.
 */
export async function createNoShowCompensation(
  orderId: string,
): Promise<NoShowCompensation | null> {
  const client = getSupabaseClient("rider");
  const { data, error } = await client.rpc("create_no_show_compensation", {
    p_order_id: orderId,
  });
  if (error) throw new Error(error.message || "The system cannot create the trip fee record.");
  return mapRpcCompensation(data);
}

/**
 * Uploads a sealed-bag return photo to the same `delivery-proofs` bucket
 * pattern as POD photos. Falls back to the local URI when storage is
 * unavailable (same graceful degradation as uploadProofOfDeliveryPhoto).
 */
export async function uploadNoShowReturnPhoto(
  compId: string,
  imageUri: string,
): Promise<string> {
  if (imageUri.startsWith("http://") || imageUri.startsWith("https://")) {
    return imageUri;
  }
  try {
    const client = getSupabaseClient("rider");
    const response = await fetch(imageUri);
    const blob = await response.blob();
    const fileName = `return_${compId}_${Date.now()}.jpg`;
    const { data, error } = await client.storage
      .from("delivery-proofs")
      .upload(fileName, blob, { contentType: "image/jpeg", upsert: true });
    if (error || !data) return imageUri;
    return client.storage.from("delivery-proofs").getPublicUrl(data.path).data.publicUrl;
  } catch {
    return imageUri;
  }
}

/**
 * Best-effort SHA-256 of the captured photo bytes (duplicate-hash flag for
 * Support review). Returns null when WebCrypto is unavailable.
 */
export async function computePhotoSha256(imageUri: string): Promise<string | null> {
  try {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) return null;
    const response = await fetch(imageUri);
    const buffer = await response.arrayBuffer();
    const digest = await subtle.digest("SHA-256", buffer);
    return Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return null;
  }
}

/** Rider records the store return (GPS check-in + sealed-bag photo). */
export async function recordNoShowReturn(
  compId: string,
  gps: { latitude: number; longitude: number },
  photoUrl: string,
  photoSha256?: string,
): Promise<NoShowCompensation | null> {
  const client = getSupabaseClient("rider");
  const { data, error } = await client.rpc("record_no_show_return", {
    p_comp_id: compId,
    p_lat: gps.latitude,
    p_lng: gps.longitude,
    p_photo_url: photoUrl,
    p_photo_sha256: photoSha256,
  });
  if (error) throw new Error(error.message || "The system cannot record the return.");
  return mapRpcCompensation(data);
}

export type MerchantNoShowConfirmAction =
  | "received_disposed"
  | "disposed_after_photo"
  | "driver_kept_settlement"
  | "driver_kept_gift";

/** Merchant confirms disposition of a returned no-show order. */
export async function merchantConfirmNoShowReturn(
  compId: string,
  action: MerchantNoShowConfirmAction,
): Promise<NoShowCompensation | null> {
  const client = getSupabaseClient("merchant");
  const { data, error } = await client.rpc("merchant_confirm_no_show_return", {
    p_comp_id: compId,
    p_action: action,
  });
  if (error) throw new Error(error.message || "The system cannot confirm the return.");
  return mapRpcCompensation(data);
}

/** Merchant disputes a return/disposal; the fee moves to Support review. */
export async function merchantDisputeNoShowReturn(
  compId: string,
  reason: string,
  details: string,
): Promise<NoShowCompensation | null> {
  const client = getSupabaseClient("merchant");
  const { data, error } = await client.rpc("merchant_dispute_no_show_return", {
    p_comp_id: compId,
    p_reason: reason,
    p_details: details,
  });
  if (error) throw new Error(error.message || "The system cannot send the dispute.");
  return mapRpcCompensation(data);
}

/** Rider reports that the store refuses to pay a confirmed payable fee. */
export async function riderReportNonpayment(
  compId: string,
  details: string,
): Promise<NoShowCompensation | null> {
  const client = getSupabaseClient("rider");
  const { data, error } = await client.rpc("rider_report_nonpayment", {
    p_comp_id: compId,
    p_details: details,
  });
  if (error) throw new Error(error.message || "The system cannot send the report.");
  return mapRpcCompensation(data);
}

/** Rider fresh GPS check-in at the store to collect a payable fee. */
export async function recordPayoutCheckin(
  compId: string,
  gps: { latitude: number; longitude: number },
): Promise<NoShowCompensation | null> {
  const client = getSupabaseClient("rider");
  const { data, error } = await client.rpc("record_payout_checkin", {
    p_comp_id: compId,
    p_lat: gps.latitude,
    p_lng: gps.longitude,
  });
  if (error) throw new Error(error.message || "The system cannot record the check-in.");
  return mapRpcCompensation(data);
}

/** Merchant confirms cash payment (requires a fresh rider check-in). */
export async function merchantMarkNoShowFeePaid(
  compId: string,
): Promise<NoShowCompensation | null> {
  const client = getSupabaseClient("merchant");
  const { data, error } = await client.rpc("merchant_mark_paid", {
    p_comp_id: compId,
  });
  if (error) throw new Error(error.message || "The system cannot confirm the payment.");
  return mapRpcCompensation(data);
}
