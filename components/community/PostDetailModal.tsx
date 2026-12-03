import React, { useMemo } from "react";
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { FeedComment, SocialPost } from "../../types/post";

interface PostDetailModalProps {
  visible: boolean;
  post: SocialPost | null;
  isLoggedIn: boolean;
  isOwnPost?: boolean;
  storeRatingLabel?: string | null;
  commentText: string;
  isSubmittingComment: boolean;
  onChangeCommentText: (text: string) => void;
  onSubmitComment: () => void;
  onToggleLike: (postId: string) => void;
  onShare: (post: SocialPost) => void;
  onReport: (post: SocialPost) => void;
  onPressAuthor: (authorId: string | undefined, authorName: string) => void;
  onPressRestaurant: (restaurantName: string) => void;
  onSignInPress: () => void;
  onClose: () => void;
}

function CircularAvatar({
  uri,
  initial,
  size = 36,
}: {
  uri?: string;
  initial: string;
  size?: number;
}) {
  const radius = size / 2;
  if (uri) {
    return (
      <Image
        source={{ uri }}
        style={{ width: size, height: size, borderRadius: radius }}
        className="border border-gray-200 bg-gray-100 shrink-0"
        resizeMode="cover"
      />
    );
  }
  return (
    <View
      style={{ width: size, height: size, borderRadius: radius }}
      className="bg-[#EA5410] items-center justify-center shrink-0"
    >
      <Text
        style={{ fontSize: Math.max(11, Math.round(size * 0.38)) }}
        className="text-white font-bold"
      >
        {initial}
      </Text>
    </View>
  );
}

/**
 * Focused Post Detail Modal showing the full untruncated description,
 * full photo, exact 5-star rating, clickable author & tagged store,
 * and chronologically sorted comments. Guests never see a comment input field.
 */
