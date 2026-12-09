import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  CUSTOMER_TERMS,
  MERCHANT_TERMS,
  RIDER_TERMS,
  getTermsForRole,
} from "../../lib/terms-and-conditions";
import { filterPhoneInput } from "../../lib/phone";
import {
  validateCustomerEmail,
  validateCustomerFullName,
  validateCustomerMobile,
  validateCustomerRegistrationFields,
} from "../../lib/customer-registration";
import {
  validateRiderFullName,
  validateRiderLicenseExpiry,
  validateRiderLicenseNumber,
  validateRiderMotorcycle,
  validateRiderPlate,
  validateRiderRegistrationFields,
} from "../../lib/rider-registration";

test("Customer Terms & Conditions cover all required platform, COD, and legal policies", () => {
  assert.equal(CUSTOMER_TERMS.role, "customer");
  assert.equal(CUSTOMER_TERMS.sections.length >= 6, true);

  const allContent = CUSTOMER_TERMS.sections
    .map((s) => `${s.title} ${s.content} ${(s.highlights || []).join(" ")}`)
    .join(" ");

  // 1. Serviceability: Mati City 26 official barangays
  assert.match(allContent, /Mati City/);
  assert.match(allContent, /barangay/i);

  // 2. COD & 4-digit Handshake PIN
  assert.match(allContent, /Cash-on-Delivery|COD/);
  assert.match(allContent, /4-digit/i);
  assert.match(allContent, /Handshake PIN/i);

  // 3. Anti-Bogus Buyer Strike Policy (2 strikes threshold)
  assert.match(allContent, /Anti-Bogus Buyer/i);
  assert.match(allContent, /2 Strikes|Second Strike/i);

  // 4. Dine-in Table Reservations (15-minute grace period)
  assert.match(allContent, /reservation/i);
  assert.match(allContent, /15.*minute/i);

  // 5. Community review standards
  assert.match(allContent, /review/i);

  // 6. Data Privacy Act (RA 10173) & Personalization
  assert.match(allContent, /10173|Data Privacy/i);
  assert.match(allContent, /opt-in|personalization/i);
});

test("Store Merchant Partner Terms cover privacy policy and terms and conditions", () => {
  assert.equal(MERCHANT_TERMS.role, "merchant");
  assert.equal(MERCHANT_TERMS.sections.length, 2);

  const allContent = MERCHANT_TERMS.sections
    .map((s) => `${s.title} ${s.content}`)
    .join(" ");

  assert.match(allContent, /Privacy Policy/i);
  assert.match(allContent, /Terms & Conditions/i);
  assert.match(allContent, /Data Privacy Act of 2012|R\.A\. 10173/i);
  assert.match(allContent, /Mati FoodFinder Merchant Platform/i);
});

test("Delivery Rider / Courier Terms cover road safety, atomic dispatch, and COD fiduciary duty", () => {
  assert.equal(RIDER_TERMS.role, "rider");
  assert.equal(RIDER_TERMS.sections.length >= 6, true);

  const allContent = RIDER_TERMS.sections
    .map((s) => `${s.title} ${s.content} ${(s.highlights || []).join(" ")}`)
    .join(" ");

  // 1. Independent contractor status
  assert.match(allContent, /independent contractor/i);

  // 2. Driver license (LTO) & roadworthy vehicle
  assert.match(allContent, /LTO|Driver.*License/i);
  assert.match(allContent, /thermal bag/i);

  // 3. Atomic job claim & 4-digit PIN handoff
  assert.match(allContent, /one.*job|single/i);
  assert.match(allContent, /4-digit.*PIN/i);

  // 4. COD Remittance & Article 315 Revised Penal Code (Estafa)
  assert.match(allContent, /fiduciary/i);
  assert.match(allContent, /Estafa|315/i);

  // 5. Customer no-show GPS proximity beacon audit
  assert.match(allContent, /500-meter|proximity/i);
  assert.match(allContent, /no-show/i);
});

test("Terms getter function resolves correct role definitions", () => {
  assert.equal(getTermsForRole("customer").role, "customer");
  assert.equal(getTermsForRole("merchant").role, "merchant");
  assert.equal(getTermsForRole("rider").role, "rider");
});

