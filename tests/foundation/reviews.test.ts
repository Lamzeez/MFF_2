import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  validateStarRating,
  computeRatingSummary,
  computeMenuItemRatingsMap,
  computeStoreDetailedRatingSummary,
  COURIER_COMPLIMENT_OPTIONS,
  SubmitReviewPayload,
} from "../../services/reviews";
import {
  buildPersonalizationInsights,
  buildPersonalizationSignals,
  rankDishesForPersonalization,
  scoreStorePersonalization,
} from "../../lib/personalization";
import {
  DINE_IN_CHECKIN_RADIUS_METERS,
  isWithinStoreRadiusMeters,
} from "../../services/visits";
import { canStoreViewCustomerReviews } from "../../lib/subscription-tiers";

test("validateStarRating strictly validates integer star ratings between 1 and 5", () => {
  // Valid ratings
  assert.equal(validateStarRating(1), true);
  assert.equal(validateStarRating(2), true);
  assert.equal(validateStarRating(3), true);
  assert.equal(validateStarRating(4), true);
  assert.equal(validateStarRating(5), true);

  // Out of bounds ratings
  assert.equal(validateStarRating(0), false);
  assert.equal(validateStarRating(6), false);
  assert.equal(validateStarRating(-1), false);
  assert.equal(validateStarRating(10), false);

  // Decimal ratings are rejected (stars must be discrete 1-5)
  assert.equal(validateStarRating(4.5), false);
  assert.equal(validateStarRating(3.2), false);

  // Non-number values
  assert.equal(validateStarRating(null), false);
  assert.equal(validateStarRating(undefined), false);
  assert.equal(validateStarRating("5"), false);
  assert.equal(validateStarRating(NaN), false);
});

test("computeRatingSummary computes accurate averages rounded to 1 decimal place", () => {
  // Standard reviews pool: [5, 4, 5, 4, 5] -> sum = 23, count = 5 -> avg = 4.6
  const summary1 = computeRatingSummary([5, 4, 5, 4, 5]);
  assert.equal(summary1.averageRating, 4.6);
  assert.equal(summary1.totalReviews, 5);

  // All 5 stars
  const summary2 = computeRatingSummary([5, 5, 5]);
  assert.equal(summary2.averageRating, 5.0);
  assert.equal(summary2.totalReviews, 3);

  // Mixed ratings: [5, 5, 4, 5, 5, 4, 3] -> sum = 31, count = 7 -> 31/7 = 4.428... -> 4.4
  const summary3 = computeRatingSummary([5, 5, 4, 5, 5, 4, 3]);
  assert.equal(summary3.averageRating, 4.4);
  assert.equal(summary3.totalReviews, 7);

  // Empty list returns 0 with 0 total reviews ("No ratings yet" in UI - never a fake 5.0)
  const summaryEmpty = computeRatingSummary([]);
  assert.equal(summaryEmpty.averageRating, 0);
  assert.equal(summaryEmpty.totalReviews, 0);
});

test("COURIER_COMPLIMENT_OPTIONS contains canonical feedback tags", () => {
  assert.ok(COURIER_COMPLIMENT_OPTIONS.includes("⚡ Fast Delivery"));
  assert.ok(COURIER_COMPLIMENT_OPTIONS.includes("🍲 Handled with Care"));
  assert.ok(COURIER_COMPLIMENT_OPTIONS.includes("😊 Polite & Friendly"));
  assert.ok(COURIER_COMPLIMENT_OPTIONS.includes("📞 Great Communication"));
  assert.ok(COURIER_COMPLIMENT_OPTIONS.includes("🛵 Safe Driving"));
  assert.equal(COURIER_COMPLIMENT_OPTIONS.length, 5);
});

