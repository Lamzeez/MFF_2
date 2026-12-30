import React from "react";
import { Modal, Pressable, ScrollView, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { OrderAgainRecommendations } from "../../lib/order-again";
import type { LiveOrder } from "../../services/orders";

interface OrderAgainModalProps {
  visible: boolean;
  onClose: () => void;
  recommendations: OrderAgainRecommendations;
  reorderingOrderId?: string | null;
  onOrderAgain: (order: LiveOrder) => void;
  onExploreStore: (storeId: string, dishId?: string) => void;
}

export function OrderAgainModal({
  visible,
  onClose,
  recommendations,
  reorderingOrderId,
  onOrderAgain,
  onExploreStore,
}: OrderAgainModalProps) {
  const { repeat, explore, exploreDishes } = recommendations;
  const hasExplore = exploreDishes.length > 0 || Boolean(explore);
  if (!repeat && !hasExplore) return null;

  return (
    <Modal
      visible={visible}
      transparent={true}
      animationType="slide"
      onRequestClose={onClose}
    >
      <View className="flex-1 justify-end bg-black/60">
        <View className="w-full max-w-xl self-center bg-white rounded-t-3xl max-h-[85%] p-5 pb-8 shadow-2xl">
          {/* Header */}
          <View className="flex-row justify-between items-center pb-3 border-b border-gray-100">
            <View className="flex-1 pr-3">
              <Text className="text-lg font-black text-gray-900">Order Again?</Text>
              <Text className="text-xs text-gray-500 mt-0.5">
                Open your basket to adjust items or review totals before checkout.
              </Text>
            </View>
            <Pressable
              onPress={onClose}
              accessibilityLabel="Close Order Again"
              className="w-8 h-8 rounded-full bg-gray-100 items-center justify-center active:bg-gray-200"
            >
              <Ionicons name="close" size={20} color="#4b5563" />
            </Pressable>
          </View>

          <ScrollView className="mt-4" showsVerticalScrollIndicator={false}>
            <View className="bg-white border border-orange-200 rounded-2xl p-4 shadow-2xs">
              {repeat ? (
                <View>
                  <View className="flex-row items-center justify-between gap-2 mb-1.5">
                    <View className="flex-row items-center gap-1.5">
                      <Ionicons name="refresh-circle" size={18} color="#EA5410" />
                      <Text className="text-xs font-extrabold text-gray-900">
                        Order the same?
                      </Text>
                    </View>
                    <View className="px-2 py-0.5 rounded-full bg-orange-50 border border-orange-200">
                      <Text className="text-[10px] font-bold text-[#EA5410]">
                        {repeat.reasonLabel}
                      </Text>
                    </View>
                  </View>

                  <Text className="text-sm font-black text-gray-900" numberOfLines={1}>
                    {repeat.order.storeName}
                  </Text>
                  <Text className="text-xs text-gray-600 mt-1" numberOfLines={2}>
                    {repeat.order.items
                      .map((i) => `${i.quantity}x ${i.name}`)
                      .join(", ")}
                  </Text>

                  <Pressable
                    disabled={reorderingOrderId === repeat.order.id}
                    onPress={() => onOrderAgain(repeat.order)}
                    className="mt-3 h-10 rounded-xl bg-[#EA5410] active:bg-[#D04508] flex-row items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Ionicons name="bag-add-outline" size={16} color="#FFFFFF" />
                    <Text className="text-xs font-bold text-white">
                      Load into Basket
                    </Text>
                  </Pressable>
                </View>
              ) : null}

              {repeat && hasExplore ? (
                <View className="my-3.5 border-t border-gray-100" />
              ) : null}

              {exploreDishes.length > 0 ? (
                <View>
                  <View className="flex-row items-center gap-1.5 mb-2">
                    <Ionicons name="sparkles-outline" size={16} color="#047857" />
                    <Text className="text-xs font-extrabold text-gray-900">
                      Try something new
                    </Text>
                  </View>

                  <View className="gap-2">
                    {exploreDishes.map((rec) => {
                      const targetDishId =
                        rec.dish.menuItemId ||
                        (rec.dish.id != null ? String(rec.dish.id) : undefined);
                      return (
                        <Pressable
                          key={rec.dish.menuItemId || `${rec.storeId}-${rec.dish.name}`}
                          onPress={() => onExploreStore(rec.storeId, targetDishId)}
                          className="bg-gray-50 border border-gray-200 rounded-xl p-2.5 flex-row items-center justify-between gap-2.5 active:bg-gray-100 cursor-pointer"
                        >
                          <View className="flex-1 min-w-0">
                            <Text className="text-xs font-bold text-gray-900" numberOfLines={1}>
                              {rec.dish.name} · ₱{rec.dish.price.toFixed(0)}
                            </Text>
                            <Text className="text-[11px] text-gray-500 mt-0.5" numberOfLines={1}>
                              {rec.storeName} · {rec.reasonLabel}
                            </Text>
                          </View>
                          <Pressable
                            onPress={() => onExploreStore(rec.storeId, targetDishId)}
                            className="px-2.5 py-1.5 rounded-lg bg-gray-900 active:bg-gray-800 flex-row items-center gap-1 cursor-pointer shrink-0"
                          >
                            <Ionicons name="storefront-outline" size={12} color="#FFFFFF" />
                            <Text className="text-[11px] font-bold text-white">Explore Store</Text>
                          </Pressable>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : explore ? (
                <View>
                  <View className="flex-row items-center justify-between gap-2 mb-1.5">
                    <View className="flex-row items-center gap-1.5">
                      <Ionicons name="sparkles-outline" size={16} color="#047857" />
                      <Text className="text-xs font-extrabold text-gray-900">
                        Try something new
                      </Text>
                    </View>
                    <View className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200">
                      <Text className="text-[10px] font-bold text-emerald-700">
                        {explore.reasonLabel}
                      </Text>
                    </View>
                  </View>

                  <Text className="text-sm font-black text-gray-900" numberOfLines={1}>
                    {explore.store.name}
                    {explore.topDishName ? ` · ${explore.topDishName}` : ""}
                  </Text>

                  <Pressable
                    onPress={() => onExploreStore(explore.store.id)}
                    className="mt-3 h-10 rounded-xl bg-gray-900 active:bg-gray-800 flex-row items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Ionicons name="storefront-outline" size={15} color="#FFFFFF" />
                    <Text className="text-xs font-bold text-white">Explore Store</Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          </ScrollView>

          <Pressable
            onPress={onClose}
            className="mt-4 h-10 rounded-xl border border-gray-200 items-center justify-center active:bg-gray-50"
          >
            <Text className="text-xs font-bold text-gray-600">Maybe Later</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}