export function PostDetailModal({
  visible,
  post,
  isLoggedIn,
  isOwnPost = false,
  storeRatingLabel = null,
  commentText,
  isSubmittingComment,
  onChangeCommentText,
  onSubmitComment,
  onToggleLike,
  onShare,
  onReport,
  onPressAuthor,
  onPressRestaurant,
  onSignInPress,
  onClose,
}: PostDetailModalProps) {
  const { height } = useWindowDimensions();

  const sortedComments = useMemo<FeedComment[]>(() => {
    if (!post?.comments) return [];
    return [...post.comments].sort((a, b) => {
      const aMs = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const bMs = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return aMs - bMs;
    });
  }, [post?.comments]);

  if (!visible || !post) return null;

  const canSendComment = commentText.trim().length > 0 && !isSubmittingComment;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={styles.backdrop}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close post details"
        />

        <View
          style={[
            styles.card,
            Platform.OS === "web"
              ? { maxHeight: Math.round(height * 0.88) }
              : { height: Math.round(height * 0.84) },
          ]}
          className="bg-white rounded-2xl border border-gray-100 overflow-hidden"
        >
          {/* Top Modal Bar */}
          <View className="px-4 py-3.5 border-b border-gray-100 flex-row items-center justify-between gap-2">
            <Pressable
              onPress={() => onPressAuthor(post.authorId, post.author)}
              className="flex-row items-center gap-2.5 flex-1 min-w-0 cursor-pointer"
              accessibilityRole="button"
              accessibilityLabel={`View ${post.author}'s profile`}
            >
              <CircularAvatar uri={post.authorAvatarUrl} initial={post.authorInitial} size={38} />
              <View className="flex-1 min-w-0">
                <Text className="text-sm font-bold text-gray-900" numberOfLines={1}>
                  {post.author}
                </Text>
                <Text className="text-[11px] text-gray-500">{post.timestamp}</Text>
              </View>
            </Pressable>

            <View className="flex-row items-center gap-1.5 shrink-0">
              {!isOwnPost && (
                <Pressable
                  onPress={() => onReport(post)}
                  accessibilityRole="button"
                  accessibilityLabel="Report post"
                  className="w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 items-center justify-center cursor-pointer"
                >
                  <Ionicons name="flag-outline" size={15} color="#4B5563" />
                </Pressable>
              )}
              <Pressable
                onPress={onClose}
                accessibilityRole="button"
                accessibilityLabel="Close post view"
                className="w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 items-center justify-center cursor-pointer"
              >
                <Ionicons name="close" size={17} color="#374151" />
              </Pressable>
            </View>
          </View>

          {/* Scrollable Post Body + Comments */}
          <ScrollView
            className="flex-1"
            contentContainerStyle={{ padding: 16, paddingBottom: 20 }}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            {/* Tagged Restaurant, Dish & Live Store Overall Star Rating (1 Star Icon) */}
            {post.taggedRestaurant ? (
              <View className="flex-row flex-wrap items-center gap-1.5 mb-3">
                <Pressable
                  onPress={() => onPressRestaurant(post.taggedRestaurant!)}
                  className="bg-gray-100 hover:bg-gray-200/80 px-2.5 py-1.5 rounded-lg flex-row items-center gap-1.5 cursor-pointer"
                >
                  <Ionicons name="storefront-outline" size={13} color="#EA5410" />
                  <Text className="text-xs font-bold text-gray-900">
                    {post.taggedRestaurant}
                  </Text>
                </Pressable>

                {post.taggedDish ? (
                  <Pressable
                    onPress={() => onPressRestaurant(post.taggedRestaurant!)}
                    className="bg-orange-50/70 border border-orange-100 px-2.5 py-1.5 rounded-lg flex-row items-center gap-1 cursor-pointer"
                  >
                    <Ionicons name="restaurant-outline" size={12} color="#EA5410" />
                    <Text className="text-xs font-semibold text-gray-800">
                      {post.taggedDish}
                    </Text>
                  </Pressable>
                ) : null}

                <View className="flex-row items-center gap-1 bg-gray-50 border border-gray-200 px-2.5 py-1.5 rounded-lg">
                  <Ionicons
                    name={storeRatingLabel ? "star" : "star-outline"}
                    size={12}
                    color={storeRatingLabel ? "#EA5410" : "#9CA3AF"}
                  />
                  <Text
                    className={`text-xs font-bold ${
                      storeRatingLabel ? "text-gray-800" : "text-gray-500"
                    }`}
                  >
                    {storeRatingLabel || "No ratings"}
                  </Text>
                </View>
              </View>
            ) : null}

            {/* Full Untruncated Description */}
            <Text className="text-sm text-gray-800 leading-6 mb-3.5">{post.content}</Text>

            {/* Full Photo */}
            {post.imageUrl ? (
              <View className="w-full h-56 rounded-xl overflow-hidden bg-gray-100 mb-3.5 border border-gray-100">
                <Image
                  source={{ uri: post.imageUrl }}
                  style={{ width: "100%", height: "100%" }}
                  resizeMode="cover"
                />
              </View>
            ) : null}

            {/* Engagement Row */}
            <View className="flex-row items-center justify-between py-2.5 border-y border-gray-100 mb-4">
              <View className="flex-row items-center gap-5">
                <Pressable
                  onPress={() => onToggleLike(post.id)}
                  className="flex-row items-center gap-1.5 cursor-pointer"
                >
                  <Ionicons
                    name={post.hasLiked ? "heart" : "heart-outline"}
                    size={18}
                    color={post.hasLiked ? "#EA5410" : "#6B7280"}
                  />
                  <Text
                    className={`text-xs font-bold ${
                      post.hasLiked ? "text-[#EA5410]" : "text-gray-700"
                    }`}
                  >
                    {post.likes} {post.likes === 1 ? "Like" : "Likes"}
                  </Text>
                </Pressable>

                <View className="flex-row items-center gap-1.5">
                  <Ionicons name="chatbubble-outline" size={16} color="#6B7280" />
                  <Text className="text-xs font-bold text-gray-700">
                    {sortedComments.length}{" "}
                    {sortedComments.length === 1 ? "Comment" : "Comments"}
                  </Text>
                </View>
              </View>

              <Pressable
                onPress={() => onShare(post)}
                className="flex-row items-center gap-1 cursor-pointer"
              >
                <Ionicons name="share-social-outline" size={15} color="#6B7280" />
                <Text className="text-xs font-semibold text-gray-600">Share</Text>
              </Pressable>
            </View>

            {/* Comments Section (Sorted Chronologically by Date) */}
            <Text className="text-xs font-bold text-gray-900 mb-2.5">
              Comments ({sortedComments.length})
            </Text>

            {sortedComments.length === 0 ? (
              <View className="py-6 px-4 bg-gray-50 rounded-xl border border-gray-100 items-center">
                <Ionicons name="chatbubble-ellipses-outline" size={24} color="#9CA3AF" />
                <Text className="text-xs font-semibold text-gray-500 mt-1.5">
                  No comments yet
                </Text>
                <Text className="text-[11px] text-gray-400 mt-0.5 text-center">
                  {isLoggedIn
                    ? "Be the first to share your thoughts on this review."
                    : "Sign in to start the conversation."}
                </Text>
              </View>
            ) : (
              <View className="gap-2.5">
                {sortedComments.map((comment) => (
                  <View
                    key={comment.id}
                    className="bg-gray-50 border border-gray-100 p-3 rounded-xl flex-row items-start gap-2.5"
                  >
                    <Pressable
                      onPress={() => onPressAuthor(comment.authorId, comment.author)}
                      className="cursor-pointer mt-0.5"
                    >
                      <CircularAvatar
                        uri={comment.authorAvatarUrl}
                        initial={comment.author.charAt(0).toUpperCase() || "C"}
                        size={28}
                      />
                    </Pressable>
                    <View className="flex-1 min-w-0">
                      <View className="flex-row items-center justify-between gap-2 mb-0.5">
                        <Pressable
                          onPress={() => onPressAuthor(comment.authorId, comment.author)}
                          className="cursor-pointer flex-1 min-w-0"
                        >
                          <Text className="text-xs font-bold text-gray-900" numberOfLines={1}>
                            {comment.author}
                          </Text>
                        </Pressable>
                        <Text className="text-[10px] text-gray-400 shrink-0">
                          {comment.timestamp}
                        </Text>
                      </View>
                      <Text className="text-xs text-gray-700 leading-5">{comment.text}</Text>
                    </View>
                  </View>
                ))}
              </View>
            )}
          </ScrollView>

          {/* Footer: Registered User Comment Input OR Guest Sign-In Notice (NO Input for Guests) */}
          <View className="px-4 py-3 border-t border-gray-100 bg-white">
            {isLoggedIn ? (
              <View className="flex-row items-center gap-2">
                <TextInput
                  placeholder="Write a comment..."
                  value={commentText}
                  onChangeText={(text) => onChangeCommentText(text.slice(0, 500))}
                  editable={!isSubmittingComment}
                  className="flex-1 bg-gray-50 border border-gray-200 rounded-xl px-3.5 py-2.5 text-xs text-gray-900 font-medium"
                  placeholderTextColor="#9CA3AF"
                />
                <Pressable
                  onPress={onSubmitComment}
                  disabled={!canSendComment}
                  accessibilityRole="button"
                  accessibilityLabel="Send comment"
                  className={`px-3.5 py-2.5 rounded-xl items-center justify-center ${
                    canSendComment
                      ? "bg-[#EA5410] hover:bg-[#D04508] cursor-pointer"
                      : "bg-gray-200 cursor-not-allowed"
                  }`}
                >
                  {isSubmittingComment ? (
                    <ActivityIndicator size="small" color="white" />
                  ) : (
                    <Ionicons
                      name="send"
                      size={14}
                      color={canSendComment ? "white" : "#9CA3AF"}
                    />
                  )}
                </Pressable>
              </View>
            ) : (
              <View className="flex-row items-center justify-between gap-3 bg-gray-50 border border-gray-200/80 rounded-xl px-3.5 py-2.5">
                <Text className="text-xs text-gray-600 font-medium flex-1">
                  Sign in to leave a comment on this review.
                </Text>
                <Pressable
                  onPress={onSignInPress}
                  accessibilityRole="button"
                  className="bg-[#EA5410] px-3 py-1.5 rounded-lg cursor-pointer active:opacity-90"
                >
                  <Text className="text-xs font-bold text-white">Sign In</Text>
                </Pressable>
              </View>
            )}
          </View>
        </View>
      </KeyboardAvoidingView>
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
    maxWidth: 520,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 0.25,
    shadowRadius: 28,
    elevation: 18,
  },
});
