import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { Alert, type AlertButton } from "react-native";
import { usePathname } from "expo-router";
import { FloatingErrorModal } from "../components/ui/FloatingErrorModal";

export interface PromptOptions {
  title: string;
  message: string;
  tone?: "error" | "success";
  actionLabel?: string;
  onAction?: () => void;
  /** Optional second option (e.g. "Cancel") beside the action button. */
  cancelLabel?: string;
}

interface PromptContextValue {
  showPrompt: (options: PromptOptions) => void;
  showError: (title: string, message: string) => void;
  showSuccess: (title: string, message: string, actionLabel?: string, onAction?: () => void) => void;
  hidePrompt: () => void;
}

const SUCCESS_TITLE_PATTERN =
  /success|placed|confirmed|sent|saved|copied|published|submitted|updated|welcome|added|verified|ready|done|restored/i;

const PromptContext = createContext<PromptContextValue>({
  showPrompt: () => {},
  showError: () => {},
  showSuccess: () => {},
  hidePrompt: () => {},
});

export function PromptProvider({ children }: { children: React.ReactNode }) {
  const [prompt, setPrompt] = useState<PromptOptions | null>(null);

  const hidePrompt = useCallback(() => {
    setPrompt(null);
  }, []);

  const showPrompt = useCallback((options: PromptOptions) => {
    setPrompt(options);
  }, []);

  const showError = useCallback((title: string, message: string) => {
    setPrompt({ title, message, tone: "error" });
  }, []);

  const showSuccess = useCallback(
    (title: string, message: string, actionLabel?: string, onAction?: () => void) => {
      setPrompt({ title, message, tone: "success", actionLabel, onAction });
    },
    []
  );

  // System-wide bridge: route Alert.alert calls across all screens through the
  // centered floating prompt modal with dimmed backdrop & click-outside dismissal.
  useEffect(() => {
    const originalAlert = Alert.alert;
    try {
      Alert.alert = (
        title: string,
        message?: string,
        buttons?: AlertButton[]
      ) => {
        const cleanTitle = (title || "Notice").trim();
        const cleanMessage = (message || "").trim() || cleanTitle;
        const actionableButtons = (buttons || []).filter(
          (btn) => btn.style !== "cancel" && typeof btn.onPress === "function"
        );
        const primaryAction = actionableButtons[0];
        const tone: "error" | "success" = SUCCESS_TITLE_PATTERN.test(cleanTitle)
          ? "success"
          : "error";

        setPrompt({
          title: cleanTitle,
          message: cleanMessage,
          tone,
          actionLabel: primaryAction?.text,
          onAction: primaryAction?.onPress,
        });
      };
    } catch {
      // If Alert is frozen by the runtime, usePrompt() remains directly available.
    }

    return () => {
      try {
        Alert.alert = originalAlert;
      } catch {
        // Ignore if Alert cannot be reassigned.
      }
    };
  }, []);

  const pathname = usePathname();
  const isRiderRoute = pathname?.startsWith("/rider") || pathname?.startsWith("/auth/rider-");
  const isMerchantRoute = pathname?.startsWith("/dashboard") || pathname?.startsWith("/auth/merchant-");
  // Customer surfaces (tabs, store page, customer auth) get the same
  // centered OK-button error modal as the central Login page
  // (app/login.tsx): errors stay open until the user taps OK instead of
  // auto-dismissing after 3 seconds. Success prompts keep the floating
  // buttonless behavior.
  const isCustomerRoute = Boolean(
    pathname &&
      (/^\/(discover|map|orders|community|profile)(\/|$)/.test(pathname) ||
        pathname.startsWith("/store/") ||
        pathname.startsWith("/auth/customer-"))
  );

  return (
    <PromptContext.Provider value={{ showPrompt, showError, showSuccess, hidePrompt }}>
      {children}
      <FloatingErrorModal
        visible={Boolean(prompt)}
        title={prompt?.title || ""}
        message={prompt?.message || ""}
        tone={prompt?.tone || "error"}
        actionLabel={prompt?.actionLabel}
        cancelLabel={prompt?.cancelLabel}
        onAction={
          prompt?.onAction
            ? () => {
                const cb = prompt.onAction;
                setPrompt(null);
                cb?.();
              }
            : undefined
        }
        onClose={hidePrompt}
        centered={Boolean(
          isRiderRoute || isMerchantRoute || (isCustomerRoute && prompt?.tone !== "success")
        )}
        showOkButton={Boolean(isRiderRoute || isMerchantRoute || isCustomerRoute)}
      />
    </PromptContext.Provider>
  );
}

export function usePrompt() {
  return useContext(PromptContext);
}
