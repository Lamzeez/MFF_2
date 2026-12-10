import { getSupabaseClient } from "../lib/supabase/client";
import type { AuthPortalScope } from "../types/auth";
import { Database } from "../types/database";
import { createCommunityPost } from "./community";

export type OrderReviewRow = Database["public"]["Tables"]["order_reviews"]["Row"];

export const COURIER_COMPLIMENT_OPTIONS = [
  "⚡ Fast Delivery",
  "🍲 Handled with Care",
  "😊 Polite & Friendly",
  "📞 Great Communication",
  "🛵 Safe Driving",
] as const;

export type CourierCompliment = (typeof COURIER_COMPLIMENT_OPTIONS)[number];

export interface OrderReview {
  id: string;
  orderId: string;
  customerId: string;
  storeId: string;
  riderId?: string | null;
  foodRating: number;
  riderRating?: number | null;
  reviewText?: string | null;
  riderCompliments: string[];
  postedToCommunity: boolean;
  createdAt: string;
}

export interface SubmitReviewPayload {
  orderId: string;
  storeId: string;
  storeName?: string;
  riderId?: string | null;
  foodRating: number; // 1 to 5
  riderRating?: number | null; // 1 to 5
  reviewText?: string;
  riderCompliments?: string[];
  postToCommunity?: boolean;
}

export interface RatingSummary {
  averageRating: number;
  totalReviews: number;
}

export interface RiderRatingSummary extends RatingSummary {
  compliments: Record<string, number>;
}

/**
 * Validates that a star rating is an integer between 1 and 5.
 */
export function validateStarRating(stars: unknown): boolean {
  if (typeof stars !== "number" || !Number.isInteger(stars)) {
    return false;
  }
  return stars >= 1 && stars <= 5;
}

/**
 * Calculates average rating and count from a list of numerical star scores.
 */
export function computeRatingSummary(ratings: number[]): RatingSummary {
  const valid = ratings.filter((r) => typeof r === "number" && r >= 1 && r <= 5);
  if (valid.length === 0) {
    return {
      averageRating: 0,
      totalReviews: 0,
    };
  }
  const sum = valid.reduce((acc, curr) => acc + curr, 0);
  const avg = Number((sum / valid.length).toFixed(1));
  return {
    averageRating: avg,
    totalReviews: valid.length,
  };
}

/**
 * Submits a post-delivery review covering both Food and Courier service.
 * Optionally publishes a public review to the Mati Foodie Community Feed.
 */
export async function submitOrderReview(payload: SubmitReviewPayload): Promise<OrderReview> {
  if (!validateStarRating(payload.foodRating)) {
    throw new Error("Food rating must be an integer between 1 and 5 stars.");
  }

  if (payload.riderRating !== undefined && payload.riderRating !== null) {
    if (!validateStarRating(payload.riderRating)) {
      throw new Error("Courier rating must be an integer between 1 and 5 stars.");
    }
  }

  const supabase = getSupabaseClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session?.user) {
    throw new Error("You must be logged in to submit an order review.");
  }

  const cleanReviewText = payload.reviewText?.trim() || null;
  const compliments = Array.isArray(payload.riderCompliments) ? payload.riderCompliments : [];

  const { data, error } = await supabase
    .from("order_reviews")
    .insert({
      order_id: payload.orderId,
      customer_id: session.user.id,
      store_id: payload.storeId,
      rider_id: payload.riderId || null,
      food_rating: payload.foodRating,
      rider_rating: payload.riderRating || null,
      review_text: cleanReviewText,
      rider_compliments: compliments,
      posted_to_community: !!payload.postToCommunity,
    })
    .select()
    .single();

  if (error || !data) {
    console.error("[services/reviews] submitOrderReview error:", error);
    throw new Error(error?.message || "Failed to submit review.");
  }

  // If customer opted to share to Foodie Feed, publish community post
  if (payload.postToCommunity) {
    const resolvedStoreName = (payload.storeName || "").trim();
    if (resolvedStoreName) {
      try {
        await createCommunityPost({
          content:
            cleanReviewText ||
            `Just ordered from ${resolvedStoreName}! Rated ${payload.foodRating}/5 stars. Highly recommended!`,
          taggedRestaurant: resolvedStoreName,
          rating: payload.foodRating,
        });
      } catch (communityErr) {
        console.warn("[services/reviews] Community post creation failed non-fatally:", communityErr);
      }
    }
  }

  return {
    id: data.id,
    orderId: data.order_id,
    customerId: data.customer_id,
    storeId: data.store_id,
    riderId: data.rider_id,
    foodRating: data.food_rating,
    riderRating: data.rider_rating,
    reviewText: data.review_text,
    riderCompliments: data.rider_compliments || [],
    postedToCommunity: data.posted_to_community,
    createdAt: data.created_at,
  };
}

