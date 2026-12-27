import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  MAX_CANCELLATIONS_PER_HOUR,
  SUBSCRIPTION_PENDING_TIMEOUT_MINUTES,
  canMerchantMarkNoShow,
  computeMerchantRevenueSummary,
  evaluateCancellationRateLimit,
  filterTableCapacityInput,
  formatReservationNoteDisplay,
  isSubscriptionInvoiceExpiredPending,
  normalizeSubscriptionInvoices,
  validateTableCapacityInput,
} from "../../lib/merchant-ops";
import {
  SUBSCRIPTION_EXPIRY_WARNING_DAYS,
  SUBSCRIPTION_TIERS,
  canStoreAccessCommunity,
  resolveStoreSubscriptionSummary,
} from "../../lib/subscription-tiers";
import {
  emitStoreSubscriptionUpdated,
  subscribeToStoreSubscriptionChanges,
  type StoreSubscriptionUpdatePayload,
} from "../../lib/merchant-subscription-sync";
import {
  extractCustomerOrderNote,
  loadMerchantReadNotifIds,
  saveMerchantReadNotifIds,
} from "../../lib/merchant-notifications";
import {
  decodeBase64ToUint8Array,
  hasValidImageSignature,
  resolveSafeImageMimeType,
} from "../../services/storage";
import { formatServingSizeLabel } from "../../lib/merchant-validation";
import type { LiveOrder } from "../../services/orders";
import type { StoreSubscriptionInvoice } from "../../services/paymongo";

test("Phase 91: 3 cancellations per hour rolling rate limit blocks 4th cancellation and unlocks after 60m", () => {
  const base = Date.parse("2026-12-03T10:00:00.000Z");
  const t1 = base;
  const t2 = base + 10 * 60_000;
  const t3 = base + 20 * 60_000;

  assert.equal(MAX_CANCELLATIONS_PER_HOUR, 3);
  assert.equal(evaluateCancellationRateLimit([t1, t2], t3).allowed, true);
  assert.equal(evaluateCancellationRateLimit([t1, t2], t3).remaining, 1);

  const blocked = evaluateCancellationRateLimit([t1, t2, t3], base + 25 * 60_000);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.equal(blocked.usedInWindow, 3);
  assert.equal(blocked.retryAfterLabel.includes("35"), true);

  // Once t1 ages past 60 minutes, the 4th cancellation is allowed again
  const unlocked = evaluateCancellationRateLimit([t1, t2, t3], base + 61 * 60_000);
  assert.equal(unlocked.allowed, true);
  assert.equal(unlocked.remaining, 1);
});

test("Phase 91: 5-minute No-Show lock prevents marking confirmed booking No-Show early", () => {
  const approvedAt = "2026-12-03T10:00:00.000Z";
  const atTwoMins = Date.parse("2026-12-03T10:02:00.000Z");
  const atSixMins = Date.parse("2026-12-03T10:06:00.000Z");

  const locked = canMerchantMarkNoShow(
    { status: "confirmed", updated_at: approvedAt },
    atTwoMins
  );
  assert.equal(locked.allowed, false);
  assert.ok(locked.remainingMs > 0);

  const unlocked = canMerchantMarkNoShow(
    { status: "confirmed", updated_at: approvedAt },
    atSixMins
  );
  assert.equal(unlocked.allowed, true);
  assert.equal(unlocked.remainingMs, 0);
});

test("Phase 91: Reservation note display never labels customer cancellations as Store reply", () => {
  const customerCancel = formatReservationNoteDisplay("cancelled", "Cancelled by customer");
  assert.ok(customerCancel);
  assert.equal(customerCancel.label, "Cancellation notice");
  assert.equal(customerCancel.label.toLowerCase().includes("store reply"), false);

  const expired = formatReservationNoteDisplay(
    "cancelled",
    "Expired: reservation time passed without store confirmation."
  );
  assert.ok(expired);
  assert.equal(expired.label, "System notice");

  const declined = formatReservationNoteDisplay("declined", "Fully booked");
  assert.ok(declined);
  assert.equal(declined.label, "Decline reason");
});

