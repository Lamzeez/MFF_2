import { getSupabaseClient } from "../lib/supabase/client";
import type { Database } from "../types/database";
import type { AuthPortalScope } from "../types/auth";
import type { FoodItem, RestaurantProfile, Store, MenuItem, MenuItemEdit } from "../types/restaurant";
import { parsePostGisPoint, MATI_CITY_HALL_COORDS } from "../lib/geo-serviceability";
import { RatingSummary, computeMenuItemRatingsMap, fetchStoreRatingSummary } from "./reviews";
import { resolveStoreSubscriptionSummary } from "../lib/subscription-tiers";

export const CATEGORIES = [
  "All",
  "Meals",
  "Seafood",
  "BBQ & Grill",
  "Merienda",
  "Beverages",
  "Halal",
  "Non-Halal",
  "Salad",
  "Meat",
] as const;

/** Menu item categories (standardized across stores & items). */
export const MENU_ITEM_CATEGORIES = [
  "Meals",
  "Seafood",
  "BBQ & Grill",
  "Merienda",
  "Beverages",
  "Halal",
  "Non-Halal",
  "Salad",
  "Meat",
] as const;

/**
 * Pure helper that checks whether a dish's category is missing from a store's
 * current categories list and returns the merged canonical categories array.
 */
export function mergeStoreCategoriesWithItemCategory(
  currentCategories: readonly string[] | null | undefined,
  itemCategory: string | null | undefined
): { nextCategories: string[]; addedCategory: string | null } {
  const canonicalLookup = new Map<string, string>(
    MENU_ITEM_CATEGORIES.map((cat) => [cat.toLowerCase(), cat])
  );

  const normalizedCurrent: string[] = [];
  for (const raw of currentCategories || []) {
    if (typeof raw !== "string") continue;
    const match = canonicalLookup.get(raw.trim().toLowerCase());
    if (match && !normalizedCurrent.includes(match)) {
      normalizedCurrent.push(match);
    }
  }

  const trimmedItem = (itemCategory || "").trim();
  const canonicalItem = canonicalLookup.get(trimmedItem.toLowerCase());
  if (!canonicalItem) {
    return { nextCategories: normalizedCurrent, addedCategory: null };
  }

  if (normalizedCurrent.includes(canonicalItem)) {
    return { nextCategories: normalizedCurrent, addedCategory: null };
  }

  return {
    nextCategories: [...normalizedCurrent, canonicalItem],
    addedCategory: canonicalItem,
  };
}

export interface LiveStoreProfile extends RestaurantProfile {
  id: string;
  slug: string;
  categories: string[];
  barangay: string;
  approvalStatus: string;
  deliveryEnabled: boolean;
  latitude: number;
  longitude: number;
  deliveryRadiusKm: number;
  isOpen: boolean;
  cover_image_url?: string;
  logo_url?: string;
  store_instapay_qr_url?: string | null;
  gallery_urls?: string[];
  operating_hours?: string;
  subscription_tier?: string;
  subscription_status?: string;
  trial_started_at?: string | null;
  trial_ends_at?: string | null;
  subscribed_at?: string | null;
  table_capacity?: number;
  reservations_enabled?: boolean;
  vouchersEnabled?: boolean;
  vouchers_enabled?: boolean;
  no_show_food_policy?: string;
  checkin_qr_token?: string | null;
  checkin_qr_generated_at?: string | null;
  tax_classification?: "non_vat" | "vat_registered";
  tax_tin?: string | null;
  bir_cor_url?: string | null;
  tax_verified?: boolean;
}

const STORE_IMAGES: Record<string, string> = {
  "mama-lettys-karenderia": "https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=800&auto=format&fit=crop&q=80",
  "mati-baywalk-seafood-grill": "https://images.unsplash.com/photo-1534422298391-e4f8c172dddb?w=800&auto=format&fit=crop&q=80",
  "subangan-street-grills": "https://images.unsplash.com/photo-1555939594-58d7cb561ad1?w=800&auto=format&fit=crop&q=80",
  "dahican-beach-bites": "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?w=800&auto=format&fit=crop&q=80",
  "aling-nenas-kitchen": "https://images.unsplash.com/photo-1547592180-85f173990554?w=800&auto=format&fit=crop&q=80",
};

