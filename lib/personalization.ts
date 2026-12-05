/**
 * Mati FoodFinder — Opt-In Personalization Engine
 *
 * Deterministic, consent-gated personalization powered strictly by real user activity:
 * - In-store QR check-ins (`store_visits`)
 * - Past food orders (`orders`)
 * - Saved Favorite Mati Dish (`customer_profiles` / `profiles`)
 * - Community Feed likes & hidden posts
 *
 * When `enabled` is false (`personalization_consent === false`), all ranking functions
 * strictly preserve default non-personalized ordering.
 */

export interface PersonalizationSignals {
  enabled: boolean;
  visitCountsByStoreId: Record<string, number>;
  orderCountsByStoreId: Record<string, number>;
  categoryAffinity: Record<string, number>;
  favoriteDish?: string | null;
  dishRatingsByMenuItemId?: Record<string, number>;
  dishRatingScoreByStoreId?: Record<string, number>;
}

export interface StorePersonalizationInput {
  id?: string | null;
  name: string;
  categories?: string[] | null;
  cuisine?: string | null;
}

export interface DishPersonalizationInput {
  id: string | number;
  menuItemId?: string | null;
  name: string;
  store?: string | null;
  storeId?: string | null;
  category?: string | null;
}

export interface StorePersonalizationMatch {
  score: number;
  isPersonalizedMatch: boolean;
  reason: string | null;
}

export interface PersonalizationInsights {
  enabled: boolean;
  totalCheckIns: number;
  totalOrdersTracked: number;
  totalSignals: number;
  topStoreName: string | null;
  topStoreInteractions: number;
  topCategories: string[];
}

export const EMPTY_PERSONALIZATION_SIGNALS: PersonalizationSignals = {
  enabled: false,
  visitCountsByStoreId: {},
  orderCountsByStoreId: {},
  categoryAffinity: {},
  favoriteDish: null,
  dishRatingsByMenuItemId: {},
  dishRatingScoreByStoreId: {},
};

/**
 * Builds PersonalizationSignals from real live visits, orders, dish ratings, and store metadata.
 */
export function buildPersonalizationSignals(params: {
  enabled: boolean;
  visits: Array<{ store_id?: string | null; storeName?: string | null }>;
  orders: Array<{ storeId?: string | null; status?: string | null }>;
  storesById: Record<string, { categories?: string[] | null; cuisine?: string | null; name?: string | null }>;
  favoriteDish?: string | null;
  dishRatings?: Array<{
    menuItemId?: string | null;
    storeId?: string | null;
    rating: number;
    category?: string | null;
  }>;
}): PersonalizationSignals {
  if (!params.enabled) {
    return {
      ...EMPTY_PERSONALIZATION_SIGNALS,
      enabled: false,
    };
  }

  const visitCountsByStoreId: Record<string, number> = {};
  const orderCountsByStoreId: Record<string, number> = {};
  const categoryAffinity: Record<string, number> = {};
  const dishRatingsByMenuItemId: Record<string, number> = {};
  const dishRatingScoreByStoreId: Record<string, number> = {};

  const bumpCategoriesForStore = (storeId: string, weight: number) => {
    const store = params.storesById[storeId];
    if (!store) return;
    const rawCats =
      Array.isArray(store.categories) && store.categories.length > 0
        ? store.categories
        : store.cuisine
        ? store.cuisine.split(/[·,]/).map((s) => s.trim())
        : [];
    for (const cat of rawCats) {
      const clean = cat.trim();
      if (!clean) continue;
      categoryAffinity[clean] = (categoryAffinity[clean] || 0) + weight;
    }
  };

  for (const v of params.visits) {
    if (!v.store_id) continue;
    visitCountsByStoreId[v.store_id] = (visitCountsByStoreId[v.store_id] || 0) + 1;
    bumpCategoriesForStore(v.store_id, 2);
  }

  for (const o of params.orders) {
    if (!o.storeId || o.status === "cancelled") continue;
    orderCountsByStoreId[o.storeId] = (orderCountsByStoreId[o.storeId] || 0) + 1;
    bumpCategoriesForStore(o.storeId, 3);
  }

  for (const dr of params.dishRatings || []) {
    if (!dr.menuItemId || typeof dr.rating !== "number") continue;
    dishRatingsByMenuItemId[dr.menuItemId] = dr.rating;
    const storeDelta = dr.rating >= 4 ? (dr.rating === 5 ? 25 : 15) : dr.rating <= 2 ? -15 : 0;
    if (dr.storeId && storeDelta !== 0) {
      dishRatingScoreByStoreId[dr.storeId] =
        (dishRatingScoreByStoreId[dr.storeId] || 0) + storeDelta;
    }
    if (dr.category && dr.rating >= 4) {
      const clean = dr.category.trim();
      if (clean) {
        categoryAffinity[clean] = (categoryAffinity[clean] || 0) + (dr.rating === 5 ? 4 : 2);
      }
    }
  }

  return {
    enabled: true,
    visitCountsByStoreId,
    orderCountsByStoreId,
    categoryAffinity,
    favoriteDish: params.favoriteDish?.trim() || null,
    dishRatingsByMenuItemId,
    dishRatingScoreByStoreId,
  };
}

/**
 * Computes a transparent personalization score and human-readable reason for a store.
 */