test("Phase 91: Merchant Gross Sales only counts completed (delivered) orders", () => {
  const now = new Date("2026-12-03T06:00:00.000Z"); // 2:00 PM Asia/Manila
  const mkOrder = (overrides: Partial<LiveOrder>): LiveOrder => ({
    id: "ord-1",
    orderNumber: "MFF-1001",
    customerId: "cust-1",
    storeId: "store-1",
    storeName: "Test Store",
    customerName: "Test Diner",
    customerPhone: "09171234567",
    status: "placed",
    fulfillmentType: "delivery",
    paymentMethod: "cod",
    subtotal: 200,
    deliveryFee: 35,
    total: 235,
    deliveryAddress: "Baywalk",
    barangay: "Central",
    notes: "",
    handshakePin: "1234",
    items: [],
    createdAt: "2026-12-03T04:00:00.000Z",
    updatedAt: "2026-12-03T04:30:00.000Z",
    ...overrides,
  });

  const summary = computeMerchantRevenueSummary(
    [
      mkOrder({ id: "1", status: "placed", subtotal: 500, total: 500 }),
      mkOrder({ id: "2", status: "preparing", subtotal: 400, total: 400 }),
      mkOrder({ id: "3", status: "cancelled", subtotal: 300, total: 300 }),
      mkOrder({
        id: "4",
        status: "delivered",
        subtotal: 250,
        deliveryFee: 35,
        platformFee: 7.5,
        total: 292.5,
        fulfillmentType: "delivery",
      }),
      mkOrder({
        id: "5",
        status: "delivered",
        subtotal: 150,
        deliveryFee: 0,
        platformFee: 4.5,
        total: 154.5,
        fulfillmentType: "pickup",
      }),
    ],
    now
  );

  assert.equal(summary.todayGrossSales, 400);
  assert.equal(summary.todayCompletedOrders, 2);
  assert.equal(summary.allTimeGrossSales, 400);
  assert.equal(summary.averageOrderValue, 200);
  assert.equal(summary.deliverySales, 250);
  assert.equal(summary.pickupSales, 150);
});

test("Phase 91: Numerical table capacity filter and validator enforce 1-200 bounds", () => {
  assert.equal(filterTableCapacityInput("12abc"), "12");
  assert.equal(validateTableCapacityInput("15").value, 15);
  assert.equal(validateTableCapacityInput("0").value, null);
  assert.equal(validateTableCapacityInput("250").value, null);
  assert.equal(validateTableCapacityInput("").value, null);
});

test("Phase 91: Pending subscription payments older than 15 mins are automatically marked cancelled", () => {
  const nowMs = Date.parse("2026-12-03T12:00:00.000Z");
  const mkInvoice = (overrides: Partial<StoreSubscriptionInvoice>): StoreSubscriptionInvoice => ({
    id: "inv-1",
    store_id: "store-1",
    tier: "standard",
    amount: 299,
    currency: "PHP",
    status: "pending",
    payment_method: null,
    paymongo_checkout_session_id: "cs_123",
    paymongo_payment_id: null,
    payment_reference_number: null,
    proof_image_url: null,
    reviewed_by: null,
    reviewed_at: null,
    rejection_reason: null,
    billing_cycle_start: "2026-12-03T11:00:00.000Z",
    billing_cycle_end: "2027-01-03T11:00:00.000Z",
    created_at: "2026-12-03T11:30:00.000Z",
    updated_at: "2026-12-03T11:30:00.000Z",
    ...overrides,
  });

  assert.equal(SUBSCRIPTION_PENDING_TIMEOUT_MINUTES, 15);
  const oldPending = mkInvoice({ created_at: "2026-12-03T11:40:00.000Z" });
  const freshPending = mkInvoice({ id: "inv-2", created_at: "2026-12-03T11:52:00.000Z" });
  const paid = mkInvoice({ id: "inv-3", status: "paid", created_at: "2026-12-01T10:00:00.000Z" });
  const manualInstapayPending = mkInvoice({
    id: "inv-4",
    payment_reference_number: "9012345678901",
    created_at: "2026-12-03T10:00:00.000Z",
  });

  assert.equal(isSubscriptionInvoiceExpiredPending(oldPending, nowMs), true);
  assert.equal(isSubscriptionInvoiceExpiredPending(freshPending, nowMs), false);
  assert.equal(isSubscriptionInvoiceExpiredPending(manualInstapayPending, nowMs), false);

  const normalized = normalizeSubscriptionInvoices([oldPending, freshPending, paid], nowMs);
  assert.equal(normalized[0].status, "cancelled");
  assert.equal(normalized[1].status, "pending");
  assert.equal(normalized[2].status, "paid");
});

