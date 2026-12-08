import React, { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  AppState,
  BackHandler,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useGlobalSearchParams, usePathname, useRouter } from "expo-router";
import { useActivePortalSession } from "../../context/SessionContext";
import type { AuthPortalScope } from "../../types/auth";
import { ActionSuccessModal } from "../ui/ActionSuccessModal";
import { WebTopPortal } from "./WebTopPortal";

const ADMIN_TIMEOUT_MS = 5 * 60 * 1000;
const USER_TIMEOUT_MS = 30 * 60 * 1000;
const WARNING_WINDOW_MS = 60 * 1000;
const ACTIVITY_STORAGE_PREFIX = "mff.last_activity_at.";

function readStoredLastActivity(scope: AuthPortalScope): number | null {
  try {
    if (typeof globalThis.localStorage === "undefined") return null;
    const raw = globalThis.localStorage.getItem(`${ACTIVITY_STORAGE_PREFIX}${scope}`);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

function writeStoredLastActivity(scope: AuthPortalScope, timestamp: number): void {
  try {
    if (typeof globalThis.localStorage === "undefined") return;
    globalThis.localStorage.setItem(`${ACTIVITY_STORAGE_PREFIX}${scope}`, String(timestamp));
  } catch {
    // Ignore storage quota / availability errors
  }
}

function clearStoredLastActivity(scope: AuthPortalScope): void {
  try {
    if (typeof globalThis.localStorage === "undefined") return;
    globalThis.localStorage.removeItem(`${ACTIVITY_STORAGE_PREFIX}${scope}`);
  } catch {
    // Ignore storage errors
  }
}

const ROOT_PORTAL_PATHS = new Set([
  "/discover",
  "/map",
  "/orders",
  "/community",
  "/profile",
  "/rider",
  "/dashboard",
  "/system-admin",
]);

function getLogoutRedirectHref(): string {
  // Every role returns to the public Welcome Page after a sign-out; the
  // centralized `/login` page is only reached from explicit Sign In actions.
  return "/";
}

function shouldRedirectLoggedInRoute(
  activeScope: AuthPortalScope,
  pathname: string,
  isResubmit = false
): boolean {
  // The centralized login page owns its own post-auth navigation (including the
  // merchant pending-verification branch), so the global guard never races it.
  if (pathname === "/login") return false;
  if (pathname === "/" || pathname === "/welcome") return true;

  if (pathname.startsWith("/auth")) {
    if (
      activeScope === "merchant" &&
      (pathname === "/auth/verification" ||
        (pathname === "/auth/store-register" && isResubmit))
    ) {
      return false;
    }
    if (
      activeScope === "rider" &&
      (pathname === "/auth/rider-verification" ||
        (pathname === "/auth/rider-register" && isResubmit))
    ) {
      return false;
    }
    return true;
  }

  switch (activeScope) {
    case "admin":
      return !pathname.startsWith("/system-admin");
    case "merchant":
      return !pathname.startsWith("/dashboard") && !pathname.startsWith("/merchant");
    case "rider":
      return !pathname.startsWith("/rider");
    case "customer":
      return (
        pathname.startsWith("/system-admin") ||
        pathname.startsWith("/dashboard") ||
        pathname.startsWith("/merchant") ||
        pathname.startsWith("/rider")
      );
    default:
      return false;
  }
}

export function SessionGuardAndTimer({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useGlobalSearchParams<{ mode?: string }>();
  const isResubmit =
    (Array.isArray(searchParams.mode) ? searchParams.mode[0] : searchParams.mode) ===
    "resubmit";
  const { activeScope, homeHref, signOutActive } = useActivePortalSession();

  const lastActivityRef = useRef<number>(Date.now());
  const loggingOutRef = useRef<boolean>(false);
  const countdownOpenRef = useRef<boolean>(false);
  const [countdownSeconds, setCountdownSeconds] = useState<number | null>(null);
  const [timedOutNotice, setTimedOutNotice] = useState(false);

  const timeoutMs = activeScope === "admin" ? ADMIN_TIMEOUT_MS : USER_TIMEOUT_MS;

  const markActivity = useCallback(
    (force = false) => {
      if (!activeScope || loggingOutRef.current) return;
      if (countdownOpenRef.current && !force) return;
      const now = Date.now();
      lastActivityRef.current = now;
      writeStoredLastActivity(activeScope, now);
      countdownOpenRef.current = false;
      setCountdownSeconds((prev) => (prev !== null ? null : prev));
    },
    [activeScope]
  );

  // Initialize / restore persisted inactivity clock when an authenticated session starts or switches
  useEffect(() => {
    loggingOutRef.current = false;
    countdownOpenRef.current = false;
    setCountdownSeconds(null);

    if (!activeScope) {
      (["admin", "merchant", "rider", "customer"] as AuthPortalScope[]).forEach(
        clearStoredLastActivity
      );
      return;
    }

    const stored = readStoredLastActivity(activeScope);
    const now = Date.now();
    if (stored !== null) {
      lastActivityRef.current = stored;
    } else {
      lastActivityRef.current = now;
      writeStoredLastActivity(activeScope, now);
    }
  }, [activeScope]);

  // 1. Single-session route locking: keep logged-in users out of Welcome, Login/Register, and other portals
  useEffect(() => {
    if (!activeScope || !homeHref || !pathname) return;
    if (shouldRedirectLoggedInRoute(activeScope, pathname, isResubmit)) {
      router.replace(homeHref as any);
    }
  }, [activeScope, homeHref, pathname, isResubmit, router]);

  // 2. Mobile hardware Back button: exit app from root portal screens instead of returning to Welcome/Login
  useEffect(() => {
    if (Platform.OS !== "android" || !activeScope) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (ROOT_PORTAL_PATHS.has(pathname) || !router.canGoBack()) {
        BackHandler.exitApp();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [activeScope, pathname, router]);

  // 3. Inactivity timer + 1-minute countdown floating prompt
  const triggerTimeoutLogout = useCallback(
    async (scope: AuthPortalScope) => {
      if (loggingOutRef.current) return;
      loggingOutRef.current = true;
      countdownOpenRef.current = false;
      setCountdownSeconds(null);
      clearStoredLastActivity(scope);
      try {
        await signOutActive();
      } finally {
        setTimedOutNotice(true);
        router.replace(getLogoutRedirectHref() as any);
      }
    },
    [router, signOutActive]
  );

  useEffect(() => {
    if (!activeScope) {
      countdownOpenRef.current = false;
      setCountdownSeconds(null);
      return;
    }

    const evaluateInactivity = () => {
      if (loggingOutRef.current) return;
      const stored = readStoredLastActivity(activeScope);
      if (stored !== null && stored > lastActivityRef.current) {
        lastActivityRef.current = stored;
      }
      const elapsed = Date.now() - lastActivityRef.current;
      const remaining = timeoutMs - elapsed;

      if (remaining <= 0) {
        void triggerTimeoutLogout(activeScope);
        return;
      }

      if (remaining <= WARNING_WINDOW_MS) {
        countdownOpenRef.current = true;
        setCountdownSeconds(Math.max(1, Math.ceil(remaining / 1000)));
      } else {
        countdownOpenRef.current = false;
        setCountdownSeconds((prev) => (prev !== null ? null : prev));
      }
    };

    evaluateInactivity();
    const interval = setInterval(evaluateInactivity, 1000);

    let lastWebEventAt = 0;
    const handleWebActivity = () => {
      const now = Date.now();
      if (now - lastWebEventAt < 1000) return;
      lastWebEventAt = now;
      if (now - lastActivityRef.current >= timeoutMs) {
        evaluateInactivity();
        return;
      }
      markActivity(false);
    };

    const handleVisibility = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        evaluateInactivity();
      }
    };

    if (Platform.OS === "web" && typeof window !== "undefined") {
      window.addEventListener("mousedown", handleWebActivity, { passive: true });
      window.addEventListener("keydown", handleWebActivity, { passive: true });
      window.addEventListener("touchstart", handleWebActivity, { passive: true });
      document.addEventListener("visibilitychange", handleVisibility);
    }

    const appStateSub =
      Platform.OS !== "web"
        ? AppState.addEventListener("change", (state) => {
            if (state === "active") {
              evaluateInactivity();
            }
          })
        : null;

    return () => {
      clearInterval(interval);
      if (Platform.OS === "web" && typeof window !== "undefined") {
        window.removeEventListener("mousedown", handleWebActivity);
        window.removeEventListener("keydown", handleWebActivity);
        window.removeEventListener("touchstart", handleWebActivity);
        document.removeEventListener("visibilitychange", handleVisibility);
      }
      appStateSub?.remove();
    };
  }, [activeScope, markActivity, timeoutMs, triggerTimeoutLogout]);

  return (
    <View
      className="flex-1 bg-white"
      onTouchStartCapture={activeScope ? () => markActivity(false) : undefined}
    >
      {children}

      {/* 1-Minute Inactivity Countdown Floating Prompt (Portaled above all page modals on Web) */}
      <WebTopPortal
        visible={Boolean(activeScope && countdownSeconds !== null)}
        onRequestClose={() => markActivity(true)}
      >
        <View style={styles.overlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => markActivity(true)}
            accessibilityRole="button"
            accessibilityLabel="Stay signed in"
          />
          <View style={styles.card}>
            <View style={styles.iconWrapper}>
              <Ionicons name="time-outline" size={24} color="#D97706" />
            </View>
            <Text style={styles.title}>Session Expiring Soon</Text>
            <Text style={styles.message}>
              You will be automatically signed out in{" "}
              <Text style={styles.countdownText}>{countdownSeconds ?? 60}s</Text> due to
              inactivity.
            </Text>
            <Pressable
              onPress={() => markActivity(true)}
              accessibilityRole="button"
              accessibilityLabel="Stay Signed In"
              style={styles.stayButton}
            >
              <Text style={styles.stayButtonText}>Stay Signed In</Text>
            </Pressable>
          </View>
        </View>
      </WebTopPortal>

      {/* Brief Auto-Logout Notice */}
      <ActionSuccessModal
        visible={timedOutNotice}
        title="Signed Out"
        message="You were signed out due to inactivity."
        buttonLabel={null}
        autoCloseMs={3000}
        centered
        icon="time-outline"
        iconColor="#D97706"
        iconBgColor="#FEF3C7"
        onClose={() => setTimedOutNotice(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.45)",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 20,
    zIndex: 9999,
  },
  card: {
    width: "100%",
    maxWidth: 320,
    backgroundColor: "#FFFFFF",
    borderRadius: 18,
    paddingTop: 20,
    paddingBottom: 18,
    paddingHorizontal: 20,
    alignItems: "center",
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.2,
    shadowRadius: 20,
    elevation: 12,
  },
  iconWrapper: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "#FEF3C7",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 12,
  },
  title: {
    fontSize: 15,
    fontWeight: "700",
    color: "#111827",
    textAlign: "center",
    marginBottom: 4,
  },
  message: {
    fontSize: 12,
    color: "#6B7280",
    textAlign: "center",
    lineHeight: 18,
    marginBottom: 14,
  },
  countdownText: {
    fontWeight: "700",
    color: "#EA5410",
  },
  stayButton: {
    width: "100%",
    paddingVertical: 10,
    backgroundColor: "#EA5410",
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  stayButtonText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "700",
  },
});
