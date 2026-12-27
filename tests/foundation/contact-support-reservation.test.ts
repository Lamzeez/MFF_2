/// <reference types="node" />
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import {
  SUPPORT_CASE_TYPES,
  isLevelOneSupportCase,
} from "../../lib/support-case-policy";

function readSource(relPath: string): string {
  return readFileSync(resolve(process.cwd(), relPath), "utf8");
}

test("reservation case types exist and reservation no-show is Level-1 (mandatory queue)", () => {
  assert.equal(SUPPORT_CASE_TYPES.includes("reservation_no_show"), true);
  assert.equal(SUPPORT_CASE_TYPES.includes("reservation_issue"), true);
  assert.equal(isLevelOneSupportCase("reservation_no_show"), true);
  assert.equal(isLevelOneSupportCase("reservation_issue"), false);
});

test("migration gates merchant reservation no-show server-side and wires fault domain + intake + warnings", () => {
  const migration = readSource(
    "supabase/migrations/20261216000100_reservation_no_show_and_contact_support.sql",
  );

  // Server gate: confirmed only, store role, scheduled + 15 minutes.
  assert.equal(migration.includes("merchant_report_reservation_no_show"), true);
  assert.equal(migration.includes("v_res.status <> 'confirmed'"), true);
  assert.equal(migration.includes("v_scheduled + interval '15 minutes'"), true);
  assert.equal(migration.includes("private.reservation_scheduled_at"), true);

  // Case is opened against the customer by the merchant report RPC.
  assert.equal(migration.includes("'reservation_no_show', v_res.id, v_res.store_id"), true);

  // Rulings map reservation cases to the reservations fault domain.
  assert.equal(migration.includes("when 'reservation_no_show' then 'reservations'"), true);
  assert.equal(migration.includes("when 'reservation_issue' then 'reservations'"), true);
  assert.equal(migration.includes("'reservations'\n  ));"), true);

  // Contact intake resolves numbers server-side and rechecks party membership.
  assert.equal(migration.includes("create_contact_support_case"), true);
  assert.equal(migration.includes("where order_number = upper(btrim(p_order_number))"), true);
  assert.equal(
    migration.includes("where reservation_number = upper(btrim(p_reservation_number))"),
    true,
  );
  assert.equal(migration.includes("p_intake_type = 'bug_report'"), true);

  // Optional screenshot bucket + 7-day overdue warnings (notification-only).
  assert.equal(migration.includes("'support-evidence'"), true);
  assert.equal(migration.includes("warn_overdue_support_cases"), true);
  assert.equal(migration.includes("Support case still open"), true);

  // Customer dispute path for reservation no-shows.
  assert.equal(migration.includes("create_customer_reservation_no_show_dispute"), true);
});

test("detail RPC exposes reservation evidence to the admin queue", () => {
  const migration = readSource(
    "supabase/migrations/20261216000200_support_case_detail_reservation.sql",
  );
  assert.equal(migration.includes("'reservation'"), true);
  assert.equal(migration.includes("from public.table_reservations"), true);
});

test("shared Contact Support sheet offers bug/order/reservation intakes with optional screenshot", () => {
  const sheet = readSource("components/support/ContactSupportSheet.tsx");
  assert.equal(sheet.includes("Bug Report"), true);
  assert.equal(sheet.includes("Order Case"), true);
  assert.equal(sheet.includes("Reservation Case"), true);
  assert.equal(sheet.includes("Order number *"), true);
  assert.equal(sheet.includes("Reservation number *"), true);
  assert.equal(sheet.includes("(optional)"), true);
  assert.equal(sheet.includes("headset-outline"), false);
  assert.equal(sheet.includes("FontAwesome6"), true);
  assert.equal(sheet.includes('name="headset"'), true);
  assert.equal(sheet.includes("help-buoy-outline"), false);
  // Bottom inset mirrors DishDetailsSheet so system nav buttons never
  // overlap the submit button (Android floor included).
  assert.equal(sheet.includes("paddingBottom: bottomInset + 20"), true);
  assert.equal(sheet.includes('Platform.OS === "android" ? 24 : 12'), true);
  assert.equal(sheet.includes("createContactSupportCase"), true);
  assert.equal(sheet.includes("uploadSupportEvidence"), true);
  assert.equal(sheet.includes("createCustomerReservationNoShowDispute"), true);
  assert.equal(sheet.includes("Store did not confirm COD remittance"), true);
  assert.equal(sheet.includes('opt.value !== "reservation_case"'), true);
});