test("Phase 91: Subscription tiers enforce Standard 40 items, Commercial 100 items / 40 photos / Foodie Community Access, and 7-day expiry warning", () => {
  const standard = SUBSCRIPTION_TIERS.find((t) => t.id === "standard");
  const commercial = SUBSCRIPTION_TIERS.find((t) => t.id === "commercial");

  assert.equal(standard?.maxMenuItems, 40);
  assert.equal(standard?.features.some((f) => f.includes("40 menu items")), true);
  assert.equal(commercial?.maxMenuItems, 100);
  assert.equal(commercial?.maxGalleryPhotos, 40);
  assert.equal(commercial?.features.includes("Foodie Community Access"), true);
  assert.equal(commercial?.features.some((f) => /external menu api/i.test(f)), false);

  assert.equal(canStoreAccessCommunity("basic"), false);
  assert.equal(canStoreAccessCommunity("standard"), false);
  assert.equal(canStoreAccessCommunity("commercial"), true);

  assert.equal(SUBSCRIPTION_EXPIRY_WARNING_DAYS, 7);
  const nowMs = Date.parse("2026-12-28T00:00:00.000Z");
  const expiringSummary = resolveStoreSubscriptionSummary(
    {
      subscriptionTier: "commercial",
      subscriptionStatus: "active",
      billingCycleStart: "2026-12-03T00:00:00.000Z",
      billingCycleEnd: "2027-01-02T00:00:00.000Z",
    },
    nowMs
  );
  assert.equal(expiringSummary.isExpiringSoon, true);
  assert.ok(expiringSummary.startDateLabel);
  assert.ok(expiringSummary.endDateLabel);
  assert.ok(expiringSummary.expiryWarningMessage);
});

test("Phase 91: Static contracts verify Revenue tab, closed-store & saved-address guards, and SQL migration", () => {
  const root = process.cwd();
  const layoutSrc = fs.readFileSync(path.join(root, "app/(web)/dashboard/_layout.tsx"), "utf-8");
  const revenueSrc = fs.readFileSync(path.join(root, "app/(web)/dashboard/revenue.tsx"), "utf-8");
  const overviewSrc = fs.readFileSync(path.join(root, "app/(web)/dashboard/index.tsx"), "utf-8");
  const billingSrc = fs.readFileSync(path.join(root, "app/(web)/dashboard/billing.tsx"), "utf-8");
  const ordersSvcSrc = fs.readFileSync(path.join(root, "services/orders.ts"), "utf-8");
  const checkoutSrc = fs.readFileSync(path.join(root, "components/checkout/CheckoutSheet.tsx"), "utf-8");
  const sqlSrc = fs.readFileSync(
    path.join(root, "supabase/migrations/20261203000100_merchant_ops_gross_sales_and_billing_expiry.sql"),
    "utf-8"
  );

  assert.equal(layoutSrc.includes("/(web)/dashboard/revenue"), true);
  assert.equal(revenueSrc.includes("Rider Cash Settlement"), true);
  assert.equal(revenueSrc.includes("computeMerchantRevenueSummary"), true);
  assert.equal(overviewSrc.includes("MerchantNotificationsModal"), true);
  assert.equal(overviewSrc.includes("canMerchantMarkNoShow"), true);
  assert.equal(overviewSrc.includes("formatReservationNoteDisplay"), true);
  assert.equal(overviewSrc.includes("Dine-in Table Bookings"), false);
  assert.equal(billingSrc.includes("Date Started"), true);
  assert.equal(billingSrc.includes("Date Ending"), true);
  assert.equal(billingSrc.includes("COD Courier Cash Settlement"), false);
  assert.equal(ordersSvcSrc.includes("storeInfo.is_open === false"), true);
  assert.equal(checkoutSrc.includes("Delivery Address Required"), true);
  assert.equal(sqlSrc.includes("status = 'delivered'"), true);
  assert.equal(sqlSrc.includes("interval '15 minutes'"), true);
});

