import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import {
  type PublicCustomerProfile,
  fetchPublicCustomerProfile,
} from "../../services/community";
import type { SocialPost } from "../../types/post";
import type { AuthPortalScope } from "../../types/auth";

interface CustomerPublicProfileModalProps {
  visible: boolean;
  authorId: string | null;
  authorName: string;
  isCurrentUser?: boolean;
  scope?: AuthPortalScope;
  storeRatingByName?: Record<string, string | null>;
  onViewOwnProfile?: () => void;
  onOpenStore?: (storeName: string, storeId?: string) => void;
  onSelectPost: (post: SocialPost) => void;
  onClose: () => void;
}

/**
 * Public customer profile viewer accessible to both Guests and Registered Users
 * when tapping any author name or circular profile photo in the Community feed.
 */
export function CustomerPublicProfileModal({
  visible,
  authorId,
  authorName,
  isCurrentUser = false,
  scope = "customer",
  storeRatingByName = {},
  onViewOwnProfile,
  onOpenStore,
  onSelectPost,
  onClose,
}: CustomerPublicProfileModalProps) {
  const { height } = useWindowDimensions();
  const [profile, setProfile] = useState<PublicCustomerProfile | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!visible || !authorId) {
      setProfile(null);
      return;
    }

    let active = true;
    setLoading(true);
    fetchPublicCustomerProfile(authorId, authorName, scope)
      .then((res) => {
        if (active) setProfile(res);
      })
      .catch(() => {
        if (active) {
          setProfile({
            authorId,
            name: authorName,
            initial: authorName.charAt(0).toUpperCase() || "C",
            avatarUrl: null,
            coverPhotoUrl: null,
            totalReviews: 0,
            totalLikes: 0,
            reviewedRestaurants: [],
            posts: [],
          });
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [visible, authorId, authorName, scope]);

  if (!visible) return null;

  const displayName = profile?.name || authorName || "Mati Customer";
  const initial = displayName.charAt(0).toUpperCase() || "C";

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <View style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close customer profile"
        />

        <View
          style={[styles.card, { maxHeight: Math.round(height * 0.84) }]}
          className="bg-white rounded-2xl border border-gray-100 overflow-hidden relative"
        >
          {/* Always-visible top-right Close Button */}
          <Pressable
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Close profile modal"
            style={{ zIndex: 20 }}
            className="w-8 h-8 rounded-full bg-black/55 items-center justify-center absolute right-3 top-3 cursor-pointer"
          >
            <Ionicons name="close" size={16} color="white" />
          </Pressable>

          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ paddingBottom: 20 }}
          >
            {/* Cover Header inside ScrollView so overlapping avatar is never clipped */}
            <View className="h-28 w-full bg-gray-900 relative overflow-hidden">
              {profile?.coverPhotoUrl ? (
                <Image
                  source={{ uri: profile.coverPhotoUrl }}
                  style={{ width: "100%", height: "100%" }}
                  resizeMode="cover"
                />
              ) : null}
              <View className="absolute inset-0 bg-black/20" />
            </View>

            <View className="px-4">
              {/* Circular Avatar Overlap (sits cleanly over cover bottom edge) */}
              <View className="flex-row items-end justify-between -mt-9 mb-3" style={{ zIndex: 10 }}>
                <View
                  style={{ width: 76, height: 76, borderRadius: 38 }}
                  className="bg-white p-1 border border-gray-200 shadow-sm overflow-hidden items-center justify-center"
                >
                  {profile?.avatarUrl ? (
                    <Image
                      source={{ uri: profile.avatarUrl }}
                      style={{ width: 66, height: 66, borderRadius: 33 }}
                      resizeMode="cover"
                    />
                  ) : (
                    <View
                      style={{ width: 66, height: 66, borderRadius: 33 }}
                      className="bg-[#EA5410] items-center justify-center"
                    >
                      <Text className="text-white text-xl font-black">{initial}</Text>
                    </View>
                  )}
                </View>

                {isCurrentUser && onViewOwnProfile ? (
                  <Pressable
                    onPress={onViewOwnProfile}
                    className="bg-gray-100 hover:bg-gray-200 px-3 py-1.5 rounded-xl cursor-pointer mb-0.5"
                  >
                    <Text className="text-xs font-bold text-gray-800">Open My Profile</Text>
                  </Pressable>
                ) : profile?.isStoreAccount && onOpenStore ? (
                  <Pressable
                    onPress={() => onOpenStore(displayName, profile.storeId)}
                    className="bg-[#EA5410] hover:bg-[#D04508] px-3 py-1.5 rounded-xl flex-row items-center gap-1.5 cursor-pointer mb-0.5"
                  >
                    <Ionicons name="storefront-outline" size={13} color="white" />
                    <Text className="text-xs font-bold text-white">View Store</Text>
                  </Pressable>
                ) : null}
              </View>

              <Text className="text-base font-black text-gray-900 tracking-tight">
                {displayName}
              </Text>
              {profile?.isStoreAccount ? (
                <View className="flex-row items-center gap-1.5 mt-0.5">
                  <Ionicons name="storefront" size={12} color="#EA5410" />
                  <Text className="text-xs font-semibold text-[#EA5410]">
                    Verified Store Partner
                  </Text>
                  <Text className="text-xs text-gray-400">· Mati FoodFinder</Text>
                </View>
              ) : (
                <Text className="text-xs text-gray-500 mt-0.5">
                  Mati FoodFinder Community Member
                </Text>
              )}

              {loading ? (
                <View className="py-10 items-center">
                  <ActivityIndicator size="small" color="#EA5410" />
                  <Text className="text-xs text-gray-500 mt-2">Loading profile...</Text>
                </View>
              ) : (
                <>
                  {/* Live Stats Row */}
                  <View className="flex-row gap-2.5 my-4">
                    <View className="flex-1 bg-gray-50 border border-gray-100 rounded-xl p-3 items-center">
                      <Text className="text-base font-black text-gray-900">
                        {profile?.totalReviews ?? 0}
                      </Text>
                      <Text className="text-[11px] text-gray-500 font-medium">Reviews</Text>
                    </View>
                    <View className="flex-1 bg-gray-50 border border-gray-100 rounded-xl p-3 items-center">
                      <Text className="text-base font-black text-gray-900">
                        {profile?.totalLikes ?? 0}
                      </Text>
                      <Text className="text-[11px] text-gray-500 font-medium">Likes</Text>
                    </View>
                    <View className="flex-1 bg-gray-50 border border-gray-100 rounded-xl p-3 items-center">
                      <Text className="text-base font-black text-gray-900">
                        {profile?.reviewedRestaurants.length ?? 0}
                      </Text>
                      <Text className="text-[11px] text-gray-500 font-medium">Stores</Text>
                    </View>
                  </View>

                  {/* Recent Reviews */}
                  <Text className="text-xs font-bold text-gray-900 mb-2">
                    Recent Food Reviews
                  </Text>

                  {!profile || profile.posts.length === 0 ? (
                    <View className="py-6 px-4 bg-gray-50 border border-gray-100 rounded-xl items-center">
                      <Text className="text-xs text-gray-500">No public reviews posted yet.</Text>
                    </View>
                  ) : (
                    <View className="gap-2.5">
                      {profile.posts.map((post) => {
                        const storeKey = (post.taggedRestaurant || "").trim().toLowerCase();
                        const liveRating = storeKey ? storeRatingByName[storeKey] ?? null : null;
                        return (
                          <Pressable
                            key={post.id}
                            onPress={() => onSelectPost(post)}
                            className="bg-gray-50 hover:bg-gray-100/80 border border-gray-200/80 rounded-xl p-3 cursor-pointer"
                          >
                            <View className="flex-row flex-wrap items-center justify-between gap-1.5 mb-1">
                              <Text className="text-xs font-bold text-gray-900 flex-1">
                                {post.taggedRestaurant || "Mati FoodFinder"}
                                {post.taggedDish ? ` · ${post.taggedDish}` : ""}
                              </Text>
                              {post.taggedRestaurant ? (
                                <View className="flex-row items-center gap-1 shrink-0">
                                  <Ionicons
                                    name={liveRating ? "star" : "star-outline"}
                                    size={11}
                                    color={liveRating ? "#EA5410" : "#9CA3AF"}
                                  />
                                  <Text
                                    className={`text-[11px] font-bold ${
                                      liveRating ? "text-gray-800" : "text-gray-500"
                                    }`}
                                  >
                                    {liveRating || "No ratings"}
                                  </Text>
                                </View>
                              ) : null}
                            </View>
                            <Text className="text-xs text-gray-600 leading-5" numberOfLines={2}>
                              {post.content}
                            </Text>
                            <Text className="text-[10px] text-gray-400 mt-1.5">
                              {post.timestamp} · {post.likes} {post.likes === 1 ? "like" : "likes"} ·{" "}
                              {post.comments.length}{" "}
                              {post.comments.length === 1 ? "comment" : "comments"}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  )}
                </>
              )}
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.55)",
    justifyContent: "center",
    alignItems: "center",
    padding: 16,
    zIndex: 9999,
  },
  card: {
    width: "100%",
    maxWidth: 420,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 0.25,
    shadowRadius: 28,
    elevation: 18,
  },
});