test("SubmitReviewPayload structures food and courier ratings independently", () => {
  // Dual rating delivery payload
  const deliveryPayload: SubmitReviewPayload = {
    orderId: "ord-test-1",
    storeId: "store-test-1",
    storeName: "Mama Letty's Karenderia",
    riderId: "rider-test-1",
    foodRating: 5,
    riderRating: 4,
    reviewText: "Lami kaayo ang Kinilaw! Fast delivery.",
    riderCompliments: ["⚡ Fast Delivery", "🍲 Handled with Care"],
    postToCommunity: true,
  };

  assert.equal(validateStarRating(deliveryPayload.foodRating), true);
  assert.equal(validateStarRating(deliveryPayload.riderRating), true);
  assert.notEqual(deliveryPayload.foodRating, deliveryPayload.riderRating);
  assert.equal(deliveryPayload.postToCommunity, true);

  // Pickup payload (courier rating is omitted/null)
  const pickupPayload: SubmitReviewPayload = {
    orderId: "ord-test-2",
    storeId: "store-test-2",
    storeName: "Baywalk Seafood Grill",
    riderId: null,
    foodRating: 5,
    riderRating: null,
    reviewText: "Picked up on time, hot and fresh.",
    postToCommunity: false,
  };

  assert.equal(validateStarRating(pickupPayload.foodRating), true);
  assert.equal(pickupPayload.riderRating, null);
  assert.equal(pickupPayload.postToCommunity, false);
});

test("computeStoreDetailedRatingSummary accurately computes star counts, percentages, and sentiment", () => {
  // Pool of ratings: 5, 5, 5, 4, 4, 3, 2, 1 -> total 8
  const detailed = computeStoreDetailedRatingSummary([5, 5, 5, 4, 4, 3, 2, 1]);
  assert.equal(detailed.totalReviews, 8);
  assert.equal(detailed.starCounts[5], 3);
  assert.equal(detailed.starCounts[4], 2);
  assert.equal(detailed.starCounts[3], 1);
  assert.equal(detailed.starCounts[2], 1);
  assert.equal(detailed.starCounts[1], 1);

  // Percentages: 3/8 = 37.5% -> 38%, 2/8 = 25%, 1/8 = 12.5% -> 13%
  assert.equal(detailed.starPercentages[5], 38);
  assert.equal(detailed.starPercentages[4], 25);
  assert.equal(detailed.starPercentages[3], 13);
  assert.equal(detailed.starPercentages[2], 13);
  assert.equal(detailed.starPercentages[1], 13);

  // Positive percentage: (3 + 2)/8 = 5/8 = 62.5% -> 63%
  assert.equal(detailed.positivePercentage, 63);

  // Empty ratings pool defaults safely without division by zero
  const emptyDetailed = computeStoreDetailedRatingSummary([]);
  assert.equal(emptyDetailed.totalReviews, 0);
  assert.equal(emptyDetailed.averageRating, 0);
  assert.equal(emptyDetailed.starCounts[5], 0);
  assert.equal(emptyDetailed.starPercentages[5], 0);
  assert.equal(emptyDetailed.positivePercentage, 0);
});

test("canStoreViewCustomerReviews enforces plan entitlement gating", () => {
  assert.equal(canStoreViewCustomerReviews("basic"), false);
  assert.equal(canStoreViewCustomerReviews("Basic"), false);
  assert.equal(canStoreViewCustomerReviews(null), false);
  assert.equal(canStoreViewCustomerReviews(undefined), false);

  assert.equal(canStoreViewCustomerReviews("standard"), true);
  assert.equal(canStoreViewCustomerReviews("Standard"), true);
  assert.equal(canStoreViewCustomerReviews("commercial"), true);
  assert.equal(canStoreViewCustomerReviews("Commercial"), true);
});

test("computeMenuItemRatingsMap aggregates per-dish averages and counts accurately", () => {
  const map = computeMenuItemRatingsMap([
    { menu_item_id: "dish-1", rating: 5 },
    { menu_item_id: "dish-1", rating: 4 },
    { menu_item_id: "dish-1", rating: 5 },
    { menu_item_id: "dish-2", rating: 3 },
    { menu_item_id: "dish-2", rating: 4 },
    { menu_item_id: "dish-bad", rating: 99 }, // invalid rating ignored
  ]);

  assert.equal(map["dish-1"].averageRating, 4.7);
  assert.equal(map["dish-1"].totalReviews, 3);
  assert.equal(map["dish-2"].averageRating, 3.5);
  assert.equal(map["dish-2"].totalReviews, 2);
  assert.equal(map["dish-bad"], undefined);
});

