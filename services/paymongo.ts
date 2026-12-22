import { getSupabaseClient } from "../lib/supabase/client";
import { normalizeSubscriptionInvoices } from "../lib/merchant-ops";
import type { StoreSubscriptionTier } from "../types/restaurant";
import type { Database } from "../types/database";

export type StoreSubscriptionInvoice = Database["public"]["Tables"]["store_subscription_payments"]["Row"];

export type AdminSubscriptionPaymentItem =
  Database["public"]["Functions"]["get_admin_subscription_payments"]["Returns"][number];

export const PLATFORM_INSTAPAY_ACCOUNT = {
  accountName: "Dennis Dave Lamoste",
  phoneNumber: "09510472553",
} as const;

export interface ManualSubscriptionSubmitResult {
  success: boolean;
  invoice?: StoreSubscriptionInvoice;
  error?: string;
}

export interface AdminSubscriptionReviewResult {
  success: boolean;
  error?: string;
}

/**
 * Submits a manual GCash or InstaPay QR subscription payment proof
 * (reference number + receipt screenshot) for System Admin verification.
 */
export async function submitManualSubscriptionPayment({
  storeId,
  tier,
  referenceNumber,
  proofUrl,
}: {
  storeId: string;
  tier: StoreSubscriptionTier;
  referenceNumber: string;
  proofUrl: string;
}): Promise<ManualSubscriptionSubmitResult> {
  const cleanRef = referenceNumber.replace(/\s+/g, "").trim();
  if (cleanRef.length < 6) {
    return {
      success: false,
      error: "Enter a valid Reference Number with at least 6 characters.",
    };
  }
  if (!proofUrl.trim()) {
    return {
      success: false,
      error: "Upload your Receipt Screenshot.",
    };
  }

  try {
    const client = getSupabaseClient("merchant");
    const { data, error } = await client.rpc("submit_manual_subscription_payment", {
      p_store_id: storeId,
      p_tier: tier,
      p_reference_number: cleanRef,
      p_proof_url: proofUrl.trim(),
    });

    if (error) {
      return {
        success: false,
        error: error.message || "Cannot submit your payment proof.",
      };
    }

    return {
      success: true,
      invoice: data as unknown as StoreSubscriptionInvoice,
    };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Cannot submit your payment proof.",
    };
  }
}

/**
 * Fetches billing history / invoices for the store.
 */
export async function fetchStoreSubscriptionInvoices(
  storeId: string
): Promise<StoreSubscriptionInvoice[]> {
  try {
    const client = getSupabaseClient("merchant");
    const { data, error } = await client.rpc("get_store_subscription_invoices", {
      p_store_id: storeId,
    });

    if (error) throw error;
    return normalizeSubscriptionInvoices((data || []) as StoreSubscriptionInvoice[]);
  } catch (err) {
    console.warn("Could not load subscription invoices:", err);
    return [];
  }
}

/**
 * Fetches all manual InstaPay QR / GCash subscription payment submissions for System Admin review.
 */
export async function fetchAdminSubscriptionPayments(): Promise<AdminSubscriptionPaymentItem[]> {
  const client = getSupabaseClient("admin");
  const { data, error } = await client.rpc("get_admin_subscription_payments");
  if (error) throw error;
  return (data || []) as AdminSubscriptionPaymentItem[];
}

/**
 * Approves or rejects a pending manual InstaPay QR subscription payment as System Admin.
 */
export async function reviewManualSubscriptionPayment({
  paymentId,
  decision,
  rejectionReason,
}: {
  paymentId: string;
  decision: "approve" | "reject" | "request_resubmission";
  rejectionReason?: string;
}): Promise<AdminSubscriptionReviewResult> {
  try {
    const client = getSupabaseClient("admin");
    const { error } = await client.rpc("review_manual_subscription_payment", {
      p_payment_id: paymentId,
      p_decision: decision,
      p_rejection_reason: rejectionReason?.trim() || undefined,
    });

    if (error) {
      return {
        success: false,
        error: error.message || "Could not process subscription review.",
      };
    }

    return { success: true };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Could not process subscription review.",
    };
  }
}

/**
 * Subscribes System Admin to live changes on store_subscription_payments.
 */
export function subscribeToAdminSubscriptionPayments(onUpdate: () => void): () => void {
  const client = getSupabaseClient("admin");
  const channel = client
    .channel(`admin-sub-payments-${Math.random().toString(36).slice(2, 10)}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "store_subscription_payments",
      },
      () => {
        onUpdate();
      }
    )
    .subscribe();

  return () => {
    void client.removeChannel(channel);
  };
}

export interface StoreSubscriptionPaymentEvent {
  eventType: string;
  newRow: StoreSubscriptionInvoice | null;
  oldRow: Partial<StoreSubscriptionInvoice> | null;
}

/**
 * Subscribes Store Admin to live changes on their store's store_subscription_payments rows.
 */
export function subscribeToStoreSubscriptionPayments(
  storeId: string,
  onEvent: (event: StoreSubscriptionPaymentEvent) => void
): () => void {
  const client = getSupabaseClient("merchant");
  const channel = client
    .channel(`store-sub-payments-${storeId}-${Math.random().toString(36).slice(2, 10)}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "store_subscription_payments",
        filter: `store_id=eq.${storeId}`,
      },
      (payload) => {
        onEvent({
          eventType: payload.eventType,
          newRow: (payload.new as StoreSubscriptionInvoice | undefined) ?? null,
          oldRow: (payload.old as Partial<StoreSubscriptionInvoice> | undefined) ?? null,
        });
      }
    )
    .subscribe();

  return () => {
    void client.removeChannel(channel);
  };
}
