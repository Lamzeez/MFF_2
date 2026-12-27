import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  DELIVERY_BASE_FEE_PESOS,
  DELIVERY_LATE_NIGHT_SURCHARGE_PESOS,
  DELIVERY_MAX_FEE_PESOS,
  calculateDistanceDeliveryFee,
  isLateNightDeliveryWindow,
} from "../../lib/geo-serviceability";
import {
  isDeliveryUnclaimedEscalated,
  isReadyPickupOrderExpired,
} from "../../services/orders";

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("Layer 1: Distance-based delivery fee calculates base, per-km tiers, late-night surcharge, and max cap", () => {
  const daytime = new Date(2026, 11, 4, 14, 0, 0); // 2:00 PM
  const lateNight = new Date(2026, 11, 4, 23, 30, 0); // 11:30 PM
  const earlyMorning = new Date(2026, 11, 4, 2, 15, 0); // 2:15 AM

  assert.equal(isLateNightDeliveryWindow(daytime), false);
  assert.equal(isLateNightDeliveryWindow(lateNight), true);
  assert.equal(isLateNightDeliveryWindow(earlyMorning), true);

  // Short trip <= 2 km during daytime stays at ₱35 base
  const shortDay = calculateDistanceDeliveryFee(1.5, daytime);
  assert.equal(shortDay.totalFee, DELIVERY_BASE_FEE_PESOS);
  assert.equal(shortDay.distanceFee, 0);
  assert.equal(shortDay.lateNightFee, 0);

  // 5.4 km daytime: 3.4 extra km -> ceil(3.4) = 4 -> +₱40 => ₱75
  const midDay = calculateDistanceDeliveryFee(5.4, daytime);
  assert.equal(midDay.distanceFee, 40);
  assert.equal(midDay.totalFee, 75);

  // 5.4 km late-night: ₱75 + ₱15 late-night rider incentive = ₱90
  const midNight = calculateDistanceDeliveryFee(5.4, lateNight);
  assert.equal(midNight.lateNightFee, DELIVERY_LATE_NIGHT_SURCHARGE_PESOS);
  assert.equal(midNight.totalFee, 90);

  // Extreme distance is capped cleanly at DELIVERY_MAX_FEE_PESOS (₱145)
  const extreme = calculateDistanceDeliveryFee(25, lateNight);
  assert.equal(extreme.totalFee, DELIVERY_MAX_FEE_PESOS);
});

test("Layer 3: Unclaimed delivery escalation and stale ready-order expiry enforce clean cutoffs", () => {
  const now = new Date("2026-12-04T04:00:00.000Z").getTime();

  // 10 minutes waiting -> not escalated yet
  assert.equal(
    isDeliveryUnclaimedEscalated("accepted", "2026-12-04T03:50:00.000Z", null, "delivery", 15, now),
    false
  );
  // 20 minutes waiting without rider -> escalated
  assert.equal(
    isDeliveryUnclaimedEscalated("preparing", "2026-12-04T03:40:00.000Z", null, "delivery", 15, now),
    true
  );
  // Rider already assigned -> never escalated
  assert.equal(
    isDeliveryUnclaimedEscalated("ready_for_pickup", "2026-12-04T03:00:00.000Z", "rider-1", "delivery", 15, now),
    false
  );
  // Pickup order -> never escalated
  assert.equal(
    isDeliveryUnclaimedEscalated("ready_for_pickup", "2026-12-04T03:00:00.000Z", null, "pickup", 15, now),
    false
  );
  // Hard 3-hour expiry
  assert.equal(isReadyPickupOrderExpired("2026-12-04T00:30:00.000Z", null, 3, now), true);
  assert.equal(isReadyPickupOrderExpired("2026-12-04T02:30:00.000Z", null, 3, now), false);
});

test("Layers 1-5: Migration, rider heartbeat, checkout guards, early dispatch, and store/customer fallbacks are wired", () => {
  const migrationSrc = read(
    "supabase/migrations/20261204000100_five_layer_independent_rider_dispatch.sql"
  );
  assert.equal(migrationSrc.includes("create table if not exists public.rider_availability"), true);
  assert.equal(migrationSrc.includes("enable row level security"), true);
  assert.equal(migrationSrc.includes("upsert_rider_heartbeat"), true);
  assert.equal(migrationSrc.includes("get_online_riders_summary"), true);
  assert.equal(migrationSrc.includes("rider_confirm_pickup"), true);
  assert.equal(migrationSrc.includes("switch_order_to_pickup"), true);
  assert.equal(migrationSrc.includes("start_store_self_delivery"), true);

  const checkoutSrc = read("components/checkout/CheckoutSheet.tsx");
  assert.equal(checkoutSrc.includes("calculateDistanceDeliveryFee"), true);
  assert.equal(checkoutSrc.includes("fetchOnlineRidersSummary"), true);
  assert.equal(checkoutSrc.includes("outsideDeliveryRadius"), true);
  assert.equal(checkoutSrc.includes("noRidersOnline"), true);

  const riderSrc = read("app/(mobile)/rider/index.tsx");
  assert.equal(riderSrc.includes("sendRiderHeartbeat"), true);
  assert.equal(riderSrc.includes("riderConfirmPickup"), true);
  assert.equal(riderSrc.includes("Waiting for Store Ready"), true);

  const merchantSrc = read("app/(web)/dashboard/index.tsx");
  assert.equal(merchantSrc.includes("startStoreSelfDelivery"), true);
  assert.equal(merchantSrc.includes("Store Delivery"), true);
  assert.equal(merchantSrc.includes("Mark Delivered"), false);

  const customerOrdersSrc = read("app/(mobile)/(tabs)/orders.tsx");
  assert.equal(customerOrdersSrc.includes("switchOrderToPickup"), true);
  assert.equal(customerOrdersSrc.includes("Switch to Self-Pickup"), true);
  assert.equal(customerOrdersSrc.includes("isDeliveryUnclaimedEscalated"), true);
});