test("All 3 registration portals integrate Terms & Conditions modals and agreements", () => {
  // 1. Customer Registration
  const accountFormPath = path.resolve(process.cwd(), "components/auth/AccountForm.tsx");
  const accountFormSource = fs.readFileSync(accountFormPath, "utf-8");
  assert.equal(accountFormSource.includes("TermsModal"), true);
  assert.equal(accountFormSource.includes('role="customer"'), true);
  assert.equal(accountFormSource.includes("setShowTermsModal(true)"), true);
  assert.equal(accountFormSource.includes("customerTermsAgreed"), true);
  assert.equal(accountFormSource.includes("!customerTermsAgreed"), true);

  // 2. Merchant Store Registration
  const storeRegPath = path.resolve(process.cwd(), "app/(web)/auth/store-register.tsx");
  const storeRegSource = fs.readFileSync(storeRegPath, "utf-8");
  assert.equal(storeRegSource.includes("TermsModal"), true);
  assert.equal(storeRegSource.includes('role="merchant"'), true);
  assert.equal(storeRegSource.includes("termsAgreed"), true);
  // Submit stays pressable (dimmed via canSubmit) so validation feedback shows;
  // the handler itself blocks submission until terms are agreed.
  assert.equal(storeRegSource.includes("disabled={loading}"), true);
  assert.equal(storeRegSource.includes("if (!termsAgreed)"), true);

  // 3. Courier Rider Registration
  const riderRegPath = path.resolve(process.cwd(), "app/(mobile)/auth/rider-register.tsx");
  const riderRegSource = fs.readFileSync(riderRegPath, "utf-8");
  assert.equal(riderRegSource.includes("TermsModal"), true);
  assert.equal(riderRegSource.includes('role="rider"'), true);
  assert.equal(riderRegSource.includes("setShowTermsModal(true)"), true);
  assert.equal(riderRegSource.includes("useState(false)"), true);
  assert.equal(riderRegSource.includes("const canSubmit = isFormValid && riderCodAgreed;"), true);
  assert.equal(riderRegSource.includes("if (!riderCodAgreed)"), true);
});

test("TERMS_AND_CONDITIONS.md documentation exists and covers all non-admin roles", () => {
  const docPath = path.resolve(process.cwd(), "docs/TERMS_AND_CONDITIONS.md");
  assert.equal(fs.existsSync(docPath), true, "docs/TERMS_AND_CONDITIONS.md must exist");
  const docSource = fs.readFileSync(docPath, "utf-8");
  assert.equal(docSource.includes("Customer / Foodie Terms & Conditions"), true);
  assert.equal(docSource.includes("Store Merchant Partner Terms & Conditions"), true);
  assert.equal(docSource.includes("Delivery Courier Partner Terms & Conditions"), true);
  assert.equal(docSource.includes("Exclusion of System Administrators"), true);
});

test("Merchant Store Registration UI conforms to simplified labels, 1:1 map, and Image 2 terms layout", () => {
  const storeRegPath = path.resolve(process.cwd(), "app/(web)/auth/store-register.tsx");
  const storeRegSource = fs.readFileSync(storeRegPath, "utf-8");

  // Simplified and clean wording
  assert.equal(storeRegSource.includes("3. Personal Information"), true);
  assert.equal(storeRegSource.includes("Store Contact Phone *"), true);
  assert.equal(storeRegSource.includes("Full Name *"), true);
  assert.equal(storeRegSource.includes("2. Store Address"), true);
  assert.equal(storeRegSource.includes("Clear Draft"), true);

  // Removed redundant labels
  assert.equal(storeRegSource.includes("Owner Full Name"), false);
  assert.equal(storeRegSource.includes("Owner Mobile"), false);
  assert.equal(storeRegSource.includes("Required fields *"), false);
  assert.equal(storeRegSource.includes("Address & Map Pinpoint"), false);
  assert.equal(storeRegSource.includes("Within Mati City boundaries"), false);
  assert.equal(storeRegSource.includes("Owner Mobile (GCash)"), false);
  assert.equal(storeRegSource.includes("({categories.length} selected)"), false);
  assert.equal(storeRegSource.includes("Choose 30-minute AM/PM time slots or toggle 24-hour service"), false);

  // Streamlined on-page legal agreement: highlighted in blue, Terms & Conditions wording
  assert.equal(storeRegSource.includes("Privacy Policy"), true);
  assert.equal(storeRegSource.includes("Terms & Conditions"), true);
  assert.equal(storeRegSource.includes("text-blue-600"), true);
  assert.equal(storeRegSource.includes("Privacy Statement"), false);
  assert.equal(storeRegSource.includes("Click to view more"), false);
  assert.equal(storeRegSource.includes("I have read and agree to the"), true);

  // Barangay Autofill Input removed official badge
  const brgyInputPath = path.resolve(process.cwd(), "components/ui/BarangayAutofillInput.tsx");
  const brgyInputSource = fs.readFileSync(brgyInputPath, "utf-8");
  assert.equal(brgyInputSource.includes("Official Mati Brgy"), false);

  // Map Picker enforces 1:1 aspect ratio and Mati boundaries
  const mapPickerPath = path.resolve(process.cwd(), "components/auth/StoreMapPicker.web.tsx");
  const mapPickerSource = fs.readFileSync(mapPickerPath, "utf-8");
  assert.equal(mapPickerSource.includes("aspectRatio: 1"), true);
  assert.equal(mapPickerSource.includes("matiBounds"), true);
  assert.equal(mapPickerSource.includes("maxBoundsViscosity"), true);
});