function getDishImage(name: string, category: string): string {
  const n = name.toLowerCase();
  if (n.includes("humba")) return "https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=500&auto=format&fit=crop&q=80";
  if (n.includes("tinola")) return "https://images.unsplash.com/photo-1547592180-85f173990554?w=500&auto=format&fit=crop&q=80";
  if (n.includes("bulalo")) return "https://images.unsplash.com/photo-1547592180-85f173990554?w=500&auto=format&fit=crop&q=80";
  if (n.includes("tuna")) return "https://images.unsplash.com/photo-1519708227418-c8fd9a32b7a2?w=500&auto=format&fit=crop&q=80";
  if (n.includes("squid") || n.includes("lapu")) return "https://images.unsplash.com/photo-1565680018434-b513d5e5fd47?w=500&auto=format&fit=crop&q=80";
  if (n.includes("bbq") || n.includes("skewer") || n.includes("isaw")) return "https://images.unsplash.com/photo-1555939594-58d7cb561ad1?w=500&auto=format&fit=crop&q=80";
  if (n.includes("inasal")) return "https://images.unsplash.com/photo-1598515214211-89d3c73ae83b?w=500&auto=format&fit=crop&q=80";
  if (n.includes("kinilaw")) return "https://images.unsplash.com/photo-1534422298391-e4f8c172dddb?w=500&auto=format&fit=crop&q=80";
  if (n.includes("smoothie") || n.includes("shake") || n.includes("halo")) return "https://images.unsplash.com/photo-1546173159-315724a31696?w=500&auto=format&fit=crop&q=80";
  if (category === "Seafood") return "https://images.unsplash.com/photo-1534422298391-e4f8c172dddb?w=500&auto=format&fit=crop&q=80";
  if (category === "BBQ & Grill") return "https://images.unsplash.com/photo-1555939594-58d7cb561ad1?w=500&auto=format&fit=crop&q=80";
  return "https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=500&auto=format&fit=crop&q=80";
}

