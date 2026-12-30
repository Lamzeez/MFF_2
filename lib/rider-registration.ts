import { MATI_BARANGAYS, matchOfficialBarangay } from "../mock/barangays";
import { evaluateMerchantPassword } from "../services/merchant-registration";
import {
  validateCustomerEmail,
  validateCustomerMobile,
} from "./customer-registration";

export type RiderRegistrationFieldKey =
  | "name"
  | "phone"
  | "email"
  | "barangay"
  | "motorcycle"
  | "plate"
  | "license"
  | "licenseExpiry"
  | "licenseDocument"
  | "vehicleDocument"
  | "instapayQr"
  | "password"
  | "confirmPassword";

export type RiderRegistrationFieldErrors = Partial<
  Record<RiderRegistrationFieldKey, string>
>;

export interface RiderRegistrationInput {
  name: string;
  phone: string;
  email: string;
  barangay: string;
  motorcycle: string;
  plate: string;
  license: string;
  licenseExpiry: string;
  hasLicenseDocument: boolean;
  hasVehicleDocument: boolean;
  hasInstapayQrDocument?: boolean;
  password: string;
  confirmPassword: string;
}

const MATI_BARANGAY_SET = new Set<string>(MATI_BARANGAYS);

export function validateRiderFullName(name: string): string | undefined {
  const clean = name.replace(/\s+/g, " ").trim();
  if (!clean) {
    return "Full name is required.";
  }
  if (/[0-9]/.test(clean) || !/^[A-Za-z\u00C0-\u024F\s.'-]+$/.test(clean)) {
    return "Full name must contain letters only.";
  }
  if (clean.length < 3 || !/[A-Za-z\u00C0-\u024F]{3}/.test(clean.replace(/[\s.'-]/g, ""))) {
    return "Enter your full name (at least 3 letters).";
  }
  return undefined;
}

export function validateRiderBarangay(barangay: string): string | undefined {
  const clean = barangay.trim();
  if (!clean) {
    return "Select your barangay in Mati City.";
  }
  if (!MATI_BARANGAY_SET.has(clean) && !matchOfficialBarangay(clean)) {
    return "Select an official barangay in Mati City.";
  }
  return undefined;
}

export function validateRiderMotorcycle(motorcycle: string): string | undefined {
  const clean = motorcycle.replace(/\s+/g, " ").trim();
  if (!clean) {
    return "Motorcycle make & model is required.";
  }
  if (clean.length < 3 || !/[A-Za-z]{2}/.test(clean)) {
    return "Enter a valid motorcycle make and model (e.g. Honda Click 125i).";
  }
  return undefined;
}

export function validateRiderPlate(plate: string): string | undefined {
  const clean = plate.trim().toUpperCase();
  const compact = clean.replace(/\s+/g, "");
  if (!compact) {
    return "Plate number is required.";
  }
  if (
    compact.length < 4 ||
    compact.length > 12 ||
    !/^[A-Z0-9-]+$/.test(compact) ||
    !/\d/.test(compact)
  ) {
    return "Enter a valid plate number containing digits (e.g. 123-ABC).";
  }
  return undefined;
}

export function validateRiderLicenseNumber(license: string): string | undefined {
  const clean = license.trim().toUpperCase();
  if (!clean) {
    return "Driver's license number is required.";
  }
  const matchesStandardLto = /^[A-Z][0-9]{2}-[0-9]{2}-[0-9]{6}$/.test(clean);
  const matchesAltLto = /^[A-Z0-9]{1,3}-[0-9]{2}-[0-9]{6}$/.test(clean);
  if (!matchesStandardLto && !matchesAltLto) {
    return "Use Philippine LTO format (e.g. L02-19-123456).";
  }
  return undefined;
}

export function validateRiderLicenseExpiry(
  expiry: string,
  referenceDate: Date = new Date()
): { error?: string; isExpired?: boolean } {
  const clean = expiry.trim();
  if (!clean) {
    return { error: "Driver's license expiry date is required (YYYY-MM-DD)." };
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
  if (!match) {
    return { error: "Use YYYY-MM-DD format (e.g. 2028-05-15)." };
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() + 1 !== month ||
    parsed.getUTCDate() !== day
  ) {
    return { error: "Enter a valid calendar date (YYYY-MM-DD)." };
  }

  const todayUtc = new Date(
    Date.UTC(
      referenceDate.getFullYear(),
      referenceDate.getMonth(),
      referenceDate.getDate()
    )
  );
  if (parsed <= todayUtc) {
    return {
      error: "Driver's license is expired. Expiry date must be in the future.",
      isExpired: true,
    };
  }
  return {};
}

export function validateRiderRegistrationFields(
  input: RiderRegistrationInput,
  referenceDate: Date = new Date()
): RiderRegistrationFieldErrors {
  const errors: RiderRegistrationFieldErrors = {};

  const nameError = validateRiderFullName(input.name);
  if (nameError) errors.name = nameError;

  const phoneError = validateCustomerMobile(input.phone);
  if (phoneError) errors.phone = phoneError;

  const emailError = validateCustomerEmail(input.email);
  if (emailError) errors.email = emailError;

  const barangayError = validateRiderBarangay(input.barangay);
  if (barangayError) errors.barangay = barangayError;

  const motorcycleError = validateRiderMotorcycle(input.motorcycle);
  if (motorcycleError) errors.motorcycle = motorcycleError;

  const plateError = validateRiderPlate(input.plate);
  if (plateError) errors.plate = plateError;

  const licenseError = validateRiderLicenseNumber(input.license);
  if (licenseError) errors.license = licenseError;

  const expiryResult = validateRiderLicenseExpiry(input.licenseExpiry, referenceDate);
  if (expiryResult.error) errors.licenseExpiry = expiryResult.error;

  if (!input.hasLicenseDocument) {
    errors.licenseDocument = "Upload a photo of your Driver's License.";
  }

  if (!input.hasVehicleDocument) {
    errors.vehicleDocument = "Upload a photo of your Vehicle Registration (OR/CR).";
  }

  if (input.hasInstapayQrDocument === false) {
    errors.instapayQr = "Upload your InstaPay QR code.";
  }

  const pwEval = evaluateMerchantPassword(input.password);
  if (!input.password) {
    errors.password = "Password is required.";
  } else if (!pwEval.isValid) {
    if (!pwEval.noEdgeWhitespace) {
      errors.password = "Password cannot start or end with spaces.";
    } else if (!pwEval.maxLength) {
      errors.password = "Password must be 128 characters or fewer.";
    } else {
      errors.password =
        "Password must be 12+ characters with uppercase, lowercase, and a number.";
    }
  }

  if (!input.confirmPassword) {
    errors.confirmPassword = "Please confirm your password.";
  } else if (input.confirmPassword !== input.password) {
    errors.confirmPassword = "Passwords do not match.";
  }

  return errors;
}
