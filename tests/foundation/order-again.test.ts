import test from "node:test";
import assert from "node:assert/strict";
import { buildOrderAgainRecommendations, getMealWindowForHour } from "../../lib/order-again";
import type { LiveOrder } from "../../services/orders";
import type { LiveStoreProfile } from "../../services/catalog";

function mkStore(overrides: Partial<LiveStoreProfile>): LiveStoreProfile {
  return {
    id: "store-1",
    name: "Aling Nena",
    slug: "aling-nena",
    category: "Meals",
    categories: ["Meals"],
    rating: "4.8",
    reviews: 24,
    address: "Mati City",
    phone: "09171234567",
    hours: "8:00 AM - 9:00 PM",
    availableTables: 4,
    deliveryFee: 35,
    deliveryTime: "20-30 min",
    emoji: "🍲",
    bgColor: "#FED7AA",
    description: "Home-cooked meals",
    barangay: "Matiao",
    approvalStatus: "approved",
    deliveryEnabled: true,
    latitude: 6.95,
    longitude: 126.21,
    deliveryRadiusKm: 6,
    isOpen: true,
    ...overrides,
  };
}

function mkOrder(overrides: Partial<LiveOrder>): LiveOrder {
  return {
    id: "ord-1",
    orderNumber: "MFF-1001",
    customerId: "cust-1",
    storeId: "store-1",
    storeName: "Aling Nena",
    status: "delivered",
    fulfillmentType: "delivery",
    paymentMethod: "cod",
    subtotal: 130,
    deliveryFee: 35,
    total: 165,
    deliveryAddress: "Matiao",
    barangay: "Matiao",
    notes: "",
    handshakePin: "1234",
    items: [{ id: "i1", menuItemId: "m1", name: "Adobong Baboy", price: 130, quantity: 1, subtotal: 130 }],
    createdAt: "2026-12-27T04:00:00.000Z", // 12:00 PM local
    updatedAt: "2026-12-27T04:00:00.000Z",
    ...overrides,
  };
}

test("getMealWindowForHour classifies breakfast, lunch, merienda, and dinner", () => {
  assert.equal(getMealWindowForHour(8), "breakfast");
  assert.equal(getMealWindowForHour(12), "lunch");
  assert.equal(getMealWindowForHour(15), "merienda");
  assert.equal(getMealWindowForHour(19), "dinner");
});

test("buildOrderAgainRecommendations gates Repeat slot by personalizationConsent while keeping Explore slot", () => {
  const stores = [
    mkStore({ id: "store-1", name: "Tried Store", isOpen: true }),
    mkStore({ id: "store-2", name: "Untried Top Store", rating: "4.9", reviews: 30, isOpen: true }),
  ];
  const orders = [mkOrder({ id: "ord-1", storeId: "store-1" })];

  const optedOut = buildOrderAgainRecommendations({
    orders,
    reviewsByOrderId: {},
    stores,
    personalizationConsent: false,
    nowMs: new Date(2026, 11, 27, 12, 30, 0).getTime(),
  });

  assert.equal(optedOut.repeat, null);
  assert.equal(optedOut.explore?.store.id, "store-2");

  const optedIn = buildOrderAgainRecommendations({
    orders,
    reviewsByOrderId: {},
    stores,
    personalizationConsent: true,
    nowMs: new Date(2026, 11, 27, 12, 30, 0).getTime(),
  });

  assert.equal(optedIn.repeat?.order.id, "ord-1");
  assert.equal(optedIn.explore?.store.id, "store-2");
});

test("buildOrderAgainRecommendations suppresses closed stores and <=2 star orders in Repeat slot", () => {
  const stores = [
    mkStore({ id: "store-closed", name: "Closed Store", isOpen: false }),
    mkStore({ id: "store-bad", name: "Bad Rated Store", isOpen: true }),
    mkStore({ id: "store-good", name: "Good Store", isOpen: true }),
  ];
  const nowMs = new Date(2026, 11, 27, 12, 30, 0).getTime();
  const orders = [
    mkOrder({ id: "ord-closed", storeId: "store-closed" }),
    mkOrder({ id: "ord-bad", storeId: "store-bad" }),
    mkOrder({ id: "ord-good", storeId: "store-good" }),
  ];

  const res = buildOrderAgainRecommendations({
    orders,
    reviewsByOrderId: {
      "ord-bad": {
        id: "rev-1",
        orderId: "ord-bad",
        customerId: "cust-1",
        storeId: "store-bad",
        foodRating: 2,
        riderCompliments: [],
        postedToCommunity: false,
        createdAt: new Date(nowMs).toISOString(),
      },
    },
    stores,
    personalizationConsent: true,
    nowMs,
  });

  assert.equal(res.repeat?.order.id, "ord-good");
});

test("buildOrderAgainRecommendations ranks available untried dishes for Try Something New", () => {
  const stores = [
    mkStore({ id: "store-1", name: "Tried Store", isOpen: true, rating: "4.6", reviews: 10 }),
    mkStore({ id: "store-2", name: "Top Bistro", isOpen: true, rating: "4.9", reviews: 25 }),
    mkStore({ id: "store-3", name: "Closed Kitchen", isOpen: false, rating: "5.0", reviews: 40 }),
  ];
  const orders = [mkOrder({ id: "ord-1", storeId: "store-1" })];
  const res = buildOrderAgainRecommendations({
    orders,
    reviewsByOrderId: {},
    stores,
    menuItems: [
      {
        id: 1,
        menuItemId: "dish-closed",
        name: "Closed Dish",
        store: "Closed Kitchen",
        storeId: "store-3",
        price: 150,
        available: true,
        category: "Meals",
        rating: "5.0",
        reviewCount: 20,
        deliveryTime: "20 min",
      },
      {
        id: 2,
        menuItemId: "dish-soldout",
        name: "Sold Out Dish",
        store: "Top Bistro",
        storeId: "store-2",
        price: 120,
        available: false,
        category: "Meals",
        rating: "5.0",
        reviewCount: 15,
        deliveryTime: "20 min",
      },
      {
        id: 3,
        menuItemId: "dish-best",
        name: "Garlic Butter Shrimp",
        store: "Top Bistro",
        storeId: "store-2",
        price: 220,
        available: true,
        category: "Seafood",
        rating: "4.9",
        reviewCount: 12,
        deliveryTime: "25 min",
      },
    ],
    personalizationConsent: true,
  });

  assert.equal(res.exploreDishes.length, 1);
  assert.equal(res.exploreDishes[0].dish.name, "Garlic Butter Shrimp");
  assert.equal(res.exploreDishes[0].storeId, "store-2");
});
