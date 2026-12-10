import { getSupabaseClient } from "./supabase/client";
import { normalizeSubscriptionTier } from "./subscription-tiers";
import type { StoreSubscriptionTier } from "../types/restaurant";
import type { MerchantNotificationItem } from "../components/merchant/MerchantNotificationsModal";

export interface StoreSubscriptionUpdatePayload {
  storeId: string;
  subscriptionTier: StoreSubscriptionTier;
  subscriptionStatus?: string | null;
  trialStartedAt?: string | null;
  trialEndsAt?: string | null;
  subscribedAt?: string | null;
}

export const STORE_SUBSCRIPTION_UPDATED_EVENT = "mff:store-subscription-updated";
export const MERCHANT_NAVIGATE_TAB_EVENT = "mff:merchant-navigate-tab";

export type MerchantTabKey =
  | "overview"
  | "revenue"
  | "menu"
  | "profile"
  | "billing"
  | "community";

type SubscriptionListener = (payload: StoreSubscriptionUpdatePayload) => void;
type MerchantTabListener = (tab: MerchantTabKey) => void;
type MerchantNotifCountListener = (count: number) => void;
type MerchantOpenNotifListener = () => void;
type MerchantNotifSnapshotListener = (items: MerchantNotificationItem[]) => void;

export interface MerchantNotificationFocus {
  kind: "order" | "reservation";
  id: string;
}
type MerchantNotifFocusListener = (focus: MerchantNotificationFocus) => void;

const inMemoryListeners = new Set<SubscriptionListener>();
const inMemoryTabListeners = new Set<MerchantTabListener>();
const inMemoryNotifCountListeners = new Set<MerchantNotifCountListener>();
const inMemoryOpenNotifListeners = new Set<MerchantOpenNotifListener>();
const inMemoryNotifSnapshotListeners = new Set<MerchantNotifSnapshotListener>();
const inMemoryNotifFocusListeners = new Set<MerchantNotifFocusListener>();

let latestUnreadNotifCount = 0;
let pendingOpenNotifications = false;
let latestNotifSnapshot: MerchantNotificationItem[] | null = null;
let pendingNotifFocus: MerchantNotificationFocus | null = null;

/**
 * Focuses a specific order/reservation on the Overview (Dashboard) tab, mirroring
 * System Admin notification click-through to the exact concern. Delivered to the
 * mounted Overview immediately, or held pending until Overview subscribes
 * (e.g. native mounts only the active tab, so Overview may mount after the click).
 */
export function emitMerchantNotificationFocus(focus: MerchantNotificationFocus): void {
  if (!focus?.id || (focus.kind !== "order" && focus.kind !== "reservation")) return;
  if (inMemoryNotifFocusListeners.size === 0) {
    pendingNotifFocus = focus;
    return;
  }
  pendingNotifFocus = null;
  for (const listener of inMemoryNotifFocusListeners) {
    try {
      listener(focus);
    } catch {
      // Isolate listener errors
    }
  }
}

export function subscribeMerchantNotificationFocus(
  onFocus: MerchantNotifFocusListener
): () => void {
  inMemoryNotifFocusListeners.add(onFocus);
  if (pendingNotifFocus) {
    const focus = pendingNotifFocus;
    pendingNotifFocus = null;
    try {
      onFocus(focus);
    } catch {
      // Isolate initial delivery errors
    }
  }
  return () => {
    inMemoryNotifFocusListeners.delete(onFocus);
  };
}

export function emitMerchantNotificationsSnapshot(items: MerchantNotificationItem[]): void {
  latestNotifSnapshot = items;
  for (const listener of inMemoryNotifSnapshotListeners) {
    try {
      listener(items);
    } catch {
      // Isolate listener errors
    }
  }
}

export function subscribeMerchantNotificationsSnapshot(
  onSnapshot: MerchantNotifSnapshotListener
): () => void {
  inMemoryNotifSnapshotListeners.add(onSnapshot);
  if (latestNotifSnapshot) {
    try {
      onSnapshot(latestNotifSnapshot);
    } catch {
      // Isolate initial sync errors
    }
  }
  return () => {
    inMemoryNotifSnapshotListeners.delete(onSnapshot);
  };
}

export function emitMerchantUnreadNotifCount(count: number): void {
  const safeCount = Math.max(0, Math.floor(Number.isFinite(count) ? count : 0));
  latestUnreadNotifCount = safeCount;
  for (const listener of inMemoryNotifCountListeners) {
    try {
      listener(safeCount);
    } catch {
      // Isolate listener errors
    }
  }
}

export function subscribeMerchantUnreadNotifCount(
  onCount: MerchantNotifCountListener
): () => void {
  inMemoryNotifCountListeners.add(onCount);
  try {
    onCount(latestUnreadNotifCount);
  } catch {
    // Isolate initial sync errors
  }
  return () => {
    inMemoryNotifCountListeners.delete(onCount);
  };
}

export function emitMerchantOpenNotifications(): void {
  if (inMemoryOpenNotifListeners.size === 0) {
    pendingOpenNotifications = true;
    return;
  }
  pendingOpenNotifications = false;
  for (const listener of inMemoryOpenNotifListeners) {
    try {
      listener();
    } catch {
      // Isolate listener errors
    }
  }
}