test("Per-menu-item dish ratings migration and UI flows are wired across Store Profile, Orders, and Menu Manager", () => {
  const root = process.cwd();
  const migrationSrc = fs.readFileSync(
    path.join(root, "supabase/migrations/20261204000300_menu_item_reviews.sql"),
    "utf-8"
  );
  const storeSrc = fs.readFileSync(
    path.join(root, "app/(mobile)/store/[id].tsx"),
    "utf-8"
  );
  const dishModalSrc = fs.readFileSync(
    path.join(root, "components/reviews/DishRatingModal.tsx"),
    "utf-8"
  );
  const postDeliverySrc = fs.readFileSync(
    path.join(root, "components/orders/PostDeliveryRatingModal.tsx"),
    "utf-8"
  );
  const ordersSrc = fs.readFileSync(
    path.join(root, "app/(mobile)/(tabs)/orders.tsx"),
    "utf-8"
  );
  const menuSrc = fs.readFileSync(
    path.join(root, "app/(web)/dashboard/menu.tsx"),
    "utf-8"
  );

  assert.equal(migrationSrc.includes("create table if not exists public.menu_item_reviews"), true);
  assert.equal(migrationSrc.includes("enable row level security"), true);
  assert.equal(storeSrc.includes("<DishRatingModal"), true);
  assert.equal(storeSrc.includes("Rate dish"), true);
  assert.equal(dishModalSrc.includes("submitMenuItemRating"), true);
  assert.equal(postDeliverySrc.includes("submitOrderMenuItemRatings"), true);
  assert.equal(postDeliverySrc.includes("Rate Each Dish"), true);
  assert.equal(ordersSrc.includes("orderItems={selectedRatingOrder.items}"), true);
  assert.equal(menuSrc.includes("item.reviewCount"), true);
  assert.equal(menuSrc.includes("Customer Dish Reviews"), true);
  assert.equal(menuSrc.includes("fetchMenuItemReviews"), true);

  // Verified-buyer-only gating in RLS, service, and Store Profile modal
  const verifiedMigrationSrc = fs.readFileSync(
    path.join(root, "supabase/migrations/20261204000400_enforce_verified_dish_ratings.sql"),
    "utf-8"
  );
  const reviewsSrc = fs.readFileSync(path.join(root, "services/reviews.ts"), "utf-8");
  assert.equal(verifiedMigrationSrc.includes("o.status = 'delivered'"), true);
  assert.equal(verifiedMigrationSrc.includes("oi.menu_item_id = menu_item_reviews.menu_item_id"), true);
  assert.equal(reviewsSrc.includes("hasCustomerPurchasedMenuItem"), true);
  assert.equal(storeSrc.includes("fetchCustomerPurchasedMenuItemIds"), true);
  assert.equal(dishModalSrc.includes("Verified Buyers Only"), true);

  // Personalization utilizes diner's dish ratings when enabled, preserves default order when paused
  const dishes = [
    { id: 1, menuItemId: "dish-low", name: "Low Rated Dish", storeId: "s1", category: "Meals" },
    { id: 2, menuItemId: "dish-high", name: "High Rated Dish", storeId: "s1", category: "Meals" },
  ];
  const signalsOn = buildPersonalizationSignals({
    enabled: true,
    visits: [],
    orders: [],
    storesById: {},
    dishRatings: [
      {
        menuItemId: "dish-low",
        storeId: "s1",
        rating: 1,
        category: "Meals",
        dishName: "Low Rated Dish",
        ratedAt: "2026-12-01T10:00:00Z",
      },
      {
        menuItemId: "dish-high",
        storeId: "s1",
        rating: 5,
        category: "Meals",
        dishName: "High Rated Dish",
        ratedAt: "2026-12-02T10:00:00Z",
      },
    ],
  });
  const rankedOn = rankDishesForPersonalization(dishes, signalsOn);
  assert.equal(rankedOn[0].menuItemId, "dish-high");
  assert.equal(
    (rankedOn[0] as { personalizationReason?: string | null }).personalizationReason,
    "Your 5-star favorite"
  );
  assert.deepEqual(signalsOn.topRatedDishByStoreId?.["s1"], {
    dishName: "High Rated Dish",
    menuItemId: "dish-high",
    rating: 5,
  });
  const insightsOn = buildPersonalizationInsights(signalsOn, { s1: "Store One" });
  assert.deepEqual(insightsOn.favoriteDishDetail, {
    dishName: "High Rated Dish",
    menuItemId: "dish-high",
    storeId: "s1",
    storeName: "Store One",
    rating: 5,
  });
  assert.equal(
    scoreStorePersonalization({ id: "s1", name: "Store One" }, signalsOn).reason,
    "You loved High Rated Dish here"
  );

  const signalsOff = buildPersonalizationSignals({
    enabled: false,
    visits: [],
    orders: [],
    storesById: {},
    dishRatings: [
      { menuItemId: "dish-low", storeId: "s1", rating: 1, category: "Meals" },
      { menuItemId: "dish-high", storeId: "s1", rating: 5, category: "Meals" },
    ],
  });
  const rankedOff = rankDishesForPersonalization(dishes, signalsOff);
  assert.equal(rankedOff[0].menuItemId, "dish-low");
  assert.equal(buildPersonalizationInsights(signalsOff, { s1: "Store One" }).favoriteDishDetail, null);

  // Dine-In is gated on Personalization in the basket sheet, and delivered
  // dine-in orders prompt per-dish ratings from the Orders tab.
  const checkoutSrc = fs.readFileSync(
    path.join(root, "components/checkout/CheckoutSheet.tsx"),
    "utf-8"
  );
  assert.ok(
    checkoutSrc.includes("personalization_consent") &&
      checkoutSrc.includes('"Enable Personalization"'),
    "Basket sheet must offer Dine-In only to Personalization-enabled customers"
  );
  const ordersScreenSrc = fs.readFileSync(
    path.join(root, "app/(mobile)/(tabs)/orders.tsx"),
    "utf-8"
  );
  assert.ok(
    ordersScreenSrc.includes('d.fulfillmentType === "dine_in"') &&
      ordersScreenSrc.includes("DishRatingModal"),
    "Delivered dine-in orders must prompt per-dish ratings"
  );
});

