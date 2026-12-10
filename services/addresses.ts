import { getSupabaseClient } from "../lib/supabase/client";
import type { Database } from "../types/database";
import type { SavedAddress } from "../lib/saved-addresses";

type UserAddressRow = Database["public"]["Tables"]["user_addresses"]["Row"];

function mapRowToSavedAddress(row: UserAddressRow): SavedAddress {
  const icon: SavedAddress["icon"] =
    row.icon === "home" || row.icon === "briefcase" || row.icon === "water"
      ? row.icon
      : "location";
  return {
    id: row.id,
    label: row.label,
    icon,
    barangay: row.barangay,
    landmarkDescription: row.landmark_description,
    latitude:
      typeof row.latitude === "number" && Number.isFinite(row.latitude)
        ? row.latitude
        : undefined,
    longitude:
      typeof row.longitude === "number" && Number.isFinite(row.longitude)
        ? row.longitude
        : undefined,
    isDefault: row.is_default,
  };
}

export async function fetchUserAddresses(
  userId: string
): Promise<{ data: SavedAddress[]; error?: string }> {
  try {
    const client = getSupabaseClient("customer");
    const { data, error } = await client
      .from("user_addresses")
      .select("*")
      .eq("user_id", userId)
      .order("is_default", { ascending: false })
      .order("created_at", { ascending: true });
    if (error) return { data: [], error: error.message };
    return { data: (data ?? []).map(mapRowToSavedAddress) };
  } catch (err) {
    return {
      data: [],
      error: err instanceof Error ? err.message : "Could not load saved addresses.",
    };
  }
}

async function clearOtherDefaults(userId: string): Promise<string | null> {
  const client = getSupabaseClient("customer");
  const { error } = await client
    .from("user_addresses")
    .update({ is_default: false })
    .eq("user_id", userId)
    .eq("is_default", true);
  return error ? error.message : null;
}

export async function createUserAddress(
  userId: string,
  input: {
    label: string;
    barangay: string;
    landmarkDescription: string;
    icon: SavedAddress["icon"];
    latitude?: number;
    longitude?: number;
    isDefault?: boolean;
  }
): Promise<{ success: boolean; error?: string }> {
  try {
    if (input.isDefault) {
      const clearError = await clearOtherDefaults(userId);
      if (clearError) return { success: false, error: clearError };
    }
    const client = getSupabaseClient("customer");
    const { error } = await client.from("user_addresses").insert({
      user_id: userId,
      label: input.label,
      barangay: input.barangay,
      landmark_description: input.landmarkDescription,
      latitude:
        typeof input.latitude === "number" && Number.isFinite(input.latitude)
          ? input.latitude
          : null,
      longitude:
        typeof input.longitude === "number" && Number.isFinite(input.longitude)
          ? input.longitude
          : null,
      icon: input.icon,
      is_default: input.isDefault ?? false,
    });
    if (error) return { success: false, error: error.message };
    return { success: true };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Could not save the address.",
    };
  }
}

export async function updateUserAddress(
  userId: string,
  addressId: string,
  input: {
    label: string;
    barangay: string;
    landmarkDescription: string;
    latitude?: number;
    longitude?: number;
    icon: SavedAddress["icon"];
  }
): Promise<{ success: boolean; error?: string }> {
  try {
    const client = getSupabaseClient("customer");
    const { error } = await client
      .from("user_addresses")
      .update({
        label: input.label,
        barangay: input.barangay,
        landmark_description: input.landmarkDescription,
        latitude:
          typeof input.latitude === "number" && Number.isFinite(input.latitude)
            ? input.latitude
            : null,
        longitude:
          typeof input.longitude === "number" && Number.isFinite(input.longitude)
            ? input.longitude
            : null,
        icon: input.icon,
      })
      .eq("id", addressId)
      .eq("user_id", userId);
    if (error) return { success: false, error: error.message };
    return { success: true };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Could not update the address.",
    };
  }
}

export async function deleteUserAddress(
  userId: string,
  addressId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const client = getSupabaseClient("customer");
    const { data: existing, error: readError } = await client
      .from("user_addresses")
      .select("is_default")
      .eq("id", addressId)
      .eq("user_id", userId)
      .maybeSingle();
    if (readError) return { success: false, error: readError.message };

    const { error } = await client
      .from("user_addresses")
      .delete()
      .eq("id", addressId)
      .eq("user_id", userId);
    if (error) return { success: false, error: error.message };

    // Keep a default when the deleted row was the default and others remain,
    // matching the previous local-storage behavior.
    if (existing?.is_default) {
      const { data: remaining, error: remainingError } = await client
        .from("user_addresses")
        .select("id")
        .eq("user_id", userId)
        .order("created_at", { ascending: true })
        .limit(1);
      if (!remainingError && remaining && remaining.length > 0) {
        await client
          .from("user_addresses")
          .update({ is_default: true })
          .eq("id", remaining[0].id)
          .eq("user_id", userId);
      }
    }
    return { success: true };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Could not remove the address.",
    };
  }
}

export async function setDefaultUserAddress(
  userId: string,
  addressId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const clearError = await clearOtherDefaults(userId);
    if (clearError) return { success: false, error: clearError };
    const client = getSupabaseClient("customer");
    const { error } = await client
      .from("user_addresses")
      .update({ is_default: true })
      .eq("id", addressId)
      .eq("user_id", userId);
    if (error) return { success: false, error: error.message };
    return { success: true };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Could not set the default address.",
    };
  }
}
