import { getSupabaseClient } from "../lib/supabase/client";
import type { Database } from "../types/database";

export type RiderPlatformFeeRemittanceRow =
  Database["public"]["Tables"]["rider_platform_fee_remittances"]["Row"];

export interface AdminRiderPlatformFeeRemittanceItem extends RiderPlatformFeeRemittanceRow {
  rider_name: string;
  rider_phone: string | null;
}

export async function fetchRiderPlatformFeeRemittances(
  riderId: string
): Promise<RiderPlatformFeeRemittanceRow[]> {
  try {
    const client = getSupabaseClient("rider");
    const { data, error } = await client
      .from("rider_platform_fee_remittances")
      .select("*")
      .eq("rider_id", riderId)
      .order("created_at", { ascending: false })
      .limit(50);

    if (error) throw error;
    return (data || []) as RiderPlatformFeeRemittanceRow[];
  } catch (err) {
    console.warn("[rider-remittance] Failed to fetch rider remittances:", err);
    return [];
  }
}

export async function submitRiderPlatformFeeRemittance(params: {
  riderId: string;
  amountCentavos: number;
  orderIds: string[];
  referenceNumber: string;
  proofUrl: string;
}): Promise<{ success: boolean; row?: RiderPlatformFeeRemittanceRow; error?: string }> {
  const cleanRef = params.referenceNumber.replace(/\s+/g, "").trim();
  if (cleanRef.length < 6) {
    return {
      success: false,
      error: "Enter a valid Reference Number with at least 6 characters.",
    };
  }
  if (!params.proofUrl.trim()) {
    return {
      success: false,
      error: "Upload your Receipt Screenshot.",
    };
  }
  if (params.amountCentavos <= 0) {
    return {
      success: false,
      error: "No unpaid Platform Fee balance is due.",
    };
  }

  try {
    const client = getSupabaseClient("rider");
    const { data, error } = await client
      .from("rider_platform_fee_remittances")
      .insert({
        rider_id: params.riderId,
        amount_centavos: Math.round(params.amountCentavos),
        order_ids: params.orderIds,
        payment_reference_number: cleanRef,
        proof_url: params.proofUrl.trim(),
        status: "pending",
      })
      .select("*")
      .single();

    if (error) {
      return {
        success: false,
        error: error.message || "Cannot submit your Platform Fee remittance.",
      };
    }

    return {
      success: true,
      row: data as RiderPlatformFeeRemittanceRow,
    };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Cannot submit your Platform Fee remittance.",
    };
  }
}

export async function fetchAdminRiderPlatformFeeRemittances(): Promise<
  AdminRiderPlatformFeeRemittanceItem[]
> {
  try {
    const client = getSupabaseClient("admin");
    const { data, error } = await client
      .from("rider_platform_fee_remittances")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(100);

    if (error) throw error;
    const rows = (data || []) as RiderPlatformFeeRemittanceRow[];
    if (rows.length === 0) return [];

    const riderIds = Array.from(new Set(rows.map((r) => r.rider_id)));
    const { data: profiles } = await client
      .from("profiles")
      .select("id, display_name, contact_phone")
      .in("id", riderIds);

    const profileMap = new Map<string, { display_name: string | null; contact_phone: string | null }>();
    for (const p of profiles || []) {
      profileMap.set(p.id, {
        display_name: p.display_name ?? null,
        contact_phone: p.contact_phone ?? null,
      });
    }

    return rows.map((row) => {
      const profile = profileMap.get(row.rider_id);
      return {
        ...row,
        rider_name: profile?.display_name || "Delivery Rider",
        rider_phone: profile?.contact_phone ?? null,
      };
    });
  } catch (err) {
    console.warn("[rider-remittance] Failed to fetch admin platform fee remittances:", err);
    return [];
  }
}

export async function reviewAdminRiderPlatformFeeRemittance(params: {
  remittanceId: string;
  decision: "approved" | "resubmission_requested" | "rejected";
  adminNotes?: string;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const client = getSupabaseClient("admin");
    const { error } = await client.rpc("review_rider_platform_fee_remittance", {
      p_remittance_id: params.remittanceId,
      p_decision: params.decision,
      p_admin_notes: params.adminNotes?.trim() || undefined,
    });

    if (error) {
      return {
        success: false,
        error: error.message || "Cannot review rider remittance.",
      };
    }

    return { success: true };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Cannot review rider remittance.",
    };
  }
}

export function subscribeToAdminRiderPlatformFeeRemittances(onChange: () => void): () => void {
  try {
    const client = getSupabaseClient("admin");
    const channelName = `admin-platform-fee-remit-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 8)}`;
    const channel = client
      .channel(channelName)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "rider_platform_fee_remittances",
        },
        () => {
          onChange();
        }
      )
      .subscribe();

    return () => {
      void client.removeChannel(channel);
    };
  } catch {
    return () => {};
  }
}