/**
 * Fetches reviews for multiple orders in a single batched query (eliminates N+1 loops).
 */
export async function fetchOrderReviewsBatch(
  orderIds: string[]
): Promise<Record<string, OrderReview>> {
  const uniqueIds = Array.from(new Set(orderIds.filter(Boolean)));
  if (uniqueIds.length === 0) return {};

  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from("order_reviews")
    .select("*")
    .in("order_id", uniqueIds);

  if (error || !data) {
    if (error) {
      console.error("[services/reviews] fetchOrderReviewsBatch error:", error);
    }
    return {};
  }

  const mapped: Record<string, OrderReview> = {};
  for (const row of data) {
    mapped[row.order_id] = {
      id: row.id,
      orderId: row.order_id,
      customerId: row.customer_id,
      storeId: row.store_id,
      riderId: row.rider_id,
      foodRating: row.food_rating,
      riderRating: row.rider_rating,
      reviewText: row.review_text,
      riderCompliments: row.rider_compliments || [],
      postedToCommunity: row.posted_to_community,
      createdAt: row.created_at,
    };
  }
  return mapped;
}

/**
 * Checks if a specific order has already been reviewed.
 */
export async function fetchOrderReview(orderId: string): Promise<OrderReview | null> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from("order_reviews")
    .select("*")
    .eq("order_id", orderId)
    .maybeSingle();

  if (error) {
    console.error("[services/reviews] fetchOrderReview error:", error);
    return null;
  }

  if (!data) return null;

  return {
    id: data.id,
    orderId: data.order_id,
    customerId: data.customer_id,
    storeId: data.store_id,
    riderId: data.rider_id,
    foodRating: data.food_rating,
    riderRating: data.rider_rating,
    reviewText: data.review_text,
    riderCompliments: data.rider_compliments || [],
    postedToCommunity: data.posted_to_community,
    createdAt: data.created_at,
  };
}

/**
 * Aggregates courier compliment occurrences from review records.
 */
export function aggregateCompliments(
  reviewsList: Array<{ rider_compliments?: string[] | null }>
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const row of reviewsList) {
    if (Array.isArray(row.rider_compliments)) {
      for (const comp of row.rider_compliments) {
        if (typeof comp === "string" && comp.trim()) {
          counts[comp] = (counts[comp] || 0) + 1;
        }
      }
    }
  }
  return counts;
}

/**
 * Fetches aggregate rating statistics and customer compliments for an independent courier.
 */
export async function fetchRiderRatingSummary(riderId: string): Promise<RiderRatingSummary> {
  const supabase = getSupabaseClient("rider");

  // Primary: direct query to gather ratings and compliment tags
  const { data, error } = await supabase
    .from("order_reviews")
    .select("rider_rating, rider_compliments")
    .eq("rider_id", riderId);

  if (error || !data || data.length === 0) {
    // Secondary fallback: RPC if available
    try {
      const { data: rpcData, error: rpcErr } = await supabase.rpc("get_rider_rating_summary", {
        p_rider_id: riderId,
      });
      if (!rpcErr && rpcData) {
        const parsed = rpcData as { average_rating?: number; total_reviews?: number };
        return {
          averageRating: Number(parsed.average_rating ?? 0),
          totalReviews: Number(parsed.total_reviews ?? 0),
          compliments: {},
        };
      }
    } catch (rpcErr) {
      console.warn("[services/reviews] get_rider_rating_summary RPC notice:", rpcErr);
    }

    return { averageRating: 0, totalReviews: 0, compliments: {} };
  }

  const ratings = data
    .map((d) => d.rider_rating)
    .filter((r): r is number => typeof r === "number");
  const summary = computeRatingSummary(ratings);
  const compliments = aggregateCompliments(data);

  return {
    ...summary,
    compliments,
  };
}

