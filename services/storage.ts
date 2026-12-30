/**
 * services/storage.ts
 *
 * Handles Supabase Storage uploads for customer dish reviews and merchant assets.
 */

import { getSupabaseClient } from "../lib/supabase/client";
import type { AuthPortalScope } from "../types/auth";

export interface UploadResult {
  publicUrl: string | null;
  path?: string;
  error?: string;
}

const SUPPORTED_IMAGE_MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);

/**
 * Ensures Supabase Storage always receives a valid image MIME type (never text/plain on React Native).
 */
export function resolveSafeImageMimeType(
  rawMime?: string | null,
  fileOrUri?: Blob | string
): string {
  const candidate = (
    rawMime ||
    (typeof fileOrUri !== "string" && (fileOrUri as { type?: string } | null)?.type) ||
    ""
  )
    .trim()
    .toLowerCase();

  if (candidate === "image/jpg") return "image/jpeg";
  if (SUPPORTED_IMAGE_MIMES.has(candidate)) return candidate;

  if (typeof fileOrUri === "string") {
    const cleanPath = fileOrUri.split("?")[0].split("#")[0].toLowerCase();
    if (cleanPath.endsWith(".png")) return "image/png";
    if (cleanPath.endsWith(".webp")) return "image/webp";
    if (cleanPath.endsWith(".jpg") || cleanPath.endsWith(".jpeg")) return "image/jpeg";
  }

  return "image/jpeg";
}

const BASE64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/**
 * Pure zero-dependency base64 -> Uint8Array decoder (works reliably in Hermes/React Native, Web, and Node).
 */
export function decodeBase64ToUint8Array(base64Input: string): Uint8Array {
  const clean = base64Input
    .replace(/^data:[^;]+;base64,/i, "")
    .replace(/[^A-Za-z0-9+/=]/g, "");
  if (!clean) return new Uint8Array(0);

  const padding = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  const byteLength = Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
  const bytes = new Uint8Array(byteLength);

  let outIdx = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c1 = BASE64_CHARS.indexOf(clean[i]);
    const c2 = BASE64_CHARS.indexOf(clean[i + 1]);
    const c3 = clean[i + 2] === "=" ? -1 : BASE64_CHARS.indexOf(clean[i + 2]);
    const c4 = clean[i + 3] === "=" ? -1 : BASE64_CHARS.indexOf(clean[i + 3]);

    if (c1 < 0 || c2 < 0) break;
    const triplet =
      (c1 << 18) | (c2 << 12) | ((c3 < 0 ? 0 : c3) << 6) | (c4 < 0 ? 0 : c4);

    if (outIdx < byteLength) bytes[outIdx++] = (triplet >> 16) & 0xff;
    if (c3 >= 0 && outIdx < byteLength) bytes[outIdx++] = (triplet >> 8) & 0xff;
    if (c4 >= 0 && outIdx < byteLength) bytes[outIdx++] = triplet & 0xff;
  }

  return bytes;
}

/**
 * Verifies binary header magic bytes so error strings like "File not found" are never uploaded as images.
 */
export function hasValidImageSignature(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 12) return false;
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return true;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return true;
  }
  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return true;
  }
  // GIF: GIF8
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return true;
  }
  // ISO BMFF (HEIC / AVIF): ....ftyp
  if (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    return true;
  }
  return false;
}

/**
 * Converts a picked image (base64, local URI, or Web Blob) into verified binary image bytes so
 * Android React Native never uploads a "File not found" or text/plain payload to Supabase Storage.
 */