/** Map database Store row into consumer presentation model */
export function mapStoreToProfile(
  store: Store,
  ratingSummary?: RatingSummary,
  bookedTablesCount: number = 0
): LiveStoreProfile {
  const explicitCategories = Array.isArray(store.categories)
    ? store.categories
        .filter((c) => typeof c === "string" && c.trim().length > 0)
        .filter((c) => c.trim().toLowerCase() !== "karenderias")
    : [];

  let fallbackCategory = "Meals";
  const desc = (store.description + " " + store.name).toLowerCase();
  if (desc.includes("seafood") || desc.includes("tuna") || desc.includes("fish")) {
    fallbackCategory = "Seafood";
  } else if (desc.includes("grill") || desc.includes("bbq") || desc.includes("skewer")) {
    fallbackCategory = "BBQ & Grill";
  } else if (desc.includes("beach") || desc.includes("shake") || desc.includes("smoothie")) {
    fallbackCategory = "Merienda";
  } else if (desc.includes("drink") || desc.includes("coffee") || desc.includes("beverage")) {
    fallbackCategory = "Beverages";
  }

  const categories = explicitCategories.length > 0 ? explicitCategories : [fallbackCategory];
  const primaryCategory = categories[0];
  const category = categories.join(" · ");

  let emoji = "🍲";
  let bgColor = "#FED7AA";
  if (primaryCategory === "Seafood") {
    emoji = "🐟";
    bgColor = "#BAE6FD";
  } else if (primaryCategory === "BBQ & Grill") {
    emoji = "🍢";
    bgColor = "#FECDD3";
  } else if (primaryCategory === "Merienda") {
    emoji = "🏖️";
    bgColor = "#DDD6FE";
  } else if (primaryCategory === "Beverages") {
    emoji = "🥤";
    bgColor = "#CFFAFE";
  }

  const imageUrl = store.cover_image_url || STORE_IMAGES[store.slug] || "https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=800&auto=format&fit=crop&q=80";

  const parsedCoords = parsePostGisPoint(store.location);
  const latitude = parsedCoords?.latitude ?? MATI_CITY_HALL_COORDS.latitude;
  const longitude = parsedCoords?.longitude ?? MATI_CITY_HALL_COORDS.longitude;
  const isCoastal = (store.barangay || "").toLowerCase().includes("dahican") ||
    (store.name || "").toLowerCase().includes("dahican");
  const deliveryRadiusKm = isCoastal ? 12.0 : 6.0;

  let ratingStr = "";
  let reviewsCount = 0;
  if (ratingSummary && ratingSummary.totalReviews > 0) {
    ratingStr = ratingSummary.averageRating.toFixed(1);
    reviewsCount = ratingSummary.totalReviews;
  }

  const subSummary = resolveStoreSubscriptionSummary({
    subscriptionTier: store.subscription_tier,
    subscriptionStatus: store.subscription_status,
    trialStartedAt: store.trial_started_at,
    trialEndsAt: store.trial_ends_at,
    subscribedAt: store.subscribed_at,
  });

  const isTemporarilyOffline = subSummary.isTemporarilyOffline;
  const isGracePeriod = subSummary.isGracePeriod;
  const effectiveIsOpen = isTemporarilyOffline ? false : (store.is_open ?? true);
  const effectivePromo = isTemporarilyOffline ? "Temporarily Offline" : undefined;

  const rawCapacity = typeof (store as any).table_capacity === "number" ? (store as any).table_capacity : 8;
  const rawReservationsEnabled = typeof (store as any).reservations_enabled === "boolean" ? (store as any).reservations_enabled : true;
  const availableTables = rawReservationsEnabled
    ? Math.max(0, rawCapacity - Math.max(0, bookedTablesCount))
    : 0;

  return {
    id: store.id,
    name: store.name,
    slug: store.slug,
    category,
    categories,
    rating: ratingStr,
    address: store.address_text,
    phone: store.public_phone || "Mati City",
    hours: store.operating_hours || "7:30 AM - 9:00 PM Daily",
    availableTables,
    tableCapacity: rawCapacity,
    reservationsEnabled: rawReservationsEnabled,
    table_capacity: rawCapacity,
    reservations_enabled: rawReservationsEnabled,
    vouchersEnabled: Boolean((store as { vouchers_enabled?: unknown }).vouchers_enabled),
    vouchers_enabled: Boolean((store as { vouchers_enabled?: unknown }).vouchers_enabled),
    no_show_food_policy:
      (store as { no_show_food_policy?: unknown }).no_show_food_policy === "driver_keeps_small_orders"
        ? "driver_keeps_small_orders"
        : "dispose_after_photo",
    tax_classification:
      (store as { tax_classification?: unknown }).tax_classification === "vat_registered"
        ? "vat_registered"
        : "non_vat",
    tax_tin: ((store as { tax_tin?: unknown }).tax_tin as string | null) ?? null,
    bir_cor_url: ((store as { bir_cor_url?: unknown }).bir_cor_url as string | null) ?? null,
    tax_verified: Boolean((store as { tax_verified?: unknown }).tax_verified),
    emoji,
    description: store.description,
    reviews: reviewsCount,
    deliveryFee: store.delivery_enabled && !isTemporarilyOffline ? 35 : 0,
    deliveryTime: "",
    promo: effectivePromo,
    bgColor,
    imageUrl,
    logoUrl: store.logo_url || undefined,
    barangay: store.barangay,
    approvalStatus: store.approval_status,
    deliveryEnabled: isTemporarilyOffline ? false : store.delivery_enabled,
    latitude,
    longitude,
    deliveryRadiusKm,
    isOpen: effectiveIsOpen,
    isTemporarilyOffline,
    isGracePeriod,
    cover_image_url: store.cover_image_url || undefined,
    logo_url: store.logo_url || undefined,
    store_instapay_qr_url: (store as any).store_instapay_qr_url ?? null,
    gallery_urls: Array.isArray((store as { gallery_urls?: unknown }).gallery_urls)
      ? ((store as { gallery_urls?: string[] }).gallery_urls || [])
      : [],
    operating_hours: store.operating_hours || undefined,
    subscription_tier: store.subscription_tier || "basic",
    subscription_status: store.subscription_status || "trial",
    trial_started_at: store.trial_started_at ?? null,
    trial_ends_at: store.trial_ends_at ?? null,
    subscribed_at: store.subscribed_at ?? null,
    checkin_qr_token: (store as any).checkin_qr_token ?? null,
    checkin_qr_generated_at: (store as any).checkin_qr_generated_at ?? null,
  };
}

