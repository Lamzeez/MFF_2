import { getSupabaseClient } from "../lib/supabase/client";
import type { AuthPortalScope } from "../types/auth";
import { Database } from "../types/database";
import { createNotification } from "./notifications";
import {
  EXPIRED_PENDING_RESERVATION_NOTE,
  evaluateReservationLifecycle,
} from "../lib/orders-lifecycle";
import { resolveStoreSubscriptionSummary } from "../lib/subscription-tiers";

export type ReservationRow = Database["public"]["Tables"]["table_reservations"]["Row"];
export type ReservationStatus = Database["public"]["Enums"]["reservation_status"];

export interface CustomerReservation extends ReservationRow {
  storeName?: string;
  storeAddress?: string;
  storePhone?: string;
}

export interface CreateReservationInput {
  storeId: string;
  customerName?: string;
  customerPhone?: string;
  partySize: number;
  reservationDate: string;
  reservationTime: string;
  seatingPreference?: string;
  specialNotes?: string;
}

/**
 * Creates a real dine-in table reservation request in Supabase.
 */
export async function createReservation(input: CreateReservationInput): Promise<ReservationRow> {
  const supabase = getSupabaseClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session?.user) {
    throw new Error("You must be signed in to book a table.");
  }

  // Live store reservation availability & capacity guard
  try {
    const { data: storeInfo } = await supabase
      .from("stores")
      .select(
        "name, is_open, reservations_enabled, table_capacity, subscription_tier, subscription_status, trial_started_at, trial_ends_at, subscribed_at"
      )
      .eq("id", input.storeId)
      .maybeSingle();

    if (storeInfo) {
      const subSummary = resolveStoreSubscriptionSummary({
        subscriptionTier: storeInfo.subscription_tier,
        subscriptionStatus: storeInfo.subscription_status,
        trialStartedAt: storeInfo.trial_started_at,
        trialEndsAt: storeInfo.trial_ends_at,
        subscribedAt: storeInfo.subscribed_at,
      });
      if (subSummary.isTemporarilyOffline) {
        throw new Error(
          `[Booking Guard] ${storeInfo.name || "This restaurant"} is temporarily unavailable for table reservations (subscription expired).`
        );
      }
      if (storeInfo.reservations_enabled === false) {
        throw new Error(
          `[Booking Guard] ${storeInfo.name || "This restaurant"} is not currently accepting table reservations.`
        );
      }
      const todayLocalKey = new Date().toLocaleDateString("en-CA");
      if (storeInfo.is_open === false && input.reservationDate === todayLocalKey) {
        throw new Error(
          `[Booking Guard] ${storeInfo.name || "This restaurant"} is closed today. Please choose another date.`
        );
      }
      // Capacity guard (mirrors the ReservationSheet availability check):
      // block creation when confirmed bookings for the date reach capacity.
      // Fails open on query error, consistent with the guards above.
      const capacity =
        typeof storeInfo.table_capacity === "number" ? storeInfo.table_capacity : 8;
      if (capacity > 0) {
        const { count: confirmedCount, error: countError } = await supabase
          .from("table_reservations")
          .select("id", { count: "exact", head: true })
          .eq("store_id", input.storeId)
          .eq("reservation_date", input.reservationDate)
          .eq("status", "confirmed");
        if (
          !countError &&
          typeof confirmedCount === "number" &&
          confirmedCount >= capacity
        ) {
          throw new Error(
            `[Booking Guard] All tables are fully booked at ${storeInfo.name || "This restaurant"} for ${input.reservationDate}. Please choose another date.`
          );
        }
      }
    }
  } catch (guardErr: unknown) {
    if (guardErr instanceof Error && guardErr.message.startsWith("[Booking Guard]")) {
      throw new Error(guardErr.message.replace(/^\[Booking Guard\]\s*/, ""));
    }
  }

  const rawName =
    input.customerName ||
    session.user.user_metadata?.display_name ||
    session.user.email?.split("@")[0] ||
    "Customer";
  const customerName = rawName.trim().length > 0 ? rawName.trim() : "Customer";

  const customerPhone =
    input.customerPhone || session.user.user_metadata?.contact_phone || "";

  const { data, error } = await supabase
    .from("table_reservations")
    .insert({
      store_id: input.storeId,
      customer_id: session.user.id,
      customer_name: customerName,
      customer_phone: customerPhone,
      party_size: input.partySize,
      reservation_date: input.reservationDate,
      reservation_time: input.reservationTime,
      seating_preference: input.seatingPreference || "Indoor Dining",
      special_notes: input.specialNotes || "",
      status: "pending",
    })
    .select()
    .single();

  if (error || !data) {
    console.error("[services/reservations] createReservation error:", error);
    throw new Error(error?.message || "Failed to create reservation");
  }

  try {
    await createNotification({
      userId: session.user.id,
      title: "Table Reservation Requested",
      message: `Your booking for ${input.partySize} guest(s) on ${input.reservationDate} at ${input.reservationTime} has been submitted and is pending store confirmation.`,
      type: "reservation",
    });
  } catch (nErr) {
    console.warn("[services/reservations] Could not create reservation notification:", nErr);
  }

  return data;
}