async function toBinaryUploadBody(
  fileOrUri: Blob | string,
  base64?: string
): Promise<Uint8Array> {
  if (base64 && base64.trim().length > 0) {
    const decoded = decodeBase64ToUint8Array(base64);
    if (!hasValidImageSignature(decoded)) {
      throw new Error("Selected photo could not be decoded. Please pick another image.");
    }
    return decoded;
  }

  if (typeof fileOrUri === "string") {
    if (fileOrUri.startsWith("data:") && fileOrUri.includes(";base64,")) {
      const decoded = decodeBase64ToUint8Array(fileOrUri);
      if (!hasValidImageSignature(decoded)) {
        throw new Error("Selected photo could not be decoded. Please pick another image.");
      }
      return decoded;
    }

    const response = await fetch(fileOrUri);
    if (!response.ok && response.status !== 0) {
      throw new Error("Could not read the selected image file. Please select it again.");
    }
    const buf =
      typeof response.arrayBuffer === "function"
        ? await response.arrayBuffer()
        : await (await response.blob()).arrayBuffer();
    const bytes = new Uint8Array(buf);
    if (!hasValidImageSignature(bytes)) {
      throw new Error("Could not read image bytes from device storage. Please choose the photo again.");
    }
    return bytes;
  }

  if (typeof fileOrUri.arrayBuffer === "function") {
    const bytes = new Uint8Array(await fileOrUri.arrayBuffer());
    if (!hasValidImageSignature(bytes)) {
      throw new Error("Selected file is not a valid image.");
    }
    return bytes;
  }

  throw new Error("Unsupported image upload format.");
}

/**
 * Uploads a customer dish photo or merchant asset to the public 'foodie-uploads' bucket.
 * Works seamlessly with Expo ImagePicker local URIs/base64 and web Blob URLs.
 */
export async function uploadDishPhoto(
  fileUri: string,
  options?: {
    mimeType?: string;
    folder?: string;
    scope?: AuthPortalScope;
    base64?: string;
  }
): Promise<UploadResult> {
  try {
    const client = getSupabaseClient(options?.scope ?? "customer");
    const folder = options?.folder || "dishes";
    const mime = resolveSafeImageMimeType(options?.mimeType, fileUri);
    const ext = mime.includes("png") ? "png" : mime.includes("webp") ? "webp" : "jpg";
    const uniquePath = `${folder}/${Date.now()}_${Math.random().toString(36).substring(2, 9)}.${ext}`;

    const body = await toBinaryUploadBody(fileUri, options?.base64);

    const { data, error } = await client.storage
      .from("foodie-uploads")
      .upload(uniquePath, body, {
        contentType: mime,
        upsert: false,
      });

    if (error) {
      return { publicUrl: null, error: error.message };
    }

    const { data: urlData } = client.storage
      .from("foodie-uploads")
      .getPublicUrl(data.path);

    return {
      publicUrl: urlData.publicUrl,
      path: data.path,
    };
  } catch (err: any) {
    return {
      publicUrl: null,
      error: err?.message || "Failed to upload photo to Supabase storage.",
    };
  }
}

/**
 * Uploads a customer profile asset (cover photo or avatar) to Supabase Storage ('foodie-uploads').
 * Converts local URI / web Blob URL into a permanent public HTTPS URL.
 */
export async function uploadCustomerProfilePhoto(
  fileUri: string,
  kind: "cover" | "avatar",
  userId?: string | null,
  scope: AuthPortalScope = "customer"
): Promise<UploadResult> {
  const safeUserId = userId ? userId.replace(/[^a-zA-Z0-9_-]/g, "") : "anonymous";
  return uploadDishPhoto(fileUri, {
    folder: `customer-profiles/${safeUserId}/${kind}`,
    scope,
  });
}

async function uploadMerchantAsset(
  fileOrUri: Blob | string,
  pathPrefix: string,
  options?: {
    mimeType?: string;
    errorLabel?: string;
    base64?: string;
    scope?: AuthPortalScope;
  }
): Promise<UploadResult> {
  try {
    const client = getSupabaseClient(options?.scope ?? "merchant");
    const mime = resolveSafeImageMimeType(options?.mimeType, fileOrUri);
    const ext = mime.includes("png") ? "png" : mime.includes("webp") ? "webp" : "jpg";
    const uniquePath = `${pathPrefix}_${Date.now()}.${ext}`;

    const body = await toBinaryUploadBody(fileOrUri, options?.base64);

    let bucket = "store-branding";
    let { data, error } = await client.storage
      .from(bucket)
      .upload(uniquePath, body, {
        contentType: mime,
        upsert: true,
      });

    if (error) {
      bucket = "foodie-uploads";
      const fallbackUpload = await client.storage
        .from(bucket)
        .upload(uniquePath, body, {
          contentType: mime,
          upsert: true,
        });
      data = fallbackUpload.data;
      error = fallbackUpload.error;
    }

    if (error || !data) {
      return {
        publicUrl: null,
        error: error?.message || `Failed to upload ${options?.errorLabel || "merchant asset"}.`,
      };
    }

    const { data: urlData } = client.storage.from(bucket).getPublicUrl(data.path);

    return {
      publicUrl: urlData.publicUrl,
      path: data.path,
    };
  } catch (err: any) {
    return {
      publicUrl: null,
      error: err?.message || `Failed to upload ${options?.errorLabel || "merchant asset"}.`,
    };
  }
}

