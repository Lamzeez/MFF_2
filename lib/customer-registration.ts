import {
  PH_MOBILE_ERROR_MESSAGE,
  isValidPhilippineMobile,
  sanitizePhoneNumber,
} from "./phone";
import {
  evaluateMerchantPassword,
  filterEmailInput,
  filterOwnerNameInput,
} from "../services/merchant-registration";

export type CustomerRegistrationFieldKey =
  | "name"
  | "phone"
  | "email"
  | "password"
  | "confirmPassword";

export type CustomerRegistrationFieldErrors = Partial<
  Record<CustomerRegistrationFieldKey, string>
>;

export interface CustomerRegistrationInput {
  name: string;
  phone: string;
  email: string;
  password: string;
  confirmPassword: string;
}

const CUSTOMER_EMAIL_REGEX =
  /^[a-z0-9._%+-]+@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;

export function filterCustomerNameInput(raw: string): string {
  return filterOwnerNameInput(raw);
}

export function filterCustomerEmailInput(raw: string): string {
  return filterEmailInput(raw);
}

export function validateCustomerFullName(name: string): string | undefined {
  const clean = name.replace(/\s+/g, " ").trim();
  if (!clean) {
    return "Full name is required.";
  }
  if (/[0-9]/.test(clean) || !/^[A-Za-z\u00C0-\u024F\s.'-]+$/.test(clean)) {
    return "Full name must contain letters only.";
  }
  if (clean.length < 2 || !/[A-Za-z\u00C0-\u024F]{2}/.test(clean.replace(/[\s.'-]/g, ""))) {
    return "Enter your full name (at least 2 letters).";
  }
  return undefined;
}

export function validateCustomerMobile(phone: string): string | undefined {
  const cleanPhone = sanitizePhoneNumber(phone);
  if (!cleanPhone) {
    return "Mobile number is required (09XX XXX XXXX).";
  }
  if (!isValidPhilippineMobile(cleanPhone)) {
    return PH_MOBILE_ERROR_MESSAGE;
  }
  return undefined;
}

export function validateCustomerEmail(email: string): string | undefined {
  const clean = email.trim().toLowerCase();
  if (!clean) {
    return "Email address is required.";
  }
  if (!clean.includes("@")) {
    return 'Email must include "@" followed by a domain (e.g. gmail.com, proton.me).';
  }
  const [localPart] = clean.split("@");
  if (
    !localPart ||
    localPart.startsWith(".") ||
    localPart.endsWith(".") ||
    clean.length > 254 ||
    clean.includes("..") ||
    !CUSTOMER_EMAIL_REGEX.test(clean)
  ) {
    return "Enter a valid email address with a domain (e.g. name@gmail.com, name@proton.me).";
  }
  return undefined;
}

export function validateCustomerRegistrationFields(
  input: CustomerRegistrationInput
): CustomerRegistrationFieldErrors {
  const errors: CustomerRegistrationFieldErrors = {};

  const nameError = validateCustomerFullName(input.name);
  if (nameError) errors.name = nameError;

  const phoneError = validateCustomerMobile(input.phone);
  if (phoneError) errors.phone = phoneError;

  const emailError = validateCustomerEmail(input.email);
  if (emailError) errors.email = emailError;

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
