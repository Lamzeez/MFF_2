import React, { useMemo, useState } from "react";
import { Modal, Pressable, ScrollView, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { MerchantFilterDropdown } from "./MerchantFilterDropdown";

export interface MerchantNotificationItem {
  id: string;
  category: "orders" | "bookings" | "billing";
  title: string;
  body: string;
  timestamp: string;
  priority?: "normal" | "warning";
  actionTab?: "overview" | "revenue" | "billing";
  actionLabel?: string;
  /** Entity the notification concerns (order/reservation id) for click-through focus. */
  entityId?: string;
}

interface MerchantNotificationsModalProps {
  visible: boolean;
  notifications: MerchantNotificationItem[];
  readIds: Record<string, boolean>;
  soundEnabled: boolean;
  onToggleSound: () => void;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onNavigateTab?: (tab: "overview" | "revenue" | "billing") => void;
  /** Click-through to the exact order/booking the notification concerns (System Admin-style). */
  onFocusNotification?: (item: MerchantNotificationItem) => void;
  onClose: () => void;
}

type NotificationFilter = "all" | "orders" | "bookings" | "billing";

function formatShortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Just now";
  const diffMin = Math.floor((Date.now() - date.getTime()) / 60000);
  if (diffMin < 1) return "Just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return date.toLocaleDateString("en-PH", { month: "short", day: "numeric" });
}

function getCategoryIcon(category: MerchantNotificationItem["category"]): keyof typeof Ionicons.glyphMap {
  if (category === "orders") return "receipt-outline";
  if (category === "bookings") return "calendar-outline";
  return "card-outline";
}