export function scoreStorePersonalization(
  store: StorePersonalizationInput,
  signals: PersonalizationSignals
): StorePersonalizationMatch {
  if (!signals.enabled) {
    return { score: 0, isPersonalizedMatch: false, reason: null };
  }

  const storeId = store.id || "";
  const visits = storeId ? signals.visitCountsByStoreId[storeId] || 0 : 0;
  const orders = storeId ? signals.orderCountsByStoreId[storeId] || 0 : 0;
  const dishAffinity = storeId ? signals.dishRatingScoreByStoreId?.[storeId] || 0 : 0;

  let score = visits * 40 + orders * 28 + dishAffinity;

  const storeCats =
    Array.isArray(store.categories) && store.categories.length > 0
      ? store.categories
      : store.cuisine
      ? store.cuisine.split(/[·,]/).map((s) => s.trim())
      : [];

  let bestCatName: string | null = null;
  let bestCatWeight = 0;
  for (const cat of storeCats) {
    const clean = cat.trim();
    if (!clean) continue;
    const weight = signals.categoryAffinity[clean] || 0;
    if (weight > bestCatWeight) {
      bestCatWeight = weight;
      bestCatName = clean;
    }
    score += weight * 6;
  }

  let reason: string | null = null;
  if (visits > 0 && orders > 0) {
    reason = "Frequent favorite";
  } else if (visits >= 2) {
    reason = `Checked in ${visits}x`;
  } else if (visits === 1) {
    reason = "Checked in here";
  } else if (orders >= 2) {
    reason = `Ordered ${orders}x`;
  } else if (orders === 1) {
    reason = "Ordered before";
  } else if (bestCatName && bestCatWeight >= 2) {
    reason = `Matches your taste: ${bestCatName}`;
  }

  return {
    score,
    isPersonalizedMatch: score > 0,
    reason,
  };
}

/**
 * Re-ranks stores when Personalization is ON, preserving relative order for ties or when OFF.
 */
export function rankStoresForPersonalization<T extends StorePersonalizationInput>(
  stores: T[],
  signals: PersonalizationSignals
): Array<T & { personalizationScore: number; personalizationReason: string | null }> {
  const enriched = stores.map((store, index) => {
    const match = scoreStorePersonalization(store, signals);
    return {
      ...store,
      personalizationScore: match.score,
      personalizationReason: match.reason,
      _origIndex: index,
    };
  });

  if (!signals.enabled) {
    return enriched.map(({ _origIndex, ...rest }) => rest as T & {
      personalizationScore: number;
      personalizationReason: string | null;
    });
  }

  return enriched
    .sort((a, b) => {
      if (b.personalizationScore !== a.personalizationScore) {
        return b.personalizationScore - a.personalizationScore;
      }
      return a._origIndex - b._origIndex;
    })
    .map(({ _origIndex, ...rest }) => rest as T & {
      personalizationScore: number;
      personalizationReason: string | null;
    });
}

/**
 * Re-ranks featured dishes when Personalization is ON (boosting favorite dish, ordered stores, and preferred categories).
 */
export function rankDishesForPersonalization<T extends DishPersonalizationInput>(
  dishes: T[],
  signals: PersonalizationSignals
): T[] {
  if (!signals.enabled) return dishes;

  const favQuery = (signals.favoriteDish || "").toLowerCase().trim();

  return dishes
    .map((dish, index) => {
      let score = 0;
      if (dish.storeId) {
        score += (signals.visitCountsByStoreId[dish.storeId] || 0) * 30;
        score += (signals.orderCountsByStoreId[dish.storeId] || 0) * 24;
      }
      if (dish.category) {
        const cleanCat = dish.category.trim();
        score += (signals.categoryAffinity[cleanCat] || 0) * 8;
      }
      if (favQuery.length >= 3 && dish.name.toLowerCase().includes(favQuery)) {
        score += 50;
      }
      if (dish.menuItemId && signals.dishRatingsByMenuItemId) {
        const myDishRating = signals.dishRatingsByMenuItemId[dish.menuItemId];
        if (typeof myDishRating === "number") {
          if (myDishRating === 5) score += 60;
          else if (myDishRating === 4) score += 35;
          else if (myDishRating <= 2) score -= 45;
        }
      }
      return { dish, score, index };
    })
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.index - b.index;
    })
    .map((entry) => entry.dish);
}

/**
 * Summarizes real user personalization activity for display in Profile & Settings.
 */
export function buildPersonalizationInsights(
  signals: PersonalizationSignals,
  storeNameById: Record<string, string>
): PersonalizationInsights {
  const totalCheckIns = Object.values(signals.visitCountsByStoreId).reduce((a, b) => a + b, 0);
  const totalOrdersTracked = Object.values(signals.orderCountsByStoreId).reduce((a, b) => a + b, 0);
  const totalDishRatings = Object.keys(signals.dishRatingsByMenuItemId || {}).length;

  const combinedStoreIds = new Set([
    ...Object.keys(signals.visitCountsByStoreId),
    ...Object.keys(signals.orderCountsByStoreId),
  ]);

  let topStoreName: string | null = null;
  let topScore = 0;
  let topStoreInteractions = 0;

  for (const storeId of combinedStoreIds) {
    const visits = signals.visitCountsByStoreId[storeId] || 0;
    const orders = signals.orderCountsByStoreId[storeId] || 0;
    const weighted = visits * 40 + orders * 28;
    if (weighted > topScore && storeNameById[storeId]) {
      topScore = weighted;
      topStoreName = storeNameById[storeId];
      topStoreInteractions = visits + orders;
    }
  }

  const topCategories = Object.entries(signals.categoryAffinity)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([cat]) => cat);

  return {
    enabled: signals.enabled,
    totalCheckIns,
    totalOrdersTracked,
    totalSignals: totalCheckIns + totalOrdersTracked + totalDishRatings,
    topStoreName,
    topStoreInteractions,
    topCategories,
  };
}
