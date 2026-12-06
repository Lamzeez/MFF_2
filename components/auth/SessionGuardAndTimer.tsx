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
import { usePathname, useRouter } from "expo-router";
import { useActivePortalSession } from "../../context/SessionContext";
import type { AuthPortalScope } from "../../types/auth";
import { ActionSuccessModal } from "../ui/ActionSuccessModal";

const ADMIN_TIMEOUT_MS = 5 * 60 * 1000;
const USER_TIMEOUT_MS = 30 * 60 * 1000;
const WARNING_WINDOW_MS = 60 * 1000;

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

function getLogoutRedirectHref(scope: AuthPortalScope): string {
  switch (scope) {
    case "admin":
      return "/(web)/system-admin";
    case "merchant":
      return "/(web)/auth/store-login";
    case "rider":
      return "/(mobile)/auth/rider-login";
    case "customer":
    default:
      return "/(mobile)/(tabs)/discover";
  }
}

function shouldRedirectLoggedInRoute(
  activeScope: AuthPortalScope,
  pathname: string
): boolean {
  if (pathname === "/" || pathname === "/welcome") return true;

  if (pathname.startsWith("/auth")) {
    if (activeScope === "merchant" && pathname === "/auth/verification") {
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
  const { activeScope, homeHref, signOutActive } = useActivePortalSession();

  const lastActivityRef = useRef<number>(Date.now());
  const loggingOutRef = useRef<boolean>(false);
  const [countdownSeconds, setCountdownSeconds] = useState<number | null>(null);
  const [timedOutNotice, setTimedOutNotice] = useState(false);

  const timeoutMs = activeScope === "admin" ? ADMIN_TIMEOUT_MS : USER_TIMEOUT_MS;

  const markActivity = useCallback(() => {
    lastActivityRef.current = Date.now();
    setCountdownSeconds((prev) => (prev !== null ? null : prev));
  }, []);

  // Reset inactivity clock whenever an authenticated session starts or switches
  useEffect(() => {
    lastActivityRef.current = Date.now();
    loggingOutRef.current = false;
    setCountdownSeconds(null);
  }, [activeScope]);

  // 1. Single-session route locking: keep logged-in users out of Welcome, Login/Register, and other portals
  useEffect(() => {
    if (!activeScope || !homeHref || !pathname) return;
    if (shouldRedirectLoggedInRoute(activeScope, pathname)) {
      router.replace(homeHref as any);
    }
  }, [activeScope, homeHref, pathname, router]);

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
      setCountdownSeconds(null);
      try {
        await signOutActive();
      } finally {
        setTimedOutNotice(true);
        router.replace(getLogoutRedirectHref(scope) as any);
      }
    },
    [router, signOutActive]
  );

  useEffect(() => {
    if (!activeScope) {
      setCountdownSeconds(null);
      return;
    }

    const evaluateInactivity = () => {
      if (loggingOutRef.current) return;
      const elapsed = Date.now() - lastActivityRef.current;
      const remaining = timeoutMs - elapsed;

      if (remaining <= 0) {
        void triggerTimeoutLogout(activeScope);
        return;
      }

      if (remaining <= WARNING_WINDOW_MS) {
        setCountdownSeconds(Math.max(1, Math.ceil(remaining / 1000)));
      } else {
        setCountdownSeconds((prev) => (prev !== null ? null : prev));
      }
    };

    const interval = setInterval(evaluateInactivity, 1000);

    let lastWebEventAt = 0;
    const handleWebActivity = () => {
      const now = Date.now();
      if (now - lastWebEventAt < 1000) return;
      lastWebEventAt = now;
      // Do not reset if already expired while tab was sleeping
      if (now - lastActivityRef.current >= timeoutMs) {
        evaluateInactivity();
        return;
      }
      markActivity();
    };

    const handleVisibility = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        evaluateInactivity();
      }
    };

    if (Platform.OS === "web" && typeof window !== "undefined") {
      window.addEventListener("mousemove", handleWebActivity, { passive: true });
      window.addEventListener("mousedown", handleWebActivity, { passive: true });
      window.addEventListener("keydown", handleWebActivity, { passive: true });
      window.addEventListener("scroll", handleWebActivity, { passive: true });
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
        window.removeEventListener("mousemove", handleWebActivity);
        window.removeEventListener("mousedown", handleWebActivity);
        window.removeEventListener("keydown", handleWebActivity);
        window.removeEventListener("scroll", handleWebActivity);
        window.removeEventListener("touchstart", handleWebActivity);
        document.removeEventListener("visibilitychange", handleVisibility);
      }
      appStateSub?.remove();
    };
  }, [activeScope, markActivity, timeoutMs, triggerTimeoutLogout]);

  return (
    <View
      className="flex-1 bg-white"
      onTouchStartCapture={activeScope ? markActivity : undefined}
    >
      {children}

      {/* 1-Minute Inactivity Countdown Floating Prompt */}
      <Modal
        visible={Boolean(activeScope && countdownSeconds !== null)}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={markActivity}
      >
        <View style={styles.overlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={markActivity}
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
              onPress={markActivity}
              accessibilityRole="button"
              accessibilityLabel="Stay Signed In"
              style={styles.stayButton}
            >
              <Text style={styles.stayButtonText}>Stay Signed In</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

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
