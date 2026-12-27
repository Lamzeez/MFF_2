import type { LiveOrder } from "../services/orders";
import type { LiveStoreProfile } from "../services/catalog";
import type { OrderReview } from "../services/reviews";
import type { FoodItem } from "../types/restaurant";

export type MealWindow = "breakfast" | "lunch" | "merienda" | "dinner";

export interface RepeatOrderRecommendation {
  kind: "repeat";
  order: LiveOrder;
  score: number;
  reasonLabel: string;
  mealWindow: MealWindow;
}

export interface ExploreStoreRecommendation {
  kind: "explore";
  store: LiveStoreProfile;
  topDishName: string | null;
  score: number;
  reasonLabel: string;
}

export interface ExploreDishRecommendation {
  kind: "explore_dish";
  dish: FoodItem;
  storeId: string;
  storeName: string;
  score: number;
  reasonLabel: string;
}

export interface OrderAgainRecommendations {
  repeat: RepeatOrderRecommendation | null;
  explore: ExploreStoreRecommendation | null;
  exploreDishes: ExploreDishRecommendation[];
}

export function getMealWindowForHour(hour: number): MealWindow {
  if (hour >= 5 && hour < 11) return "breakfast";
  if (hour >= 11 && hour < 14) return "lunch";
  if (hour >= 14 && hour < 18) return "merienda";
  return "dinner";
}

function getMealWindowLabel(window: MealWindow): string {
  switch (window) {
    case "breakfast":
      return "Breakfast";
    case "lunch":
      return "Lunch";
    case "merienda":
      return "Merienda";
    case "dinner":
      return "Dinner";
  }
}

/**
 * Deterministic, consent-gated "Order Again?" recommendation engine.
 * Repeat Slot: uses user's 90-day delivered history (frequency, recency, meal window, >=4★ ratings),
 * suppressed when personalizationConsent is false or store is closed/unavailable.
 * Explore Slot: uses system-wide store ratings, review volume, and popular dishes from untried stores.
 */
