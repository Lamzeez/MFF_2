export type MerchantRefreshTab =
  | "overview"
  | "revenue"
  | "menu"
  | "profile"
  | "billing"
  | "community";

type RefreshHandler = () => Promise<void> | void;

const listeners = new Map<MerchantRefreshTab, Set<RefreshHandler>>();

export function subscribeMerchantTabRefresh(
  tab: MerchantRefreshTab,
  handler: RefreshHandler
): () => void {
  let set = listeners.get(tab);
  if (!set) {
    set = new Set();
    listeners.set(tab, set);
  }
  set.add(handler);
  return () => {
    set?.delete(handler);
  };
}

export async function triggerMerchantTabRefresh(tab: MerchantRefreshTab): Promise<void> {
  const set = listeners.get(tab);
  if (!set || set.size === 0) return;
  await Promise.allSettled(Array.from(set).map((fn) => Promise.resolve(fn())));
}
