import { getSupabaseClient } from "./supabase/client";

export type OnboardingTourPortal = "customer" | "merchant" | "rider";

function getLocalStorageKey(portal: OnboardingTourPortal, entityId: string): string {
  return `mff_${portal}_onboarding_done_${entityId}`;
}

function readLocalFlag(portal: OnboardingTourPortal, entityId: string): boolean {
  try {
    const storage = (globalThis as { localStorage?: Storage }).localStorage;
    return storage?.getItem(getLocalStorageKey(portal, entityId)) === "1";
  } catch {
    return false;
  }
}

function writeLocalFlag(portal: OnboardingTourPortal, entityId: string): void {
  try {
    const storage = (globalThis as { localStorage?: Storage }).localStorage;
    storage?.setItem(getLocalStorageKey(portal, entityId), "1");
  } catch {
    // Ignore storage errors
  }
}

export function isPortalTourCompleted(
  portal: OnboardingTourPortal,
  entityId: string | null | undefined,
  profileTours?: unknown
): boolean {
  if (!entityId) return true;
  if (readLocalFlag(portal, entityId)) return true;
  if (profileTours && typeof profileTours === "object" && !Array.isArray(profileTours)) {
    const record = profileTours as Record<string, unknown>;
    if (record[portal] === true || record[entityId] === true) {
      writeLocalFlag(portal, entityId);
      return true;
    }
  }
  return false;
}

export async function markPortalTourCompleted(
  portal: OnboardingTourPortal,
  entityId: string | null | undefined,
  userId?: string | null
): Promise<void> {
  if (entityId) {
    writeLocalFlag(portal, entityId);
  }
  if (!userId) return;

  try {
    const client = getSupabaseClient(portal);
    const { data: existing } = await client
      .from("profiles")
      .select("onboarding_completed_tours")
      .eq("id", userId)
      .maybeSingle();

    const prevTours =
      existing?.onboarding_completed_tours &&
      typeof existing.onboarding_completed_tours === "object" &&
      !Array.isArray(existing.onboarding_completed_tours)
        ? (existing.onboarding_completed_tours as Record<string, unknown>)
        : {};

    const nextTours: Record<string, boolean> = {
      ...(prevTours as Record<string, boolean>),
      [portal]: true,
      ...(entityId ? { [entityId]: true } : {}),
    };

    await client
      .from("profiles")
      .update({ onboarding_completed_tours: nextTours })
      .eq("id", userId);
  } catch {
    // Best-effort remote sync; localStorage flag is already persisted.
  }
}
