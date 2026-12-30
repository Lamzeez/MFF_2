import { getSupabaseClient } from "../lib/supabase/client";
import { Database } from "../types/database";
import { createNotification } from "./notifications";
import {
  calculateHaversineDistanceKm,
  parsePostGisPoint,
  type GeoCoordinates,
} from "../lib/geo-serviceability";

export const DINE_IN_CHECKIN_RADIUS_METERS = 100;
export const DINE_IN_EXIT_RADIUS_METERS = 120;

export function isWithinStoreRadiusMeters(
  userCoords: GeoCoordinates,
  storeCoords: GeoCoordinates,
  maxMeters: number = DINE_IN_CHECKIN_RADIUS_METERS
): { within: boolean; distanceMeters: number } {
  const km = calculateHaversineDistanceKm(
    userCoords.latitude,
    userCoords.longitude,
    storeCoords.latitude,
    storeCoords.longitude
  );
  const distanceMeters = Math.round(km * 1000);
  return {
    within: distanceMeters <= maxMeters,
    distanceMeters,
  };
}

export type StoreVisitRow = Database["public"]["Tables"]["store_visits"]["Row"];

export interface StoreVisitWithStore extends StoreVisitRow {
  storeName?: string;
  storeAddress?: string;
}

export interface UserVisitSummary {
  totalVisits: number;
  mostVisitedStore: {
    id: string;
    name: string;
    visitCount: number;
  } | null;
}

/**
 * Records a real in-store QR stand scan / check-in.
 */
export async function recordStoreVisit(
  storeId: string,
  verifiedVia: "qr_scan" | "order_fulfillment" | "manual" = "qr_scan",
  coords?: GeoCoordinates | null
): Promise<StoreVisitRow> {
  const supabase = getSupabaseClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session?.user) {
    throw new Error("You must be logged in to check in to a restaurant.");
  }

  const { data, error } = await supabase
    .from("store_visits")
    .insert({
      user_id: session.user.id,
      store_id: storeId,
      verified_via: verifiedVia,
      status: "active",
      checkin_latitude: coords?.latitude ?? null,
      checkin_longitude: coords?.longitude ?? null,
    })
    .select()
    .single();

  if (error || !data) {
    console.error("[services/visits] recordStoreVisit error:", error);
    throw new Error(error?.message || "Failed to record store visit");
  }

  // Fetch store name for notification
  const { data: store } = await supabase
    .from("stores")
    .select("name")
    .eq("id", storeId)
    .single();

  const storeName = store?.name || "Mati Restaurant";

  // Automatically trigger a personalized welcome notification
  try {
    await createNotification({
      userId: session.user.id,
      title: `Checked In at ${storeName}! 📍`,
      message: `You successfully checked in via the counter QR stand. Personalized recommendations are now updated!`,
      type: "system",
    });
  } catch (notifErr) {
    console.warn("Could not create check-in notification:", notifErr);
  }

  return data;
}

/**
 * Fetches all visits for the current authenticated user.
 */
export async function fetchUserVisits(): Promise<StoreVisitWithStore[]> {
  const supabase = getSupabaseClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session?.user) {
    return [];
  }

  const { data, error } = await supabase
    .from("store_visits")
    .select(`
      *,
      stores (
        name,
        address_text
      )
    `)
    .eq("user_id", session.user.id)
    .order("visited_at", { ascending: false });

  if (error) {
    console.error("[services/visits] fetchUserVisits error:", error);
    throw new Error(error.message);
  }

  return (data || []).map((row: any) => ({
    ...row,
    storeName: row.stores?.name,
    storeAddress: row.stores?.address_text,
  }));
}

/**
 * Computes the total visit count and #1 Most Visited store from real database rows.
 */
export async function fetchUserVisitSummary(): Promise<UserVisitSummary> {
  const visits = await fetchUserVisits();

  if (visits.length === 0) {
    return {
      totalVisits: 0,
      mostVisitedStore: null,
    };
  }

  // Count visits per store
  const counts: Record<string, { name: string; count: number }> = {};
  for (const v of visits) {
    const sId = v.store_id;
    const name = v.storeName || "Restaurant";
    if (!counts[sId]) {
      counts[sId] = { name, count: 0 };
    }
    counts[sId].count += 1;
  }

  let topStoreId = "";
  let topStoreName = "";
  let maxCount = 0;

  for (const [sId, info] of Object.entries(counts)) {
    if (info.count > maxCount) {
      maxCount = info.count;
      topStoreId = sId;
      topStoreName = info.name;
    }
  }

  return {
    totalVisits: visits.length,
    mostVisitedStore: topStoreId
      ? {
          id: topStoreId,
          name: topStoreName,
          visitCount: maxCount,
        }
      : null,
  };
}

export interface ActiveDineInVisit {
  id: string;
  storeId: string;
  storeName: string;
  visitedAt: string;
  storeCoords: GeoCoordinates | null;
}

/**
 * Fetches active QR check-in sessions that haven't been prompted for rating yet.
 */
export async function fetchActiveDineInVisits(): Promise<ActiveDineInVisit[]> {
  try {
    const supabase = getSupabaseClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session?.user) return [];

    const { data, error } = await supabase
      .from("store_visits")
      .select("id, store_id, visited_at, status, rating_prompted_at, stores(name, location)")
      .eq("user_id", session.user.id)
      .eq("status", "active")
      .is("rating_prompted_at", null)
      .order("visited_at", { ascending: false })
      .limit(5);

    if (error || !data) return [];

    return (data as any[]).map((row) => ({
      id: row.id,
      storeId: row.store_id,
      storeName: row.stores?.name || "Restaurant",
      visitedAt: row.visited_at,
      storeCoords: parsePostGisPoint(row.stores?.location),
    }));
  } catch {
    return [];
  }
}

/**
 * Marks an active dine-in visit as completed and records when the rating prompt was sent.
 */
export async function completeDineInVisit(visitId: string): Promise<void> {
  if (!visitId) return;
  try {
    const supabase = getSupabaseClient();
    const nowIso = new Date().toISOString();
    await supabase
      .from("store_visits")
      .update({
        status: "completed",
        checked_out_at: nowIso,
        rating_prompted_at: nowIso,
      })
      .eq("id", visitId);
  } catch {
    // Non-blocking cleanup
  }
}

const ACTIVE_QR_CHECKIN_MAX_AGE_MS = 6 * 60 * 60 * 1000;

/**
 * Checks whether the current customer has an active QR check-in at the given store.
 */
export async function hasActiveStoreQrCheckIn(storeId: string): Promise<boolean> {
  if (!storeId) return false;
  try {
    const supabase = getSupabaseClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session?.user) return false;

    const cutoffIso = new Date(Date.now() - ACTIVE_QR_CHECKIN_MAX_AGE_MS).toISOString();
    const { data, error } = await supabase
      .from("store_visits")
      .select("id")
      .eq("user_id", session.user.id)
      .eq("store_id", storeId)
      .eq("verified_via", "qr_scan")
      .eq("status", "active")
      .gte("visited_at", cutoffIso)
      .limit(1);

    if (error) return false;
    return Array.isArray(data) && data.length > 0;
  } catch {
    return false;
  }
}