export interface StoreReviewItem {
  id: string;
  orderId: string;
  customerId: string;
  customerName: string;
  foodRating: number;
  reviewText: string | null;
  postedToCommunity: boolean;
  createdAt: string;
}

export interface StoreDetailedRatingSummary {
  averageRating: number;
  totalReviews: number;
  starCounts: {
    5: number;
    4: number;
    3: number;
    2: number;
    1: number;
  };
  starPercentages: {
    5: number;
    4: number;
    3: number;
    2: number;
    1: number;
  };
  positivePercentage: number;
}

/**
 * Computes detailed star rating breakdown (5★ to 1★), percentage distribution,
 * and overall customer sentiment from a list of numerical ratings.
 */
export function computeStoreDetailedRatingSummary(ratings: number[]): StoreDetailedRatingSummary {
  const valid = ratings.filter((r) => typeof r === "number" && r >= 1 && r <= 5);
  const total = valid.length;
  const starCounts = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };

  for (const r of valid) {
    const star = Math.round(r) as 1 | 2 | 3 | 4 | 5;
    if (star in starCounts) {
      starCounts[star]++;
    }
  }

  const starPercentages = {
    5: total > 0 ? Math.round((starCounts[5] / total) * 100) : 0,
    4: total > 0 ? Math.round((starCounts[4] / total) * 100) : 0,
    3: total > 0 ? Math.round((starCounts[3] / total) * 100) : 0,
    2: total > 0 ? Math.round((starCounts[2] / total) * 100) : 0,
    1: total > 0 ? Math.round((starCounts[1] / total) * 100) : 0,
  };

  const positiveCount = starCounts[5] + starCounts[4];
  const positivePercentage = total > 0 ? Math.round((positiveCount / total) * 100) : 0;
  const summary = computeRatingSummary(valid);

  return {
    averageRating: summary.averageRating,
    totalReviews: total,
    starCounts,
    starPercentages,
    positivePercentage,
  };
}

/**
 * Fetches all customer reviews submitted for a store, ordered by newest first.
 */
export async function fetchStoreReviews(
  storeId: string,
  scope: AuthPortalScope = "customer"
): Promise<StoreReviewItem[]> {
  const supabase = getSupabaseClient(scope);

  try {
    const { data: rpcData, error: rpcError } = await (supabase as any).rpc(
      "get_store_reviews_with_authors",
      { p_store_id: storeId }
    );
    if (!rpcError && Array.isArray(rpcData)) {
      return rpcData.map((r: any) => ({
        id: r.id,
        orderId: r.order_id,
        customerId: r.customer_id,
        customerName: r.author_name || "Mati Diner",
        foodRating: r.food_rating,
        reviewText: r.review_text,
        postedToCommunity: Boolean(r.posted_to_community),
        createdAt: r.created_at,
      }));
    }
  } catch (rpcErr) {
    console.warn("[services/reviews] get_store_reviews_with_authors fallback:", rpcErr);
  }

  try {
    const { data, error } = await supabase
      .from("order_reviews")
      .select("id, order_id, customer_id, food_rating, review_text, posted_to_community, created_at, profiles:customer_id(display_name)")
      .eq("store_id", storeId)
      .order("created_at", { ascending: false });

    if (!error && data) {
      return (data as any[]).map((r) => {
        const profile = Array.isArray(r.profiles) ? r.profiles[0] : r.profiles;
        const name = profile?.display_name || "Mati Diner";
        return {
          id: r.id,
          orderId: r.order_id,
          customerId: r.customer_id,
          customerName: name,
          foodRating: r.food_rating,
          reviewText: r.review_text,
          postedToCommunity: Boolean(r.posted_to_community),
          createdAt: r.created_at,
        };
      });
    }
  } catch (err) {
    console.warn("[services/reviews] fetchStoreReviews joined query failed, retrying simple:", err);
  }

  // Graceful fallback without foreign key join, then batch-lookup customer display_name
  const { data: rawData, error: rawError } = await supabase
    .from("order_reviews")
    .select("id, order_id, customer_id, food_rating, review_text, posted_to_community, created_at")
    .eq("store_id", storeId)
    .order("created_at", { ascending: false });

  if (rawError || !rawData) {
    return [];
  }

  const customerNameById = new Map<string, string>();
  const customerIds = Array.from(
    new Set(rawData.map((r) => r.customer_id).filter((id): id is string => Boolean(id)))
  );
  if (customerIds.length > 0) {
    try {
      const { data: profRows } = await supabase
        .from("profiles")
        .select("id, display_name")
        .in("id", customerIds);
      for (const p of (profRows || []) as Array<{ id: string; display_name?: string | null }>) {
        if (p.id && p.display_name) {
          customerNameById.set(p.id, p.display_name);
        }
      }
    } catch {
      // Keep non-blocking fallback
    }
  }

  return rawData.map((r) => ({
    id: r.id,
    orderId: r.order_id,
    customerId: r.customer_id,
    customerName: customerNameById.get(r.customer_id) || "Mati Diner",
    foodRating: r.food_rating,
    reviewText: r.review_text,
    postedToCommunity: Boolean(r.posted_to_community),
    createdAt: r.created_at,
  }));
}