/**
 * Fetches all reservations for the currently authenticated customer.
 */
export async function fetchCustomerReservations(): Promise<CustomerReservation[]> {
  const supabase = getSupabaseClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session?.user) {
    return [];
  }

  const { data, error } = await supabase
    .from("table_reservations")
    .select(`
      *,
      stores (
        name,
        address_text,
        public_phone
      )
    `)
    .eq("customer_id", session.user.id)
    .order("created_at", { ascending: false });

  if (error) {
    console.error("[services/reservations] fetchCustomerReservations error:", error);
    throw new Error(error.message);
  }

  const rows: CustomerReservation[] = (data || []).map((row: any) => ({
    ...row,
    storeName: row.stores?.name,
    storeAddress: row.stores?.address_text,
    storePhone: row.stores?.public_phone,
  }));

  return reconcileExpiredCustomerReservations(rows);
}

/**
 * Automatically expires pending reservations whose scheduled date/time has already
 * elapsed without store confirmation, persisting the cancellation to Supabase so
 * stale requests never remain stuck in "Awaiting Confirmation".
 */
export async function reconcileExpiredCustomerReservations(
  reservations: CustomerReservation[]
): Promise<CustomerReservation[]> {
  const expiredPending = reservations.filter(
    (res) => evaluateReservationLifecycle(res).isExpiredPending
  );
  if (expiredPending.length === 0) return reservations;

  const supabase = getSupabaseClient("customer");
  const reconciledMap = new Map<string, Partial<CustomerReservation>>();

  await Promise.all(
    expiredPending.map(async (res) => {
      try {
        const { error } = await supabase
          .from("table_reservations")
          .update({
            status: "cancelled",
            store_notes: EXPIRED_PENDING_RESERVATION_NOTE,
          })
          .eq("id", res.id)
          .eq("status", "pending");

        if (!error) {
          reconciledMap.set(res.id, {
            status: "cancelled",
            store_notes: EXPIRED_PENDING_RESERVATION_NOTE,
          });
        }
      } catch {
        // Non-fatal: UI still flags isExpiredPending cleanly if offline
      }
    })
  );

  if (reconciledMap.size === 0) return reservations;
  return reservations.map((res) =>
    reconciledMap.has(res.id) ? { ...res, ...reconciledMap.get(res.id)! } : res
  );
}

/**
 * Fetches all reservations for a specific store (for merchants) and automatically
 * expires any past-due pending reservations so merchant queues stay clean even
 * when customers have not reopened the Orders tab.
 */
export async function fetchStoreReservations(storeId: string): Promise<ReservationRow[]> {
  const supabase = getSupabaseClient("merchant");
  const { data, error } = await supabase
    .from("table_reservations")
    .select("*")
    .eq("store_id", storeId)
    .order("created_at", { ascending: false });

  if (error) {
    console.error("[services/reservations] fetchStoreReservations error:", error);
    throw new Error(error.message);
  }

  return reconcileExpiredStoreReservations(data || []);
}

/**
 * Merchant-side automatic expiration of pending reservations whose scheduled
 * Mati City date/time has already passed without confirmation.
 */
export async function reconcileExpiredStoreReservations(
  reservations: ReservationRow[]
): Promise<ReservationRow[]> {
  const expiredPending = reservations.filter(
    (res) => evaluateReservationLifecycle(res).isExpiredPending
  );
  if (expiredPending.length === 0) return reservations;

  const supabase = getSupabaseClient("merchant");
  const reconciledMap = new Map<string, Partial<ReservationRow>>();

  await Promise.all(
    expiredPending.map(async (res) => {
      try {
        const { error } = await supabase
          .from("table_reservations")
          .update({
            status: "cancelled",
            store_notes: EXPIRED_PENDING_RESERVATION_NOTE,
          })
          .eq("id", res.id)
          .eq("status", "pending");

        if (!error) {
          reconciledMap.set(res.id, {
            status: "cancelled",
            store_notes: EXPIRED_PENDING_RESERVATION_NOTE,
          });
        }
      } catch {
        // Non-fatal: merchant UI still sees expired state gracefully
      }
    })
  );

  if (reconciledMap.size === 0) return reservations;
  return reservations.map((res) =>
    reconciledMap.has(res.id) ? { ...res, ...reconciledMap.get(res.id)! } : res
  );
}

