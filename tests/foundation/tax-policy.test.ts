import test from "node:test";
import assert from "node:assert/strict";
import {
  BIR_CWT_THRESHOLD_CENTAVOS,
  calculateLargeOrderHandlingCentavos,
  calculateMarketplaceWithholdingMemo,
  calculateOrderTaxBreakdown,
  calculatePlatformFeeBreakdown,
  evaluateRiderPlatformFeeRemitEligibility,
} from "../../lib/tax-policy";
import { calculateSubscriptionVatBreakdown } from "../../lib/subscription-tiers";
import {
  calculateCodSettlement,
  mapDatabaseOrderToLiveOrder,
  type LiveOrder,
} from "../../services/orders";

test("calculateOrderTaxBreakdown extracts 12% VAT-inclusive for verified VAT-registered stores", () => {
  const result = calculateOrderTaxBreakdown({
    subtotalCentavos: 10_000, // ₱100.00
    discountCentavos: 0,
    taxClassification: "vat_registered",
    taxVerified: true,
  });

  assert.equal(result.effectiveClassification, "vat_registered");
  assert.equal(result.vatCentavos, 1071); // ₱10.71
  assert.equal(result.netOfVatCentavos, 8929); // ₱89.29
  assert.equal(result.percentageTaxMemoCentavos, 0);
});

test("calculateOrderTaxBreakdown keeps 0 VAT and tracks 3% memo for Non-VAT or unverified stores", () => {
  const nonVat = calculateOrderTaxBreakdown({
    subtotalCentavos: 10_000,
    discountCentavos: 0,
    taxClassification: "non_vat",
    taxVerified: true,
  });
  assert.equal(nonVat.effectiveClassification, "non_vat");
  assert.equal(nonVat.vatCentavos, 0);
  assert.equal(nonVat.netOfVatCentavos, 10_000);
  assert.equal(nonVat.percentageTaxMemoCentavos, 300); // 3% memo = ₱3.00

  const unverifiedClaim = calculateOrderTaxBreakdown({
    subtotalCentavos: 10_000,
    discountCentavos: 0,
    taxClassification: "vat_registered",
    taxVerified: false,
  });
  assert.equal(unverifiedClaim.effectiveClassification, "non_vat");
  assert.equal(unverifiedClaim.vatCentavos, 0);
});

test("calculatePlatformFeeBreakdown computes uncapped 3% fee and optional RA 12023 VAT", () => {
  const nonVatPlatform = calculatePlatformFeeBreakdown(200_000, false); // ₱2,000.00
  assert.equal(nonVatPlatform.platformFeeCentavos, 6_000); // ₱60.00 (uncapped 3%)
  assert.equal(nonVatPlatform.platformFeeVatCentavos, 0);

  const vatPlatform = calculatePlatformFeeBreakdown(200_000, true);
  assert.equal(vatPlatform.platformFeeCentavos, 6_000);
  assert.equal(vatPlatform.platformFeeVatCentavos, 643);
  assert.equal(vatPlatform.platformFeeNetCentavos, 5_357);
});

test("calculateLargeOrderHandlingCentavos adds ₱25 per ₱1,000 tier for delivery orders only", () => {
  assert.equal(calculateLargeOrderHandlingCentavos(99_900, "delivery"), 0);
  assert.equal(calculateLargeOrderHandlingCentavos(100_000, "delivery"), 2_500);
  assert.equal(calculateLargeOrderHandlingCentavos(250_000, "delivery"), 5_000);
  assert.equal(calculateLargeOrderHandlingCentavos(250_000, "pickup"), 0);
  assert.equal(calculateLargeOrderHandlingCentavos(250_000, "dine_in"), 0);
});

test("calculateMarketplaceWithholdingMemo enforces ₱500,000 threshold and 0.5% CWT (RR 5-2025)", () => {
  const below = calculateMarketplaceWithholdingMemo({
    cumulativeAnnualNetRemittanceCentavos: BIR_CWT_THRESHOLD_CENTAVOS,
  });
  assert.equal(below.exceedsThreshold, false);
  assert.equal(below.cwtMemoCentavos, 0);

  const above = calculateMarketplaceWithholdingMemo({
    cumulativeAnnualNetRemittanceCentavos: BIR_CWT_THRESHOLD_CENTAVOS + 100_000, // ₱1,000 over
  });
  assert.equal(above.exceedsThreshold, true);
  assert.equal(above.cwtMemoCentavos, 500); // 0.5% of ₱1,000 = ₱5.00
});

test("calculateSubscriptionVatBreakdown respects platform VAT flag", () => {
  const nonVat = calculateSubscriptionVatBreakdown(299, false);
  assert.equal(nonVat.vatCentavos, 0);

  const vat = calculateSubscriptionVatBreakdown(299, true);
  assert.equal(vat.grossCentavos, 29_900);
  assert.equal(vat.vatCentavos, 3_204);
});