/**
 * Fetches detailed aggregate star ratings and counts for a store.
 */
export async function fetchStoreDetailedRatingSummary(
  storeId: string
): Promise<StoreDetailedRatingSummary> {
  const supabase = getSupabaseClient("merchant");
  const { data, error } = await supabase
    .from("order_reviews")
    .select("food_rating")
    .eq("store_id", storeId);

  if (error || !data) {
    return computeStoreDetailedRatingSummary([]);
  }

  const ratings = data
    .map((d) => d.food_rating)
    .filter((r): r is number => typeof r === "number");
  return computeStoreDetailedRatingSummary(ratings);
}

/**
 * Fetches aggregate rating statistics for a store.
 */
export async function fetchStoreRatingSummary(storeId: string): Promise<RatingSummary> {
  const supabase = getSupabaseClient();

  try {
    const { data, error } = await supabase.rpc("get_store_rating_summary", {
      p_store_id: storeId,
    });
    if (!error && data) {
      const parsed = data as { average_rating?: number; total_reviews?: number };
      return {
        averageRating: Number(parsed.average_rating ?? 0),
        totalReviews: Number(parsed.total_reviews ?? 0),
      };
    }
  } catch (rpcErr) {
    console.warn("[services/reviews] get_store_rating_summary RPC failed, falling back to query:", rpcErr);
  }

  const { data, error } = await supabase
    .from("order_reviews")
    .select("food_rating")
    .eq("store_id", storeId);

  if (error || !data) {
    return { averageRating: 0, totalReviews: 0 };
  }

  const ratings = data.map((d) => d.food_rating).filter((r): r is number => typeof r === "number");
  return computeRatingSummary(ratings);
}

// ============================================================================
// PER-MENU-ITEM (DISH) RATINGS & REVIEWS
// ============================================================================