test("Rider & Customer registration align Terms checkbox/popup, and Customer enforces Confirm Password, live password checker, and required Mobile Number", () => {
  const accountFormPath = path.resolve(process.cwd(), "components/auth/AccountForm.tsx");
  const accountFormSource = fs.readFileSync(accountFormPath, "utf-8");
  const riderRegPath = path.resolve(process.cwd(), "app/(mobile)/auth/rider-register.tsx");
  const riderRegSource = fs.readFileSync(riderRegPath, "utf-8");
  const termsModalPath = path.resolve(process.cwd(), "components/ui/TermsModal.tsx");
  const termsModalSource = fs.readFileSync(termsModalPath, "utf-8");

  // 1. Both rider and customer registration use exact store-register Terms checkbox & popup config
  for (const src of [accountFormSource, riderRegSource]) {
    assert.equal(src.includes("I have read and agree to the"), true);
    assert.equal(src.includes("Privacy Policy"), true);
    assert.equal(src.includes("Terms & Conditions"), true);
    assert.equal(src.includes("text-blue-600"), true);
    assert.equal(src.includes("showAcceptButton={false}"), true);
    assert.equal(src.includes('closeButtonLabel="I Understand"'), true);
  }
  assert.equal(riderRegSource.includes("Cash-on-Delivery (COD) Remittance Protocol"), false);
  assert.equal(termsModalSource.includes("isStreamlinedModal"), true);

  // 2. Customer registration adds Confirm Password, live password checker, and required Mobile Number
  assert.equal(accountFormSource.includes("Mobile Number *"), true);
  assert.equal(accountFormSource.includes(">Optional<"), false);
  assert.equal(accountFormSource.includes("Confirm Password *"), true);
  assert.equal(accountFormSource.includes("Passwords match."), true);
  assert.equal(accountFormSource.includes("Passwords do not match."), true);
  assert.equal(accountFormSource.includes("LivePasswordSentence"), true);
  assert.equal(accountFormSource.includes("evaluateMerchantPassword"), true);
});

test("Customer registration validates required inputs live, enforces 09XX XXX XXXX & @domain email, and aligns Privacy Policy box", () => {
  // 1. Mobile input enforces digits-only 09XX XXX XXXX
  assert.equal(filterPhoneInput("abc09171234567xyz"), "0917 123 4567");
  assert.equal(filterPhoneInput("0980"), "0980");
  assert.equal(validateCustomerMobile("") !== undefined, true);
  assert.equal(validateCustomerMobile("0980") !== undefined, true);
  assert.equal(validateCustomerMobile("0917 123 4567"), undefined);

  // 2. Email enforces '@' + valid domain (gmail.com, proton.me, etc.)
  assert.equal(validateCustomerEmail("") !== undefined, true);
  assert.equal(validateCustomerEmail("maria.gmail.com") !== undefined, true);
  assert.equal(validateCustomerEmail("maria@gmail") !== undefined, true);
  assert.equal(validateCustomerEmail("maria@.com") !== undefined, true);
  assert.equal(validateCustomerEmail("maria@gmail.com"), undefined);
  assert.equal(validateCustomerEmail("maria@proton.me"), undefined);

  // 3. Full name is required and letters-only
  assert.equal(validateCustomerFullName("") !== undefined, true);
  assert.equal(validateCustomerFullName("A") !== undefined, true);
  assert.equal(validateCustomerFullName("Maria 123") !== undefined, true);
  assert.equal(validateCustomerFullName("Maria Santos"), undefined);

  // 4. Aggregate validation rejects incomplete/mismatched sets and passes complete valid sets
  const invalidErrors = validateCustomerRegistrationFields({
    name: "",
    phone: "0980",
    email: "bad-email",
    password: "short",
    confirmPassword: "other",
  });
  assert.equal(Object.keys(invalidErrors).length, 5);

  const validErrors = validateCustomerRegistrationFields({
    name: "Maria Santos",
    phone: "0917 123 4567",
    email: "maria.santos@proton.me",
    password: "StrongPassword123",
    confirmPassword: "StrongPassword123",
  });
  assert.equal(Object.keys(validErrors).length, 0);

  // 5. AccountForm UI exposes required markers, live gating, and aligned Privacy Policy card
  const accountFormPath = path.resolve(process.cwd(), "components/auth/AccountForm.tsx");
  const accountFormSource = fs.readFileSync(accountFormPath, "utf-8");
  assert.equal(accountFormSource.includes("Full Name *"), true);
  assert.equal(accountFormSource.includes("Mobile Number *"), true);
  assert.equal(accountFormSource.includes('"Email Address *"'), true);
  assert.equal(accountFormSource.includes('"Password *"'), true);
  assert.equal(accountFormSource.includes("Confirm Password *"), true);
  assert.equal(accountFormSource.includes("canSubmitRegister"), true);
  assert.equal(accountFormSource.includes("FieldValidationRow"), true);
  assert.equal(accountFormSource.includes("flex-row items-start gap-3"), true);
  assert.equal(accountFormSource.includes("flex-1 text-xs sm:text-[13px] text-gray-800 text-left leading-5"), true);
});