test("Phase 92: Merchant Portal enforces true fixed-height containers, dropdown filters, clean status badges, zero green sidebar dot, and zero emojis", () => {
  const root = process.cwd();
  const layoutSrc = fs.readFileSync(path.join(root, "app/(web)/dashboard/_layout.tsx"), "utf-8");
  const billingSrc = fs.readFileSync(path.join(root, "app/(web)/dashboard/billing.tsx"), "utf-8");
  const revenueSrc = fs.readFileSync(path.join(root, "app/(web)/dashboard/revenue.tsx"), "utf-8");
  const overviewSrc = fs.readFileSync(path.join(root, "app/(web)/dashboard/index.tsx"), "utf-8");
  const menuSrc = fs.readFileSync(path.join(root, "app/(web)/dashboard/menu.tsx"), "utf-8");
  const profileSrc = fs.readFileSync(path.join(root, "app/(web)/dashboard/profile.tsx"), "utf-8");
  const dropdownSrc = fs.readFileSync(
    path.join(root, "components/merchant/MerchantFilterDropdown.tsx"),
    "utf-8"
  );

  // Sidebar green dot removed before "Merchant Portal"
  assert.equal(layoutSrc.includes("bg-emerald-500"), false);

  // Billing removes redundant detailMessage date repetition and dot-pill Active badge
  assert.equal(billingSrc.includes("subscriptionSummary.detailMessage"), false);
  assert.equal(billingSrc.includes("w-1.5 h-1.5 rounded-full"), false);

  // True fixed-height containers across all filtered lists
  const reviewsSectionSrc = fs.readFileSync(
    path.join(root, "components/merchant/StoreReviewsSection.tsx"),
    "utf-8"
  );
  const floatingModalSrc = fs.readFileSync(
    path.join(root, "components/ui/FloatingErrorModal.tsx"),
    "utf-8"
  );
  const paymongoSvcSrc = fs.readFileSync(path.join(root, "services/paymongo.ts"), "utf-8");

  assert.equal(billingSrc.includes("style={{ height: 300 }}"), true);
  assert.equal(revenueSrc.includes("{ maxHeight: 320 }"), true);
  assert.equal(overviewSrc.includes("{ height: 420 }"), true);
  assert.equal(overviewSrc.includes("{ height: 380 }"), true);
  assert.equal(reviewsSectionSrc.includes("{ maxHeight: 340 }"), true);
  assert.equal(menuSrc.includes("{ height: isCompactScreen ? 480 : 580 }"), true);

  // Reviews live in Store Profile page, not Overview
  assert.equal(profileSrc.includes("StoreReviewsSection"), true);
  assert.equal(overviewSrc.includes("Customer Reviews & Reputation"), false);

  // Dialog boxes with errors/actions center vertically & horizontally while pure success prompts stay upper-center
  assert.equal(floatingModalSrc.includes("backdropUpper"), true);
  assert.equal(floatingModalSrc.includes("justifyContent: \"center\""), true);

  // Manual InstaPay QR subscription service exposes recipient account and submission/review RPCs
  assert.equal(paymongoSvcSrc.includes("PLATFORM_INSTAPAY_ACCOUNT"), true);
  assert.equal(paymongoSvcSrc.includes("submitManualSubscriptionPayment"), true);

  // Reusable dropdown filter wired across all Merchant Portal views
  assert.equal(dropdownSrc.includes("export function MerchantFilterDropdown"), true);
  assert.equal(billingSrc.includes("MerchantFilterDropdown"), true);
  assert.equal(revenueSrc.includes("MerchantFilterDropdown"), true);
  assert.equal(overviewSrc.includes("MerchantFilterDropdown"), true);
  assert.equal(menuSrc.includes("MerchantFilterDropdown"), true);

  // Zero emojis across all Merchant Portal pages & merchant components
  const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  for (const src of [layoutSrc, billingSrc, revenueSrc, overviewSrc, menuSrc, profileSrc, dropdownSrc]) {
    assert.equal(emojiRegex.test(src), false);
  }

  // Dropdown anchors directly to its trigger button (not a centered top modal)
  assert.equal(dropdownSrc.includes("getBoundingClientRect"), true);
  assert.equal(dropdownSrc.includes("measureInWindow"), true);

  // Billing removes bottom "Rider Cash Settlement & Sales Reports" box and uses success emerald ACTIVE badge
  assert.equal(billingSrc.includes("Rider Cash Settlement & Sales Reports"), false);
  assert.equal(billingSrc.includes("bg-emerald-600 border-emerald-600"), true);

  // Sidebar places Revenue before Billing & Plans, and Store Profile always last (regardless of subscription plan)
  const revenueIdx = layoutSrc.indexOf('label: "Revenue"');
  const billingIdx = layoutSrc.indexOf('label: "Billing & Plans"');
  const communityIdxCheck = layoutSrc.indexOf('label: "Foodie Community"');
  const profileIdx = layoutSrc.indexOf('label: "Store Profile"');
  assert.ok(
    revenueIdx > -1 &&
      billingIdx > revenueIdx &&
      communityIdxCheck > billingIdx &&
      profileIdx > communityIdxCheck
  );

  // Overview orders & table bookings use subtle orange-tinted card outlines and clickable Booking Details modal
  assert.equal(overviewSrc.includes("border-orange-200/90"), true);
  assert.equal(overviewSrc.includes("Table Booking Details"), true);
  assert.equal(overviewSrc.includes("setViewingReservation(res)"), true);
  assert.equal(dropdownSrc.includes("fitsLeftAligned"), true);

  // Store Menu Highlights container removed from Overview
  assert.equal(overviewSrc.includes("Store Menu Highlights"), false);
});

