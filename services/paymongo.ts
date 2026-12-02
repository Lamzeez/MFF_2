import { getSupabaseClient } from "../lib/supabase/client";
import { normalizeSubscriptionInvoices } from "../lib/merchant-ops";
import type { StoreSubscriptionTier } from "../types/restaurant";
import type { Database } from "../types/database";

export type StoreSubscriptionInvoice = Database["public"]["Tables"]["store_subscription_payments"]["Row"];

export interface PayMongoCheckoutResponse {
  success: boolean;
  checkoutUrl?: string;
  sessionId?: string;
  error?: string;
}

export interface PayMongoVerifyResponse {
  success: boolean;
  status: string;
  paymentMethod?: string;
  paymentId?: string;
  error?: string;
  data?: any;
}

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL || "https://tqztlckmeznbsjcszzyg.supabase.co";
const SUPABASE_ANON_KEY =
  process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  "sb_publishable_pwbQw_DdIm4q5jjBMSpCSA_5aRUw7cj";
const PAYMONGO_FUNCTION_URL = `${SUPABASE_URL}/functions/v1/paymongo-checkout`;

async function buildGatewayHeaders(): Promise<Record<string, string>> {
  let bearer = SUPABASE_ANON_KEY;
  try {
    const client = getSupabaseClient("merchant");
    const {
      data: { session },
    } = await client.auth.getSession();
    if (session?.access_token) {
      bearer = session.access_token;
    }
  } catch {
    // Fallback to anon key when no merchant session is present
  }
  return {
    "Content-Type": "application/json",
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${bearer}`,
  };
}

function formatPayMongoGatewayError(status: number, rawError?: string): string {
  const detail = (rawError || "").trim();
  if (status === 401 || /non-200 response:\s*404/i.test(detail)) {
    return "PayMongo rejected the configured payment gateway secret key (HTTP 401). Please update PAYMONGO_SECRET_KEY in Supabase Secrets with a valid PayMongo API key.";
  }
  return detail || "Failed to connect to PayMongo checkout gateway.";
}

/**
 * Initiates a PayMongo Checkout Session for a Store Subscription (Basic, Standard, Commercial).
 * Redirects the merchant to PayMongo's secure hosted payment page.
 */
export async function createStoreSubscriptionCheckout({
  storeId,
  storeName,
  tier,
  successUrl,
  cancelUrl,
}: {
  storeId: string;
  storeName?: string;
  tier: StoreSubscriptionTier;
  successUrl?: string;
  cancelUrl?: string;
}): Promise<PayMongoCheckoutResponse> {
  try {
    const headers = await buildGatewayHeaders();
    const response = await fetch(PAYMONGO_FUNCTION_URL, {
      method: "POST",
      headers,
      body: JSON.stringify({
        action: "create",
        storeId,
        storeName,
        tier,
        successUrl,
        cancelUrl,
      }),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.success) {
      return {
        success: false,
        error: formatPayMongoGatewayError(response.status, data?.error),
      };
    }

    return {
      success: true,
      checkoutUrl: data.checkoutUrl,
      sessionId: data.sessionId,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Could not connect to payment gateway. Check your connection.",
    };
  }
}

/**
 * Verifies the completed PayMongo Checkout Session and activates the subscription tier.
 */
export async function verifyStoreSubscriptionPayment(
  sessionId: string
): Promise<PayMongoVerifyResponse> {
  try {
    const headers = await buildGatewayHeaders();
    const response = await fetch(PAYMONGO_FUNCTION_URL, {
      method: "POST",
      headers,
      body: JSON.stringify({
        action: "verify",
        sessionId,
      }),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      return {
        success: false,
        status: "error",
        error: formatPayMongoGatewayError(response.status, data?.error),
      };
    }

    return data;
  } catch (err: any) {
    return {
      success: false,
      status: "error",
      error: err?.message || "Could not verify payment session. Please refresh.",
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