export function buildOrderAgainRecommendations(params: {
  orders: LiveOrder[];
  reviewsByOrderId: Record<string, OrderReview>;
  stores: LiveStoreProfile[];
  menuItems?: FoodItem[];
  personalizationConsent: boolean;
  dismissedOrderIds?: Set<string>;
  dismissedExploreStoreIds?: Set<string>;
  nowMs?: number;
}): OrderAgainRecommendations {
  const nowMs = params.nowMs ?? Date.now();
  const currentWindow = getMealWindowForHour(new Date(nowMs).getHours());
  const ninetyDaysMs = 90 * 24 * 60 * 60 * 1000;

  const storeById = new Map<string, LiveStoreProfile>();
  for (const s of params.stores) {
    storeById.set(s.id, s);
  }

  let repeat: RepeatOrderRecommendation | null = null;
  const orderedStoreIds = new Set<string>();

  for (const o of params.orders) {
    if (o.status === "delivered" && o.storeId) {
      orderedStoreIds.add(o.storeId);
    }
  }

  if (params.personalizationConsent) {
    const storeFrequency = new Map<string, number>();
    for (const o of params.orders) {
      if (o.status !== "delivered") continue;
      const ts = Date.parse(o.updatedAt || o.createdAt);
      if (!Number.isFinite(ts) || nowMs - ts > ninetyDaysMs) continue;
      storeFrequency.set(o.storeId, (storeFrequency.get(o.storeId) ?? 0) + 1);
    }

    let bestScore = -1;
    for (const o of params.orders) {
      if (o.status !== "delivered") continue;
      if (params.dismissedOrderIds?.has(o.id)) continue;
      if (!o.items || o.items.length === 0) continue;

      const store = storeById.get(o.storeId);
      // Hard fail-closed availability guard
      if (store && !store.isOpen) continue;

      const ts = Date.parse(o.updatedAt || o.createdAt);
      if (!Number.isFinite(ts) || nowMs - ts > ninetyDaysMs) continue;

      const review = params.reviewsByOrderId[o.id];
      const rating = review?.foodRating ?? null;
      // Exclude <= 2 star orders
      if (rating !== null && rating <= 2) continue;

      const ageDays = Math.max(0, (nowMs - ts) / (24 * 60 * 60 * 1000));
      const recencyScore = Math.max(0, 30 - ageDays * 0.35);
      const freqScore = Math.min(25, (storeFrequency.get(o.storeId) ?? 1) * 8);
      const orderWindow = getMealWindowForHour(new Date(ts).getHours());
      const windowBonus = orderWindow === currentWindow ? 18 : 0;
      const ratingBonus = rating !== null && rating >= 4 ? rating * 4 : 0;

      const totalScore = recencyScore + freqScore + windowBonus + ratingBonus;
      if (totalScore > bestScore) {
        bestScore = totalScore;
        const reasonParts: string[] = [];
        if (windowBonus > 0) reasonParts.push(`Ordered for ${getMealWindowLabel(currentWindow)}`);
        else reasonParts.push("Recent favorite");
        if (rating !== null && rating >= 4) reasonParts.push(`${rating}★ rated`);
        repeat = {
          kind: "repeat",
          order: o,
          score: Number(totalScore.toFixed(2)),
          reasonLabel: reasonParts.join(" · "),
          mealWindow: orderWindow,
        };
      }
    }
  }

  // Explore slot: system-wide highest rated / most reviewed untried open store
  let explore: ExploreStoreRecommendation | null = null;
  let bestExploreScore = -1;

  for (const store of params.stores) {
    if (!store.isOpen) continue;
    if (orderedStoreIds.has(store.id)) continue;
    if (params.dismissedExploreStoreIds?.has(store.id)) continue;

    const rating = parseFloat(store.rating || "0") || 0;
    const reviews = store.reviews || 0;
    const score = rating * 18 + Math.min(30, reviews * 2);
    if (score > bestExploreScore) {
      bestExploreScore = score;
      const topDishName = store.categories?.[0] ?? null;
      const reasonLabel =
        rating >= 4.5 && reviews > 0
          ? `${rating.toFixed(1)}★ Top Rated (${reviews} reviews)`
          : reviews > 0
            ? `Popular in Mati · ${reviews} reviews`
            : "Highly recommended in Mati";
      explore = {
        kind: "explore",
        store,
        topDishName,
        score: Number(score.toFixed(2)),
        reasonLabel,
      };
    }
  }

  // Explore dishes: system-wide top-rated & popular dishes from open stores (untried first)
  const orderedDishKeys = new Set<string>();
  const preferredCategories = new Set<string>();
  for (const o of params.orders) {
    if (o.status !== "delivered") continue;
    for (const item of o.items || []) {
      if (item.menuItemId) orderedDishKeys.add(item.menuItemId);
      orderedDishKeys.add(`${o.storeId}:${item.name.trim().toLowerCase()}`);
    }
  }
  if (params.personalizationConsent && params.menuItems) {
    for (const dish of params.menuItems) {
      const keyById = dish.menuItemId && orderedDishKeys.has(dish.menuItemId);
      const keyByName = dish.storeId && orderedDishKeys.has(`${dish.storeId}:${dish.name.trim().toLowerCase()}`);
      if ((keyById || keyByName) && dish.category) {
        preferredCategories.add(dish.category.trim().toLowerCase());
      }
    }
  }

  const scoredDishes: ExploreDishRecommendation[] = [];
  for (const dish of params.menuItems || []) {
    if (!dish.available || !dish.storeId) continue;
    const store = storeById.get(dish.storeId);
    if (store && !store.isOpen) continue;
    if (params.dismissedExploreStoreIds?.has(dish.storeId)) continue;

    const alreadyOrdered =
      (dish.menuItemId && orderedDishKeys.has(dish.menuItemId)) ||
      orderedDishKeys.has(`${dish.storeId}:${dish.name.trim().toLowerCase()}`);
    if (alreadyOrdered) continue;

    const dishRating = parseFloat(dish.rating || "0") || 0;
    const dishReviews = dish.reviewCount || 0;
    const storeRating = parseFloat(store?.rating || "0") || 0;
    const storeReviews = store?.reviews || 0;
    const catBonus =
      params.personalizationConsent &&
      dish.category &&
      preferredCategories.has(dish.category.trim().toLowerCase())
        ? 12
        : 0;

    const score =
      dishRating * 20 +
      Math.min(25, dishReviews * 4) +
      storeRating * 10 +
      Math.min(15, storeReviews) +
      catBonus;

    const reasonLabel =
      dishRating >= 4.5 && dishReviews > 0
        ? `${dishRating.toFixed(1)}★ Top Dish`
        : dishReviews > 0
          ? `${dishRating.toFixed(1)}★ · ${dishReviews} reviews`
          : storeRating >= 4.5 && storeReviews > 0
            ? `${storeRating.toFixed(1)}★ Store Pick`
            : catBonus > 0
              ? "Matches your taste"
              : "Popular in Mati";

    scoredDishes.push({
      kind: "explore_dish",
      dish,
      storeId: dish.storeId,
      storeName: store?.name || dish.store || "Restaurant",
      score: Number(score.toFixed(2)),
      reasonLabel,
    });
  }

  scoredDishes.sort((a, b) => b.score - a.score);
  const exploreDishes: ExploreDishRecommendation[] = [];
  const seenStoreIds = new Set<string>();
  for (const item of scoredDishes) {
    if (seenStoreIds.has(item.storeId)) continue;
    seenStoreIds.add(item.storeId);
    exploreDishes.push(item);
    if (exploreDishes.length >= 3) break;
  }
  if (exploreDishes.length < 3) {
    for (const item of scoredDishes) {
      if (exploreDishes.includes(item)) continue;
      exploreDishes.push(item);
      if (exploreDishes.length >= 3) break;
    }
  }

  return { repeat, explore, exploreDishes };
}