test("Phase 93: Commercial Foodie Community page unlocks below Billing & Plans and subscription updates sync live across all merchant tabs without reload", () => {
  const root = process.cwd();
  const layoutSrc = fs.readFileSync(path.join(root, "app/(web)/dashboard/_layout.tsx"), "utf-8");
  const communitySrc = fs.readFileSync(path.join(root, "app/(web)/dashboard/community.tsx"), "utf-8");
  const billingSrc = fs.readFileSync(path.join(root, "app/(web)/dashboard/billing.tsx"), "utf-8");
  const menuSrc = fs.readFileSync(path.join(root, "app/(web)/dashboard/menu.tsx"), "utf-8");
  const profileSrc = fs.readFileSync(path.join(root, "app/(web)/dashboard/profile.tsx"), "utf-8");
  const overviewSrc = fs.readFileSync(path.join(root, "app/(web)/dashboard/index.tsx"), "utf-8");

  // Commercial Foodie Community placed below Billing & Plans and gated by Commercial tier
  const billingIdx = layoutSrc.indexOf('label: "Billing & Plans"');
  const communityIdx = layoutSrc.indexOf('label: "Foodie Community"');
  assert.ok(billingIdx > -1 && communityIdx > billingIdx);
  assert.equal(layoutSrc.includes("canStoreAccessCommunity"), true);
  assert.equal(layoutSrc.includes("MerchantCommunityScreen"), true);

  // Merchant Community page mirrors Customer Community capabilities (photo upload, store/dish tagging, post details, profiles)
  assert.equal(communitySrc.includes("StoreTagAutofillInput"), true);
  assert.equal(communitySrc.includes("validateCommunityPostDraft"), true);
  assert.equal(communitySrc.includes("uploadDishPhoto"), true);
  assert.equal(communitySrc.includes("PostDetailModal"), true);
  assert.equal(communitySrc.includes("CustomerPublicProfileModal"), true);
  assert.equal(communitySrc.includes('scope: "merchant"'), true);

  // Zero emojis in Merchant Community page
  const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  assert.equal(emojiRegex.test(communitySrc), false);

  // Instant cross-tab subscription sync emitted from Billing and subscribed across all mounted tabs
  assert.equal(billingSrc.includes("emitStoreSubscriptionUpdated"), true);
  assert.equal(layoutSrc.includes("subscribeToStoreSubscriptionChanges"), true);
  assert.equal(menuSrc.includes("subscribeToStoreSubscriptionChanges"), true);
  assert.equal(profileSrc.includes("subscribeToStoreSubscriptionChanges"), true);
  assert.equal(overviewSrc.includes("subscribeToStoreSubscriptionChanges"), true);
  assert.equal(communitySrc.includes("subscribeToStoreSubscriptionChanges"), true);

  // Runtime test of cross-tab subscription pub/sub (storeId scoped + normalized tier + clean unsubscribe)
  const receivedStoreA: StoreSubscriptionUpdatePayload[] = [];
  const receivedStoreB: StoreSubscriptionUpdatePayload[] = [];
  const unsubA = subscribeToStoreSubscriptionChanges("store-a", (p) => receivedStoreA.push(p));
  const unsubB = subscribeToStoreSubscriptionChanges("store-b", (p) => receivedStoreB.push(p));

  emitStoreSubscriptionUpdated({
    storeId: "store-a",
    subscriptionTier: "commercial",
    subscriptionStatus: "active",
  });

  assert.equal(receivedStoreA.length, 1);
  assert.equal(receivedStoreA[0].subscriptionTier, "commercial");
  assert.equal(receivedStoreB.length, 0);

  unsubA();
  unsubB();

  emitStoreSubscriptionUpdated({
    storeId: "store-a",
    subscriptionTier: "standard",
    subscriptionStatus: "active",
  });
  assert.equal(receivedStoreA.length, 1);
});

