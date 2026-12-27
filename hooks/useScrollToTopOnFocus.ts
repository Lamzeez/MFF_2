import { useCallback, useRef } from "react";
import { useFocusEffect } from "expo-router";
import type { FlatList, ScrollView, SectionList } from "react-native";

type Scrollable = ScrollView | FlatList<any> | SectionList<any>;

type ScrollToTopTarget = {
  getScrollResponder?: () => {
    scrollTo?: (options: { y: number; animated?: boolean }) => void;
    scrollToOffset?: (options: { offset: number; animated?: boolean }) => void;
  } | null;
  scrollToOffset?: (options: { offset: number; animated?: boolean }) => void;
  scrollTo?: (options: { y: number; animated?: boolean }) => void;
  // SectionList exposes only scrollToLocation (no scrollToOffset/scrollTo).
  scrollToLocation?: (params: {
    sectionIndex: number;
    itemIndex: number;
    animated?: boolean;
    viewOffset?: number;
  }) => void;
};

/**
 * Returns a ref for a tab screen's main scrollable that scrolls back to the
 * very top every time the screen gains focus (tab switch / back navigation),
 * so customers always land at the top of each page.
 *
 * The scroll is retried over the first frames after focus: screens that were
 * detached while unfocused (notably VirtualizedLists such as Orders'
 * SectionList) may not be laid out yet when the focus effect fires, and a
 * single immediate scrollToOffset can be overwritten once they measure.
 */
export function useScrollToTopOnFocus<T extends Scrollable>() {
  const ref = useRef<T>(null);
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      const frameIds: number[] = [];
      const timeoutIds: ReturnType<typeof setTimeout>[] = [];

      const scrollToTop = () => {
        if (cancelled) return;
        const target = ref.current as unknown as ScrollToTopTarget | null;
        if (!target) return;
        try {
          const responder =
            typeof target.getScrollResponder === "function" ? target.getScrollResponder() : null;
          if (responder && typeof responder.scrollTo === "function") {
            responder.scrollTo({ y: 0, animated: false });
          } else if (responder && typeof responder.scrollToOffset === "function") {
            responder.scrollToOffset({ offset: 0, animated: false });
          } else if (typeof target.scrollToOffset === "function") {
            target.scrollToOffset({ offset: 0, animated: false });
          } else if (typeof target.scrollTo === "function") {
            target.scrollTo({ y: 0, animated: false });
          } else if (typeof target.scrollToLocation === "function") {
            target.scrollToLocation({
              sectionIndex: 0,
              itemIndex: 0,
              animated: false,
              viewOffset: 0,
            });
          }
        } catch {
          // List not measured yet — the scheduled retries will land it.
        }
      };

      scrollToTop();
      frameIds.push(requestAnimationFrame(() => frameIds.push(requestAnimationFrame(scrollToTop))));
      timeoutIds.push(setTimeout(scrollToTop, 60), setTimeout(scrollToTop, 180));

      return () => {
        cancelled = true;
        frameIds.forEach((id) => cancelAnimationFrame(id));
        timeoutIds.forEach((id) => clearTimeout(id));
      };
    }, [])
  );
  return ref;
}
