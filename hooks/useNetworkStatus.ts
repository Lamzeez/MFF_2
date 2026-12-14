import { useState, useEffect, useCallback, useRef } from "react";
import { Platform, AppState, AppStateStatus } from "react-native";

export interface NetworkStatus {
  isOffline: boolean;
  isReconnecting: boolean;
  wasOffline: boolean;
  retryConnection: () => Promise<boolean>;
}

/**
 * Global cross-platform network connectivity detector.
 * Provides resilient offline/reconnecting detection for Mati cellular blindspots.
 */
export function useNetworkStatus(): NetworkStatus {
  const [isOffline, setIsOffline] = useState<boolean>(() => {
    if (Platform.OS === "web" && typeof navigator !== "undefined") {
      return !navigator.onLine;
    }
    return false;
  });

  const [isReconnecting, setIsReconnecting] = useState<boolean>(false);
  const [wasOffline, setWasOffline] = useState<boolean>(false);
  const wasOfflineRef = useRef<boolean>(false);
  const retryingRef = useRef<boolean>(false);
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scheduleReconnectClear = useCallback(() => {
    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
    }
    reconnectTimeoutRef.current = setTimeout(() => {
      wasOfflineRef.current = false;
      setWasOffline(false);
      reconnectTimeoutRef.current = null;
    }, 3000);
  }, []);

  useEffect(() => {
    return () => {
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
      }
    };
  }, []);

  const checkConnectivity = useCallback(async (forceProbe: boolean = false): Promise<boolean> => {
    if (!forceProbe && Platform.OS === "web" && typeof navigator !== "undefined") {
      const online = navigator.onLine;
      if (!online) {
        setIsOffline(true);
        wasOfflineRef.current = true;
        setWasOffline(true);
        return false;
      }
    }

    try {
      // Lightweight probe with a 3.5s timeout
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3500);

      const probeUrl =
        process.env.EXPO_PUBLIC_SUPABASE_URL || "https://www.google.com/generate_204";

      const res = await fetch(probeUrl, {
        method: "HEAD",
        cache: "no-store",
        signal: controller.signal,
      }).catch(() => null);

      clearTimeout(timeoutId);

      // If probe returned any response (even 401/404), network is reachable
      const online = res !== null;
      if (!online) {
        setIsOffline(true);
        wasOfflineRef.current = true;
        setWasOffline(true);
        return false;
      } else {
        if (wasOfflineRef.current) {
          // Trigger brief reconnected state
          setWasOffline(true);
          scheduleReconnectClear();
        }
        setIsOffline(false);
        return true;
      }
    } catch {
      setIsOffline(true);
      wasOfflineRef.current = true;
      setWasOffline(true);
      return false;
    }
  }, [scheduleReconnectClear]);

  const retryConnection = useCallback(async (): Promise<boolean> => {
    if (retryingRef.current) return false;
    retryingRef.current = true;
    setIsReconnecting(true);
    const startedAt = Date.now();
    try {
      const ok = await checkConnectivity(true);
      const elapsed = Date.now() - startedAt;
      const minSpinnerMs = 600;
      if (elapsed < minSpinnerMs) {
        await new Promise<void>((resolve) => setTimeout(resolve, minSpinnerMs - elapsed));
      }
      return ok;
    } finally {
      retryingRef.current = false;
      setIsReconnecting(false);
    }
  }, [checkConnectivity]);

  useEffect(() => {
    if (Platform.OS === "web" && typeof window !== "undefined") {
      const handleOnline = () => {
        setIsOffline(false);
        if (wasOfflineRef.current) {
          setWasOffline(true);
          scheduleReconnectClear();
        }
      };

      const handleOffline = () => {
        setIsOffline(true);
        wasOfflineRef.current = true;
        setWasOffline(true);
      };

      window.addEventListener("online", handleOnline);
      window.addEventListener("offline", handleOffline);

      return () => {
        window.removeEventListener("online", handleOnline);
        window.removeEventListener("offline", handleOffline);
      };
    } else {
      // Native platforms: probe once on mount, then listen to AppState
      // changes and interval checks (Option A: probe-only, no NetInfo).
      void checkConnectivity();
      const subscription = AppState.addEventListener(
        "change",
        (nextState: AppStateStatus) => {
          if (nextState === "active") {
            checkConnectivity();
          }
        }
      );

      // Probe every 5s. This must be unconditional: a foreground
      // connection loss (e.g. airplane mode toggled while the app is open)
      // fires no AppState event, so a guarded interval that captured
      // isOffline=false at mount would never probe again.
      const interval = setInterval(() => {
        void checkConnectivity();
      }, 5000);

      return () => {
        subscription.remove();
        clearInterval(interval);
      };
    }
  }, [checkConnectivity]);

  return {
    isOffline,
    isReconnecting,
    wasOffline,
    retryConnection,
  };
}