test("Phase 99: Store Admin uses collapsible left sidebar drawer, persistent cross-tab notifications, compact KPI grid, clean order cards, and clamped Profile table capacity", () => {
  const root = process.cwd();
  const layoutSrc = fs.readFileSync(path.join(root, "app/(web)/dashboard/_layout.tsx"), "utf-8");
  const overviewSrc = fs.readFileSync(path.join(root, "app/(web)/dashboard/index.tsx"), "utf-8");
  const profileSrc = fs.readFileSync(path.join(root, "app/(web)/dashboard/profile.tsx"), "utf-8");
  const notifModalSrc = fs.readFileSync(
    path.join(root, "components/merchant/MerchantNotificationsModal.tsx"),
    "utf-8"
  );

  // Collapsible left sidebar (mobile drawer + desktop rail) replaces cramped horizontal mobile pill bar
  assert.equal(layoutSrc.includes("mobileSidebarOpen"), true);
  assert.equal(layoutSrc.includes("desktopSidebarCollapsed"), true);
  assert.equal(layoutSrc.includes("Open navigation menu"), true);
  assert.equal(layoutSrc.includes("Collapse sidebar"), true);
  assert.equal(layoutSrc.includes("Mobile Sub-Navigation Pills"), false);
  // Equal-length sleek pill burger bars + notification bell icon with floating badge (replacing Menu text button)
  assert.equal(layoutSrc.includes("borderRadius: 999"), true);
  assert.equal(layoutSrc.includes("width: 12, height: 1.8"), false);
  assert.equal(layoutSrc.includes('label: "Dashboard"'), true);
  assert.equal(layoutSrc.includes('label: "Overview"'), false);
  assert.equal(layoutSrc.includes("COMMUNITY_NAV_ITEM, STORE_PROFILE_NAV_ITEM"), true);
  assert.equal(layoutSrc.includes("BASE_MERCHANT_NAV_ITEMS, STORE_PROFILE_NAV_ITEM"), true);
  // Top-nav & sidebar-header notification bells removed (Overview's Guide-adjacent button remains)
  assert.equal(layoutSrc.includes("handleOpenNotifications"), false);
  assert.equal(layoutSrc.includes('accessibilityLabel="Store notifications"'), false);
  assert.equal(layoutSrc.includes("Switch store section"), false);
  // Drawer modal avoids statusBarTranslucent overlap & respects Android/iOS safe-area insets + BackHandler restores recent tab
  assert.equal(layoutSrc.includes("statusBarTranslucent"), false);
  assert.equal(layoutSrc.includes('Platform.OS !== "web" ? Math.max(insets.bottom, 12) : 0'), true);
  assert.equal(layoutSrc.includes("BackHandler.addEventListener"), true);
  assert.equal(layoutSrc.includes("tabHistoryRef"), true);
  // Cross-tab Notifications modal mounted in _layout.tsx (no forced redirect back to Overview) + persistent read state
  assert.equal(layoutSrc.includes("<MerchantNotificationsModal"), true);
  assert.equal(layoutSrc.includes("loadMerchantReadNotifIds"), true);
  assert.equal(layoutSrc.includes("saveMerchantReadNotifIds"), true);
  assert.equal(notifModalSrc.includes("statusBarTranslucent"), false);

  // Compact mobile KPI layout + segmented workspace switcher + adaptive-to-fixed list heights
  assert.equal(overviewSrc.includes("isCompactScreen"), true);
  assert.equal(overviewSrc.includes("mobileWorkspaceTab"), true);
  assert.equal(overviewSrc.includes('width: "48.6%"'), true);
  assert.equal(overviewSrc.includes("{ height: 150 }"), true);
  assert.equal(overviewSrc.includes("{ height: 140 }"), true);
  assert.equal(overviewSrc.includes("BackHandler.addEventListener"), true);
  assert.equal(overviewSrc.includes("extractCustomerOrderNote"), true);
  // Search bar placed before Filter dropdown in both Live Kitchen Queue and Table Bookings
  assert.ok(
    overviewSrc.indexOf('placeholder="Search orders..."') <
      overviewSrc.indexOf("onChange={setOrderFilterTab}")
  );
  assert.ok(
    overviewSrc.indexOf('placeholder="Search bookings..."') <
      overviewSrc.indexOf("onChange={setResFilterTab}")
  );

  // Redundant Dining Tables input, address subtitle, and Community button removed from Dashboard; Profile clamps > MAX_TABLE_CAPACITY
  assert.equal(overviewSrc.includes("Set total dining tables"), false);
  assert.equal(overviewSrc.includes("Open Foodie Community"), false);
  assert.equal(profileSrc.includes("numeric > MAX_TABLE_CAPACITY"), true);
  assert.equal(profileSrc.includes("handleTableCapacityBlur"), true);

  // Runtime verification: persistent read notification IDs & internal audit tag stripping
  const saved = saveMerchantReadNotifIds("store-test-99", { "order-1": true, "res-2": true });
  assert.equal(saved["order-1"], true);
  const reloaded = loadMerchantReadNotifIds("store-test-99");
  assert.equal(reloaded["order-1"], true);
  assert.equal(reloaded["res-2"], true);
  assert.equal(
    extractCustomerOrderNote("[Merchant Re-broadcasted at 1:42:05 PM]"),
    null
  );
  assert.equal(
    extractCustomerOrderNote("Less spicy please | [Merchant Re-broadcasted at 1:42:05 PM]"),
    "Less spicy please"
  );
});

