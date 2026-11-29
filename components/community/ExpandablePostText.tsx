import React, { useEffect, useRef, useState } from "react";
import { Platform, Pressable, Text, View, useWindowDimensions } from "react-native";

interface ExpandablePostTextProps {
  text: string;
  maxLines?: number;
}

/**
 * Renders a feed post description clamped to `maxLines` (default 3).
 * Only displays "See More..." when the rendered text genuinely overflows past `maxLines`,
 * and clicking "See More..." expands the text inline without opening the focused post modal.
 */
export function ExpandablePostText({ text, maxLines = 3 }: ExpandablePostTextProps) {
  const { width } = useWindowDimensions();
  const [expanded, setExpanded] = useState(false);
  const [isOverflowing, setIsOverflowing] = useState(false);
  const textRef = useRef<Text | null>(null);

  // Accurate real-DOM overflow detection on Web (scrollHeight vs clientHeight while clamped)
  useEffect(() => {
    if (Platform.OS !== "web" || expanded) return;

    const measureOverflow = () => {
      const node = textRef.current as unknown as {
        scrollHeight?: number;
        clientHeight?: number;
      } | null;
      if (!node || typeof node.scrollHeight !== "number" || typeof node.clientHeight !== "number") {
        return;
      }
      if (node.clientHeight > 0) {
        setIsOverflowing(node.scrollHeight > node.clientHeight + 2);
      }
    };

    const rafId =
      typeof requestAnimationFrame === "function"
        ? requestAnimationFrame(measureOverflow)
        : undefined;
    const timeoutId = setTimeout(measureOverflow, 60);

    return () => {
      if (rafId !== undefined && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(rafId);
      }
      clearTimeout(timeoutId);
    };
  }, [text, maxLines, expanded, width]);

  return (
    <View className="mb-2.5">
      <Text
        ref={textRef}
        numberOfLines={expanded ? undefined : maxLines}
        ellipsizeMode="tail"
        onTextLayout={(e) => {
          if (Platform.OS === "web" || expanded) return;
          const lineCount = e.nativeEvent.lines.length;
          if (lineCount > maxLines) {
            setIsOverflowing(true);
          } else if (lineCount === maxLines) {
            const renderedChars = e.nativeEvent.lines.reduce(
              (sum, line) => sum + (line.text ? line.text.length : 0),
              0
            );
            setIsOverflowing(renderedChars < text.trim().length);
          } else {
            setIsOverflowing(false);
          }
        }}
        className="text-xs text-gray-800 leading-5 font-medium"
      >
        {text}
      </Text>

      {isOverflowing && (
        <Pressable
          onPress={(e) => {
            e.stopPropagation?.();
            setExpanded((prev) => !prev);
          }}
          accessibilityRole="button"
          accessibilityLabel={expanded ? "See less of post description" : "See more of post description"}
          className="self-start mt-1 py-0.5 cursor-pointer"
        >
          <Text className="text-xs font-bold text-[#EA5410]">
            {expanded ? "See Less" : "See More..."}
          </Text>
        </Pressable>
      )}
    </View>
  );
}
