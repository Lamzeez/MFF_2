import React, { useMemo, useState } from "react";
import { Modal, Pressable, ScrollView, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

export interface MerchantNotificationItem {
  id: string;
  category: "orders" | "bookings" | "billing";
  title: string;
  body: string;
  timestamp: string;
  priority?: "normal" | "warning";
  actionTab?: "overview" | "revenue" | "billing";
  actionLabel?: string;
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

export function MerchantNotificationsModal({
  visible,
  notifications,
  readIds,
  soundEnabled,
  onToggleSound,
  onMarkRead,
  onMarkAllRead,
  onNavigateTab,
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
      statusBarTranslucent
    >
      <View className="flex-1 bg-black/45 items-center justify-start pt-14 px-4">
        <Pressable
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close notifications"
          className="absolute inset-0"
        />

        <View className="w-full max-w-md bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-lg">
          {/* Header */}
          <View className="px-4 py-3.5 border-b border-gray-100 flex-row items-center justify-between gap-2">
            <View className="flex-row items-center gap-2">
              <Text className="text-sm font-bold text-gray-900">Notifications</Text>
              {unreadCount > 0 && (
                <View className="px-2 py-0.5 rounded-full bg-orange-50 border border-orange-200">
                  <Text className="text-[10px] font-bold text-[#EA5410]">{unreadCount} unread</Text>
                </View>
              )}
            </View>

            <View className="flex-row items-center gap-1.5">
              <Pressable
                onPress={onToggleSound}
                accessibilityRole="button"
                accessibilityLabel={soundEnabled ? "Mute notification sound" : "Enable notification sound"}
                className="h-7 px-2 rounded-lg border border-gray-200 bg-gray-50 flex-row items-center gap-1 cursor-pointer"
              >
                <Ionicons
                  name={soundEnabled ? "volume-high-outline" : "volume-mute-outline"}
                  size={13}
                  color={soundEnabled ? "#374151" : "#9CA3AF"}
                />
                <Text className="text-[10px] font-semibold text-gray-600">
                  {soundEnabled ? "Sound On" : "Muted"}
                </Text>
              </Pressable>

              {unreadCount > 0 && (
                <Pressable
                  onPress={onMarkAllRead}
                  className="h-7 px-2 rounded-lg bg-orange-50 border border-orange-200 items-center justify-center cursor-pointer"
                >
                  <Text className="text-[10px] font-bold text-[#EA5410]">Mark all read</Text>
                </Pressable>
              )}

              <Pressable
                onPress={onClose}
                accessibilityRole="button"
                accessibilityLabel="Close"
                className="w-7 h-7 rounded-lg bg-gray-100 items-center justify-center cursor-pointer"
              >
                <Ionicons name="close" size={15} color="#4B5563" />
              </Pressable>
            </View>
          </View>

          {/* Clean Filter Pills */}
          <View className="px-4 py-2.5 border-b border-gray-100 flex-row items-center gap-1.5 bg-gray-50/60">
            {(
              [
                { id: "all", label: "All" },
                { id: "orders", label: "Orders" },
                { id: "bookings", label: "Bookings" },
                { id: "billing", label: "Billing" },
              ] as const
            ).map((tab) => {
              const active = filter === tab.id;
              return (
                <Pressable
                  key={tab.id}
                  onPress={() => setFilter(tab.id)}
                  className={`px-2.5 py-1 rounded-lg border cursor-pointer ${
                    active
                      ? "bg-[#EA5410] border-[#EA5410]"
                      : "bg-white border-gray-200 hover:bg-gray-50"
                  }`}
                >
                  <Text
                    className={`text-[11px] font-semibold ${
                      active ? "text-white" : "text-gray-600"
                    }`}
                  >
                    {tab.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* Fixed-Height Scrollable Notification Feed */}
          <ScrollView className="max-h-[380px]" contentContainerStyle={{ padding: 12, gap: 8 }}>
            {filtered.length === 0 ? (
              <View className="py-10 items-center justify-center">
                <Ionicons name="notifications-off-outline" size={24} color="#9CA3AF" />
                <Text className="text-xs font-semibold text-gray-600 mt-2">
                  No notifications yet
                </Text>
                <Text className="text-[11px] text-gray-400 text-center mt-0.5">
                  Real-time order, booking, and billing alerts will appear here.
                </Text>
              </View>
            ) : (
              filtered.map((item) => {
                const isUnread = !readIds[item.id];
                const isWarning = item.priority === "warning";
                return (
                  <Pressable
                    key={item.id}
                    onPress={() => {
                      onMarkRead(item.id);
                      if (item.actionTab && onNavigateTab) {
                        onNavigateTab(item.actionTab);
                        onClose();
                      }
                    }}
                    className={`p-3 rounded-xl border cursor-pointer ${
                      isWarning
                        ? "bg-amber-50/70 border-amber-200"
                        : isUnread
                          ? "bg-orange-50/40 border-orange-200/80"
                          : "bg-white border-gray-200/80"
                    }`}
                  >
                    <View className="flex-row items-start justify-between gap-2">
                      <View className="flex-row items-center gap-1.5 flex-1">
                        {isUnread && (
                          <View className="w-1.5 h-1.5 rounded-full bg-[#EA5410] shrink-0" />
                        )}
                        <Text
                          className={`text-xs flex-1 ${
                            isUnread ? "font-bold text-gray-900" : "font-semibold text-gray-700"
                          }`}
                          numberOfLines={1}
                        >
                          {item.title}
                        </Text>
                      </View>
                      <Text className="text-[10px] text-gray-400 shrink-0">
                        {formatShortTime(item.timestamp)}
                      </Text>
                    </View>

                    <Text className="text-[11px] text-gray-600 leading-4 mt-1">{item.body}</Text>

                    {item.actionLabel && item.actionTab && onNavigateTab ? (
                      <View className="mt-2 self-start">
                        <Text className="text-[11px] font-bold text-[#EA5410]">
                          {item.actionLabel}
                        </Text>
                      </View>
                    ) : null}
                  </Pressable>
                );
              })
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