test("Phase 100: Menu Manager uses right-aligned Add New Item, aligned filters, adaptive-to-fixed dish cards, clean modals, no modifiers, and 2-decimal double pricing", () => {
  const root = process.cwd();
  const menuSrc = fs.readFileSync(path.join(root, "app/(web)/dashboard/menu.tsx"), "utf-8");
  const dropdownSrc = fs.readFileSync(
    path.join(root, "components/merchant/MerchantFilterDropdown.tsx"),
    "utf-8"
  );

  // Aligned full-width dropdown support & adaptive-to-fixed Menu Manager container
  assert.equal(dropdownSrc.includes("fullWidth"), true);
  assert.equal(menuSrc.includes("fullWidth={isCompactScreen}"), true);
  assert.equal(menuSrc.includes("{ height: 150 }"), true);
  assert.equal(menuSrc.includes("{ height: isCompactScreen ? 480 : 580 }"), true);
  assert.equal(menuSrc.includes("{ maxHeight: isCompactScreen ? 480 : 580 }"), true);

  // Dish Customizations & Modifiers section removed cleanly
  assert.equal(menuSrc.includes("Dish Customizations & Add-ons"), false);
  assert.equal(menuSrc.includes("MODIFIER_PRESETS"), false);

  // 2-decimal double price formatting wired into edit open, blur, and save
  assert.equal(menuSrc.includes("formatMenuPriceDouble"), true);
  assert.equal(menuSrc.includes("handleItemPriceBlur"), true);
  assert.equal(menuSrc.includes('placeholder="0.00"'), true);

  // Unified single container for Search + Filters + Menu List & polished Delete modal
  assert.equal(menuSrc.includes("Unified Menu Manager Container"), true);
  assert.equal(menuSrc.includes("Delete Menu Item"), true);
  assert.equal(menuSrc.includes("Confirm removal from live menu"), true);

  // Fix menu_items column grants migration & Android ArrayBuffer image upload
  const grantsMigration = fs.readFileSync(
    path.join(root, "supabase/migrations/20261204000200_fix_menu_items_column_grants.sql"),
    "utf-8"
  );
  const storageSrc = fs.readFileSync(path.join(root, "services/storage.ts"), "utf-8");
  const catalogSrc = fs.readFileSync(path.join(root, "services/catalog.ts"), "utf-8");
  assert.equal(grantsMigration.includes("modifiers"), true);
  assert.equal(grantsMigration.includes("archived_at"), true);
  assert.equal(storageSrc.includes("toBinaryUploadBody"), true);
  assert.equal(storageSrc.includes("arrayBuffer"), true);
  assert.equal(catalogSrc.includes("permission denied"), true);
  assert.equal(catalogSrc.includes("image_urls"), true);
  assert.equal(catalogSrc.includes("allergy_caution"), true);
  assert.equal(catalogSrc.includes("serving_size"), true);
  assert.equal(menuSrc.includes("Allergy / Dietary Caution"), true);
  assert.equal(menuSrc.includes("Serving Size"), true);
  // Serving label is uniform everywhere: always "Good for N pax"
  assert.equal(formatServingSizeLabel("Good for 3 pax"), "Good for 3 pax");
  assert.equal(formatServingSizeLabel("2 pax"), "Good for 2 pax");
  assert.equal(formatServingSizeLabel("Standard single serving"), "Good for 1 pax");
  assert.equal(formatServingSizeLabel(undefined), "Good for 1 pax");
  assert.equal(formatServingSizeLabel("Good for 45 pax"), "Good for 1 pax");
  assert.equal(menuSrc.includes("0.0 (0)"), true);
  assert.equal(menuSrc.includes("MAX_DISH_GALLERY_PHOTOS = 6"), true);
  assert.equal(menuSrc.includes("Add More Photos"), true);
  assert.equal(menuSrc.includes("All Dish Photos"), true);
  assert.equal(menuSrc.includes("Another Angle"), false);

  // Store Admin Dashboard & Revenue display real customer & rider names via participant RLS
  const profilesRlsMigration = fs.readFileSync(
    path.join(root, "supabase/migrations/20261204000700_merchant_read_order_participant_profiles.sql"),
    "utf-8"
  );
  const dashboardSrc = fs.readFileSync(path.join(root, "app/(web)/dashboard/index.tsx"), "utf-8");
  const revenueSrc = fs.readFileSync(path.join(root, "app/(web)/dashboard/revenue.tsx"), "utf-8");
  assert.equal(profilesRlsMigration.includes("profiles_merchant_order_participants"), true);
  assert.equal(profilesRlsMigration.includes("o.rider_id = profiles.id"), true);
  assert.equal(dashboardSrc.includes("order.customerName"), true);
  assert.equal(dashboardSrc.includes("order.riderName"), true);
  assert.equal(revenueSrc.includes("ord.riderName"), true);
  assert.equal(revenueSrc.includes("ord.customerName"), true);

  // Store Check-In QR Code on Store Profile with 30-day cooldown + Barangay auto-pin + StoreReviewsSection layout
  const profileSrc2 = fs.readFileSync(path.join(root, "app/(web)/dashboard/profile.tsx"), "utf-8");
  const reviewsSectionSrc = fs.readFileSync(
    path.join(root, "components/merchant/StoreReviewsSection.tsx"),
    "utf-8"
  );
  assert.equal(profileSrc2.includes("Store Check-In QR Code"), true);
  assert.equal(profileSrc2.includes("generateStoreCheckInQr"), true);
  assert.equal(profileSrc2.includes("getBarangayDefaultCoordinates(b)"), true);
  assert.equal(profileSrc2.includes("Storefront preview shown to customers."), false);
  assert.equal(reviewsSectionSrc.includes('textAlignVertical: "center"'), true);
  assert.equal(reviewsSectionSrc.includes("minWidth={128}"), true);
  assert.equal(resolveSafeImageMimeType("text/plain", "file:///photo.jpg"), "image/jpeg");
  assert.equal(resolveSafeImageMimeType(undefined, "file:///dish.png"), "image/png");
  assert.equal(resolveSafeImageMimeType("image/webp", "file:///dish.webp"), "image/webp");

  // Android base64 decoding + magic-byte validation (prevents uploading "File not found" bytes)
  const fakeFileNotFound = new TextEncoder().encode("File not found");
  assert.equal(hasValidImageSignature(fakeFileNotFound), false);
  const validPngBase64 = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  ]).toString("base64");
  const decodedPng = decodeBase64ToUint8Array(validPngBase64);
  assert.equal(decodedPng.byteLength, 12);
  assert.equal(hasValidImageSignature(decodedPng), true);
  const validWebpBase64 = Buffer.from([
    0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
  ]).toString("base64");
  assert.equal(hasValidImageSignature(decodeBase64ToUint8Array(validWebpBase64)), true);
  const dropzoneSrc = fs.readFileSync(
    path.join(root, "components/merchant/ImageUploadDropzone.tsx"),
    "utf-8"
  );
  assert.equal(dropzoneSrc.includes("base64: true"), true);

  // Zero emojis in Menu Manager
  const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  assert.equal(emojiRegex.test(menuSrc), false);
});

