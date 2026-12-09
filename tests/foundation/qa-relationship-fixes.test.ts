import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { calculateCodSettlement, type LiveOrder } from "../../services/orders";

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf-8");

test("Phase 94 Point 1: DB migration grants UPDATE on orders telemetry/POD/remittance columns and remittance uses merchant UUID", () => {
  const sql = read("supabase/migrations/20261203000200_fix_orders_column_grants_and_remittance.sql");
  for (const col of [
    "courier_latitude",
    "courier_longitude",
    "courier_heading",
    "courier_updated_at",
    "pod_image_url",
    "pod_timestamp",
    "cod_remitted",
    "cod_remitted_at",
    "cod_remitted_by",
  ]) {
    assert.equal(sql.includes(col), true, `Missing grant column ${col}`);
  }
  assert.equal(/grant update\s*\(/i.test(sql), true);

  const ordersSvc = read("services/orders.ts");
  const overviewSrc = read("app/(web)/dashboard/index.tsx");
  const revenueSrc = read("app/(web)/dashboard/revenue.tsx");

  assert.equal(ordersSvc.includes("UUID_PATTERN.test"), true);
  assert.equal(ordersSvc.includes("cod_remitted_by: resolvedUserId"), true);
  assert.equal(overviewSrc.includes("confirmCodRemittance(orderId, label, identity?.id ?? null)"), true);
  assert.equal(revenueSrc.includes("confirmCodRemittance(orderId, label, identity?.id ?? null)"), true);
});

test("Phase 94 Point 2: Ordering flow integrity — Self-Pickup completion, fallback address, no unassigned Hand to Rider, COD settlement filtering, strict 4-digit PIN", () => {
  // Runtime check: calculateCodSettlement excludes Self-Pickup orders and never invents a ₱35 fee for deliveryFee=0
  const sampleOrders: LiveOrder[] = [
    {
      id: "ord-delivery",
      orderNumber: "MFF-2001",
      customerId: "cust-1",
      storeId: "store-1",
      storeName: "Mati Grill",
      status: "delivered",
      fulfillmentType: "delivery",
      paymentMethod: "cod",
      subtotal: 200,
      deliveryFee: 35,
      total: 235,
      deliveryAddress: "Rizal St",
      barangay: "Central",
      notes: "",
      handshakePin: "1234",
      items: [],
      createdAt: "2026-12-03T01:00:00.000Z",
      updatedAt: "2026-12-03T01:30:00.000Z",
    },
    {
      id: "ord-pickup",
      orderNumber: "MFF-2002",
      customerId: "cust-2",
      storeId: "store-1",
      storeName: "Mati Grill",
      status: "delivered",
      fulfillmentType: "pickup",
      paymentMethod: "cod",
      subtotal: 150,
      deliveryFee: 0,
      total: 150,
      deliveryAddress: "Store Counter Pickup",
      barangay: "Central",
      notes: "",
      handshakePin: "5678",
      items: [],
      createdAt: "2026-12-03T01:05:00.000Z",
      updatedAt: "2026-12-03T01:20:00.000Z",
    },
  ];

  const settlement = calculateCodSettlement(sampleOrders);
  assert.equal(settlement.totalDeliveredOrders, 1);
  assert.equal(settlement.totalFoodSubtotalToRemit, 200);
  assert.equal(settlement.totalRiderFeesEarned, 35);
  assert.equal(settlement.orders.some((o) => o.orderId === "ord-pickup"), false);

  // Static checks for Store Admin, Customer Store/Map, CheckoutSheet, and Rider PIN enforcement
  const overviewSrc = read("app/(web)/dashboard/index.tsx");
  const storePageSrc = read("app/(mobile)/store/[id].tsx");
  const mapPageSrc = read("app/(mobile)/(tabs)/map.tsx");
  const checkoutSrc = read("components/checkout/CheckoutSheet.tsx");
  const riderSrc = read("app/(mobile)/rider/index.tsx");
  const ordersSvc = read("services/orders.ts");

  assert.equal(overviewSrc.includes("Mark as Picked Up"), true);
  assert.equal(overviewSrc.includes("Hand to Rider"), false);
  assert.equal(overviewSrc.includes('o.fulfillmentType !== "pickup"'), true);
  assert.equal(storePageSrc.includes("Store Counter Pickup"), true);
  assert.equal(mapPageSrc.includes("Store Counter Pickup"), true);
  assert.equal(checkoutSrc.includes("storeDeliveryEnabled"), true);
  assert.equal(ordersSvc.includes("Failed to save order items"), true);

  // Rider PIN enforcement: no blank-PIN bypass, no Demo PIN leak
  assert.equal(riderSrc.includes("(Demo:"), false);
  assert.equal(riderSrc.includes("|| expectedPin"), false);
  assert.equal(riderSrc.includes("/^\\d{4}$/.test(cleanedPin)"), true);
});

test("Phase 94 Point 3: Rider portal web compatibility — zero Alert.alert, online toggle, real route distance, today earnings, customer quick dispatch sync", () => {
  const riderSrc = read("app/(mobile)/rider/index.tsx");
  const quickDispatchModalSrc = read("components/orders/QuickDispatchModal.tsx");
  const quickDispatchSvc = read("services/quick-dispatch.ts");

  // Zero Alert.alert in Rider Portal and QuickDispatchModal
  assert.equal(riderSrc.includes("Alert.alert"), false);
  assert.equal(quickDispatchModalSrc.includes("Alert.alert"), false);
  assert.equal(riderSrc.includes("usePrompt()"), true);
  assert.equal(quickDispatchModalSrc.includes("usePrompt()"), true);

  // Rider online toggle, activeJobId clearing, real distance/ETA, today earnings, incoming customer messages
  assert.equal(riderSrc.includes("isOnline ? availableJobs.filter"), true);
  assert.equal(riderSrc.includes("You are currently Offline"), true);
  assert.equal(riderSrc.includes('distance: "2.1 km"'), false);
  assert.equal(riderSrc.includes('estTime: "15 min"'), false);
  assert.equal(riderSrc.includes("calculateHaversineDistanceKm"), true);
  assert.equal(riderSrc.includes("estimateRoadRouteMinutes"), true);
  assert.equal(riderSrc.includes("todayCompletedTrips"), true);
  assert.equal(riderSrc.includes("subscribeToQuickDispatch"), true);
  assert.equal(riderSrc.includes("latestCustomerMessage"), true);

  // Quick dispatch cleans up temporary broadcast channels and uses sender scope
  assert.equal(quickDispatchSvc.includes("client.removeChannel(channel)"), true);
  assert.equal(quickDispatchSvc.includes('scope: AuthPortalScope = input.senderRole === "rider" ? "rider" : "customer"'), true);
});

test("Phase 94 Point 4: Cross-role scoped notifications, thrown fetch errors, awaited checkout/reservation sheets, and complete Store Admin success prompts", () => {
  const notifSvc = read("services/notifications.ts");
  const deviceNotifSvc = read("services/device-notifications.ts");
  const ordersSvc = read("services/orders.ts");
  const resSvc = read("services/reservations.ts");
  const checkoutSrc = read("components/checkout/CheckoutSheet.tsx");
  const resSheetSrc = read("components/reservation/ReservationSheet.tsx");
  const overviewSrc = read("app/(web)/dashboard/index.tsx");

  assert.equal(notifSvc.includes('scope: AuthPortalScope = "customer"'), true);
  assert.equal(deviceNotifSvc.includes("scope?: AuthPortalScope"), true);
  assert.equal(deviceNotifSvc.includes("callerScope"), true);
  assert.equal(ordersSvc.includes('scope: "rider"'), true);
  assert.equal(ordersSvc.includes("updatedData.order_number"), true);
  assert.equal(resSvc.includes("scope\n      );") || resSvc.includes("scope\r\n      );"), true);

  // Fetchers throw real errors instead of silently returning []
  assert.equal(ordersSvc.includes("Could not load your orders:"), true);
  assert.equal(ordersSvc.includes("Could not load store orders:"), true);
  assert.equal(ordersSvc.includes("Could not load available delivery jobs:"), true);
  assert.equal(ordersSvc.includes("Could not load your deliveries:"), true);

  // CheckoutSheet & ReservationSheet await submission before clearing cart / closing
  assert.equal(checkoutSrc.includes("const outcome = await onConfirmOrder(payload)"), true);
  assert.equal(resSheetSrc.includes("const outcome = await onConfirmReservation("), true);

  // Store Admin success prompts cover preparing, delivered (pickup), out_for_delivery, and seated reservation
  assert.equal(overviewSrc.includes("Cooking Started"), true);
  assert.equal(overviewSrc.includes("Pickup Completed"), true);
  assert.equal(overviewSrc.includes("Guest Marked as Seated"), true);
});

test("Phase 94 Point 5: Reservation guards, active-only occupancy, server-side Realtime filters, and batched order review queries", () => {
  const resSvc = read("services/reservations.ts");
  const resSheetSrc = read("components/reservation/ReservationSheet.tsx");
  const overviewSrc = read("app/(web)/dashboard/index.tsx");
  const ordersSvc = read("services/orders.ts");
  const reviewsSvc = read("services/reviews.ts");
  const ordersPageSrc = read("app/(mobile)/(tabs)/orders.tsx");

  // Reservation service & sheet capacity/enabled guards
  assert.equal(resSvc.includes("storeInfo.reservations_enabled === false"), true);
  assert.equal(resSvc.includes("confirmedCount >= capacity"), true);
  assert.equal(resSheetSrc.includes("reservationsDisabled"), true);
  assert.equal(resSheetSrc.includes("noTablesAvailable"), true);

  // Store Admin active-only occupancy display (approval-side capacity enforcement is a known limitation)
  assert.equal(overviewSrc.includes("activeConfirmedReservations"), true);
  assert.equal(overviewSrc.includes("confirmedReservationsCount"), true);

  // Server-side Realtime filters
  assert.equal(ordersSvc.includes("store_id=eq.${filter.storeId}"), true);
  assert.equal(ordersSvc.includes("customer_id=eq.${filter.customerId}"), true);
  assert.equal(resSvc.includes("filter: `customer_id=eq.${customerId}`"), true);
  assert.equal(resSvc.includes("filter: `store_id=eq.${storeId}`"), true);

  // Batched delivered-order review fetch (eliminates N+1)
  assert.equal(reviewsSvc.includes("export async function fetchOrderReviewsBatch"), true);
  assert.equal(ordersPageSrc.includes("fetchOrderReviewsBatch("), true);
});
