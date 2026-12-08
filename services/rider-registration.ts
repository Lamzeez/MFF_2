import { getSupabaseClient } from "../lib/supabase/client";
import { sanitizePhoneNumber } from "../lib/phone";

/**
 * Courier-side application status + resubmission service.
 *
 * Mirrors the merchant store flow (`fetchOwnStoreApplication` /
 * `resubmitMerchantStoreApplication`) so the rider status timeline and
 * "Edit & Resubmit" screen behave the same way.
 */

export type RiderOwnApplicationStatus =
  | "pending"
  | "approved"
  | "suspended"
  | "rejected";

export interface OwnRiderApplicationDraft {
  id: string;
  display_name: string;
  email: string;
  phone_number: string;
  account_status: "active" | "suspended" | string;
  barangay: string;
  vehicle_info: string;
  license_number: string;
  license_expiry: string;
  license_document_url: string;
  license_back_document_url: string;
  vehicle_document_url: string;
  application_status: RiderOwnApplicationStatus | string;
  revision_note: string | null;
  revision_requested_at: string | null;
}

export interface RiderApplicationResubmitPayload {
  displayName: string;
  phone: string;
  barangay: string;
  motorcycleInfo: string;
  licenseNumber: string;
  licenseExpiry: string;
  licenseDocumentUrl: string;
  licenseBackDocumentUrl: string;
  vehicleDocumentUrl: string;
}

function stripControlChars(raw: string): string {
  return (raw || "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
}

/**
 * Splits the stored `"Honda Click 125i (123-ABC)"` vehicle string back into
 * its motorcycle and plate parts for the resubmission form.
 */
export function splitRiderVehicleInfo(info: string): {
  motorcycle: string;
  plate: string;
} {
  const trimmed = (info || "").trim();
  const match = trimmed.match(/^(.*?)\s*\(([^()]+)\)\s*$/);
  if (match) {
    return { motorcycle: match[1].trim(), plate: match[2].trim() };
  }
  return { motorcycle: trimmed, plate: "" };
}

export async function fetchOwnRiderApplication(): Promise<OwnRiderApplicationDraft | null> {
  const client = getSupabaseClient("rider");
  const { data, error } = await client.rpc(
    "rider_get_own_application" as never,
    {} as never
  );
  if (error) {
    throw new Error(error.message || "Could not load your courier application.");
  }
  return (data as unknown as OwnRiderApplicationDraft | null) ?? null;
}

export async function resubmitRiderApplication(
  payload: RiderApplicationResubmitPayload
): Promise<{ application_status: string }> {
  const client = getSupabaseClient("rider");
  const cleanName = stripControlChars(payload.displayName)
    .replace(/\s+/g, " ")
    .trim();
  const cleanVehicle = stripControlChars(payload.motorcycleInfo)
    .replace(/\s+/g, " ")
    .trim();

  const { data, error } = await client.rpc(
    "rider_resubmit_application" as never,
    {
      p_display_name: cleanName,
      p_phone: sanitizePhoneNumber(payload.phone) || payload.phone.trim(),
      p_barangay: payload.barangay.trim(),
      p_motorcycle_info: cleanVehicle,
      p_license_number: payload.licenseNumber.trim().toUpperCase(),
      p_license_expiry: payload.licenseExpiry.trim(),
      p_license_document_url: payload.licenseDocumentUrl,
      p_license_back_document_url: payload.licenseBackDocumentUrl,
      p_vehicle_document_url: payload.vehicleDocumentUrl,
    } as never
  );

  if (error) {
    throw new Error(error.message || "Could not resubmit your courier application.");
  }

  return (data as unknown as { application_status: string }) ?? { application_status: "pending" };
}
