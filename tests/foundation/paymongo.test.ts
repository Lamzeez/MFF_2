import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  PLATFORM_INSTAPAY_ACCOUNT,
  submitManualSubscriptionPayment,
  fetchStoreSubscriptionInvoices,
  fetchAdminSubscriptionPayments,
  reviewManualSubscriptionPayment,
} from "../../services/paymongo";

test("services/paymongo.ts exports required manual InstaPay QR subscription methods", () => {
  assert.equal(PLATFORM_INSTAPAY_ACCOUNT.accountName, "Dennis Dave Lamoste");
  assert.equal(PLATFORM_INSTAPAY_ACCOUNT.phoneNumber, "09510472553");
  assert.equal(typeof submitManualSubscriptionPayment, "function");
  assert.equal(typeof fetchStoreSubscriptionInvoices, "function");
  assert.equal(typeof fetchAdminSubscriptionPayments, "function");
  assert.equal(typeof reviewManualSubscriptionPayment, "function");
});

test("submitManualSubscriptionPayment validates reference number and proof screenshot before RPC", async () => {
  const shortRef = await submitManualSubscriptionPayment({
    storeId: "store-1",
    tier: "standard",
    referenceNumber: "123",
    proofUrl: "https://example.com/proof.jpg",
  });
  assert.equal(shortRef.success, false);

  const missingProof = await submitManualSubscriptionPayment({
    storeId: "store-1",
    tier: "standard",
    referenceNumber: "9012345678901",
    proofUrl: "   ",
  });
  assert.equal(missingProof.success, false);
});

test("InstaPay QR subscription migration and QR asset exist", () => {
  const migrationPath = path.resolve(
    process.cwd(),
    "supabase/migrations/20261221000100_instapay_qr_subscription_terms.sql"
  );
  const qrAssetPath = path.resolve(process.cwd(), "assets/platform-gcash-qr.jpg");
  assert.equal(fs.existsSync(migrationPath), true, "InstaPay QR migration must exist");
  assert.equal(fs.existsSync(qrAssetPath), true, "Platform InstaPay QR asset must exist");

  const sql = fs.readFileSync(migrationPath, "utf-8");
  assert.equal(sql.includes("submit_manual_subscription_payment"), true);
  assert.equal(sql.includes("review_manual_subscription_payment"), true);
  assert.equal(sql.includes("get_admin_subscription_payments"), true);
  assert.equal(sql.includes("payment_reference_number"), true);
  assert.equal(sql.includes("proof_image_url"), true);
});

test("Store billing dashboard integrates GcashSubscriptionModal and invoice ledger", () => {
  const billingPath = path.resolve(process.cwd(), "app/(web)/dashboard/billing.tsx");
  assert.equal(fs.existsSync(billingPath), true, "billing.tsx must exist");
  const source = fs.readFileSync(billingPath, "utf-8");

  assert.equal(source.includes("GcashSubscriptionModal"), true);
  assert.equal(source.includes("fetchStoreSubscriptionInvoices"), true);
  assert.equal(source.includes("ActionSuccessModal"), true);
  assert.equal(source.includes("SubscriptionConfirmModal"), true);
  assert.equal(source.includes("Pay via InstaPay QR"), true);
  assert.equal(source.includes(">History<"), true);
  assert.equal(source.includes("Pending Verification"), true);
});

test("System Admin moderation integrates Subscriptions InstaPay QR verification tab", () => {
  const moderationPath = path.resolve(process.cwd(), "app/(web)/system-admin/moderation.tsx");
  assert.equal(fs.existsSync(moderationPath), true, "moderation.tsx must exist");
  const source = fs.readFileSync(moderationPath, "utf-8");

  assert.equal(source.includes("fetchAdminSubscriptionPayments"), true);
  assert.equal(source.includes("reviewManualSubscriptionPayment"), true);
  assert.equal(source.includes("Approve & Activate"), true);
  assert.equal(source.includes("View Receipt"), true);
});

test("Store merchant dashboard layout enforces persistent tab recovery across page refreshes", () => {
  const layoutPath = path.resolve(process.cwd(), "app/(web)/dashboard/_layout.tsx");
  assert.equal(fs.existsSync(layoutPath), true);
  const source = fs.readFileSync(layoutPath, "utf-8");

  assert.equal(source.includes("resolveActiveMerchantTab"), true);
  assert.equal(source.includes("mff_merchant_active_tab"), true);
  assert.equal(source.includes("handleSelectTab"), true);
});

test("GcashSubscriptionModal and SubscriptionConfirmModal exist with InstaPay QR labels and backdrop close", () => {
  const gcashModalPath = path.resolve(process.cwd(), "components/ui/GcashSubscriptionModal.tsx");
  const confirmModalPath = path.resolve(
    process.cwd(),
    "components/ui/SubscriptionConfirmModal.tsx"
  );
  assert.equal(fs.existsSync(gcashModalPath), true, "GcashSubscriptionModal.tsx must exist");
  assert.equal(fs.existsSync(confirmModalPath), true, "SubscriptionConfirmModal.tsx must exist");

  const gcashSource = fs.readFileSync(gcashModalPath, "utf-8");
  assert.equal(gcashSource.includes("InstaPay QR"), true);
  assert.equal(gcashSource.includes("Reference Number"), true);
  assert.equal(gcashSource.includes("Receipt Screenshot"), true);
  assert.equal(gcashSource.includes("stopPropagation"), true);
  assert.equal(gcashSource.includes("getSubscriptionTierTheme"), true);
});