test("Phase 104: Store Profile supports live interactive pinned map editing (merchant) and live map preview (customer)", () => {
  const root = process.cwd();
  const catalogSrc = fs.readFileSync(path.join(root, "services/catalog.ts"), "utf-8");
  const nativePickerSrc = fs.readFileSync(
    path.join(root, "components/auth/StoreMapPicker.tsx"),
    "utf-8"
  );
  const webPickerSrc = fs.readFileSync(
    path.join(root, "components/auth/StoreMapPicker.web.tsx"),
    "utf-8"
  );
  const profileSrc = fs.readFileSync(
    path.join(root, "app/(web)/dashboard/profile.tsx"),
    "utf-8"
  );
  const customerStoreSrc = fs.readFileSync(
    path.join(root, "app/(mobile)/store/[id].tsx"),
    "utf-8"
  );

  // Catalog persistence converts lat/lng to PostGIS POINT
  assert.equal(catalogSrc.includes("SRID=4326;POINT("), true);

  // Both native & web StoreMapPicker support click-to-place and draggable pin
  assert.equal(nativePickerSrc.includes("WebView"), true);
  assert.equal(nativePickerSrc.includes("draggable: isEditable"), true);
  assert.equal(nativePickerSrc.includes("MFF_STORE_PIN_CHANGED"), true);
  assert.equal(webPickerSrc.includes("draggable: isEditable"), true);
  assert.equal(webPickerSrc.includes("MFF_STORE_PIN_CHANGED"), true);

  // Store Admin Profile wires StoreMapPicker, address geocoding, locked view/edit mode, and saves lat/lng
  assert.equal(profileSrc.includes("<StoreMapPicker"), true);
  assert.equal(profileSrc.includes("editable={false}"), true);
  assert.equal(profileSrc.includes("Edit Profile"), true);
  assert.equal(profileSrc.includes("hasUnsavedChanges"), true);
  assert.equal(profileSrc.includes("handleCancelEdit"), true);
  assert.equal(profileSrc.includes("editable={isEditing}"), true);
  assert.equal(profileSrc.includes("Click or drag the pin"), true);
  assert.equal(profileSrc.includes("latitude,\n      longitude"), true);
  assert.equal(nativePickerSrc.includes("__MFF_SET_EDITABLE"), true);
  assert.equal(webPickerSrc.includes("MFF_SET_EDITABLE"), true);

  // Customer Store Profile renders pinned location map preview
  assert.equal(customerStoreSrc.includes("<MatiInteractiveMap"), true);
  assert.equal(customerStoreSrc.includes("Pinned Store Location"), true);

  // Zero emojis in Store Profile & StoreMapPicker
  const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  assert.equal(emojiRegex.test(profileSrc), false);
  assert.equal(emojiRegex.test(nativePickerSrc), false);
  assert.equal(emojiRegex.test(webPickerSrc), false);
});