/** Map database MenuItem into consumer presentation model */
export function mapMenuItemToFoodItem(
  item: MenuItem,
  storeName: string = "Mati Restaurant",
  ratingSummary?: RatingSummary
): FoodItem {
  const storedCategory =
    typeof item.category === "string" && item.category.trim().length > 0
      ? item.category.trim()
      : null;

  let category = storedCategory || "Meals";
  if (!storedCategory) {
    const text = (item.name + " " + item.description).toLowerCase();
    if (text.includes("tuna") || text.includes("squid") || text.includes("kinilaw") || text.includes("fish")) {
      category = "Seafood";
    } else if (text.includes("bbq") || text.includes("inasal") || text.includes("isaw") || text.includes("skewer")) {
      category = "BBQ & Grill";
    } else if (text.includes("shake") || text.includes("smoothie") || text.includes("halo-halo") || text.includes("juice") || text.includes("iced")) {
      category = "Beverages";
    }
  }

  let emoji = "🍲";
  if (category === "Seafood") emoji = "🐟";
  else if (category === "BBQ & Grill") emoji = "🍢";
  else if (category === "Beverages") emoji = "🥤";

  // Derive stable numeric ID from uuid
  const numericId =
    Math.abs(
      item.id
        .slice(0, 8)
        .split("")
        .reduce((acc, char) => (acc * 31 + char.charCodeAt(0)) | 0, 0)
    ) % 100000;

  const rawGallery = Array.isArray((item as any).image_urls)
    ? ((item as any).image_urls as unknown[])
        .filter((u): u is string => typeof u === "string" && u.trim().length > 0)
        .map((u) => u.trim())
    : [];
  const primaryFromRow = item.image_url && item.image_url.trim() ? item.image_url.trim() : "";
  const dedupedGallery = Array.from(
    new Set(primaryFromRow ? [primaryFromRow, ...rawGallery] : rawGallery)
  );
  const imageUrl = dedupedGallery[0] || getDishImage(item.name, category);
  const imageUrls = dedupedGallery.length > 0 ? dedupedGallery : [imageUrl];

  const hasDishRatings = Boolean(ratingSummary && ratingSummary.totalReviews > 0);
  const allergyCaution =
    typeof (item as any).allergy_caution === "string" && (item as any).allergy_caution.trim()
      ? (item as any).allergy_caution.trim()
      : undefined;
  const servingSize =
    typeof (item as any).serving_size === "string" && (item as any).serving_size.trim()
      ? (item as any).serving_size.trim()
      : undefined;

  return {
    id: numericId,
    name: item.name,
    store: storeName,
    storeId: item.store_id,
    menuItemId: item.id,
    price: Math.round(item.price_centavos / 100),
    available: item.is_available,
    category,
    rating: hasDishRatings ? ratingSummary!.averageRating.toFixed(1) : "",
    reviewCount: hasDishRatings ? ratingSummary!.totalReviews : 0,
    deliveryTime: "",
    emoji,
    description: item.description,
    allergyCaution,
    servingSize,
    imageUrl,
    imageUrls,
    modifiers: Array.isArray((item as any).modifiers) ? (item as any).modifiers : undefined,
  };
}

export async function fetchLiveStores(): Promise<LiveStoreProfile[]> {
  try {
    const client = getSupabaseClient();
    const { data: stores, error } = await client
      .from("stores")
      .select("*")
      .in("approval_status", ["approved", "pending"])
      .is("archived_at", null)
      .order("name");

    if (error || !stores) return [];

    // Query live aggregate ratings from order_reviews
    const ratingMap = new Map<string, { count: number; sum: number }>();
    try {
      const { data: reviewsData } = await client
        .from("order_reviews")
        .select("store_id, food_rating");

      if (reviewsData && Array.isArray(reviewsData)) {
        for (const rev of reviewsData) {
          if (rev.store_id && typeof rev.food_rating === "number") {
            const curr = ratingMap.get(rev.store_id) || { count: 0, sum: 0 };
            curr.count += 1;
            curr.sum += rev.food_rating;
            ratingMap.set(rev.store_id, curr);
          }
        }
      }
    } catch (revErr) {
      console.warn("[services/catalog] order_reviews lookup notice:", revErr);
    }

    // Query today's confirmed table reservations to compute live available tables
    const bookedTablesMap = new Map<string, number>();
    try {
      const now = new Date();
      const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
      const { data: resData } = await client
        .from("table_reservations")
        .select("store_id, status, reservation_date")
        .eq("status", "confirmed")
        .eq("reservation_date", todayIso);

      if (resData && Array.isArray(resData)) {
        for (const row of resData) {
          if (row.store_id) {
            bookedTablesMap.set(row.store_id, (bookedTablesMap.get(row.store_id) || 0) + 1);
          }
        }
      }
    } catch (resErr) {
      console.warn("[services/catalog] table_reservations lookup notice:", resErr);
    }

    return stores.map((store) => {
      const stats = ratingMap.get(store.id);
      const summary: RatingSummary = stats && stats.count > 0
        ? { averageRating: Number((stats.sum / stats.count).toFixed(1)), totalReviews: stats.count }
        : { averageRating: 0, totalReviews: 0 };
      const bookedCount = bookedTablesMap.get(store.id) || 0;
      return mapStoreToProfile(store, summary, bookedCount);
    });
  } catch {
    return [];
  }
}