test("Rider registration validates all fields & required documents, uses FloatingErrorModal, aligns Privacy box, and removes redundant copy", () => {
  // 1. Per-field validation catches gibberish and accepts valid courier inputs
  assert.equal(validateRiderFullName("a") !== undefined, true);
  assert.equal(validateRiderFullName("Juan Dela Cruz"), undefined);
  assert.equal(validateRiderMotorcycle("12") !== undefined, true);
  assert.equal(validateRiderMotorcycle("Honda Click 125i"), undefined);
  assert.equal(validateRiderPlate("KJASDN") !== undefined, true);
  assert.equal(validateRiderPlate("123-ABC"), undefined);
  assert.equal(validateRiderLicenseNumber("KJANSDKJN") !== undefined, true);
  assert.equal(validateRiderLicenseNumber("L02-19-123456"), undefined);
  assert.equal(validateRiderLicenseExpiry("2020-01-01", new Date("2026-11-29")).isExpired, true);
  assert.equal(validateRiderLicenseExpiry("2028-02-31", new Date("2026-11-29")).error !== undefined, true);
  assert.equal(validateRiderLicenseExpiry("2028-05-15", new Date("2026-11-29")).error, undefined);

  // 2. Documents are strictly required in validation
  const missingDocsErrors = validateRiderRegistrationFields(
    {
      name: "Juan Dela Cruz",
      phone: "0917 123 4567",
      email: "juan@gmail.com",
      barangay: "Central (City Proper/Poblacion)",
      motorcycle: "Honda Click 125i",
      plate: "123-ABC",
      license: "L02-19-123456",
      licenseExpiry: "2028-05-15",
      hasLicenseDocument: false,
      hasVehicleDocument: false,
      password: "StrongPassword123",
      confirmPassword: "StrongPassword123",
    },
    new Date("2026-11-29")
  );
  assert.equal(Boolean(missingDocsErrors.licenseDocument), true);
  assert.equal(Boolean(missingDocsErrors.vehicleDocument), true);

  const validErrors = validateRiderRegistrationFields(
    {
      name: "Juan Dela Cruz",
      phone: "0917 123 4567",
      email: "juan@proton.me",
      barangay: "Central (City Proper/Poblacion)",
      motorcycle: "Honda Click 125i",
      plate: "123-ABC",
      license: "L02-19-123456",
      licenseExpiry: "2028-05-15",
      hasLicenseDocument: true,
      hasVehicleDocument: true,
      password: "StrongPassword123",
      confirmPassword: "StrongPassword123",
    },
    new Date("2026-11-29")
  );
  assert.equal(Object.keys(validErrors).length, 0);

  // 3. Rider UI removes Alert.alert, integrates FloatingErrorModal, fixes Privacy box, and removes redundant labels
  const riderRegSource = fs.readFileSync(
    path.resolve(process.cwd(), "app/(mobile)/auth/rider-register.tsx"),
    "utf-8"
  );
  const modalSource = fs.readFileSync(
    path.resolve(process.cwd(), "components/ui/FloatingErrorModal.tsx"),
    "utf-8"
  );
  const dropzoneSource = fs.readFileSync(
    path.resolve(process.cwd(), "components/merchant/ImageUploadDropzone.tsx"),
    "utf-8"
  );

  assert.equal(riderRegSource.includes("Alert.alert"), false);
  assert.equal(riderRegSource.includes("FloatingErrorModal"), true);
  assert.equal(modalSource.includes("StyleSheet.absoluteFill"), true);
  assert.equal(modalSource.includes("onPress={onClose}"), true);
  assert.equal(riderRegSource.includes("flex-row items-start gap-3"), true);
  assert.equal(riderRegSource.includes("flex-1 text-xs sm:text-[13px] text-gray-800 text-left leading-5"), true);
  assert.equal(riderRegSource.includes("Plate Number / MV File No."), false);
  assert.equal(riderRegSource.includes("Account Sign-In"), false);
  assert.equal(riderRegSource.includes("Active for Dispatch"), false);
  assert.equal(dropzoneSource.includes("Drag & drop or click to browse"), false);
});