export function subscribeMerchantOpenNotifications(
  onOpen: MerchantOpenNotifListener
): () => void {
  inMemoryOpenNotifListeners.add(onOpen);
  if (pendingOpenNotifications) {
    pendingOpenNotifications = false;
    try {
      onOpen();
    } catch {
      // Isolate initial trigger errors
    }
  }
  return () => {
    inMemoryOpenNotifListeners.delete(onOpen);
  };
}

const VALID_MERCHANT_TABS: ReadonlySet<string> = new Set<MerchantTabKey>([
  "overview",
  "revenue",
  "menu",
  "profile",
  "billing",
  "community",
]);

/**
 * Switches the active tab in the Merchant Portal on BOTH Web and Native (Android/iOS)
 * without relying solely on browser CustomEvents.
 */
export function emitMerchantNavigateTab(tab: MerchantTabKey): void {
  if (!VALID_MERCHANT_TABS.has(tab)) return;

  for (const listener of inMemoryTabListeners) {
    try {
      listener(tab);
    } catch {
      // Isolate listener errors
    }
  }

  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    try {
      window.dispatchEvent(
        new CustomEvent<{ tab: MerchantTabKey }>(MERCHANT_NAVIGATE_TAB_EVENT, {
          detail: { tab },
        })
      );
    } catch {
      // Non-fatal in restricted environments
    }
  }
}

/**
 * Subscribes the Merchant Portal layout to cross-tab navigation requests from child tabs.
 */
export function subscribeMerchantNavigateTab(onNavigate: MerchantTabListener): () => void {
  inMemoryTabListeners.add(onNavigate);

  const handleWindowEvent = (event: Event) => {
    const custom = event as CustomEvent<{ tab?: MerchantTabKey }>;
    const target = custom?.detail?.tab;
    if (target && VALID_MERCHANT_TABS.has(target)) {
      onNavigate(target);
    }
  };

  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener(MERCHANT_NAVIGATE_TAB_EVENT, handleWindowEvent as EventListener);
  }

  return () => {
    inMemoryTabListeners.delete(onNavigate);
    if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
      window.removeEventListener(MERCHANT_NAVIGATE_TAB_EVENT, handleWindowEvent as EventListener);
    }
  };
}

/**
 * Broadcasts a store subscription plan change immediately to all mounted
 * Merchant Portal tabs (Layout, Overview, Menu Manager, Store Profile, Billing, Community)
 * so limits and unlocked features apply instantly without reloading the page.
 */
export function emitStoreSubscriptionUpdated(payload: StoreSubscriptionUpdatePayload): void {
  const normalized: StoreSubscriptionUpdatePayload = {
    ...payload,
    subscriptionTier: normalizeSubscriptionTier(payload.subscriptionTier),
  };

  for (const listener of inMemoryListeners) {
    try {
      listener(normalized);
    } catch {
      // Isolate listener errors
    }
  }

  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    try {
      window.dispatchEvent(
        new CustomEvent<StoreSubscriptionUpdatePayload>(STORE_SUBSCRIPTION_UPDATED_EVENT, {
          detail: normalized,
        })
      );
    } catch {
      // Non-fatal in restricted environments
    }
  }
}

/**
 * Subscribes a merchant screen to BOTH instant in-app subscription updates
 * AND live Supabase Realtime updates on the store row (`public.stores`).
 */
export function subscribeToStoreSubscriptionChanges(
  storeId: string,
  onUpdate: (payload: StoreSubscriptionUpdatePayload) => void
): () => void {
  if (!storeId) return () => {};

  const handlePayload = (payload: StoreSubscriptionUpdatePayload) => {
    if (payload.storeId !== storeId) return;
    onUpdate({
      ...payload,
      subscriptionTier: normalizeSubscriptionTier(payload.subscriptionTier),
    });
  };

  inMemoryListeners.add(handlePayload);

  const handleWindowEvent = (event: Event) => {
    const custom = event as CustomEvent<StoreSubscriptionUpdatePayload>;
    if (custom?.detail?.storeId === storeId) {
      handlePayload(custom.detail);
    }
  };

  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener(STORE_SUBSCRIPTION_UPDATED_EVENT, handleWindowEvent as EventListener);
  }

  let removeRealtime: (() => void) | null = null;
  try {
    const client = getSupabaseClient("merchant");
    const channel = client
      .channel(`merchant-store-sub-${storeId}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "stores",
          filter: `id=eq.${storeId}`,
        },
        (change: any) => {
          const nextRow = change?.new;
          if (!nextRow || nextRow.id !== storeId) return;
          handlePayload({
            storeId,
            subscriptionTier: normalizeSubscriptionTier(nextRow.subscription_tier),
            subscriptionStatus: nextRow.subscription_status ?? null,
            trialStartedAt: nextRow.trial_started_at ?? null,
            trialEndsAt: nextRow.trial_ends_at ?? null,
            subscribedAt: nextRow.subscribed_at ?? null,
          });
        }
      )
      .subscribe();

    removeRealtime = () => {
      try {
        client.removeChannel(channel);
      } catch {
        // Ignore teardown issues
      }
    };
  } catch {
    // Non-fatal if Supabase client is unavailable (e.g. unit tests)
  }

  return () => {
    inMemoryListeners.delete(handlePayload);
    if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
      window.removeEventListener(
        STORE_SUBSCRIPTION_UPDATED_EVENT,
        handleWindowEvent as EventListener
      );
    }
    if (removeRealtime) removeRealtime();
  };
}