/**
 * Uploads a merchant store cover photo or branding asset to 'store-branding' bucket (with fallback to 'foodie-uploads').
 * Supports both web File/Blob instances and local URI strings.
 */
export async function uploadStoreCoverPhoto(
  fileOrUri: Blob | string,
  storeId: string,
  options?: {
    mimeType?: string;
    base64?: string;
  }
): Promise<UploadResult> {
  return uploadMerchantAsset(fileOrUri, `covers/${storeId}`, {
    mimeType: options?.mimeType,
    base64: options?.base64,
    errorLabel: "store cover photo",
  });
}

/**
 * Uploads a merchant store profile/logo avatar to 'store-branding' (with fallback to 'foodie-uploads').
 */
export async function uploadStoreProfilePhoto(
  fileOrUri: Blob | string,
  storeId: string,
  options?: {
    mimeType?: string;
    base64?: string;
  }
): Promise<UploadResult> {
  return uploadMerchantAsset(fileOrUri, `logos/${storeId}`, {
    mimeType: options?.mimeType,
    base64: options?.base64,
    errorLabel: "store profile photo",
  });
}

/**
 * Uploads a store gallery photo to 'store-branding' (with fallback to 'foodie-uploads').
 */
export async function uploadStoreGalleryPhoto(
  fileOrUri: Blob | string,
  storeId: string,
  options?: {
    mimeType?: string;
    base64?: string;
  }
): Promise<UploadResult> {
  return uploadMerchantAsset(fileOrUri, `gallery/${storeId}`, {
    mimeType: options?.mimeType,
    base64: options?.base64,
    errorLabel: "store gallery photo",
  });
}

/**
 * Uploads a menu item overview photo to 'store-branding' (with fallback to 'foodie-uploads').
 */
export async function uploadMenuItemPhoto(
  fileOrUri: Blob | string,
  storeId: string,
  options?: {
    mimeType?: string;
    base64?: string;
  }
): Promise<UploadResult> {
  return uploadMerchantAsset(fileOrUri, `menu-items/${storeId}`, {
    mimeType: options?.mimeType,
    base64: options?.base64,
    errorLabel: "menu item photo",
  });
}

/**
 * Uploads a merchant verification permit or storefront photo during registration.
 */
export async function uploadStoreVerificationDocument(
  fileOrUri: Blob | string,
  userId: string,
  options?: {
    mimeType?: string;
    base64?: string;
  }
): Promise<UploadResult> {
  return uploadMerchantAsset(fileOrUri, `verification-docs/${userId}`, {
    mimeType: options?.mimeType,
    base64: options?.base64,
    errorLabel: "verification document",
  });
}

/**
 * Uploads a courier registration document (Driver's License or Vehicle OR/CR) to Supabase storage.
 */
export async function uploadCourierDocument(
  fileOrUri: Blob | string,
  docType: "license" | "vehicle_or_cr" | "instapay_qr",
  identifier?: string,
  options?: {
    mimeType?: string;
  }
): Promise<UploadResult> {
  const safeId = identifier ? identifier.replace(/[^a-zA-Z0-9_-]/g, "") : `courier_${Date.now()}`;
  return uploadMerchantAsset(fileOrUri, `courier-docs/${docType}_${safeId}`, {
    mimeType: options?.mimeType,
    errorLabel:
      docType === "license"
        ? "driver's license"
        : docType === "instapay_qr"
          ? "InstaPay QR code"
          : "vehicle registration document",
  });
}