export interface MenuItemReviewItem {
  id: string;
  menuItemId: string;
  storeId: string;
  customerId: string;
  customerName: string;
  orderId?: string | null;
  rating: number;
  comment?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SubmitMenuItemRatingPayload {
  menuItemId: string;
  storeId: string;
  rating: number; // 1 to 5
  comment?: string;
  orderId?: string | null;
}

/**
 * Pure aggregator that computes average rating and review count per menu item ID.
 */
export function computeMenuItemRatingsMap(
  rows: Array<{ menu_item_id: string; rating: number }>
): Record<string, RatingSummary> {
  const buckets = new Map<string, number[]>();
  for (const row of rows) {
    if (!row.menu_item_id || !validateStarRating(row.rating)) continue;
    const list = buckets.get(row.menu_item_id) || [];
    list.push(row.rating);
    buckets.set(row.menu_item_id, list);
  }
  const result: Record<string, RatingSummary> = {};
  buckets.forEach((ratings, menuItemId) => {
    result[menuItemId] = computeRatingSummary(ratings);
  });
  return result;
}

/**
 * Returns the list of menu_item_id values that the signed-in customer has
 * actually ordered and received (`status = 'delivered'`).
 */
export async function fetchCustomerPurchasedMenuItemIds(
  storeId?: string
): Promise<string[]> {
  try {
    const supabase = getSupabaseClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();

    if (!session?.user) return [];

    let query = supabase
      .from("orders")
      .select("id, order_items(menu_item_id)")
      .eq("customer_id", session.user.id)
      .eq("status", "delivered");

    if (storeId) {
      query = query.eq("store_id", storeId);
    }

    const { data, error } = await query;
    if (error || !data) return [];

    const ids = new Set<string>();
    for (const order of data as Array<{ order_items?: Array<{ menu_item_id?: string | null }> }>) {
      for (const item of order.order_items || []) {
        if (item.menu_item_id) {
          ids.add(item.menu_item_id);
        }
      }
    }
    return Array.from(ids);
  } catch {
    return [];
  }
}

/**
 * Checks whether the signed-in customer has ordered and received a specific dish.
 */
export async function hasCustomerPurchasedMenuItem(
  menuItemId: string
): Promise<boolean> {
  if (!menuItemId) return false;
  const purchased = await fetchCustomerPurchasedMenuItemIds();
  return purchased.includes(menuItemId);
}

/**
 * Fetches the signed-in customer's own dish ratings for Opt-In Personalization.
 */
export async function fetchCustomerMenuItemRatings(): Promise<
  Array<{
    menuItemId: string;
    storeId: string;
    rating: number;
    category?: string | null;
    dishName?: string | null;
    ratedAt?: string | null;
  }>
> {
  try {
    const supabase = getSupabaseClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session?.user) return [];

    const { data, error } = await supabase
      .from("menu_item_reviews")
      .select("menu_item_id, store_id, rating, created_at, menu_items(name, category)")
      .eq("customer_id", session.user.id);

    if (error || !data) return [];
    return (data as any[]).map((row) => ({
      menuItemId: row.menu_item_id,
      storeId: row.store_id,
      rating: row.rating,
      category: Array.isArray(row.menu_items)
        ? row.menu_items[0]?.category || null
        : row.menu_items?.category || null,
      dishName: Array.isArray(row.menu_items)
        ? row.menu_items[0]?.name || null
        : row.menu_items?.name || null,
      ratedAt: row.created_at || null,
    }));
  } catch {
    return [];
  }
}

/**
 * Submits or updates the signed-in customer's rating for a specific menu item.
 * Enforces verified-buyer eligibility: only diners who ordered & received the dish can rate it.
 */
export async function submitMenuItemRating(
  payload: SubmitMenuItemRatingPayload
): Promise<MenuItemReviewItem> {
  if (!validateStarRating(payload.rating)) {
    throw new Error("Dish rating must be an integer between 1 and 5 stars.");
  }
  if (!payload.menuItemId || !payload.storeId) {
    throw new Error("Missing menu item or store identifier.");
  }

  const supabase = getSupabaseClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session?.user) {
    throw new Error("Please sign in to rate this dish.");
  }

  const verifiedBuyer = await hasCustomerPurchasedMenuItem(payload.menuItemId);
  if (!verifiedBuyer) {
    throw new Error("Only diners who have ordered and received this dish can rate it.");
  }

  const cleanComment = payload.comment?.trim().slice(0, 300) || null;
  const nowIso = new Date().toISOString();

  const { data, error } = await supabase
    .from("menu_item_reviews")
    .upsert(
      {
        menu_item_id: payload.menuItemId,
        store_id: payload.storeId,
        customer_id: session.user.id,
        order_id: payload.orderId || null,
        rating: payload.rating,
        comment: cleanComment,
        updated_at: nowIso,
      },
      { onConflict: "customer_id,menu_item_id" }
    )
    .select("*")
    .single();

  if (error || !data) {
    throw new Error(error?.message || "Failed to save dish rating.");
  }

  return {
    id: data.id,
    menuItemId: data.menu_item_id,
    storeId: data.store_id,
    customerId: data.customer_id,
    customerName: "You",
    orderId: data.order_id,
    rating: data.rating,
    comment: data.comment,
    createdAt: data.created_at,
    updatedAt: data.updated_at,
  };
}

/**
 * Batch-submits dish ratings for items included in a delivered order.
 */
