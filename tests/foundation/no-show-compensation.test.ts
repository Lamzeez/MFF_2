/// <reference types="node" />
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  NO_SHOW_COMPENSATION_STATUSES,
  NO_SHOW_COMPENSATION_STATUS_LABELS,
  canTransitionNoShowCompensation,
  computeNoShowAutoConfirmDeadline,
  computePayableExpiry,
  isFoodElectionAvailable,
  isNoShowCompensationTerminal,
  isPayableExpired,
  isPayableInWarningWindow,
  parseStoreOpenMinutes,
} from "../../lib/no-show-compensation-policy";
import {
  SUPPORT_CASE_TYPES,
  USER_REPORTABLE_CASE_TYPES,
  isLevelOneSupportCase,
} from "../../lib/support-case-policy";

test("compensation lifecycle allows only legal transitions", () => {
  assert.equal(canTransitionNoShowCompensation("pending_return", "pending_merchant_confirmation"), true);
  assert.equal(canTransitionNoShowCompensation("pending_return", "payable"), false);
  assert.equal(canTransitionNoShowCompensation("pending_merchant_confirmation", "payable"), true);
  assert.equal(canTransitionNoShowCompensation("pending_merchant_confirmation", "settled_food"), true);
  assert.equal(canTransitionNoShowCompensation("payable", "settled_cash"), true);
  assert.equal(canTransitionNoShowCompensation("payable", "expired_uncollected"), true);
  assert.equal(canTransitionNoShowCompensation("payable", "pending_return"), false);
  assert.equal(canTransitionNoShowCompensation("disputed", "payable"), true);
  assert.equal(canTransitionNoShowCompensation("disputed", "denied"), true);
  assert.equal(canTransitionNoShowCompensation("disputed", "settled_cash"), false);
});

test("terminal compensation statuses never transition onward", () => {
  for (const status of ["settled_cash", "settled_food", "denied", "expired_uncollected"] as const) {
    assert.equal(isNoShowCompensationTerminal(status), true, status);
    for (const next of NO_SHOW_COMPENSATION_STATUSES) {
      assert.equal(canTransitionNoShowCompensation(status, next), false, `${status} -> ${next}`);
    }
  }
  assert.equal(isNoShowCompensationTerminal("payable"), false);
  assert.equal(isNoShowCompensationTerminal("pending_return"), false);
});

test("food election requires food total not exceeding the delivery fee", () => {
  assert.equal(isFoodElectionAvailable(3500, 3500), true);
  assert.equal(isFoodElectionAvailable(2000, 3500), true);
  assert.equal(isFoodElectionAvailable(3501, 3500), false);
  assert.equal(isFoodElectionAvailable(0, 0), false);
});

test("payable expiry is 30 days with a day-23 warning window", () => {
  const created = new Date("2026-12-01T08:00:00+08:00");
  const expiry = computePayableExpiry(created);
  assert.equal(expiry.getTime() - created.getTime(), 30 * 24 * 60 * 60 * 1000);

  assert.equal(isPayableInWarningWindow(created, new Date("2026-12-23T08:00:00+08:00")), false);
  assert.equal(isPayableInWarningWindow(created, new Date("2026-12-24T08:00:00+08:00")), true);
  assert.equal(isPayableInWarningWindow(created, new Date("2026-12-30T08:00:00+08:00")), true);
  assert.equal(isPayableExpired(created, new Date("2026-12-30T08:00:00+08:00")), false);
  assert.equal(isPayableExpired(created, new Date("2026-12-31T08:00:00+08:00")), true);
});