/**
 * Uploads a Store Admin subscription payment receipt screenshot.
 */
export async function uploadSubscriptionPaymentProof(
  fileOrUri: Blob | string,
  storeId: string,
  options?: {
    mimeType?: string;
    base64?: string;
  }
): Promise<UploadResult> {
  const safeStoreId = storeId.replace(/[^a-zA-Z0-9_-]/g, "") || "store";
  return uploadMerchantAsset(fileOrUri, `subscription-proofs/${safeStoreId}`, {
    mimeType: options?.mimeType,
    base64: options?.base64,
    errorLabel: "payment receipt",
  });
}

/**
 * Uploads a Store's InstaPay QR code image for rider-to-store remittances.
 */
export async function uploadStoreInstapayQr(
  fileOrUri: Blob | string,
  storeId: string,
  options?: {
    mimeType?: string;
    base64?: string;
  }
): Promise<UploadResult> {
  const safeStoreId = storeId.replace(/[^a-zA-Z0-9_-]/g, "") || "store";
  return uploadMerchantAsset(fileOrUri, `store-instapay-qr/${safeStoreId}`, {
    mimeType: options?.mimeType,
    base64: options?.base64,
    errorLabel: "store InstaPay QR code",
    scope: "merchant",
  });
}

/**
 * Uploads a Driver's personal InstaPay QR code image for QR-on-Delivery.
 */
export async function uploadDriverInstapayQr(
  fileOrUri: Blob | string,
  riderId: string,
  options?: {
    mimeType?: string;
    base64?: string;
  }
): Promise<UploadResult> {
  const safeRiderId = riderId.replace(/[^a-zA-Z0-9_-]/g, "") || "rider";
  return uploadMerchantAsset(fileOrUri, `driver-instapay-qr/${safeRiderId}`, {
    mimeType: options?.mimeType,
    base64: options?.base64,
    errorLabel: "InstaPay QR code",
    scope: "rider",
  });
}

/**
 * Uploads a customer's InstaPay payment receipt screenshot captured at delivery handoff.
 */
export async function uploadOrderPaymentProof(
  fileOrUri: Blob | string,
  orderId: string,
  options?: {
    mimeType?: string;
    base64?: string;
  }
): Promise<UploadResult> {
  const safeOrderId = orderId.replace(/[^a-zA-Z0-9_-]/g, "") || "order";
  return uploadMerchantAsset(fileOrUri, `order-payment-proofs/${safeOrderId}`, {
    mimeType: options?.mimeType,
    base64: options?.base64,
    errorLabel: "payment receipt",
    scope: "rider",
  });
}

/**
 * Uploads a driver's InstaPay receipt screenshot when remitting food sales to a store.
 */
export async function uploadStoreRemitProof(
  fileOrUri: Blob | string,
  riderId: string,
  options?: {
    mimeType?: string;
    base64?: string;
  }
): Promise<UploadResult> {
  const safeRiderId = riderId.replace(/[^a-zA-Z0-9_-]/g, "") || "rider";
  return uploadMerchantAsset(fileOrUri, `store-remit-proofs/${safeRiderId}`, {
    mimeType: options?.mimeType,
    base64: options?.base64,
    errorLabel: "remittance receipt screenshot",
    scope: "rider",
  });
}

/**
 * Uploads a driver's InstaPay receipt screenshot when remitting MFF Service Fees.
 */
export async function uploadRiderPlatformFeeProof(
  fileOrUri: Blob | string,
  riderId: string,
  options?: {
    mimeType?: string;
    base64?: string;
  }
): Promise<UploadResult> {
  const safeRiderId = riderId.replace(/[^a-zA-Z0-9_-]/g, "") || "rider";
  return uploadMerchantAsset(fileOrUri, `rider-platform-fee-proofs/${safeRiderId}`, {
    mimeType: options?.mimeType,
    base64: options?.base64,
    errorLabel: "service fee receipt screenshot",
    scope: "rider",
  });
}