export function MerchantNotificationsModal({
  visible,
  notifications,
  readIds,
  soundEnabled,
  onToggleSound,
  onMarkRead,
  onMarkAllRead,
  onNavigateTab,
  onFocusNotification,
  onClose,
}: MerchantNotificationsModalProps) {
  const [filter, setFilter] = useState<NotificationFilter>("all");

  const unreadCount = useMemo(
    () => notifications.filter((item) => !readIds[item.id]).length,
    [notifications, readIds]
  );

  const filtered = useMemo(() => {
    if (filter === "all") return notifications;
    return notifications.filter((item) => item.category === filter);
  }, [notifications, filter]);

  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View className="flex-1 bg-slate-900/45 items-center justify-center px-4 py-6">
        <Pressable
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close notifications"
          className="absolute inset-0"
        />

        <View
          className="w-full max-w-md bg-white rounded-2xl border border-gray-200 overflow-hidden"
          style={{
            shadowColor: "#0F172A",
            shadowOffset: { width: 0, height: 12 },
            shadowOpacity: 0.16,
            shadowRadius: 24,
            elevation: 18,
          }}
        >
          {/* Row 1: Clean Title + Unread Pill + Always-Visible Close Button */}
          <View className="px-4 py-3.5 border-b border-gray-100 flex-row items-center justify-between gap-2">
            <View className="flex-row items-center gap-2.5 flex-1 min-w-0">
              <View className="w-8 h-8 rounded-xl bg-orange-50 border border-orange-100 items-center justify-center shrink-0">
                <Ionicons name="notifications-outline" size={16} color="#EA5410" />
              </View>
              <View className="flex-row items-center gap-2 flex-1 min-w-0">
                <Text className="text-[15px] font-bold text-gray-900" numberOfLines={1}>
                  Notifications
                </Text>
                {unreadCount > 0 ? (
                  <View className="px-2 py-0.5 rounded-full bg-orange-50 border border-orange-200/80 shrink-0">
                    <Text className="text-[10px] font-bold text-[#EA5410]">
                      {unreadCount} unread
                    </Text>
                  </View>
                ) : (
                  <View className="px-2 py-0.5 rounded-full bg-gray-100 shrink-0">
                    <Text className="text-[10px] font-semibold text-gray-500">All read</Text>
                  </View>
                )}
              </View>
            </View>

            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close"
              className="w-8 h-8 rounded-xl bg-gray-100 active:bg-gray-200 items-center justify-center cursor-pointer shrink-0"
            >
              <Ionicons name="close" size={16} color="#374151" />
            </Pressable>
          </View>

          {/* Row 2: Category Filter (Left) + Sound & Mark All Read Controls (Right) */}
          <View className="px-4 py-2.5 border-b border-gray-100 bg-gray-50/70 flex-row items-center justify-between gap-2">
            <MerchantFilterDropdown
              value={filter}
              options={[
                { value: "all", label: `All (${notifications.length})` },
                { value: "orders", label: "Orders" },
                { value: "bookings", label: "Bookings" },
                { value: "billing", label: "Billing" },
              ]}
              onChange={setFilter}
              minWidth={118}
            />

            <View className="flex-row items-center gap-1.5 shrink-0">
              <Pressable
                onPress={onToggleSound}
                accessibilityRole="button"
                accessibilityLabel={soundEnabled ? "Mute notification sound" : "Enable notification sound"}
                className="h-8 px-2.5 rounded-lg border border-gray-200 bg-white active:bg-gray-100 flex-row items-center gap-1 cursor-pointer"
              >
                <Ionicons
                  name={soundEnabled ? "volume-high-outline" : "volume-mute-outline"}
                  size={14}
                  color={soundEnabled ? "#374151" : "#9CA3AF"}
                />
                <Text className="text-[11px] font-semibold text-gray-700">
                  {soundEnabled ? "Sound" : "Muted"}
                </Text>
              </Pressable>

              {unreadCount > 0 ? (
                <Pressable
                  onPress={onMarkAllRead}
                  className="h-8 px-2.5 rounded-lg bg-orange-50 border border-orange-200 active:bg-orange-100 items-center justify-center cursor-pointer"
                >
                  <Text className="text-[11px] font-bold text-[#EA5410]">Mark all read</Text>
                </Pressable>
              ) : null}
            </View>
          </View>

          {/* Adaptive-to-Fixed Scrollable Notification Feed */}
          <View
            style={
              filtered.length === 0
                ? { height: 150 }
                : filtered.length >= 4
                  ? { height: 360 }
                  : { maxHeight: 360 }
            }
          >
            {filtered.length === 0 ? (
              <View className="flex-1 items-center justify-center px-4">
                <View className="w-10 h-10 rounded-full bg-gray-100 items-center justify-center mb-2">
                  <Ionicons name="notifications-off-outline" size={18} color="#9CA3AF" />
                </View>
                <Text className="text-xs font-semibold text-gray-600">
                  No notifications in this category
                </Text>
              </View>
            ) : (
              <ScrollView
                className={filtered.length >= 4 ? "flex-1" : undefined}
                nestedScrollEnabled
                contentContainerStyle={{ padding: 0 }}
                showsVerticalScrollIndicator
              >
                {filtered.map((item) => {
                  const isUnread = !readIds[item.id];
                  const isWarning = item.priority === "warning";
                  return (
                    <Pressable
                      key={item.id}
                      onPress={() => {
                        onMarkRead(item.id);
                        if (item.entityId && onFocusNotification) {
                          onFocusNotification(item);
                          onClose();
                        } else if (item.actionTab && onNavigateTab) {
                          onNavigateTab(item.actionTab);
                          onClose();
                        }
                      }}
                      className={`px-4 py-3.5 border-b cursor-pointer ${
                        isWarning
                          ? "bg-amber-50/70 border-amber-200"
                          : isUnread
                            ? "bg-orange-50/45 border-orange-200"
                            : "bg-white border-gray-100 hover:bg-gray-50"
                      }`}
                    >
                      <View className="flex-row items-start gap-2.5">
                        <View
                          className={`w-8 h-8 rounded-lg items-center justify-center shrink-0 mt-0.5 ${
                            isWarning
                              ? "bg-amber-100"
                              : isUnread
                                ? "bg-white border border-orange-200/80"
                                : "bg-gray-50 border border-gray-200/70"
                          }`}
                        >
                          <Ionicons
                            name={getCategoryIcon(item.category)}
                            size={14}
                            color={isWarning ? "#B45309" : isUnread ? "#EA5410" : "#6B7280"}
                          />
                        </View>

                        <View className="flex-1 min-w-0">
                          <View className="flex-row items-center justify-between gap-2">
                            <View className="flex-row items-center gap-1.5 flex-1 min-w-0">
                              {isUnread ? (
                                <View className="w-1.5 h-1.5 rounded-full bg-[#EA5410] shrink-0" />
                              ) : null}
                              <Text
                                className={`text-xs flex-1 ${
                                  isUnread ? "font-bold text-gray-900" : "font-semibold text-gray-600"
                                }`}
                                numberOfLines={1}
                              >
                                {item.title}
                              </Text>
                            </View>
                            <Text className="text-[10px] font-medium text-gray-400 shrink-0">
                              {formatShortTime(item.timestamp)}
                            </Text>
                          </View>

                          <Text
                            className={`text-[11px] leading-4 mt-1 ${
                              isUnread ? "text-gray-700" : "text-gray-500"
                            }`}
                          >
                            {item.body}
                          </Text>

                          {item.actionLabel && (item.actionTab || item.entityId) && (onNavigateTab || onFocusNotification) ? (
                            <View className="mt-2 flex-row items-center gap-0.5 self-start">
                              <Text className="text-[11px] font-bold text-[#EA5410]">
                                {item.actionLabel}
                              </Text>
                              <Ionicons name="chevron-forward" size={12} color="#EA5410" />
                            </View>
                          ) : null}
                        </View>
                      </View>
                    </Pressable>
                  );
                })}
              </ScrollView>
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}
