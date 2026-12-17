import React from "react";
import {
  Image,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { StatusTheme } from "../../lib/status-tokens";
import {
  NotificationBanner,
  type BannerMessage,
} from "../ui/NotificationBanner";

/**
 * Shared System Admin application-review chrome.
 *
 * The Store and Courier review pages must present the exact same container,
 * hierarchy, and behaviour so an administrator reviews both application types
 * identically. Store-only concerns (revision requests, submission history,
 * snapshots) stay in the store route; everything here is type-agnostic.
 */

export function openExternalUrl(url: string) {
  if (Platform.OS === "web" && typeof window !== "undefined") {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  void Linking.openURL(url);
}

export interface ReviewPageHeader {
  title: string;
  subtitle: string;
  status: StatusTheme;
  actions?: React.ReactNode;
}

export interface ReviewPageProps {
  onBack: () => void;
  backLabel?: string;
  header: ReviewPageHeader;
  banner?: BannerMessage | null;
  onDismissBanner?: () => void;
  headerNote?: React.ReactNode;
  scrollRef?: React.Ref<ScrollView>;
  children: React.ReactNode;
}

export function ReviewPage({
  onBack,
  backLabel = "Back to Applications",
  header,
  banner,
  onDismissBanner,
  headerNote,
  scrollRef,
  children,
}: ReviewPageProps) {
  return (
    <ScrollView
      ref={scrollRef}
      className="flex-1 bg-[#F8FAFC]"
      contentContainerStyle={{ paddingBottom: 48 }}
    >
      <View className="w-full max-w-[1160px] self-center px-5 lg:px-8 pt-6">
        {banner ? (
          <View className="mb-4">
            <NotificationBanner
              banner={banner}
              onDismiss={onDismissBanner || (() => {})}
            />
          </View>
        ) : null}

        <Pressable
          onPress={onBack}
          className="self-start flex-row items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-gray-200 hover:bg-gray-100 mb-3 shadow-2xs cursor-pointer"
        >
          <Ionicons name="arrow-back" size={14} color="#374151" />
          <Text className="text-xs font-semibold text-gray-700">
            {backLabel}
          </Text>
        </Pressable>

        {/* Top Navigation & Action Bar */}
        <View className="bg-white border border-gray-200/90 rounded-2xl p-5 mb-5 shadow-2xs">
          <View className="flex-row flex-wrap items-center justify-between gap-4">
            <View className="flex-1 min-w-[240px]">
              <View className="flex-row flex-wrap items-center gap-2.5">
                <Text className="text-xl font-bold text-gray-900">
                  {header.title}
                </Text>
                <View
                  className={`px-2.5 py-0.5 rounded-full ${header.status.badgeBg}`}
                >
                  <Text
                    className={`text-[10px] font-bold uppercase tracking-wider ${header.status.badgeText}`}
                  >
                    {header.status.label}
                  </Text>
                </View>
              </View>

              <Text className="text-xs text-gray-500 mt-1">
                {header.subtitle}
              </Text>
            </View>

            {header.actions ? (
              <View className="flex-row flex-wrap items-center gap-2">
                {header.actions}
              </View>
            ) : null}
          </View>
        </View>

        {headerNote}

        {children}
      </View>
    </ScrollView>
  );
}

export interface ReviewDocumentPanelProps {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  iconColor: string;
  url?: string | null;
  emptyTitle: string;
  emptyHint?: string;
  resizeMode?: "contain" | "cover";
  accessibilityLabel: string;
}

export function ReviewDocumentPanel({
  label,
  icon,
  iconColor,
  url,
  emptyTitle,
  emptyHint,
  resizeMode = "contain",
  accessibilityLabel,
}: ReviewDocumentPanelProps) {
  return (
    <View className="flex-1 bg-white border border-gray-200/90 rounded-2xl p-5 shadow-2xs">
      <View className="flex-row items-center justify-between mb-3">
        <View className="flex-row items-center gap-2">
          <Ionicons name={icon} size={16} color={iconColor} />
          <Text className="text-xs font-bold text-gray-800 uppercase tracking-wider">
            {label}
          </Text>
        </View>
        {url ? (
          <Pressable
            onPress={() => openExternalUrl(url)}
            className="flex-row items-center gap-1 cursor-pointer"
          >
            <Text className="text-xs font-semibold text-[#EA5410] hover:underline">
              Open Full Image
            </Text>
          </Pressable>
        ) : null}
      </View>

      {url ? (
        <View className="w-full h-72 rounded-xl border border-gray-200 bg-gray-50 overflow-hidden items-center justify-center">
          <Image
            source={{ uri: url }}
            style={{ width: "100%", height: "100%" }}
            resizeMode={resizeMode}
            accessibilityLabel={accessibilityLabel}
          />
        </View>
      ) : (
        <View className="w-full h-72 rounded-xl border border-dashed border-gray-200 bg-gray-50 items-center justify-center px-4">
          <Ionicons name="document-outline" size={28} color="#9CA3AF" />
          <Text className="text-xs font-semibold text-gray-600 mt-2">
            {emptyTitle}
          </Text>
          {emptyHint ? (
            <Text className="text-[11px] text-gray-400 text-center mt-0.5">
              {emptyHint}
            </Text>
          ) : null}
        </View>
      )}
    </View>
  );
}

export function ReviewMetaContainer({
  children,
  footer,
}: {
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <View className="bg-white border border-gray-200/90 rounded-2xl p-6 shadow-2xs mb-5">
      <View className="flex-col lg:flex-row gap-6">{children}</View>
      {footer}
    </View>
  );
}

export function ReviewMetaColumn({
  title,
  divided = false,
  children,
}: {
  title: string;
  divided?: boolean;
  children: React.ReactNode;
}) {
  return (
    <View
      className={`flex-1 gap-4 ${
        divided
          ? "lg:border-l lg:border-gray-100 lg:pl-6 pt-4 lg:pt-0 border-t lg:border-t-0 border-gray-100"
          : ""
      }`}
    >
      <Text className="text-xs font-bold text-gray-500 uppercase tracking-wider">
        {title}
      </Text>
      {children}
    </View>
  );
}

export function ReviewMetaField({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <View>
      <Text className="text-[10px] font-semibold text-gray-400 uppercase">
        {label}
      </Text>
      {children}
    </View>
  );
}
