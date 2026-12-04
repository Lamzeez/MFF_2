import { getSupabaseClient } from "../lib/supabase/client";
import type { AuthPortalScope } from "../types/auth";
import type { GeoCoordinates } from "../lib/geo-serviceability";

export const RIDER_HEARTBEAT_ACTIVE_WINDOW_MINUTES = 15;

export interface OnlineRidersSummary {
  onlineCount: number;
  activeWindowMinutes: number;
  checkedAt: string;
  /** True when the live RPC check succeeded; false on transient network error so checkout fails open gracefully */
  verified: boolean;
}

/**
 * Persists a rider's online/offline availability heartbeat to `public.rider_availability`.
 * Called on Rider portal mount, Online/Offline toggle, every 2 minutes while Online, and on sign-out.
 */
export async function sendRiderHeartbeat(
  isOnline: boolean,
  coords?: GeoCoordinates | null
): Promise<boolean> {
  try {
    const client = getSupabaseClient("rider");
    const { error } = await (client as any).rpc("upsert_rider_heartbeat", {
      p_is_online: isOnline,
      p_latitude: typeof coords?.latitude === "number" ? Number(coords.latitude.toFixed(6)) : null,
      p_longitude:
        typeof coords?.longitude === "number" ? Number(coords.longitude.toFixed(6)) : null,
    });
    if (error) {
      console.warn("[services/rider-availability] heartbeat notice:", error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn("[services/rider-availability] heartbeat exception:", err);
    return false;
  }
}

/**
 * Queries the privacy-safe aggregate count of independent riders currently online
 * (with an active heartbeat within the last 15 minutes).
 */
export async function fetchOnlineRidersSummary(
  activeWindowMinutes: number = RIDER_HEARTBEAT_ACTIVE_WINDOW_MINUTES,
  scope: AuthPortalScope = "customer"
): Promise<OnlineRidersSummary> {
  try {
    const client = getSupabaseClient(scope);
    const { data, error } = await (client as any).rpc("get_online_riders_summary", {
      p_active_window_minutes: activeWindowMinutes,
    });

    if (error || !data) {
      return {
        onlineCount: 0,
        activeWindowMinutes,
        checkedAt: new Date().toISOString(),
        verified: false,
      };
    }

    const onlineCount =
      typeof data.online_count === "number" && Number.isFinite(data.online_count)
        ? Math.max(0, data.online_count)
        : 0;

    return {
      onlineCount,
      activeWindowMinutes:
        typeof data.active_window_minutes === "number"
          ? data.active_window_minutes
          : activeWindowMinutes,
      checkedAt: typeof data.checked_at === "string" ? data.checked_at : new Date().toISOString(),
      verified: true,
    };
  } catch {
    return {
      onlineCount: 0,
      activeWindowMinutes,
      checkedAt: new Date().toISOString(),
      verified: false,
    };
  }
}