export async function fetchLiveMenuItems(): Promise<FoodItem[]> {
  try {
    const client = getSupabaseClient();
    const { data, error } = await client
      .from("menu_items")
      .select("*, stores(name)")
      .eq("is_published", true)
      .is("archived_at", null)
      .order("name");

    if (error || !data) return [];

    let ratingsMap: Record<string, RatingSummary> = {};
    try {
      const { data: revData } = await client
        .from("menu_item_reviews")
        .select("menu_item_id, rating");
      if (revData && Array.isArray(revData)) {
        ratingsMap = computeMenuItemRatingsMap(
          revData as Array<{ menu_item_id: string; rating: number }>
        );
      }
    } catch {
      // Degrade gracefully if dish ratings lookup fails
    }

    return data.map((row: any) => {
      const storeName = row.stores?.name || "Mati Kitchen";
      return mapMenuItemToFoodItem(row, storeName, ratingsMap[row.id]);
    });
  } catch {
    return [];
  }
}

export async function fetchStoreMenuItems(
  storeId: string,
  scope: AuthPortalScope = "merchant",
): Promise<FoodItem[]> {
  try {
    const client = getSupabaseClient(scope);
    const { data, error } = await client
      .from("menu_items")
      .select("*, stores(name)")
      .eq("store_id", storeId)
      .is("archived_at", null)
      .order("name");

    if (error || !data) return [];

    let ratingsMap: Record<string, RatingSummary> = {};
    try {
      const { data: revData } = await client
        .from("menu_item_reviews")
        .select("menu_item_id, rating")
        .eq("store_id", storeId);
      if (revData && Array.isArray(revData)) {
        ratingsMap = computeMenuItemRatingsMap(
          revData as Array<{ menu_item_id: string; rating: number }>
        );
      }
    } catch {
      // Degrade gracefully if dish ratings lookup fails
    }

    return data.map((row: any) => {
      const storeName = row.stores?.name || "Mati Kitchen";
      return mapMenuItemToFoodItem(row, storeName, ratingsMap[row.id]);
    });
  } catch {
    return [];
  }
}

export async function fetchStoreById(
  storeId: string,
  scope: AuthPortalScope = "merchant",
): Promise<LiveStoreProfile | null> {
  try {
    const client = getSupabaseClient(scope);
    const { data, error } = await client
      .from("stores")
      .select("*")
      .eq("id", storeId)
      .single();

    if (error || !data) return null;

    let summary: RatingSummary | undefined;
    try {
      summary = await fetchStoreRatingSummary(storeId);
    } catch {}

    return mapStoreToProfile(data, summary);
  } catch {
    return null;
  }
}

