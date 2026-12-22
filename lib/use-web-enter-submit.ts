import { useEffect, useRef } from "react";
import { Platform } from "react-native";

/**
 * Triggers `onSubmit` when the user presses Enter anywhere on a web login page,
 * unless disabled, inside a multiline textarea, or focused on an explicit button/link.
 */
export function useWebEnterSubmit(onSubmit: () => void, disabled = false): void {
  const onSubmitRef = useRef(onSubmit);
  onSubmitRef.current = onSubmit;

  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined") return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (disabled || event.key !== "Enter" || event.isComposing) return;
      if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;

      const target = event.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (tag === "TEXTAREA" || tag === "BUTTON" || tag === "A") return;
        if (target.closest?.('button, a, [role="button"], [role="link"]')) return;
      }

      event.preventDefault();
      onSubmitRef.current();
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [disabled]);
}
