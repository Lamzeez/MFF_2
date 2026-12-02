import React, { useCallback, useEffect, useMemo, useState } from "react";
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
import {
  addCommunityComment,
  createCommunityPost,
  fetchCommunityPosts,
  subscribeToCommunityFeed,
  togglePostLike,
} from "../../services/community";
import type { SocialPost } from "../../types/post";
import { usePrompt } from "../../context/PromptContext";

interface MerchantCommunityModalProps {
  visible: boolean;
  storeName: string;
  onClose: () => void;
}

export function MerchantCommunityModal({
  visible,
  storeName,
  onClose,
}: MerchantCommunityModalProps) {
  const { showError, showSuccess } = usePrompt();

  const [posts, setPosts] = useState<SocialPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterMode, setFilterMode] = useState<"all" | "store">("all");
  const [postContent, setPostContent] = useState("");
  const [featuredDish, setFeaturedDish] = useState("");
  const [publishing, setPublishing] = useState(false);

  const [expandedPostId, setExpandedPostId] = useState<string | null>(null);
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [submittingCommentId, setSubmittingCommentId] = useState<string | null>(null);
  const [likingPostId, setLikingPostId] = useState<string | null>(null);

  const loadPosts = useCallback(async () => {
    try {
      const live = await fetchCommunityPosts(1, 30, "recent", "merchant");
      setPosts(live);
    } catch {
      // Non-fatal
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!visible) return;
    setLoading(true);
    void loadPosts();
    const unsub = subscribeToCommunityFeed(() => {
      void loadPosts();
    }, "merchant");
    return () => unsub();
  }, [visible, loadPosts]);

  const filteredPosts = useMemo(() => {
    if (filterMode === "all") return posts;
    const normalizedStore = storeName.trim().toLowerCase();
    return posts.filter(
      (post) =>
        post.taggedRestaurant?.toLowerCase() === normalizedStore ||
        post.author?.toLowerCase() === normalizedStore
    );
  }, [posts, filterMode, storeName]);

  const handlePublish = async () => {
    if (!postContent.trim()) {
      showError("Post Required", "Write an update about your store before publishing.");
      return;
    }

    setPublishing(true);
    try {
      await createCommunityPost(
        {
          content: postContent.trim(),
          taggedRestaurant: storeName,
          taggedDish: featuredDish.trim() || undefined,
          authorNameOverride: storeName,
        },
        "merchant"
      );
      setPostContent("");
      setFeaturedDish("");
      await loadPosts();
      showSuccess("Post Published", "Your store update is now live in the Foodie Community.");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Could not publish post.";
      showError("Publish Failed", msg);
    } finally {
      setPublishing(false);
    }
  };

  const handleToggleLike = async (post: SocialPost) => {
    setLikingPostId(post.id);
    try {
      const liked = await togglePostLike(post.id, "merchant");
      setPosts((prev) =>
        prev.map((p) =>
          p.id === post.id
            ? {
                ...p,
                hasLiked: liked,
                likes: Math.max(0, p.likes + (liked ? 1 : -1)),
              }
            : p
        )
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Could not update reaction.";
      showError("Reaction Failed", msg);
    } finally {
      setLikingPostId(null);
    }
  };

  const handleAddComment = async (postId: string) => {
    const draft = (commentDrafts[postId] || "").trim();
    if (!draft) return;

    setSubmittingCommentId(postId);
    try {
      const created = await addCommunityComment(postId, draft, "merchant", storeName);
      setPosts((prev) =>
        prev.map((p) =>
          p.id === postId ? { ...p, comments: [...p.comments, created] } : p
        )
      );
      setCommentDrafts((prev) => ({ ...prev, [postId]: "" }));
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Could not post comment.";
      showError("Comment Failed", msg);
    } finally {
      setSubmittingCommentId(null);
    }
  };

  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <View className="flex-1 bg-black/50 items-center justify-center p-4">
        <Pressable
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close Foodie Community"
          className="absolute inset-0"
        />

        <View className="w-full max-w-2xl bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-xl max-h-[88vh]">
          {/* Header */}
          <View className="px-5 py-4 border-b border-gray-100 flex-row items-center justify-between">
            <View>
              <Text className="text-[10px] font-bold text-[#EA5410] uppercase tracking-wider">
                Commercial Plan
              </Text>
              <Text className="text-base font-bold text-gray-900">Foodie Community Access</Text>
            </View>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close"
              className="w-8 h-8 rounded-lg bg-gray-100 items-center justify-center cursor-pointer"
            >
              <Ionicons name="close" size={16} color="#374151" />
            </Pressable>
          </View>

          {/* Composer */}
          <View className="px-5 py-4 border-b border-gray-100 bg-gray-50/70">
            <Text className="text-xs font-semibold text-gray-700 mb-2">
              Post as {storeName}
            </Text>
            <TextInput
              value={postContent}
              onChangeText={setPostContent}
              placeholder="Share daily specials, new menu items, or store announcements..."
              placeholderTextColor="#9CA3AF"
              multiline
              numberOfLines={2}
              className="bg-white border border-gray-200 rounded-xl px-3 py-2 text-xs text-gray-900 mb-2"
            />
            <View className="flex-row items-center gap-2">
              <TextInput
                value={featuredDish}
                onChangeText={setFeaturedDish}
                placeholder="Featured dish (optional)"
                placeholderTextColor="#9CA3AF"
                className="flex-1 bg-white border border-gray-200 rounded-lg px-3 py-2 text-xs text-gray-900"
              />
              <Pressable
                onPress={() => void handlePublish()}
                disabled={publishing || !postContent.trim()}
                className={`h-9 px-4 rounded-lg items-center justify-center flex-row gap-1.5 cursor-pointer ${
                  publishing || !postContent.trim()
                    ? "bg-gray-300"
                    : "bg-[#EA5410] hover:bg-[#D04508]"
                }`}
              >
                {publishing && <ActivityIndicator size="small" color="white" />}
                <Text className="text-xs font-bold text-white">
                  {publishing ? "Posting..." : "Publish"}
                </Text>
              </Pressable>
            </View>
          </View>

          {/* Filter Bar */}
          <View className="px-5 py-2.5 border-b border-gray-100 flex-row items-center justify-between">
            <View className="flex-row items-center gap-1.5">
              {(
                [
                  { id: "all", label: "All Community" },
                  { id: "store", label: "My Store" },
                ] as const
              ).map((tab) => {
                const active = filterMode === tab.id;
                return (
                  <Pressable
                    key={tab.id}
                    onPress={() => setFilterMode(tab.id)}
                    className={`px-3 py-1 rounded-lg border cursor-pointer ${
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
            <Text className="text-[11px] text-gray-400">{filteredPosts.length} posts</Text>
          </View>

          {/* Fixed-Height Scrollable Feed */}
          <ScrollView className="max-h-[420px]" contentContainerStyle={{ padding: 16, gap: 12 }}>
            {loading ? (
              <View className="py-10 items-center justify-center">
                <ActivityIndicator size="small" color="#EA5410" />
                <Text className="text-xs text-gray-400 mt-2">Loading community feed...</Text>
              </View>
            ) : filteredPosts.length === 0 ? (
              <View className="py-10 items-center justify-center bg-gray-50 rounded-xl border border-gray-200">
                <Ionicons name="chatbubbles-outline" size={24} color="#9CA3AF" />
                <Text className="text-xs font-semibold text-gray-600 mt-2">No posts yet</Text>
                <Text className="text-[11px] text-gray-400 mt-0.5">
                  Publish your first store announcement above.
                </Text>
              </View>
            ) : (
              filteredPosts.map((post) => {
                const isExpanded = expandedPostId === post.id;
                return (
                  <View
                    key={post.id}
                    className="bg-white border border-gray-200 rounded-xl p-3.5"
                  >
                    <View className="flex-row items-center justify-between gap-2 mb-1.5">
                      <View className="flex-row items-center gap-2 flex-1 min-w-0">
                        <View className="w-7 h-7 rounded-full bg-orange-50 border border-orange-200 items-center justify-center shrink-0">
                          <Text className="text-xs font-bold text-[#EA5410]">
                            {post.authorInitial}
                          </Text>
                        </View>
                        <View className="flex-1 min-w-0">
                          <Text className="text-xs font-bold text-gray-900" numberOfLines={1}>
                            {post.author}
                          </Text>
                          <Text className="text-[10px] text-gray-400" numberOfLines={1}>
                            {post.taggedRestaurant ? `${post.taggedRestaurant} · ` : ""}
                            {post.timestamp}
                          </Text>
                        </View>
                      </View>
                      {typeof post.rating === "number" && (
                        <View className="px-2 py-0.5 rounded-md bg-gray-50 border border-gray-200 flex-row items-center gap-1">
                          <Ionicons name="star" size={10} color="#EA5410" />
                          <Text className="text-[10px] font-bold text-gray-700">
                            {post.rating.toFixed(1)}
                          </Text>
                        </View>
                      )}
                    </View>

                    <Text className="text-xs text-gray-800 leading-5 mb-2">{post.content}</Text>

                    {post.imageUrl ? (
                      <Image
                        source={{ uri: post.imageUrl }}
                        style={{ width: "100%", height: 150, borderRadius: 10, marginBottom: 8 }}
                        resizeMode="cover"
                      />
                    ) : null}

                    {/* Actions */}
                    <View className="flex-row items-center gap-3 pt-2 border-t border-gray-100">
                      <Pressable
                        onPress={() => void handleToggleLike(post)}
                        disabled={likingPostId === post.id}
                        className="flex-row items-center gap-1 cursor-pointer"
                      >
                        <Ionicons
                          name={post.hasLiked ? "heart" : "heart-outline"}
                          size={14}
                          color={post.hasLiked ? "#EA5410" : "#6B7280"}
                        />
                        <Text className="text-[11px] font-semibold text-gray-600">
                          {post.likes}
                        </Text>
                      </Pressable>

                      <Pressable
                        onPress={() => setExpandedPostId(isExpanded ? null : post.id)}
                        className="flex-row items-center gap-1 cursor-pointer"
                      >
                        <Ionicons name="chatbubble-outline" size={13} color="#6B7280" />
                        <Text className="text-[11px] font-semibold text-gray-600">
                          {post.comments.length} Comments
                        </Text>
                      </Pressable>
                    </View>

                    {/* Comments Thread */}
                    {isExpanded && (
                      <View className="mt-2.5 pt-2.5 border-t border-gray-100 gap-2">
                        {post.comments.map((comment) => (
                          <View
                            key={comment.id}
                            className="bg-gray-50 border border-gray-100 rounded-lg px-2.5 py-2"
                          >
                            <View className="flex-row items-center justify-between gap-2">
                              <Text className="text-[11px] font-bold text-gray-800">
                                {comment.author}
                              </Text>
                              <Text className="text-[10px] text-gray-400">
                                {comment.timestamp}
                              </Text>
                            </View>
                            <Text className="text-[11px] text-gray-600 mt-0.5">
                              {comment.text}
                            </Text>
                          </View>
                        ))}

                        <View className="flex-row items-center gap-1.5 mt-1">
                          <TextInput
                            value={commentDrafts[post.id] || ""}
                            onChangeText={(val) =>
                              setCommentDrafts((prev) => ({ ...prev, [post.id]: val }))
                            }
                            placeholder={`Reply as ${storeName}...`}
                            placeholderTextColor="#9CA3AF"
                            className="flex-1 bg-white border border-gray-200 rounded-lg px-2.5 py-1.5 text-xs text-gray-900"
                          />
                          <Pressable
                            onPress={() => void handleAddComment(post.id)}
                            disabled={
                              submittingCommentId === post.id ||
                              !(commentDrafts[post.id] || "").trim()
                            }
                            className="h-8 px-3 rounded-lg bg-[#EA5410] items-center justify-center cursor-pointer"
                          >
                            {submittingCommentId === post.id ? (
                              <ActivityIndicator size="small" color="white" />
                            ) : (
                              <Text className="text-[11px] font-bold text-white">Reply</Text>
                            )}
                          </Pressable>
                        </View>
                      </View>
                    )}
                  </View>
                );
              })
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