test("calculateCodSettlement separates Rider Delivery Fee, Store Remittance, and MFF Platform Fee", () => {
  const sampleOrder: LiveOrder = {
    id: "ord-1",
    orderNumber: "MFF-1001",
    customerId: "cust-1",
    storeId: "store-1",
    storeName: "Aling Nena",
    status: "delivered",
    fulfillmentType: "delivery",
    paymentMethod: "cod",
    subtotal: 2000,
    deliveryFee: 85, // ₱35 base + ₱50 large-order handling
    largeOrderFee: 50,
    platformFee: 60, // 3% of ₱2,000
    platformFeeRemitted: false,
    total: 2145,
    deliveryAddress: "Mati City",
    barangay: "Matiao",
    notes: "",
    handshakePin: "1234",
    items: [],
    isRemitted: false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const summary = calculateCodSettlement([sampleOrder]);
  assert.equal(summary.totalCashCollected, 2145);
  assert.equal(summary.totalRiderFeesEarned, 85);
  assert.equal(summary.totalFoodSubtotalToRemit, 2000);
  assert.equal(summary.totalPlatformFeesDue, 60);
  assert.equal(summary.totalPlatformFeesPending, 60);
});

test("mapDatabaseOrderToLiveOrder preserves exact centavo totals without rounding ₱168.90 to ₱169.00", () => {
  const mapped = mapDatabaseOrderToLiveOrder({
    id: "ord-1043",
    order_number: "MFF-1043",
    customer_id: "cust-1",
    store_id: "store-1",
    status: "delivered",
    fulfillment_type: "delivery",
    payment_method: "cod",
    subtotal_centavos: 13_000,
    delivery_fee_centavos: 3_500,
    discount_centavos: 0,
    platform_fee_centavos: 390,
    platform_fee_vat_centavos: 0,
    large_order_fee_centavos: 0,
    total_centavos: 16_890,
    delivery_address: "Brgy. Matiao",
    barangay: "Matiao",
    notes: "",
    handshake_pin: "3792",
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });

  assert.equal(mapped.subtotal, 130);
  assert.equal(mapped.deliveryFee, 35);
  assert.equal(mapped.platformFee, 3.9);
  assert.equal(mapped.total, 168.9);

  const summary = calculateCodSettlement([mapped]);
  assert.equal(summary.totalFoodSubtotalToRemit, 130);
  assert.equal(summary.totalPlatformFeesDue, 3.9);
});

test("evaluateRiderPlatformFeeRemitEligibility gates button to cap (>= ₱200), 8pm–11:59pm window, or overdue day", () => {
  const sameDayAfternoon = new Date(2026, 11, 27, 14, 0, 0);
  const sameDayEvening = new Date(2026, 11, 27, 20, 30, 0);
  const todayOrderIso = new Date(2026, 11, 27, 12, 0, 0).toISOString();
  const yesterdayOrderIso = new Date(2026, 11, 26, 18, 0, 0).toISOString();

  // 1. Zero balance -> disabled
  assert.equal(
    evaluateRiderPlatformFeeRemitEligibility({ unpaidOrders: [], now: sameDayEvening }).canRemit,
    false
  );

  // 2. ₱100 same-day at 2:00 PM -> disabled
  const afternoonLow = evaluateRiderPlatformFeeRemitEligibility({
    unpaidOrders: [{ platformFee: 100, updatedAt: todayOrderIso }],
    now: sameDayAfternoon,
  });
  assert.equal(afternoonLow.canRemit, false);

  // 3. ₱3.90 same-day at 8:30 PM -> enabled
  const eveningLow = evaluateRiderPlatformFeeRemitEligibility({
    unpaidOrders: [{ platformFee: 3.9, updatedAt: todayOrderIso }],
    now: sameDayEvening,
  });
  assert.equal(eveningLow.canRemit, true);
  assert.equal(eveningLow.isWithinDailyWindow, true);

  // 4. ₱200.00 at 2:00 PM -> enabled (cap reached)
  const capReached = evaluateRiderPlatformFeeRemitEligibility({
    unpaidOrders: [{ platformFee: 200, updatedAt: todayOrderIso }],
    now: sameDayAfternoon,
  });
  assert.equal(capReached.canRemit, true);
  assert.equal(capReached.hasReachedCap, true);

  // 5. Previous-day unpaid order at 2:00 PM -> enabled (overdue)
  const overdue = evaluateRiderPlatformFeeRemitEligibility({
    unpaidOrders: [{ platformFee: 3.9, updatedAt: yesterdayOrderIso }],
    now: sameDayAfternoon,
  });
  assert.equal(overdue.canRemit, true);
  assert.equal(overdue.hasOverdueFromPreviousDay, true);
});