/**
 * Updates a reservation's status (e.g. merchant confirms or customer cancels).
 */
export async function updateReservationStatus(
  reservationId: string,
  status: ReservationStatus,
  storeNotes?: string,
  scope: AuthPortalScope = "customer",
): Promise<ReservationRow> {
  const supabase = getSupabaseClient(scope);
  const updatePayload: Partial<ReservationRow> = { status };
  if (storeNotes !== undefined) {
    updatePayload.store_notes = storeNotes;
  }

  const { data, error } = await supabase
    .from("table_reservations")
    .update(updatePayload)
    .eq("id", reservationId)
    .select()
    .single();

  if (error || !data) {
    console.error("[services/reservations] updateReservationStatus error:", error);
    throw new Error(error?.message || "Failed to update reservation status");
  }

  try {
    if (data.customer_id) {
      const isConfirmed = status === "confirmed";
      const isDeclined = status === "declined";
      const isCancelled = status === "cancelled";
      const isCompleted = status === "completed";
      const title = isConfirmed
        ? "Table Reservation Confirmed"
        : isDeclined
        ? "Reservation Declined"
        : isCancelled
        ? "Reservation Cancelled"
        : isCompleted
        ? "Table Visit Completed"
        : `Reservation Update: ${status}`;
      const msg = isConfirmed
        ? `Your table for ${data.party_size} guests on ${data.reservation_date} (${data.reservation_time}) is confirmed! See you at the restaurant.`
        : isDeclined
        ? `Your reservation for ${data.reservation_date} was declined by the merchant.${storeNotes ? ` Note: ${storeNotes}` : ""}`
        : `Your reservation status has been updated to ${status}.`;
      await createNotification(
        {
          userId: data.customer_id,
          title,
          message: msg,
          type: "reservation",
        },
        scope
      );
    }
  } catch (nErr) {
    console.warn("[services/reservations] Status notification notice:", nErr);
  }

  return data;
}

export interface ReservationNoShowReportResult {
  reservation: ReservationRow;
  caseId: string | null;
}

/**
 * Merchant reports a confirmed reservation as No-Show. The server rechecks
 * store role, confirmed status, and scheduled time + 15 minutes, then writes
 * the no_show status and opens a bilateral Support case atomically. No fault
 * is recorded automatically; the Support ruling decides.
 */
export async function merchantReportReservationNoShow(
  reservationId: string,
  details?: string,
  scope: AuthPortalScope = "merchant",
): Promise<ReservationNoShowReportResult> {
  const client = getSupabaseClient(scope);
  const { data, error } = await client.rpc("merchant_report_reservation_no_show", {
    p_reservation_id: reservationId,
    p_details: details ?? "",
    p_reason_category: "Customer did not arrive",
  });
  if (error) {
    throw new Error(error.message || "Could not mark this reservation as No-Show.");
  }
  const payload = (data ?? {}) as {
    reservation?: ReservationRow;
    case?: { id?: string } | null;
  };
  if (!payload.reservation) {
    throw new Error("Could not mark this reservation as No-Show.");
  }
  return {
    reservation: payload.reservation,
    caseId: payload.case?.id ?? null,
  };
}

/**
 * Subscribes to real-time changes on table_reservations for a customer.
 */
export function subscribeToCustomerReservations(
  customerId: string,
  onChange: () => void
) {
  const supabase = getSupabaseClient();
  const channel = supabase
    .channel(`customer_reservations_${customerId}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "table_reservations",
        filter: `customer_id=eq.${customerId}`,
      },
      () => {
        onChange();
      }
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}

/**
 * Subscribes to real-time changes on table_reservations for a store.
 */
export function subscribeToStoreReservations(
  storeId: string,
  onChange: () => void
) {
  const supabase = getSupabaseClient("merchant");
  const channel = supabase
    .channel(`store_reservations_${storeId}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "table_reservations",
        filter: `store_id=eq.${storeId}`,
      },
      () => {
        onChange();
      }
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}