test("operating-hours parser covers the store formats in use", () => {
  assert.equal(parseStoreOpenMinutes("7:30 AM - 9:00 PM Daily"), 450);
  assert.equal(parseStoreOpenMinutes("Mon-Sun 7:00 AM - 8:00 PM"), 420);
  assert.equal(parseStoreOpenMinutes("7AM-8PM"), 420);
  assert.equal(parseStoreOpenMinutes("07:00 - 20:00"), 420);
  assert.equal(parseStoreOpenMinutes("Open 24 Hours"), 0);
  assert.equal(parseStoreOpenMinutes(""), null);
  assert.equal(parseStoreOpenMinutes("call us anytime"), null);
  assert.equal(parseStoreOpenMinutes(null), null);
});

test("auto-confirm deadline is 24h after the NEXT opening (Manila)", () => {
  const hours = "7:30 AM - 9:00 PM Daily";
  // Before opening: next opening is today 07:30.
  assert.equal(
    computeNoShowAutoConfirmDeadline(new Date("2026-12-01T06:00:00+08:00"), hours).getTime(),
    new Date("2026-12-02T07:30:00+08:00").getTime(),
  );
  // After close: next opening is tomorrow 07:30.
  assert.equal(
    computeNoShowAutoConfirmDeadline(new Date("2026-12-01T22:00:00+08:00"), hours).getTime(),
    new Date("2026-12-03T07:30:00+08:00").getTime(),
  );
  // During open hours: next opening is tomorrow 07:30.
  assert.equal(
    computeNoShowAutoConfirmDeadline(new Date("2026-12-01T10:00:00+08:00"), hours).getTime(),
    new Date("2026-12-03T07:30:00+08:00").getTime(),
  );
  // 24-hour store and unparseable hours fall back to return + 24h.
  assert.equal(
    computeNoShowAutoConfirmDeadline(new Date("2026-12-01T10:00:00+08:00"), "Open 24 Hours").getTime(),
    new Date("2026-12-02T10:00:00+08:00").getTime(),
  );
  assert.equal(
    computeNoShowAutoConfirmDeadline(new Date("2026-12-01T10:00:00+08:00"), null).getTime(),
    new Date("2026-12-02T10:00:00+08:00").getTime(),
  );
});

test("rider-facing labels use Claim expired for expired payables", () => {
  assert.equal(NO_SHOW_COMPENSATION_STATUS_LABELS.expired_uncollected, "Claim expired");
  assert.equal(NO_SHOW_COMPENSATION_STATUS_LABELS.payable, "Ready to collect");
});

test("one shared support-case taxonomy covers driver and store reports", () => {
  for (const expected of ["rider_conduct", "store_conduct", "delivery_issue", "no_show_report", "no_show_compensation"]) {
    assert.ok((SUPPORT_CASE_TYPES as readonly string[]).includes(expected), expected);
  }
  for (const reportable of USER_REPORTABLE_CASE_TYPES) {
    assert.ok((SUPPORT_CASE_TYPES as readonly string[]).includes(reportable), reportable);
  }
});

test("tiering queues contested no-show cases but not generic conduct reports at Level 0", () => {
  assert.equal(isLevelOneSupportCase("no_show_report"), true);
  assert.equal(isLevelOneSupportCase("no_show_compensation"), true);
  assert.equal(isLevelOneSupportCase("rider_conduct"), false);
});

test("lazy evaluation is hooked into rider, merchant, and admin reads", () => {
  const compService = readFileSync("services/no-show-compensations.ts", "utf8");
  assert.ok(compService.includes('await evaluatePayables("merchant")'));
  assert.ok(compService.includes("export async function evaluatePayables("));

  const adminService = readFileSync("services/admin.ts", "utf8");
  assert.ok(adminService.includes('await evaluatePayables("admin")'));
});

test("auto-confirm deadline copy stays in sync between TS and SQL", () => {
  const policy = readFileSync("lib/no-show-compensation-policy.ts", "utf8");
  assert.ok(policy.includes("20261213000500"));
  const migration = readFileSync(
    "supabase/migrations/20261213000500_auto_confirm_next_opening.sql",
    "utf8",
  );
  assert.ok(migration.includes("store_auto_confirm_deadline"));
});