test("every user role profile exposes Contact Support and refreshes overdue warnings", () => {
  const customerProfile = readSource("app/(mobile)/(tabs)/profile.tsx");
  assert.equal(customerProfile.includes("ContactSupportSheet"), true);
  assert.equal(customerProfile.includes("Contact Support"), true);
  assert.equal(customerProfile.includes("Help & Support"), false);
  assert.equal(customerProfile.includes("FontAwesome6"), true);
  assert.equal(customerProfile.includes('name="headset"'), true);
  assert.equal(customerProfile.includes('refreshSupportCaseWarnings("customer")'), true);

  const rider = readSource("app/(mobile)/rider/index.tsx");
  assert.equal(rider.includes("ContactSupportSheet"), true);
  assert.equal(rider.includes("FontAwesome6"), true);
  assert.equal(rider.includes('name="headset"'), true);
  assert.equal(rider.includes('refreshSupportCaseWarnings("rider")'), true);

  const merchantProfile = readSource("app/(web)/dashboard/profile.tsx");
  assert.equal(merchantProfile.includes("ContactSupportSheet"), true);
  assert.equal(merchantProfile.includes("Contact Support"), true);
  assert.equal(merchantProfile.includes("Help & Support"), false);
  assert.equal(merchantProfile.includes("FontAwesome6"), true);
  assert.equal(merchantProfile.includes('name="headset"'), true);
  assert.equal(merchantProfile.includes('refreshSupportCaseWarnings("merchant")'), true);
});

test("merchant dashboard uses the gated RPC, not the bare status flip, for reservation no-show", () => {
  const dashboard = readSource("app/(web)/dashboard/index.tsx");
  assert.equal(dashboard.includes("merchantReportReservationNoShow"), true);
  assert.equal(dashboard.includes("noShowPastGrace"), true);
  assert.equal(dashboard.includes("isPastConfirmed"), true);
  assert.equal(dashboard.includes('handleReservationUpdate(targetId, "no_show")'), false);
});

test("order lifecycle notifications have a single OS banner path (no actor-side or detector-side local duplicates)", () => {
  const deviceNotifs = readSource("services/device-notifications.ts");
  const orders = readSource("app/(mobile)/(tabs)/orders.tsx");
  const tokenGrantMigration = readSource(
    "supabase/migrations/20261216000400_grant_profile_push_token_column.sql",
  );

  // Push token can actually be saved now (missing grant = dead remote push).
  assert.equal(tokenGrantMigration.includes("grant update (expo_push_token)"), true);

  // Actor-side notifier must not schedule a local banner on the actor device.
  assert.equal(deviceNotifs.includes("await sendSystemNotification(copy.title"), false);
  // Remote push carries a per-order/status collapse ID.
  assert.equal(deviceNotifs.includes("collapseId"), true);

  // Customer Orders detector no longer schedules its own local banner.
  assert.equal(orders.includes("sendSystemNotification"), false);
  assert.equal(orders.includes("previousStatusesRef"), false);
});

test("support popups avoid the keyboard and clear system nav buttons on every role", () => {
  const sheet = readSource("components/support/ContactSupportSheet.tsx");
  assert.equal(sheet.includes("KeyboardAvoidingView"), true);
  assert.equal(sheet.includes("scrollToEnd"), true);

  const orders = readSource("app/(mobile)/(tabs)/orders.tsx");
  assert.equal(orders.includes("KeyboardAvoidingView"), true);
  assert.equal(orders.includes("paddingBottom: bottomInset + 24"), true);
  assert.equal(orders.includes("scrollToEnd"), true);

  const rider = readSource("app/(mobile)/rider/index.tsx");
  assert.equal(rider.includes("KeyboardAvoidingView"), true);
  assert.equal(rider.includes("scrollToEnd"), true);
});

test("customer can dispute a reservation no-show from the reservation card", () => {
  const orders = readSource("app/(mobile)/(tabs)/orders.tsx");
  assert.equal(orders.includes("FontAwesome6"), true);
  assert.equal(orders.includes('name="headset"'), true);
  assert.equal(orders.includes("Dispute this No-Show"), true);
  assert.equal(orders.includes("disputeReservationTarget"), true);
  assert.equal(orders.includes("supportCasesByReservation"), true);
});
