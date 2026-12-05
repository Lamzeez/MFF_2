import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { FoodItem } from "../../types/restaurant";
import {
  computeRatingSummary,
  fetchMenuItemReviews,
  submitMenuItemRating,
  type MenuItemReviewItem,
  type RatingSummary,
} from "../../services/reviews";
import { usePrompt } from "../../context/PromptContext";

interface DishRatingModalProps {
  visible: boolean;
  dish: FoodItem | null;
  storeId: string;
  isLoggedIn: boolean;
  canRate?: boolean;
  currentUserId?: string;
  onClose: () => void;
  onRequireLogin: () => void;
  onRatingUpdated?: (menuItemId: string, summary: RatingSummary) => void;
}

const RATING_LABELS: Record<number, string> = {
  1: "Poor",
  2: "Fair",
  3: "Good",
  4: "Very Good",
  5: "Excellent",
};

export function DishRatingModal({
  visible,
  dish,
  storeId,
  isLoggedIn,
  canRate = false,
  currentUserId,
  onClose,
  onRequireLogin,
  onRatingUpdated,
}: DishRatingModalProps) {
  const { showError, showSuccess } = usePrompt();
  const [reviews, setReviews] = useState<MenuItemReviewItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedStars, setSelectedStars] = useState<number>(5);
  const [comment, setComment] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);

  const menuItemId = dish?.menuItemId || "";

  useEffect(() => {
    if (!visible || !menuItemId) return;
    let active = true;
    setLoading(true);

    fetchMenuItemReviews(menuItemId)
      .then((list) => {
        if (!active) return;
        setReviews(list);
        const mine = currentUserId
          ? list.find((r) => r.customerId === currentUserId)
          : undefined;
        if (mine) {
          setSelectedStars(mine.rating);
          setComment(mine.comment || "");
        } else {
          setSelectedStars(5);
          setComment("");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [visible, menuItemId, currentUserId]);

  const summary = useMemo(() => {
    if (reviews.length > 0) {
      return computeRatingSummary(reviews.map((r) => r.rating));
    }
    if (dish?.rating && (dish.reviewCount ?? 0) > 0) {
      return {
        averageRating: Number(dish.rating),
        totalReviews: dish.reviewCount ?? 0,
      };
    }
    return { averageRating: 0, totalReviews: 0 };
  }, [reviews, dish]);

  const existingMyReview = useMemo(
    () => (currentUserId ? reviews.find((r) => r.customerId === currentUserId) : undefined),
    [reviews, currentUserId]
  );

  const handleSubmit = async () => {
    if (!isLoggedIn) {
      onClose();
      onRequireLogin();
      return;
    }
    if (!menuItemId || !storeId) {
      showError("Unavailable", "This dish cannot be rated right now.");
      return;
    }

    try {
      setSubmitting(true);
      await submitMenuItemRating({
        menuItemId,
        storeId,
        rating: selectedStars,
        comment,
      });

      const refreshed = await fetchMenuItemReviews(menuItemId);
      setReviews(refreshed);
      const nextSummary = computeRatingSummary(refreshed.map((r) => r.rating));
      onRatingUpdated?.(menuItemId, nextSummary);
      showSuccess(
        existingMyReview ? "Rating Updated" : "Dish Rated",
        `Your ${selectedStars}-star rating for ${dish?.name || "this dish"} has been saved.`
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Could not submit dish rating.";
      showError("Rating Failed", msg);
    } finally {
      setSubmitting(false);
    }
  };

  if (!dish) return null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View className="flex-1 justify-end bg-black/60">
        <View className="w-full max-w-xl self-center bg-white rounded-t-3xl max-h-[88%] overflow-hidden shadow-2xl">
          {/* Header */}
          <View className="px-5 pt-5 pb-3.5 border-b border-gray-100 flex-row items-center justify-between gap-3">
            <View className="flex-row items-center gap-3 flex-1 min-w-0">
              <Image
                source={{
                  uri:
                    dish.imageUrl ||
                    "https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=400&auto=format&fit=crop&q=80",
                }}
                style={{ width: 46, height: 46, borderRadius: 12 }}
                className="bg-gray-100 shrink-0"
                resizeMode="cover"
              />
              <View className="flex-1 min-w-0">
                <Text className="text-base font-black text-gray-900" numberOfLines={1}>
                  {dish.name}
                </Text>
                <View className="flex-row items-center gap-1.5 mt-0.5">
                  <Ionicons name="star" size={12} color="#F59E0B" />
                  <Text className="text-xs font-bold text-gray-700">
                    {summary.totalReviews > 0
                      ? `${summary.averageRating.toFixed(1)} (${summary.totalReviews} ${
                          summary.totalReviews === 1 ? "rating" : "ratings"
                        })`
                      : "No ratings yet"}
                  </Text>
                </View>
              </View>
            </View>

            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close dish ratings"
              className="w-8 h-8 rounded-full bg-gray-100 items-center justify-center active:bg-gray-200 shrink-0"
            >
              <Ionicons name="close" size={18} color="#4B5563" />
            </Pressable>
          </View>

          <ScrollView
            className="px-5 py-4"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ paddingBottom: 28 }}
          >
            {/* Rate This Dish Form (Verified Buyers Only) */}
            {!isLoggedIn ? (
              <View className="bg-gray-50 border border-gray-200 rounded-2xl p-4 mb-5">
                <View className="flex-row items-center gap-2 mb-1">
                  <Ionicons name="lock-closed-outline" size={15} color="#EA5410" />
                  <Text className="text-xs font-black text-gray-900">
                    Verified Buyers Only
                  </Text>
                </View>
                <Text className="text-[11px] text-gray-600 leading-relaxed mb-3">
                  Sign in and order this dish to leave a rating. Everyone can view diner feedback below.
                </Text>
                <Pressable
                  onPress={() => {
                    onClose();
                    onRequireLogin();
                  }}
                  accessibilityRole="button"
                  className="h-9 rounded-xl bg-[#EA5410] flex-row items-center justify-center gap-1.5 active:opacity-90"
                >
                  <Ionicons name="log-in-outline" size={14} color="white" />
                  <Text className="text-xs font-bold text-white">Sign In to Rate</Text>
                </Pressable>
              </View>
            ) : !canRate ? (
              <View className="bg-amber-50/70 border border-amber-200 rounded-2xl p-4 mb-5">
                <View className="flex-row items-center gap-2 mb-1">
                  <Ionicons name="bag-check-outline" size={15} color="#B45309" />
                  <Text className="text-xs font-black text-amber-950">
                    Verified Buyers Only
                  </Text>
                </View>
                <Text className="text-[11px] text-amber-900/90 leading-relaxed">
                  Only diners who have ordered and received {dish.name} can submit a rating. Order this dish first to share your feedback!
                </Text>
              </View>
            ) : (
              <View className="bg-orange-50/70 border border-orange-100 rounded-2xl p-4 mb-5">
                <View className="flex-row items-center justify-between mb-1">
                  <Text className="text-xs font-black text-gray-900 uppercase tracking-wider">
                    {existingMyReview ? "Update Your Rating" : "Rate This Dish"}
                  </Text>
                  <Text className="text-xs font-bold text-[#EA5410]">
                    {RATING_LABELS[selectedStars] || ""}
                  </Text>
                </View>
                <Text className="text-[11px] text-gray-500 mb-3">
                  Help other diners in Mati City know if this dish is worth ordering.
                </Text>

                <View className="flex-row items-center justify-center gap-2.5 py-1.5 mb-3">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <Pressable
                      key={star}
                      onPress={() => setSelectedStars(star)}
                      accessibilityRole="button"
                      accessibilityLabel={`Rate ${star} stars`}
                      className="p-1 active:scale-110"
                    >
                      <Ionicons
                        name={star <= selectedStars ? "star" : "star-outline"}
                        size={32}
                        color={star <= selectedStars ? "#F59E0B" : "#D1D5DB"}
                      />
                    </Pressable>
                  ))}
                </View>

                <TextInput
                  value={comment}
                  onChangeText={(text) => setComment(text.slice(0, 300))}
                  maxLength={300}
                  multiline
                  numberOfLines={2}
                  placeholder="Optional: How was the taste, portion size, or freshness?"
                  placeholderTextColor="#9CA3AF"
                  className="bg-white border border-orange-200 rounded-xl px-3 py-2.5 text-xs text-gray-900 min-h-[64px] mb-3"
                  textAlignVertical="top"
                />

                <Pressable
                  onPress={handleSubmit}
                  disabled={submitting}
                  accessibilityRole="button"
                  className={`h-10 rounded-xl flex-row items-center justify-center gap-2 ${
                    submitting ? "bg-gray-300" : "bg-[#EA5410] active:opacity-90"
                  }`}
                >
                  {submitting ? (
                    <ActivityIndicator size="small" color="white" />
                  ) : (
                    <Ionicons name="star" size={14} color="white" />
                  )}
                  <Text className="text-xs font-black text-white">
                    {submitting
                      ? "Saving Rating..."
                      : existingMyReview
                        ? "Update Dish Rating"
                        : "Submit Dish Rating"}
                  </Text>
                </Pressable>
              </View>
            )}

            {/* Diner Reviews List */}
            <View>
              <Text className="text-xs font-black text-gray-900 uppercase tracking-wider mb-2.5">
                Diner Feedback ({reviews.length})
              </Text>

              {loading ? (
                <View className="py-8 items-center justify-center">
                  <ActivityIndicator size="small" color="#EA5410" />
                  <Text className="text-[11px] text-gray-400 mt-2">Loading dish ratings...</Text>
                </View>
              ) : reviews.length === 0 ? (
                <View className="bg-gray-50 border border-gray-100 rounded-2xl p-5 items-center">
                  <Ionicons name="chatbubble-ellipses-outline" size={22} color="#9CA3AF" />
                  <Text className="text-xs font-semibold text-gray-500 mt-1.5 text-center">
                    No ratings for {dish.name} yet. Be the first to rate it!
                  </Text>
                </View>
              ) : (
                <View className="gap-2.5">
                  {reviews.map((rev) => (
                    <View
                      key={rev.id}
                      className="bg-gray-50 border border-gray-100 rounded-xl p-3"
                    >
                      <View className="flex-row items-center justify-between mb-1">
                        <Text className="text-xs font-bold text-gray-900">
                          {rev.customerId === currentUserId ? `${rev.customerName} (You)` : rev.customerName}
                        </Text>
                        <View className="flex-row items-center gap-0.5">
                          {[1, 2, 3, 4, 5].map((s) => (
                            <Ionicons
                              key={s}
                              name={s <= rev.rating ? "star" : "star-outline"}
                              size={11}
                              color={s <= rev.rating ? "#F59E0B" : "#D1D5DB"}
                            />
                          ))}
                        </View>
                      </View>
                      {rev.comment ? (
                        <Text className="text-xs text-gray-600 leading-relaxed">
                          {rev.comment}
                        </Text>
                      ) : (
                        <Text className="text-[11px] text-gray-400 italic">
                          Rated {rev.rating}/5 stars
                        </Text>
                      )}
                    </View>
                  ))}
                </View>
              )}
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
