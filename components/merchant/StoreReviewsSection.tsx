import React, { useMemo, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { canStoreViewCustomerReviews } from "../../lib/subscription-tiers";
import type {
  StoreDetailedRatingSummary,
  StoreReviewItem,
} from "../../services/reviews";
import type { StoreSubscriptionTier } from "../../types/restaurant";
import { MerchantFilterDropdown } from "./MerchantFilterDropdown";

interface StoreReviewsSectionProps {
  subscriptionTier: StoreSubscriptionTier;
  reviews: StoreReviewItem[];
  detailedRating: StoreDetailedRatingSummary;
  onUpgradePress: () => void;
}

export function StoreReviewsSection({
  subscriptionTier,
  reviews,
  detailedRating,
  onUpgradePress,
}: StoreReviewsSectionProps) {
  const [reviewFilterTab, setReviewFilterTab] = useState<"all" | "5" | "4" | "critical">("all");
  const [reviewSearchQuery, setReviewSearchQuery] = useState("");

  const canViewReviews = canStoreViewCustomerReviews(subscriptionTier);

  const filteredReviews = useMemo(() => {
    return reviews.filter((rev) => {
      if (reviewFilterTab === "5" && rev.foodRating !== 5) return false;
      if (reviewFilterTab === "4" && rev.foodRating !== 4) return false;
      if (reviewFilterTab === "critical" && rev.foodRating > 3) return false;

      if (reviewSearchQuery.trim()) {
        const q = reviewSearchQuery.trim().toLowerCase();
        const matchText = (rev.reviewText || "").toLowerCase().includes(q);
        const matchCustomer = rev.customerName.toLowerCase().includes(q);
        return matchText || matchCustomer;
      }
      return true;
    });
  }, [reviews, reviewFilterTab, reviewSearchQuery]);

  return (
    <View
      nativeID="customer-reviews-section"
      className="bg-white rounded-2xl border border-gray-200 overflow-hidden mb-6"
    >
      <View className="px-5 py-3.5 border-b border-gray-100 flex-row flex-wrap justify-between items-center gap-2">
        <Text className="text-sm font-bold text-gray-900">
          Customer Reviews & Reputation
        </Text>

        <View className="flex-row items-center gap-2 bg-gray-50 border border-gray-200 px-3 py-1 rounded-lg">
          <Ionicons name="star" size={13} color="#EA5410" />
          <Text className="text-xs font-bold text-gray-900 tabular-nums">
            {detailedRating.totalReviews > 0 ? detailedRating.averageRating.toFixed(1) : "0.0"}
          </Text>
          <Text className="text-[11px] text-gray-500">
            ({detailedRating.totalReviews}{" "}
            {detailedRating.totalReviews === 1 ? "review" : "reviews"})
          </Text>
        </View>
      </View>

      {!canViewReviews ? (
        <View className="p-6 items-center justify-center">
          <View className="max-w-md w-full bg-gray-50 border border-gray-200 rounded-2xl p-5 items-center">
            <View className="w-10 h-10 rounded-xl bg-white border border-gray-200 items-center justify-center mb-3">
              <Ionicons name="lock-closed-outline" size={20} color="#EA5410" />
            </View>
            <Text className="text-sm font-bold text-gray-900 text-center">
              Customer Reviews Locked on Basic Plan
            </Text>
            <Text className="text-xs text-gray-500 text-center leading-5 mt-1 mb-4">
              Upgrade to Standard or Commercial to view verified ratings and customer comments.
            </Text>
            <Pressable
              onPress={onUpgradePress}
              className="bg-[#EA5410] hover:bg-[#D04508] px-4 py-2 rounded-lg flex-row items-center gap-1.5 cursor-pointer"
            >
              <Text className="text-xs font-bold text-white">
                Upgrade to Standard Plan (₱299/mo)
              </Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <View className="p-5">
          {/* Overall Score + Star Distribution */}
          <View className="flex-col lg:flex-row gap-4 mb-5 pb-5 border-b border-gray-100">
            <View className="lg:w-60 bg-gray-50 border border-gray-200 rounded-xl p-4 items-center justify-center">
              <Text className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider mb-1">
                Overall Rating
              </Text>
              <Text className="text-3xl font-extrabold text-gray-900 tabular-nums my-1">
                {detailedRating.totalReviews > 0
                  ? detailedRating.averageRating.toFixed(1)
                  : "No ratings"}
              </Text>
              <Text className="text-[11px] text-gray-500 mt-1">
                {detailedRating.totalReviews > 0
                  ? `${detailedRating.positivePercentage}% positive · ${detailedRating.totalReviews} ${detailedRating.totalReviews === 1 ? "review" : "reviews"}`
                  : "No customer reviews yet"}
              </Text>
            </View>

            <View className="flex-1 bg-gray-50 border border-gray-200 rounded-xl p-4 justify-center">
              <Text className="text-xs font-bold text-gray-800 mb-2.5">
                Rating Breakdown
              </Text>
              <View className="gap-2">
                {[5, 4, 3, 2, 1].map((star) => {
                  const count = detailedRating.starCounts[star as 1 | 2 | 3 | 4 | 5] || 0;
                  const pct = detailedRating.starPercentages[star as 1 | 2 | 3 | 4 | 5] || 0;
                  return (
                    <View key={star} className="flex-row items-center gap-2">
                      <View className="w-8 flex-row items-center justify-end gap-0.5">
                        <Text className="text-[11px] font-bold text-gray-700">{star}</Text>
                        <Ionicons name="star" size={10} color="#EA5410" />
                      </View>
                      <View className="flex-1 h-2 bg-gray-200 rounded-full overflow-hidden">
                        <View
                          className="h-full rounded-full bg-[#EA5410]"
                          style={{ width: `${pct}%` }}
                        />
                      </View>
                      <View className="w-16 flex-row items-center justify-between">
                        <Text className="text-[11px] font-medium text-gray-500 tabular-nums">
                          {pct}%
                        </Text>
                        <Text className="text-[11px] font-bold text-gray-700 tabular-nums">
                          ({count})
                        </Text>
                      </View>
                    </View>
                  );
                })}
              </View>
            </View>
          </View>

          {/* Search Left + Compact Rating Dropdown Right */}
          <View className="flex-row items-center justify-between gap-2 mb-4">
            <View className="flex-row items-center bg-gray-50 border border-gray-200 rounded-lg px-2.5 h-8 flex-1 min-w-0">
              <Ionicons name="search-outline" size={13} color="#9CA3AF" />
              <TextInput
                value={reviewSearchQuery}
                onChangeText={setReviewSearchQuery}
                placeholder="Search reviews..."
                placeholderTextColor="#9CA3AF"
                style={{ paddingVertical: 0, textAlignVertical: "center" }}
                className="ml-1.5 text-xs text-gray-900 flex-1 outline-none"
              />
              {reviewSearchQuery ? (
                <Pressable onPress={() => setReviewSearchQuery("")}>
                  <Ionicons name="close-circle" size={13} color="#9CA3AF" />
                </Pressable>
              ) : null}
            </View>

            <View className="shrink-0">
              <MerchantFilterDropdown
                label="Rating"
                value={reviewFilterTab}
                options={[
                  { value: "all", label: `All (${reviews.length})` },
                  { value: "5", label: `5 Stars (${detailedRating.starCounts[5] || 0})` },
                  { value: "4", label: `4 Stars (${detailedRating.starCounts[4] || 0})` },
                  {
                    value: "critical",
                    label: `3 & Below (${
                      (detailedRating.starCounts[3] || 0) +
                      (detailedRating.starCounts[2] || 0) +
                      (detailedRating.starCounts[1] || 0)
                    })`,
                  },
                ]}
                onChange={setReviewFilterTab}
                minWidth={128}
              />
            </View>
          </View>

          {/* Adaptive-to-Fixed Height Reviews List */}
          <View style={filteredReviews.length === 0 ? { height: 140 } : { maxHeight: 340 }}>
            {filteredReviews.length === 0 ? (
              <View className="flex-1 items-center justify-center bg-gray-50 rounded-xl border border-gray-200 px-4">
                <Ionicons name="chatbubbles-outline" size={22} color="#9CA3AF" />
                <Text className="text-xs font-semibold text-gray-600 mt-2">
                  {reviews.length === 0 ? "No customer reviews yet" : "No matching reviews"}
                </Text>
              </View>
            ) : (
              <ScrollView
                contentContainerStyle={{ gap: 10, paddingRight: 2 }}
                showsVerticalScrollIndicator
                nestedScrollEnabled
              >
                {filteredReviews.map((rev) => {
                  const initial = (rev.customerName || "M")[0].toUpperCase();
                  const formattedDate = new Date(rev.createdAt).toLocaleDateString("en-US", {
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                  });

                  return (
                    <View
                      key={rev.id}
                      className="p-3.5 bg-white border border-orange-200/80 rounded-xl"
                    >
                      <View className="flex-row items-start justify-between gap-2 mb-2">
                        <View className="flex-row items-center gap-2.5">
                          <View className="w-8 h-8 rounded-full bg-orange-50 border border-orange-200 items-center justify-center">
                            <Text className="text-xs font-bold text-[#EA5410]">{initial}</Text>
                          </View>
                          <View>
                            <Text className="text-xs font-bold text-gray-900">
                              {rev.customerName}
                            </Text>
                            <Text className="text-[10px] text-gray-400 mt-0.5">
                              {formattedDate}
                            </Text>
                          </View>
                        </View>

                        <View className="flex-row items-center gap-1 bg-gray-50 px-2 py-1 rounded-md border border-gray-200">
                          <Text className="text-xs font-bold text-gray-800">
                            {rev.foodRating}.0
                          </Text>
                          <Ionicons name="star" size={11} color="#EA5410" />
                        </View>
                      </View>

                      {rev.reviewText ? (
                        <Text className="text-xs text-gray-700 leading-5 bg-gray-50 p-2.5 rounded-lg border border-gray-100">
                          "{rev.reviewText}"
                        </Text>
                      ) : (
                        <Text className="text-[11px] text-gray-400">
                          Rated {rev.foodRating} stars
                        </Text>
                      )}
                    </View>
                  );
                })}
              </ScrollView>
            )}
          </View>
        </View>
      )}
    </View>
  );
}