export async function submitOrderMenuItemRatings(
  orderId: string,
  storeId: string,
  items: Array<{ menuItemId: string; rating: number; comment?: string }>
): Promise<void> {
  const validItems = items.filter(
    (item) => Boolean(item.menuItemId) && validateStarRating(item.rating)
  );
  if (validItems.length === 0) return;

  const supabase = getSupabaseClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.user) return;

  const nowIso = new Date().toISOString();
  const rows = validItems.map((item) => ({
    menu_item_id: item.menuItemId,
    store_id: storeId,
    customer_id: session.user.id,
    order_id: orderId,
    rating: item.rating,
    comment: item.comment?.trim().slice(0, 300) || null,
    updated_at: nowIso,
  }));

  const { error } = await supabase
    .from("menu_item_reviews")
    .upsert(rows, { onConflict: "customer_id,menu_item_id" });

  if (error) {
    console.warn("[services/reviews] submitOrderMenuItemRatings notice:", error.message);
  }
}

/**
 * Fetches all customer reviews for a specific menu item, newest first.
 */
export async function fetchMenuItemReviews(
  menuItemId: string,
  scope: AuthPortalScope = "customer"
): Promise<MenuItemReviewItem[]> {
  if (!menuItemId) return [];
  const supabase = getSupabaseClient(scope);

  try {
    const { data: rpcData, error: rpcError } = await (supabase as any).rpc(
      "get_menu_item_reviews_with_authors",
      { p_menu_item_id: menuItemId }
    );
    if (!rpcError && Array.isArray(rpcData)) {
      return rpcData.map((row: any) => ({
        id: row.id,
        menuItemId: row.menu_item_id,
        storeId: row.store_id,
        customerId: row.customer_id,
        customerName: row.author_name || "Mati Diner",
        orderId: row.order_id,
        rating: row.rating,
        comment: row.comment,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }));
    }
  } catch (rpcErr) {
    console.warn("[services/reviews] get_menu_item_reviews_with_authors fallback:", rpcErr);
  }

  try {
    const { data, error } = await supabase
      .from("menu_item_reviews")
      .select("id, menu_item_id, store_id, customer_id, order_id, rating, comment, created_at, updated_at, profiles:customer_id(display_name)")
      .eq("menu_item_id", menuItemId)
      .order("updated_at", { ascending: false })
      .limit(50);

    if (!error && data) {
      return data.map((row: any) => {
        const profile = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
        return {
          id: row.id,
          menuItemId: row.menu_item_id,
          storeId: row.store_id,
          customerId: row.customer_id,
          customerName: profile?.display_name || "Mati Diner",
          orderId: row.order_id,
          rating: row.rating,
          comment: row.comment,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        };
      });
    }
  } catch (err) {
    console.warn("[services/reviews] fetchMenuItemReviews joined query failed, retrying simple:", err);
  }

  const { data: rawData, error: rawError } = await supabase
    .from("menu_item_reviews")
    .select("id, menu_item_id, store_id, customer_id, order_id, rating, comment, created_at, updated_at")
    .eq("menu_item_id", menuItemId)
    .order("updated_at", { ascending: false })
    .limit(50);

  if (rawError || !rawData) {
    return [];
  }

  return rawData.map((row) => ({
    id: row.id,
    menuItemId: row.menu_item_id,
    storeId: row.store_id,
    customerId: row.customer_id,
    customerName: "Mati Diner",
    orderId: row.order_id,
    rating: row.rating,
    comment: row.comment,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

/**
 * Fetches aggregate ratings (average + count) for menu items.
 */
export async function fetchMenuItemRatingsMap(
  menuItemIds?: string[]
): Promise<Record<string, RatingSummary>> {
  try {
    const supabase = getSupabaseClient();
    let query = supabase
      .from("menu_item_reviews")
      .select("menu_item_id, rating");

    if (Array.isArray(menuItemIds) && menuItemIds.length > 0) {
      query = query.in("menu_item_id", menuItemIds);
    }

    const { data, error } = await query;
    if (error || !data) return {};

    return computeMenuItemRatingsMap(
      data as Array<{ menu_item_id: string; rating: number }>
    );
  } catch {
    return {};
  }
}