test("Phase 106: 100m QR dine-in check-in, Dine-In Order Option 1A Confirm, and >100m exit rating prompt", () => {
  const storeCoords = { latitude: 6.9551, longitude: 126.2166 };
  const inside = isWithinStoreRadiusMeters(
    { latitude: 6.9554, longitude: 126.2168 },
    storeCoords,
    DINE_IN_CHECKIN_RADIUS_METERS
  );
  assert.equal(inside.within, true);
  assert.ok(inside.distanceMeters <= 100);

  const outside = isWithinStoreRadiusMeters(
    { latitude: 6.958, longitude: 126.2166 },
    storeCoords,
    DINE_IN_CHECKIN_RADIUS_METERS
  );
  assert.equal(outside.within, false);
  assert.ok(outside.distanceMeters > 100);

  const root = process.cwd();
  const migrationSrc = fs.readFileSync(
    path.join(root, "supabase/migrations/20261204000500_dine_in_orders_and_qr_geofence.sql"),
    "utf-8"
  );
  const checkoutSrc = fs.readFileSync(
    path.join(root, "components/checkout/CheckoutSheet.tsx"),
    "utf-8"
  );
  const dashboardSrc = fs.readFileSync(
    path.join(root, "app/(web)/dashboard/index.tsx"),
    "utf-8"
  );
  const tabsLayoutSrc = fs.readFileSync(
    path.join(root, "app/(mobile)/(tabs)/_layout.tsx"),
    "utf-8"
  );
  const discoverSrc = fs.readFileSync(
    path.join(root, "app/(mobile)/(tabs)/discover.tsx"),
    "utf-8"
  );

  assert.equal(migrationSrc.includes("'dine_in'"), true);
  assert.equal(migrationSrc.includes("rating_prompted_at"), true);
  assert.equal(checkoutSrc.includes("Dine-In"), true);
  assert.equal(dashboardSrc.includes("Confirm Dine-In"), true);
  assert.equal(discoverSrc.includes("DINE_IN_CHECKIN_RADIUS_METERS"), true);
  assert.equal(tabsLayoutSrc.includes("evaluateDineInExitGeofence"), true);
  assert.equal(tabsLayoutSrc.includes("PostDeliveryRatingModal"), true);
});
