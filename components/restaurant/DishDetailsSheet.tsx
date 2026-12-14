import React, { useEffect, useRef, useState } from "react";
import {
  Animated,
  Modal,
  Pressable,
  ScrollView,
  ActivityIndicator,
  Image,
  Platform,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { FoodItem } from "../../types/restaurant";
import type { MenuItemReviewItem } from "../../services/reviews";
import { formatServingSizeLabel } from "../../lib/merchant-validation";

export interface DishDetailsSheetProps {
  dish: FoodItem | null;
  visible: boolean;
  onClose: () => void;
  /** Parent owns basket/guest/store-closed logic (and closing, if it wants). */
  onAddToBasket: () => void;
  /** When provided, a secondary "Visit Store" button is shown. */
  onVisitStore?: () => void;
  reviews?: MenuItemReviewItem[];
  loadingReviews?: boolean;
}

const FALLBACK_IMAGE =
  "https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=600&auto=format&fit=crop&q=80";

/**
 * Shared menu-item detail sheet used by Discover and the Store Profile page.
 * Opens with a smooth grey-fade backdrop + slide-up (custom Animated
 * transition instead of Modal slide, which dragged the backdrop with it),
 * and keeps the last dish rendered while the close animation plays.
 */
export function DishDetailsSheet({
  dish,
  visible,
  onClose,
  onAddToBasket,
  onVisitStore,
  reviews = [],
  loadingReviews = false,
}: DishDetailsSheetProps) {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // Floor for devices reporting 0 bottom inset despite a visible system nav bar.
  const bottomInset = insets.bottom > 0 ? insets.bottom : Platform.OS === "android" ? 24 : 12;
  const progress = useRef(new Animated.Value(0)).current;
  const [mounted, setMounted] = useState(false);
  const lastDishRef = useRef<FoodItem | null>(null);
  if (dish) lastDishRef.current = dish;
  const activeDish = dish ?? lastDishRef.current;

  useEffect(() => {
    if (visible) {
      setMounted(true);
      progress.setValue(0);
      Animated.timing(progress, {
        toValue: 1,
        duration: 280,
        useNativeDriver: true,
      }).start();
    } else {
      Animated.timing(progress, {
        toValue: 0,
        duration: 220,
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished) setMounted(false);
      });
    }
  }, [visible, progress]);

  if (!mounted) return null;

  const backdropOpacity = progress.interpolate({ inputRange: [0, 1], outputRange: [0, 1] });
  const sheetTranslateY = progress.interpolate({ inputRange: [0, 1], outputRange: [48, 0] });
  const sheetOpacity = progress.interpolate({ inputRange: [0, 0.6, 1], outputRange: [0.4, 0.9, 1] });

  const imageWidth = Math.min(width, 576) - 40;
  const imageHeight = Math.round(imageWidth * 0.66);
  const images =
    activeDish && activeDish.imageUrls && activeDish.imageUrls.length > 0
      ? activeDish.imageUrls
      : [activeDish?.imageUrl || FALLBACK_IMAGE];
  const hasReviews = (activeDish?.reviewCount ?? 0) > 0 && Boolean(activeDish?.rating);

  return (
    <Modal
      visible
      transparent
      animationType="none"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <View className="flex-1 justify-end">
        <Animated.View
          style={[StyleSheet.absoluteFill, { opacity: backdropOpacity, backgroundColor: "rgba(0,0,0,0.6)" }]}
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Close dish details"
          />
        </Animated.View>

        <Animated.View
          style={[
            styles.sheet,
            {
              maxHeight: "92%",
              opacity: sheetOpacity,
              transform: [{ translateY: sheetTranslateY }],
            },
          ]}
        >
          {activeDish ? (
            <>
              {/* Grab handle */}
              <View className="items-center pt-2.5">
                <View className="w-10 h-1.5 rounded-full bg-gray-300" />
              </View>

              {/* Header */}
              <View className="px-5 pt-3 pb-3 border-b border-gray-100 flex-row items-start justify-between gap-2">
                <View className="flex-1 min-w-0">
                  <Text className="text-base font-black text-gray-900" numberOfLines={2}>
                    {activeDish.name}
                  </Text>
                  <View className="flex-row items-center gap-1.5 mt-1 flex-wrap">
                    <Text className="text-sm font-black text-[#EA5410]">
                      ₱{(activeDish.price ?? 0).toFixed(2)}
                    </Text>
                    <Text className="text-[11px] font-semibold text-gray-400">·</Text>
                    <Text className="text-xs font-semibold text-gray-600">
                      {activeDish.category || "Meals"}
                    </Text>
                    {activeDish.store ? (
                      <>
                        <Text className="text-[11px] font-semibold text-gray-400">·</Text>
                        <Text className="text-xs font-semibold text-gray-600" numberOfLines={1}>
                          {activeDish.store}
                        </Text>
                      </>
                    ) : null}
                    {hasReviews ? (
                      <View className="flex-row items-center gap-1 bg-amber-50 border border-amber-100 px-2 py-0.5 rounded-full">
                        <Ionicons name="star" size={11} color="#D97706" />
                        <Text className="text-[11px] font-black text-gray-900">
                          {Number(activeDish.rating).toFixed(1)}
                        </Text>
                        <Text className="text-[10px] font-semibold text-gray-500">
                          ({activeDish.reviewCount})
                        </Text>
                      </View>
                    ) : (
                      <Text className="text-[11px] text-gray-400 font-medium">
                        No ratings yet
                      </Text>
                    )}
                  </View>
                </View>
                <Pressable
                  onPress={onClose}
                  accessibilityRole="button"
                  accessibilityLabel="Close dish gallery"
                  className="w-8 h-8 rounded-full bg-gray-100 items-center justify-center active:bg-gray-200 shrink-0"
                >
                  <Ionicons name="close" size={18} color="#4B5563" />
                </Pressable>
              </View>

              <ScrollView
                className="px-5 py-4"
                showsVerticalScrollIndicator={false}
                contentContainerStyle={{ paddingBottom: 16, gap: 14 }}
              >
                {/* Photo gallery — full sheet width */}
                <ScrollView
                  horizontal
                  pagingEnabled
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 10 }}
                >
                  {images.map((uri, idx, arr) => (
                    <View
                      key={`${uri}-${idx}`}
                      className="relative rounded-2xl overflow-hidden bg-gray-100"
                      style={{ width: imageWidth, height: imageHeight }}
                    >
                      <Image
                        source={{ uri }}
                        style={{ width: imageWidth, height: imageHeight }}
                        resizeMode="cover"
                      />
                      {arr.length > 1 ? (
                        <View className="absolute bottom-2 right-2 bg-black/65 px-2 py-0.5 rounded-full">
                          <Text className="text-[10px] font-bold text-white">
                            {idx + 1} / {arr.length}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                  ))}
                </ScrollView>

                {/* Serving size + allergy tiles */}
                <View className="flex-row gap-2.5">
                  <View className="flex-1 bg-gray-50 border border-gray-200/80 rounded-2xl p-3.5">
                    <View className="flex-row items-center gap-1">
                      <Ionicons name="restaurant-outline" size={12} color="#9CA3AF" />
                      <Text className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                        Serving Size
                      </Text>
                    </View>
                    <Text className="text-xs font-semibold text-gray-900 mt-1.5 leading-snug">
                      {formatServingSizeLabel(activeDish.servingSize)}
                    </Text>
                  </View>
                  <View className="flex-1 bg-amber-50/60 border border-amber-100 rounded-2xl p-3.5">
                    <View className="flex-row items-center gap-1">
                      <Ionicons name="alert-circle-outline" size={12} color="#D97706" />
                      <Text className="text-[10px] font-bold uppercase tracking-wider text-amber-700">
                        Allergy / Dietary
                      </Text>
                    </View>
                    <Text className="text-xs text-gray-700 leading-snug mt-1.5">
                      {activeDish.allergyCaution || "No specific allergy caution listed."}
                    </Text>
                  </View>
                </View>

                {/* Customer reviews */}
                <View className="bg-gray-50 border border-gray-200/80 rounded-2xl p-3.5">
                  <View className="flex-row items-center justify-between mb-2">
                    <Text className="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                      Customer Reviews
                    </Text>
                    {hasReviews ? (
                      <View className="flex-row items-center gap-1">
                        <Ionicons name="star" size={11} color="#D97706" />
                        <Text className="text-[11px] font-black text-gray-900">
                          {Number(activeDish.rating).toFixed(1)} ({activeDish.reviewCount})
                        </Text>
                      </View>
                    ) : null}
                  </View>

                  {loadingReviews ? (
                    <View className="flex-row items-center gap-2 py-1">
                      <ActivityIndicator size="small" color="#EA5410" />
                      <Text className="text-xs text-gray-400">Loading reviews...</Text>
                    </View>
                  ) : reviews.length > 0 ? (
                    <View className="gap-2">
                      {reviews.slice(0, 5).map((rev) => (
                        <View
                          key={rev.id}
                          className="bg-white rounded-xl border border-gray-100 p-2.5 flex-row gap-2.5"
                        >
                          <View className="w-8 h-8 rounded-full bg-orange-100 items-center justify-center shrink-0">
                            <Text className="text-[11px] font-black text-[#EA5410]">
                              {(rev.customerName || "?").trim().charAt(0).toUpperCase()}
                            </Text>
                          </View>
                          <View className="flex-1 min-w-0">
                            <View className="flex-row items-center justify-between gap-2">
                              <Text className="text-xs font-bold text-gray-900 flex-1" numberOfLines={1}>
                                {rev.customerName}
                              </Text>
                              <View className="flex-row items-center gap-0.5 shrink-0">
                                <Ionicons name="star" size={10} color="#D97706" />
                                <Text className="text-[10px] font-bold text-amber-900">
                                  {rev.rating}
                                </Text>
                              </View>
                            </View>
                            {rev.comment ? (
                              <Text className="text-[11px] text-gray-600 italic leading-snug mt-0.5">
                                "{rev.comment}"
                              </Text>
                            ) : (
                              <Text className="text-[10px] text-gray-400 mt-0.5">
                                Rated {rev.rating} stars.
                              </Text>
                            )}
                          </View>
                        </View>
                      ))}
                    </View>
                  ) : (
                    <Text className="text-xs text-gray-400">
                      No customer reviews for this dish yet.
                    </Text>
                  )}
                </View>
              </ScrollView>

              {/* Pinned footer — clear of the system nav bar */}
              <View
                className="px-5 pt-3 border-t border-gray-100 bg-white flex-row gap-2.5"
                style={{ paddingBottom: bottomInset + 12 }}
              >
                {onVisitStore ? (
                  <Pressable
                    onPress={onVisitStore}
                    accessibilityRole="button"
                    accessibilityLabel="Visit store"
                    className="h-12 px-4 rounded-xl border border-gray-200 bg-white items-center justify-center active:bg-gray-50"
                  >
                    <Text className="text-xs font-bold text-gray-700">Visit Store</Text>
                  </Pressable>
                ) : null}
                <Pressable
                  onPress={onAddToBasket}
                  accessibilityRole="button"
                  accessibilityLabel={`Add ${activeDish.name} to basket`}
                  className="flex-1 h-12 rounded-xl bg-[#EA5410] items-center justify-center active:opacity-90"
                >
                  <Text className="text-xs font-black text-white">
                    Add to Basket (₱{(activeDish.price ?? 0).toFixed(2)})
                  </Text>
                </Pressable>
              </View>
            </>
          ) : null}
        </Animated.View>
      </View>
    </Modal>
  );
}

// NativeWind className is not applied to Animated.View, so the sheet
// container's appearance must live in a StyleSheet (same pattern as
// BottomSheetModal). Children keep their className styles.
const styles = StyleSheet.create({
  sheet: {
    width: "100%",
    maxWidth: 576,
    alignSelf: "center",
    backgroundColor: "#ffffff",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    overflow: "hidden",
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.25,
    shadowRadius: 16,
    elevation: 24,
  },
});