export async function updateMenuItemAvailability(
  menuItemId: string,
  isAvailable: boolean
): Promise<{ success: boolean; error?: string }> {
  try {
    const client = getSupabaseClient("merchant");
    const { error } = await client
      .from("menu_items")
      .update({ is_available: isAvailable })
      .eq("id", menuItemId);

    if (error) return { success: false, error: error.message };
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

export async function updateStoreProfile(
  storeId: string,
  updates: {
    name?: string;
    description?: string;
    public_phone?: string;
    address_text?: string;
    barangay?: string;
    delivery_enabled?: boolean;
    operating_hours?: string;
    cover_image_url?: string | null;
    logo_url?: string | null;
    store_instapay_qr_url?: string | null;
    gallery_urls?: string[];
    table_capacity?: number;
    reservations_enabled?: boolean;
    vouchers_enabled?: boolean;
    no_show_food_policy?: "dispose_after_photo" | "driver_keeps_small_orders";
    categories?: string[];
    latitude?: number;
    longitude?: number;
    location?: string;
  }
): Promise<{ success: boolean; error?: string }> {
  try {
    const client = getSupabaseClient("merchant");
    const { latitude, longitude, location, ...rest } = updates;
    const payload: Database["public"]["Tables"]["stores"]["Update"] & {
      gallery_urls?: string[];
    } = { ...rest };
    if (typeof location === "string" && location.trim().length > 0) {
      payload.location = location.trim();
    } else if (
      typeof latitude === "number" &&
      typeof longitude === "number" &&
      Number.isFinite(latitude) &&
      Number.isFinite(longitude)
    ) {
      payload.location = `SRID=4326;POINT(${Number(longitude.toFixed(6))} ${Number(latitude.toFixed(6))})`;
    }
    let { error } = await client
      .from("stores")
      .update(payload)
      .eq("id", storeId);

    // If schema cache hasn't registered new optional columns on remote Supabase yet, retry with core fields
    if (
      error &&
      error.message?.includes("Could not find the") &&
      (payload.table_capacity !== undefined ||
        payload.reservations_enabled !== undefined ||
        payload.no_show_food_policy !== undefined)
    ) {
      delete payload.table_capacity;
      delete payload.reservations_enabled;
      delete payload.no_show_food_policy;
      const retry = await client.from("stores").update(payload).eq("id", storeId);
      error = retry.error;
    }

    if (error) return { success: false, error: error.message };
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

/**
 * Ensures the store's `categories` array includes `itemCategory`.
 * If missing, appends it to `public.stores.categories` and returns the added category name.
 */
export async function ensureStoreCategoryIncludes(
  storeId: string,
  itemCategory: string
): Promise<{ addedCategory: string | null; categories: string[]; error?: string }> {
  try {
    const client = getSupabaseClient("merchant");
    const { data, error } = await client
      .from("stores")
      .select("categories")
      .eq("id", storeId)
      .single();

    if (error || !data) {
      return { addedCategory: null, categories: [], error: error?.message };
    }

    const currentCategories = Array.isArray((data as { categories?: unknown }).categories)
      ? ((data as { categories: string[] }).categories)
      : [];

    const { nextCategories, addedCategory } = mergeStoreCategoriesWithItemCategory(
      currentCategories,
      itemCategory
    );

    if (!addedCategory) {
      return { addedCategory: null, categories: nextCategories };
    }

    const updateRes = await updateStoreProfile(storeId, { categories: nextCategories });
    if (!updateRes.success) {
      return {
        addedCategory: null,
        categories: currentCategories,
        error: updateRes.error,
      };
    }

    return { addedCategory, categories: nextCategories };
  } catch (err: any) {
    return { addedCategory: null, categories: [], error: err?.message };
  }
}

export async function fetchUserStoreId(userId?: string): Promise<string | null> {
  if (!userId) return null;
  try {
    const client = getSupabaseClient("merchant");
    const { data } = await client
      .from("store_memberships")
      .select("store_id")
      .eq("user_id", userId)
      .eq("is_active", true)
      .limit(1)
      .maybeSingle();
    return data?.store_id || null;
  } catch {
    return null;
  }
}

export async function createStoreMenuItem(
  storeId: string,
  item: {
    name: string;
    price: number;
    category?: string;
    description?: string;
    allergyCaution?: string;
    servingSize?: string;
    imageUrl?: string;
    imageUrls?: string[];
    isAvailable?: boolean;
    modifiers?: import("../types/restaurant").DishModifierGroup[];
  }
): Promise<{
  success: boolean;
  data?: FoodItem;
  addedStoreCategory?: string | null;
  error?: string;
}> {
  try {
    const client = getSupabaseClient("merchant");
    const priceCentavos = Math.round(item.price * 100);
    const resolvedCategory = item.category?.trim() || "Meals";
    const cleanImageUrls = Array.isArray(item.imageUrls)
      ? Array.from(
          new Set(
            item.imageUrls
              .filter((u): u is string => typeof u === "string" && u.trim().length > 0)
              .map((u) => u.trim())
          )
        )
      : item.imageUrl?.trim()
        ? [item.imageUrl.trim()]
        : [];
    const primaryImageUrl = cleanImageUrls[0] || item.imageUrl?.trim() || null;

    const insertPayload: any = {
      store_id: storeId,
      name: item.name.trim(),
      price_centavos: priceCentavos,
      category: resolvedCategory,
      description: item.description?.trim() || "",
      allergy_caution: item.allergyCaution?.trim() || null,
      serving_size: item.servingSize?.trim() || null,
      image_url: primaryImageUrl,
      image_urls: cleanImageUrls,
      is_available: item.isAvailable ?? true,
      is_published: true,
    };
    if (item.modifiers && item.modifiers.length > 0) {
      insertPayload.modifiers = item.modifiers;
    }

    let res = await client
      .from("menu_items")
      .insert(insertPayload)
      .select("*, stores(name)")
      .single();

    // If modifiers column lacks grants or does not exist on remote schema, retry without modifiers
    if (
      res.error &&
      "modifiers" in insertPayload &&
      (res.error.message?.includes("modifiers") ||
        res.error.message?.toLowerCase().includes("permission denied"))
    ) {
      delete insertPayload.modifiers;
      res = await client
        .from("menu_items")
        .insert(insertPayload)
        .select("*, stores(name)")
        .single();
    }

    if (res.error) return { success: false, error: res.error.message };
    const storeName = (res.data as any)?.stores?.name || "Store";
    const mapped = mapMenuItemToFoodItem(res.data, storeName);
    if (item.modifiers && (!mapped.modifiers || mapped.modifiers.length === 0)) {
      mapped.modifiers = item.modifiers;
    }

    const syncRes = await ensureStoreCategoryIncludes(storeId, resolvedCategory);

    return {
      success: true,
      data: mapped,
      addedStoreCategory: syncRes.addedCategory,
    };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

export async function updateStoreMenuItem(
  menuItemId: string,
  updates: {
    name?: string;
    price?: number;
    category?: string;
    description?: string;
    allergyCaution?: string | null;
    servingSize?: string | null;
    imageUrl?: string | null;
    imageUrls?: string[];
    isAvailable?: boolean;
    modifiers?: import("../types/restaurant").DishModifierGroup[];
  }
): Promise<{
  success: boolean;
  data?: FoodItem;
  addedStoreCategory?: string | null;
  error?: string;
}> {
  try {
    const client = getSupabaseClient("merchant");
    const payload: any = {};
    if (updates.name !== undefined) payload.name = updates.name.trim();
    if (updates.price !== undefined) payload.price_centavos = Math.round(updates.price * 100);
    if (updates.category !== undefined) payload.category = updates.category.trim();
    if (updates.description !== undefined) payload.description = updates.description.trim();
    if (updates.allergyCaution !== undefined) {
      payload.allergy_caution = updates.allergyCaution?.trim() || null;
    }
    if (updates.servingSize !== undefined) {
      payload.serving_size = updates.servingSize?.trim() || null;
    }
    if (updates.imageUrls !== undefined) {
      const cleanUrls = Array.from(
        new Set(
          updates.imageUrls
            .filter((u): u is string => typeof u === "string" && u.trim().length > 0)
            .map((u) => u.trim())
        )
      );
      payload.image_urls = cleanUrls;
      payload.image_url = cleanUrls[0] || null;
    } else if (updates.imageUrl !== undefined) {
      payload.image_url = updates.imageUrl?.trim() || null;
    }
    if (updates.isAvailable !== undefined) payload.is_available = updates.isAvailable;
    if (updates.modifiers !== undefined) payload.modifiers = updates.modifiers;

    let res = await client
      .from("menu_items")
      .update(payload)
      .eq("id", menuItemId)
      .select("*, stores(name)")
      .single();

    // If modifiers column lacks grants or does not exist on remote schema, retry without modifiers
    if (
      res.error &&
      "modifiers" in payload &&
      (res.error.message?.includes("modifiers") ||
        res.error.message?.toLowerCase().includes("permission denied"))
    ) {
      delete payload.modifiers;
      res = await client
        .from("menu_items")
        .update(payload)
        .eq("id", menuItemId)
        .select("*, stores(name)")
        .single();
    }

    if (res.error) return { success: false, error: res.error.message };
    const storeName = (res.data as any)?.stores?.name || "Store";
    const mapped = mapMenuItemToFoodItem(res.data, storeName);
    if (updates.modifiers && (!mapped.modifiers || mapped.modifiers.length === 0)) {
      mapped.modifiers = updates.modifiers;
    }

    let addedStoreCategory: string | null = null;
    const itemStoreId = (res.data as { store_id?: string } | null)?.store_id;
    if (itemStoreId && updates.category) {
      const syncRes = await ensureStoreCategoryIncludes(itemStoreId, updates.category);
      addedStoreCategory = syncRes.addedCategory;
    }

    return {
      success: true,
      data: mapped,
      addedStoreCategory,
    };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

export async function archiveStoreMenuItem(
  menuItemId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const client = getSupabaseClient("merchant");
    const { error } = await client
      .from("menu_items")
      .update({
        archived_at: new Date().toISOString(),
        is_available: false,
        is_published: false,
      })
      .eq("id", menuItemId);

    if (error) return { success: false, error: error.message };
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

export async function selectMerchantSubscriptionPlan(
  storeId: string,
  tier: "basic" | "standard" | "commercial"
): Promise<{
  success: boolean;
  data?: {
    subscription_tier: string;
    subscription_status: string;
    trial_started_at: string | null;
    trial_ends_at: string | null;
    subscribed_at: string | null;
  };
  error?: string;
}> {
  try {
    const client = getSupabaseClient("merchant");
    const { data, error } = await client.rpc("merchant_select_subscription_plan", {
      p_store_id: storeId,
      p_tier: tier,
    });

    if (error) return { success: false, error: error.message };
    return {
      success: true,
      data: data as any,
    };
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to update subscription plan." };
  }
}

export function subscribeToStoreMenuItems(
  storeId: string,
  onChange: () => void
): () => void {
  const client = getSupabaseClient("merchant");
  const channel = client
    .channel(`store_menu_items_${storeId}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "menu_items",
        filter: `store_id=eq.${storeId}`,
      },
      () => {
        onChange();
      }
    )
    .subscribe();

  return () => {
    client.removeChannel(channel);
  };
}

export function subscribeToStores(onChange: () => void): () => void {
  const client = getSupabaseClient("customer");
  const channel = client
    .channel(`public_stores_changes_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "stores",
      },
      () => {
        onChange();
      }
    )
    .subscribe();

  return () => {
    client.removeChannel(channel);
  };
}

export function subscribeToAllMenuItems(onChange: () => void): () => void {
  const client = getSupabaseClient("customer");
  const channel = client
    .channel(`public_menu_items_changes_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "menu_items",
      },
      () => {
        onChange();
      }
    )
    .subscribe();

  return () => {
    client.removeChannel(channel);
  };
}

/**
 * Subscribes to live Supabase changes on order_reviews and table_reservations
 * so store ratings and available tables update in real time.
 */
export function subscribeToCatalogLiveSignals(onChange: () => void): () => void {
  const client = getSupabaseClient("customer");
  const channel = client
    .channel(`public_catalog_signals_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "order_reviews",
      },
      () => {
        onChange();
      }
    )
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "table_reservations",
      },
      () => {
        onChange();
      }
    )
    .subscribe();

  return () => {
    client.removeChannel(channel);
  };
}

/**
 * Toggles whether the store is open for kitchen orders in Mati City.
 * Persists to Supabase stores.is_open with RPC fallback.
 */
export async function updateStoreOpenStatus(
  storeId: string,
  isOpen: boolean
): Promise<{ success: boolean; error?: string }> {
  try {
    const client = getSupabaseClient("merchant");
    const { error } = await client
      .from("stores")
      .update({ is_open: isOpen })
      .eq("id", storeId);

    if (error) {
      const { error: rpcError } = await client.rpc("set_store_open_status", {
        p_store_id: storeId,
        p_is_open: isOpen,
      });
      if (rpcError) return { success: false, error: rpcError.message };
    }
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

export const STORE_CHECKIN_QR_COOLDOWN_DAYS = 30;

export function getStoreQrCooldownInfo(
  generatedAt?: string | null,
  nowMs: number = Date.now()
): { canGenerate: boolean; daysRemaining: number; nextAvailableDate: string | null } {
  if (!generatedAt) {
    return { canGenerate: true, daysRemaining: 0, nextAvailableDate: null };
  }
  const parsedMs = Date.parse(generatedAt);
  if (!Number.isFinite(parsedMs)) {
    return { canGenerate: true, daysRemaining: 0, nextAvailableDate: null };
  }
  const cooldownMs = STORE_CHECKIN_QR_COOLDOWN_DAYS * 24 * 60 * 60 * 1000;
  const unlockMs = parsedMs + cooldownMs;
  if (nowMs >= unlockMs) {
    return { canGenerate: true, daysRemaining: 0, nextAvailableDate: null };
  }
  const daysRemaining = Math.max(1, Math.ceil((unlockMs - nowMs) / (24 * 60 * 60 * 1000)));
  return {
    canGenerate: false,
    daysRemaining,
    nextAvailableDate: new Date(unlockMs).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    }),
  };
}

/**
 * Generates and persists a store check-in QR token linked to the store,
 * enforcing a strict 30-day (once-per-month) cooldown.
 */
export async function generateStoreCheckInQr(
  storeId: string
): Promise<{ success: boolean; token?: string; generatedAt?: string; error?: string }> {
  try {
    const client = getSupabaseClient("merchant");
    const { data: current, error: fetchErr } = await client
      .from("stores")
      .select("checkin_qr_generated_at")
      .eq("id", storeId)
      .single();

    if (fetchErr) {
      return { success: false, error: fetchErr.message };
    }

    const cooldown = getStoreQrCooldownInfo((current as any)?.checkin_qr_generated_at);
    if (!cooldown.canGenerate) {
      return {
        success: false,
        error: `Store QR can only be regenerated once every ${STORE_CHECKIN_QR_COOLDOWN_DAYS} days (${cooldown.daysRemaining}d remaining).`,
      };
    }

    const token = `MFF-${storeId.slice(0, 8).toUpperCase()}-${Math.random()
      .toString(36)
      .slice(2, 10)
      .toUpperCase()}`;
    const generatedAt = new Date().toISOString();

    const { error: updateErr } = await client
      .from("stores")
      .update({
        checkin_qr_token: token,
        checkin_qr_generated_at: generatedAt,
      })
      .eq("id", storeId);

    if (updateErr) {
      return { success: false, error: updateErr.message };
    }

    return { success: true, token, generatedAt };
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to generate Store QR." };
  }
}



