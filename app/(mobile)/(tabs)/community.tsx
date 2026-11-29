import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  View,
  Text,
  FlatList,
  ScrollView,
  TextInput,
  Pressable,
  KeyboardAvoidingView,
  Platform,
  Image,
  ActivityIndicator,
  RefreshControl,
  Modal,
  StyleSheet,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import * as ImagePicker from "expo-image-picker";
import { useAuth } from "../../../context/AuthContext";
import { usePrompt } from "../../../context/PromptContext";
import type { SocialPost } from "../../../types/post";
import {
  fetchLiveStores,
  fetchLiveMenuItems,
  type LiveStoreProfile,
} from "../../../services/catalog";
import {
  fetchCommunityPosts,
  fetchUserReportedPostIds,
  createCommunityPost,
  togglePostLike,
  addCommunityComment,
  subscribeToCommunityFeed,
  reportCommunityPost,
  COMMUNITY_REPORT_REASONS,
  type CommunityReportReason,
  type FeedSortOption,
} from "../../../services/community";
import { uploadDishPhoto } from "../../../services/storage";
import { GuestGateModal } from "../../../components/auth/GuestGateModal";
import { FieldValidationRow } from "../../../components/auth/FieldValidationRow";
import { StoreTagAutofillInput } from "../../../components/community/StoreTagAutofillInput";
import { PostDetailModal } from "../../../components/community/PostDetailModal";
import { CustomerPublicProfileModal } from "../../../components/community/CustomerPublicProfileModal";
import { getCustomerProfile } from "../../../lib/customer-profile";
import {
  type CommunityDishSearchOption,
  type CommunityStoreSearchOption,
  type UserFeedPreferences,
  applyPersonalizedFeedRanking,
  loadUserFeedPreferences,
  saveUserFeedPreferences,
  validateCommunityComment,
  validateCommunityPostDraft,
  validateCommunityReport,
} from "../../../lib/community-validation";

const mffLogo = require("../../../assets/logo.jpg");

function CircularAvatar({
  uri,
  initial,
  size = 38,
}: {
  uri?: string | null;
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

export default function MobileCommunityScreen() {
  const { isLoggedIn, user } = useAuth();
  const { showError, showSuccess } = usePrompt();
  const router = useRouter();
  const { height: windowHeight } = useWindowDimensions();

  // Live Supabase Feed & Catalog State (zero mock/hardcoded data)
  const [socialPosts, setSocialPosts] = useState<SocialPost[]>([]);
  const [isLoadingInitial, setIsLoadingInitial] = useState(true);
  const [liveStores, setLiveStores] = useState<LiveStoreProfile[]>([]);
  const [liveDishes, setLiveDishes] = useState<CommunityDishSearchOption[]>([]);
  const [currentUserAvatarUrl, setCurrentUserAvatarUrl] = useState<string | null>(null);
  const [feedSort, setFeedSort] = useState<FeedSortOption>("trending");
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Personalized Feed Preferences (dismissed posts, reported posts, restaurant affinities)
  const [feedPrefs, setFeedPrefs] = useState<UserFeedPreferences>(() =>
    loadUserFeedPreferences(user?.id)
  );
  const [sessionDismissedIds, setSessionDismissedIds] = useState<Record<string, boolean>>({});
  const [removedNoticeIds, setRemovedNoticeIds] = useState<Record<string, boolean>>({});
  const [sessionReportedIds, setSessionReportedIds] = useState<Record<string, boolean>>({});
  const [truncatedPostIds, setTruncatedPostIds] = useState<Record<string, boolean>>({});

  // Modals
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [activePostDetailId, setActivePostDetailId] = useState<string | null>(null);
  const [viewingAuthor, setViewingAuthor] = useState<{ id: string; name: string } | null>(null);
  const [showGuestGateModal, setShowGuestGateModal] = useState(false);
  const [guestGateAction, setGuestGateAction] = useState<string>(
    "post reviews to the foodie community"
  );
  const [showReportModal, setShowReportModal] = useState(false);
  const [reportingPost, setReportingPost] = useState<SocialPost | null>(null);
  const [reportReason, setReportReason] = useState<CommunityReportReason | "">(
    COMMUNITY_REPORT_REASONS[0]
  );
  const [reportDetails, setReportDetails] = useState("");
  const [isSubmittingReport, setIsSubmittingReport] = useState(false);

  // Write Review Form State (all required fields validated live)
  const [newPostText, setNewPostText] = useState("");
  const [selectedStore, setSelectedStore] = useState<CommunityStoreSearchOption | null>(null);
  const [newPostDish, setNewPostDish] = useState("");
  const [newPostRating, setNewPostRating] = useState<number>(0);
  const [selectedImageUri, setSelectedImageUri] = useState<string | null>(null);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [touchedPostFields, setTouchedPostFields] = useState<{
    content?: boolean;
    taggedRestaurant?: boolean;
    rating?: boolean;
  }>({});

  // Comment Input State
  const [newCommentText, setNewCommentText] = useState("");
  const [isSubmittingComment, setIsSubmittingComment] = useState(false);

  // Sync user preferences whenever account changes
  useEffect(() => {
    const loaded = loadUserFeedPreferences(user?.id);
    setFeedPrefs(loaded);
    setSessionDismissedIds({});
    setRemovedNoticeIds({});
    setSessionReportedIds({});
  }, [user?.id]);

  const updatePrefs = useCallback(
    (updater: (prev: UserFeedPreferences) => UserFeedPreferences) => {
      setFeedPrefs((prev) => {
        const next = updater(prev);
        saveUserFeedPreferences(user?.id, next);
        return next;
      });
    },
    [user?.id]
  );

  const loadInitialPosts = useCallback(
    async (sortOption: FeedSortOption = feedSort) => {
      try {
        setPage(1);
        setHasMore(true);
        const [data, remoteReportedIds] = await Promise.all([
          fetchCommunityPosts(1, 15, sortOption),
          isLoggedIn ? fetchUserReportedPostIds() : Promise.resolve([]),
        ]);
        setSocialPosts(data);
        if (remoteReportedIds.length > 0) {
          updatePrefs((prev) => ({
            ...prev,
            reportedPostIds: Array.from(new Set([...prev.reportedPostIds, ...remoteReportedIds])),
          }));
        }
        if (data.length < 15) setHasMore(false);
      } catch (err: unknown) {
        const message =
          err instanceof Error ? err.message : "Could not load community reviews right now.";
        showError("Feed Error", message);
      } finally {
        setIsLoadingInitial(false);
      }
    },
    [feedSort, isLoggedIn, showError, updatePrefs]
  );

  const loadMorePosts = async () => {
    if (isLoadingMore || !hasMore) return;
    setIsLoadingMore(true);
    try {
      const nextPage = page + 1;
      const morePosts = await fetchCommunityPosts(nextPage, 15, feedSort);
      if (morePosts.length === 0) {
        setHasMore(false);
      } else {
        setSocialPosts((prev) => {
          const seen = new Set(prev.map((p) => p.id));
          const uniqueNext = morePosts.filter((p) => !seen.has(p.id));
          return [...prev, ...uniqueNext];
        });
        setPage(nextPage);
        if (morePosts.length < 15) setHasMore(false);
      }
    } catch {
      setHasMore(false);
    } finally {
      setIsLoadingMore(false);
    }
  };

  const handleSwitchFeedSort = (newSort: FeedSortOption) => {
    if (newSort === feedSort) return;
    setFeedSort(newSort);
    void loadInitialPosts(newSort);
  };

  const handleRefresh = async () => {
    setIsRefreshing(true);
    await loadInitialPosts(feedSort);
    setIsRefreshing(false);
  };

  useEffect(() => {
    void loadInitialPosts();
    if (isLoggedIn && user?.id) {
      getCustomerProfile(user.id)
        .then((p) => {
          setCurrentUserAvatarUrl(p?.avatarUrl || null);
        })
        .catch(() => {});
    } else {
      setCurrentUserAvatarUrl(null);
    }
    const unsub = subscribeToCommunityFeed(() => {
      void loadInitialPosts();
    });
    return () => unsub();
  }, [isLoggedIn, user?.id, loadInitialPosts]);

  // Load 100% live stores & dishes from Supabase for the autofill searchbar
  useEffect(() => {
    let active = true;
    Promise.all([fetchLiveStores(), fetchLiveMenuItems()])
      .then(([stores, items]) => {
        if (!active) return;
        setLiveStores(stores);
        setLiveDishes(
          items.map((item) => ({
            id: item.menuItemId || String(item.id),
            name: item.name,
            storeName: item.store,
            storeId: item.storeId,
            category: item.category,
            price: item.price,
          }))
        );
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const storeSearchOptions = useMemo<CommunityStoreSearchOption[]>(
    () =>
      liveStores.map((s) => ({
        id: s.id,
        name: s.name,
        barangay: s.barangay,
        category: s.category,
        categories: s.categories,
      })),
    [liveStores]
  );

  // Guest Gate helper
  const verifyRegisteredUser = (actionDescription: string): boolean => {
    if (!isLoggedIn) {
      setGuestGateAction(actionDescription);
      setShowGuestGateModal(true);
      return false;
    }
    return true;
  };

  // Navigate to tagged restaurant page
  const handleOpenRestaurant = (restaurantName: string) => {
    const match = liveStores.find(
      (s) => s.name.toLowerCase().trim() === restaurantName.toLowerCase().trim()
    );
    const targetId = match?.id || match?.slug || encodeURIComponent(restaurantName);
    setActivePostDetailId(null);
    router.push({
      pathname: "/(mobile)/store/[id]",
      params: { id: targetId, name: restaurantName },
    });
  };

  // Open public customer profile modal (accessible to both Guest & Registered Users)
  const handlePressAuthor = (authorId: string | undefined, authorName: string) => {
    if (!authorId) {
      showError("Profile Unavailable", "This customer's public profile could not be found.");
      return;
    }
    setActivePostDetailId(null);
    setViewingAuthor({ id: authorId, name: authorName });
  };

  // Toggle Like on Post & record positive preference for algorithm
  const handleToggleLike = async (postId: string) => {
    if (!verifyRegisteredUser("like posts in the foodie community")) return;

    const target = socialPosts.find((p) => p.id === postId);
    const willLike = target ? !target.hasLiked : true;

    setSocialPosts((prevPosts) =>
      prevPosts.map((post) => {
        if (post.id !== postId) return post;
        return {
          ...post,
          hasLiked: willLike,
          likes: willLike ? post.likes + 1 : Math.max(0, post.likes - 1),
        };
      })
    );

    if (target?.taggedRestaurant) {
      const key = target.taggedRestaurant.trim().toLowerCase();
      updatePrefs((prev) => ({
        ...prev,
        likedRestaurants: {
          ...prev.likedRestaurants,
          [key]: Math.max(0, (prev.likedRestaurants[key] || 0) + (willLike ? 1 : -1)),
        },
      }));
    }

    try {
      await togglePostLike(postId);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Could not update like.";
      showError("Like Failed", message);
      void loadInitialPosts();
    }
  };

  // Close (X) a post to personalize the user's feed algorithm, leaving an Undo / Remove notice
  const handleDismissPost = (post: SocialPost) => {
    setSessionDismissedIds((prev) => ({ ...prev, [post.id]: true }));
    updatePrefs((prev) => {
      const nextDismissed = prev.dismissedPostIds.includes(post.id)
        ? prev.dismissedPostIds
        : [...prev.dismissedPostIds, post.id];
      const restoKey = (post.taggedRestaurant || "").trim().toLowerCase();
      const nextDisliked = { ...prev.dislikedRestaurants };
      if (restoKey) {
        nextDisliked[restoKey] = (nextDisliked[restoKey] || 0) + 1;
      }
      return {
        ...prev,
        dismissedPostIds: nextDismissed,
        dislikedRestaurants: nextDisliked,
      };
    });
  };

  // Undo closing a post
  const handleUndoDismissPost = (post: SocialPost) => {
    setSessionDismissedIds((prev) => {
      const next = { ...prev };
      delete next[post.id];
      return next;
    });
    updatePrefs((prev) => {
      const restoKey = (post.taggedRestaurant || "").trim().toLowerCase();
      const nextDisliked = { ...prev.dislikedRestaurants };
      if (restoKey && nextDisliked[restoKey]) {
        nextDisliked[restoKey] = Math.max(0, nextDisliked[restoKey] - 1);
      }
      return {
        ...prev,
        dismissedPostIds: prev.dismissedPostIds.filter((id) => id !== post.id),
        dislikedRestaurants: nextDisliked,
      };
    });
  };

  // Permanently collapse the hidden-post notice card from current view
  const handleCloseDismissNotice = (postId: string) => {
    setRemovedNoticeIds((prev) => ({ ...prev, [postId]: true }));
  };

  // Open Focused Post Detail View (also used for comments)
  const handleOpenPostDetail = (post: SocialPost) => {
    setNewCommentText("");
    setActivePostDetailId(post.id);
  };

  const activeDetailPost = useMemo(
    () => socialPosts.find((p) => p.id === activePostDetailId) || null,
    [socialPosts, activePostDetailId]
  );

  // Add Comment
  const handleAddComment = async () => {
    if (!activeDetailPost) return;
    if (!verifyRegisteredUser("comment on foodie community posts")) return;

    const validationError = validateCommunityComment(newCommentText);
    if (validationError) {
      showError("Invalid Comment", validationError);
      return;
    }

    const commentText = newCommentText.trim();
    setIsSubmittingComment(true);
    try {
      const createdComment = await addCommunityComment(activeDetailPost.id, commentText);
      const commentWithAvatar = {
        ...createdComment,
        authorAvatarUrl: createdComment.authorAvatarUrl || currentUserAvatarUrl || undefined,
      };
      setSocialPosts((prev) =>
        prev.map((p) =>
          p.id === activeDetailPost.id
            ? { ...p, comments: [...p.comments, commentWithAvatar] }
            : p
        )
      );
      setNewCommentText("");
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Could not add comment.";
      showError("Comment Failed", message);
    } finally {
      setIsSubmittingComment(false);
    }
  };

  // Share post link cleanly
  const handleSharePost = async (post: SocialPost) => {
    const shareUrl =
      Platform.OS === "web" && typeof window !== "undefined"
        ? `${window.location.origin}/community`
        : "https://mati-foodfinder.onrender.com/community";
    try {
      if (
        Platform.OS === "web" &&
        typeof navigator !== "undefined" &&
        navigator.clipboard?.writeText
      ) {
        await navigator.clipboard.writeText(shareUrl);
      }
      showSuccess("Link Copied", `Review link for ${post.author}'s post has been copied.`);
    } catch {
      showError("Share Unavailable", "Could not copy the link to your clipboard.");
    }
  };

  // Initiate Report Post
  const handleInitiateReport = (post: SocialPost) => {
    if (!verifyRegisteredUser("report community content")) return;
    setActivePostDetailId(null);
    setReportingPost(post);
    setReportReason(COMMUNITY_REPORT_REASONS[0]);
    setReportDetails("");
    setShowReportModal(true);
  };

  // Submit Moderation Report
  const handleSubmitReport = async () => {
    if (!reportingPost) return;
    const validationErr = validateCommunityReport(reportReason, reportDetails);
    if (validationErr) {
      showError("Invalid Report", validationErr);
      return;
    }

    const reportedId = reportingPost.id;
    setIsSubmittingReport(true);
    try {
      await reportCommunityPost(reportedId, reportReason, reportDetails);
      setShowReportModal(false);
      setReportingPost(null);
      setSessionReportedIds((prev) => ({ ...prev, [reportedId]: true }));
      updatePrefs((prev) => ({
        ...prev,
        reportedPostIds: prev.reportedPostIds.includes(reportedId)
          ? prev.reportedPostIds
          : [...prev.reportedPostIds, reportedId],
      }));
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "Could not submit report. Please try again.";
      showError("Report Failed", message);
    } finally {
      setIsSubmittingReport(false);
    }
  };

  // Pick Dish Photo with ImagePicker
  const handlePickDishPhoto = async () => {
    try {
      const permissionResult = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permissionResult.granted) {
        showError(
          "Photo Permission Required",
          "Please allow photo library access to attach a dish photo to your review."
        );
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: [4, 3],
        quality: 0.8,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        setSelectedImageUri(result.assets[0].uri);
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Could not select photo.";
      showError("Photo Picker Error", message);
    }
  };

  // Live Write Review Validation
  const postDraftErrors = useMemo(
    () =>
      validateCommunityPostDraft({
        content: newPostText,
        taggedRestaurant: selectedStore?.name || "",
        taggedDish: newPostDish,
        rating: newPostRating,
      }),
    [newPostText, selectedStore, newPostDish, newPostRating]
  );
  const canPublishPost = Object.keys(postDraftErrors).length === 0 && !isUploadingImage;

  const resetCreateForm = () => {
    setNewPostText("");
    setSelectedStore(null);
    setNewPostDish("");
    setNewPostRating(0);
    setSelectedImageUri(null);
    setTouchedPostFields({});
  };

  // Create Post (strictly validated; zero mock stock image fallback)
  const handleCreatePost = async () => {
    if (!verifyRegisteredUser("post in the foodie community")) return;

    setTouchedPostFields({ content: true, taggedRestaurant: true, rating: true });

    const firstError =
      postDraftErrors.taggedRestaurant || postDraftErrors.rating || postDraftErrors.content;
    if (firstError) {
      showError("Incomplete Review", firstError);
      return;
    }

    setIsUploadingImage(true);
    let finalImageUrl: string | undefined;

    try {
      if (selectedImageUri) {
        const uploadRes = await uploadDishPhoto(selectedImageUri);
        if (!uploadRes.publicUrl) {
          showError(
            "Photo Upload Failed",
            uploadRes.error || "Could not upload your dish photo. Please try another image."
          );
          return;
        }
        finalImageUrl = uploadRes.publicUrl;
      }

      await createCommunityPost({
        content: newPostText.trim(),
        taggedRestaurant: selectedStore!.name,
        taggedDish: newPostDish.trim() || undefined,
        rating: newPostRating,
        imageUrl: finalImageUrl,
      });

      await loadInitialPosts(feedSort);
      setShowCreateModal(false);
      resetCreateForm();
      showSuccess("Review Published", "Your review is now live in the Mati FoodFinder Community.");
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Could not publish your review.";
      showError("Publish Failed", message);
    } finally {
      setIsUploadingImage(false);
    }
  };

  // Personalized & filtered posts list
  const visibleFeedPosts = useMemo(() => {
    const persistedDismissed = new Set(feedPrefs.dismissedPostIds);
    const persistedReported = new Set(feedPrefs.reportedPostIds);

    const filtered = socialPosts.filter((post) => {
      if (removedNoticeIds[post.id]) return false;
      // Show inline notice for posts reported/dismissed in THIS session; hide ones from prior sessions
      if (persistedReported.has(post.id) && !sessionReportedIds[post.id]) return false;
      if (persistedDismissed.has(post.id) && !sessionDismissedIds[post.id]) return false;
      return true;
    });

    return applyPersonalizedFeedRanking(filtered, feedPrefs, feedSort);
  }, [
    socialPosts,
    feedPrefs,
    feedSort,
    removedNoticeIds,
    sessionReportedIds,
    sessionDismissedIds,
  ]);

  const activeReviewCount = useMemo(
    () =>
      visibleFeedPosts.filter(
        (p) => !sessionReportedIds[p.id] && !sessionDismissedIds[p.id]
      ).length,
    [visibleFeedPosts, sessionReportedIds, sessionDismissedIds]
  );

  // Render Post Card
  const renderPostCard = ({ item: post }: { item: SocialPost }) => {
    // 1. Reported Post Replacement Notice (short notice only)
    if (sessionReportedIds[post.id]) {
      return (
        <View className="w-full max-w-2xl self-center px-4">
          <View className="bg-white rounded-2xl border border-gray-200 px-4 py-3.5 mb-3 flex-row items-center gap-2.5">
            <Ionicons name="shield-checkmark-outline" size={18} color="#6B7280" />
            <Text className="text-xs text-gray-600 font-medium flex-1 leading-5">
              You reported this post. It is no longer showing in your feed.
            </Text>
          </View>
        </View>
      );
    }

    // 2. Closed / Dismissed Post Replacement Notice (with Undo + secondary Close button)
    if (sessionDismissedIds[post.id]) {
      return (
        <View className="w-full max-w-2xl self-center px-4">
          <View className="bg-white rounded-2xl border border-gray-200 px-4 py-3 mb-3 flex-row items-center justify-between gap-3">
            <View className="flex-row items-center gap-2 flex-1 min-w-0">
              <Ionicons name="eye-off-outline" size={16} color="#6B7280" />
              <Text className="text-xs text-gray-600 font-medium flex-1" numberOfLines={2}>
                Post hidden. We will show fewer posts like this.
              </Text>
            </View>
            <View className="flex-row items-center gap-2 shrink-0">
              <Pressable
                onPress={() => handleUndoDismissPost(post)}
                accessibilityRole="button"
                accessibilityLabel="Undo hide post"
                className="px-2.5 py-1 rounded-lg bg-gray-100 hover:bg-gray-200 cursor-pointer"
              >
                <Text className="text-xs font-bold text-[#EA5410]">Undo</Text>
              </Pressable>
              <Pressable
                onPress={() => handleCloseDismissNotice(post.id)}
                accessibilityRole="button"
                accessibilityLabel="Dismiss hidden post notice"
                className="w-7 h-7 rounded-full bg-gray-100 hover:bg-gray-200 items-center justify-center cursor-pointer"
              >
                <Ionicons name="close" size={14} color="#6B7280" />
              </Pressable>
            </View>
          </View>
        </View>
      );
    }

    const avatarUri =
      post.authorAvatarUrl ||
      (post.authorId && user?.id && post.authorId === user.id ? currentUserAvatarUrl : null);
    const ratingValue =
      typeof post.rating === "number" ? Math.min(5, Math.max(1, post.rating)) : null;
    const isLongContent =
      Boolean(truncatedPostIds[post.id]) ||
      post.content.length > 135 ||
      post.content.split("\n").length > 3;

    return (
      <View className="w-full max-w-2xl self-center px-4">
        <View className="bg-white rounded-2xl border border-gray-200 p-3.5 mb-3">
          {/* Author Row & Top Action Area */}
          <View className="flex-row items-center justify-between mb-2.5 gap-2">
            <Pressable
              onPress={() => handlePressAuthor(post.authorId, post.author)}
              accessibilityRole="button"
              accessibilityLabel={`View ${post.author}'s profile`}
              className="flex-row items-center gap-2.5 shrink cursor-pointer"
            >
              <CircularAvatar uri={avatarUri} initial={post.authorInitial} size={38} />
              <View className="min-w-0">
                <Text className="text-xs font-bold text-gray-900" numberOfLines={1}>
                  {post.author}
                </Text>
                <Text className="text-[11px] text-gray-400 font-medium">{post.timestamp}</Text>
              </View>
            </Pressable>

            {/* Invisible clickable top spacing opens focused Post Detail view */}
            <Pressable
              onPress={() => handleOpenPostDetail(post)}
              accessibilityRole="button"
              accessibilityLabel="Open post details"
              className="flex-1 h-9 cursor-pointer"
            />

            {/* Right Controls: Report Flag & Close (X) */}
            <View className="flex-row items-center gap-1.5 shrink-0">
              <Pressable
                onPress={() => handleInitiateReport(post)}
                className="w-7 h-7 rounded-full items-center justify-center bg-gray-50 hover:bg-gray-100 border border-gray-200/80 cursor-pointer"
                accessibilityRole="button"
                accessibilityLabel="Report post"
              >
                <Ionicons name="flag-outline" size={12} color="#6B7280" />
              </Pressable>

              <Pressable
                onPress={() => handleDismissPost(post)}
                className="w-7 h-7 rounded-full items-center justify-center bg-gray-50 hover:bg-gray-100 border border-gray-200/80 cursor-pointer"
                accessibilityRole="button"
                accessibilityLabel="Hide post"
              >
                <Ionicons name="close" size={14} color="#6B7280" />
              </Pressable>
            </View>
          </View>

          {/* Tagged Restaurant / Dish + Accurate 5-Star Rating */}
          <View className="flex-row flex-wrap items-center justify-between gap-2 mb-2.5">
            {post.taggedRestaurant ? (
              <Pressable
                onPress={() => handleOpenRestaurant(post.taggedRestaurant!)}
                className="bg-gray-100 hover:bg-gray-200/70 px-2.5 py-1 rounded-lg flex-row items-center gap-1.5 cursor-pointer max-w-[72%]"
              >
                <Ionicons name="storefront-outline" size={12} color="#EA5410" />
                <Text className="text-[11px] font-bold text-gray-900" numberOfLines={1}>
                  {post.taggedRestaurant}
                </Text>
                {post.taggedDish ? (
                  <>
                    <Text className="text-gray-400">·</Text>
                    <Text className="text-[11px] font-medium text-gray-600" numberOfLines={1}>
                      {post.taggedDish}
                    </Text>
                  </>
                ) : null}
              </Pressable>
            ) : (
              <View />
            )}

            {ratingValue !== null && (
              <View className="flex-row items-center gap-0.5 bg-gray-50 border border-gray-200 px-2 py-1 rounded-lg shrink-0">
                {[1, 2, 3, 4, 5].map((star) => (
                  <Ionicons
                    key={star}
                    name={ratingValue >= star ? "star" : "star-outline"}
                    size={11}
                    color={ratingValue >= star ? "#EA5410" : "#D1D5DB"}
                  />
                ))}
                <Text className="text-[11px] font-bold text-gray-800 ml-1">
                  {ratingValue}.0
                </Text>
              </View>
            )}
          </View>

          {/* Post Content — Fixed to 3 lines max on feed with "See More..." */}
          <Pressable
            onPress={() => handleOpenPostDetail(post)}
            className="mb-2.5 cursor-pointer"
          >
            <Text
              numberOfLines={3}
              ellipsizeMode="tail"
              onTextLayout={(e) => {
                if (e.nativeEvent.lines.length > 3 && !truncatedPostIds[post.id]) {
                  setTruncatedPostIds((prev) => ({ ...prev, [post.id]: true }));
                }
              }}
              className="text-xs text-gray-800 leading-5 font-medium"
            >
              {post.content}
            </Text>
            {isLongContent && (
              <Text className="text-xs font-bold text-[#EA5410] mt-1">See More...</Text>
            )}
          </Pressable>

          {/* Food Photo (only when user uploaded a real photo; clicking opens focused Post Detail) */}
          {post.imageUrl ? (
            <Pressable
              onPress={() => handleOpenPostDetail(post)}
              className="h-48 w-full rounded-xl overflow-hidden mb-3 bg-gray-100 cursor-pointer"
            >
              <Image
                source={{ uri: post.imageUrl }}
                style={{ width: "100%", height: "100%" }}
                resizeMode="cover"
              />
            </Pressable>
          ) : null}

          {/* Engagement Row: Like, Comments, Share */}
          <View className="flex-row items-center justify-between pt-2.5 border-t border-gray-100">
            <View className="flex-row items-center gap-5">
              <Pressable
                onPress={() => handleToggleLike(post.id)}
                className="flex-row items-center gap-1.5 py-0.5 cursor-pointer active:opacity-75"
              >
                <Ionicons
                  name={post.hasLiked ? "heart" : "heart-outline"}
                  size={16}
                  color={post.hasLiked ? "#EA5410" : "#6B7280"}
                />
                <Text
                  className={`text-xs font-bold ${
                    post.hasLiked ? "text-[#EA5410]" : "text-gray-700"
                  }`}
                >
                  {post.likes}
                </Text>
              </Pressable>

              <Pressable
                onPress={() => handleOpenPostDetail(post)}
                className="flex-row items-center gap-1.5 py-0.5 cursor-pointer active:opacity-75"
              >
                <Ionicons name="chatbubble-outline" size={15} color="#6B7280" />
                <Text className="text-xs font-bold text-gray-700">{post.comments.length}</Text>
              </Pressable>
            </View>

            <Pressable
              onPress={() => handleSharePost(post)}
              className="flex-row items-center gap-1 py-0.5 cursor-pointer active:opacity-75"
            >
              <Ionicons name="share-social-outline" size={14} color="#6B7280" />
              <Text className="text-xs font-semibold text-gray-500">Share</Text>
            </Pressable>
          </View>
        </View>
      </View>
    );
  };

  // List Header Component
  const renderListHeader = () => (
    <View className="w-full max-w-2xl self-center">
      {/* Guest Welcome Card or Registered User Compose Card */}
      {!isLoggedIn ? (
        <View className="mx-4 mt-3.5 mb-3 p-4 bg-white border border-gray-200 rounded-2xl">
          <View className="flex-row items-center justify-between gap-2 mb-1">
            <Text className="text-sm font-black text-gray-900 tracking-tight flex-1">
              Mati Foodie Community
            </Text>
            <View className="bg-gray-100 px-2 py-0.5 rounded-full">
              <Text className="text-[10px] font-bold text-gray-600">Guest</Text>
            </View>
          </View>
          <Text className="text-xs text-gray-500 leading-5 mb-3">
            Read real food reviews and dish photos from Mati diners. Sign in to write reviews, like posts, or join discussions.
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push("/(mobile)/auth/customer-login")}
            className="py-2.5 bg-[#EA5410] rounded-xl items-center active:opacity-90 cursor-pointer"
          >
            <Text className="text-white font-bold text-xs">Sign In or Register</Text>
          </Pressable>
        </View>
      ) : (
        <View className="mx-4 mt-3.5 mb-3 p-3.5 bg-white border border-gray-200 rounded-2xl">
          <View className="flex-row items-center gap-2.5 mb-2.5">
            <CircularAvatar
              uri={currentUserAvatarUrl}
              initial={user?.name?.charAt(0).toUpperCase() || "C"}
              size={36}
            />
            <Pressable
              onPress={() => setShowCreateModal(true)}
              className="flex-1 bg-gray-50 border border-gray-200 rounded-xl px-3.5 py-2.5 cursor-pointer"
            >
              <Text className="text-xs text-gray-400 font-medium" numberOfLines={1}>
                Tried something delicious in Mati? Share your review...
              </Text>
            </Pressable>
          </View>
          <View className="flex-row items-center justify-between pt-2.5 border-t border-gray-100">
            <Pressable
              onPress={() => setShowCreateModal(true)}
              className="flex-row items-center gap-1.5 cursor-pointer"
            >
              <Ionicons name="camera-outline" size={15} color="#4B5563" />
              <Text className="text-xs font-semibold text-gray-700">Add Photo</Text>
            </Pressable>
            <Pressable
              onPress={() => setShowCreateModal(true)}
              className="bg-[#EA5410] px-3.5 py-1.5 rounded-lg cursor-pointer active:opacity-90"
            >
              <Text className="text-xs font-bold text-white">Write Review</Text>
            </Pressable>
          </View>
        </View>
      )}

      {/* Clean Feed Sort Selector */}
      <View className="mx-4 mb-3 flex-row items-center justify-between gap-2">
        <View className="flex-row items-center gap-2">
          <Pressable
            onPress={() => handleSwitchFeedSort("trending")}
            className={`px-3 py-1.5 rounded-xl border cursor-pointer ${
              feedSort === "trending"
                ? "bg-white border-[#EA5410]"
                : "bg-white border-gray-200"
            }`}
          >
            <Text
              className={`text-xs font-semibold ${
                feedSort === "trending" ? "text-[#EA5410]" : "text-gray-600"
              }`}
            >
              For You
            </Text>
          </Pressable>

          <Pressable
            onPress={() => handleSwitchFeedSort("recent")}
            className={`px-3 py-1.5 rounded-xl border cursor-pointer ${
              feedSort === "recent"
                ? "bg-white border-[#EA5410]"
                : "bg-white border-gray-200"
            }`}
          >
            <Text
              className={`text-xs font-semibold ${
                feedSort === "recent" ? "text-[#EA5410]" : "text-gray-600"
              }`}
            >
              Latest
            </Text>
          </Pressable>
        </View>

        <Text className="text-xs font-medium text-gray-500">
          {activeReviewCount} {activeReviewCount === 1 ? "review" : "reviews"}
        </Text>
      </View>
    </View>
  );

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-[#F8FAFC]">
      {/* 1. TOP APP BAR matching Home Header */}
      <View className="px-4 py-2.5 bg-white border-b border-gray-100">
        <View className="w-full max-w-2xl self-center flex-row items-center justify-between gap-3">
          <View className="flex-row items-center gap-2.5 flex-1 min-w-0">
            <View className="w-9 h-9 rounded-xl bg-white border border-gray-200 p-0.5 items-center justify-center overflow-hidden shrink-0">
              <Image
                source={mffLogo}
                style={{ width: 28, height: 28, borderRadius: 6 }}
                resizeMode="contain"
                accessibilityLabel="Mati FoodFinder logo"
              />
            </View>
            <View className="flex-1 min-w-0">
              <Text
                className="text-sm font-black text-gray-900 tracking-tight"
                numberOfLines={1}
              >
                Mati FoodFinder
              </Text>
              <View className="flex-row items-center gap-1 mt-0.5">
                <Text className="text-[11px] font-semibold text-[#EA5410]">Community</Text>
                <Text className="text-[11px] text-gray-300">·</Text>
                <Text className="text-[11px] font-medium text-gray-500" numberOfLines={1}>
                  Mati City
                </Text>
              </View>
            </View>
          </View>

          {isLoggedIn ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => setShowCreateModal(true)}
              className="bg-[#EA5410] px-3.5 py-2 rounded-full flex-row items-center gap-1.5 active:opacity-90 shrink-0 cursor-pointer"
            >
              <Ionicons name="create-outline" size={14} color="white" />
              <Text className="text-white font-bold text-xs">Write Review</Text>
            </Pressable>
          ) : (
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push("/(mobile)/auth/customer-login")}
              className="bg-[#EA5410] px-3.5 py-2 rounded-full flex-row items-center gap-1.5 active:opacity-90 shrink-0 cursor-pointer"
            >
              <Ionicons name="log-in-outline" size={14} color="white" />
              <Text className="text-white text-xs font-bold">Sign In</Text>
            </Pressable>
          )}
        </View>
      </View>

      {/* 2. VIRTUALIZED FLATLIST REVIEWS FEED */}
      <FlatList
        data={visibleFeedPosts}
        keyExtractor={(item) => item.id}
        renderItem={renderPostCard}
        ListHeaderComponent={renderListHeader}
        ListFooterComponent={
          isLoadingMore ? (
            <View className="py-4 items-center justify-center">
              <ActivityIndicator size="small" color="#EA5410" />
              <Text className="text-xs font-medium text-gray-500 mt-1">
                Loading more reviews...
              </Text>
            </View>
          ) : null
        }
        ListEmptyComponent={
          isLoadingInitial ? (
            <View className="w-full max-w-2xl self-center px-4 py-14 items-center justify-center">
              <ActivityIndicator size="large" color="#EA5410" />
              <Text className="text-xs text-gray-500 font-medium mt-3">
                Loading Mati community reviews...
              </Text>
            </View>
          ) : (
            <View className="w-full max-w-2xl self-center px-4">
              <View className="bg-white p-7 rounded-2xl border border-gray-200 items-center justify-center my-4">
                <Ionicons name="chatbubbles-outline" size={30} color="#9CA3AF" />
                <Text className="text-sm font-bold text-gray-900 mt-2">
                  No Community Reviews Yet
                </Text>
                <Text className="text-xs text-gray-500 text-center mt-1 mb-4 max-w-xs leading-5">
                  Be the first to share a restaurant review or dish photo in Mati City.
                </Text>
                {isLoggedIn ? (
                  <Pressable
                    onPress={() => setShowCreateModal(true)}
                    className="bg-[#EA5410] px-5 py-2.5 rounded-xl active:opacity-90 cursor-pointer"
                  >
                    <Text className="text-white font-bold text-xs">Write the First Review</Text>
                  </Pressable>
                ) : (
                  <Pressable
                    onPress={() => router.push("/(mobile)/auth/customer-login")}
                    className="bg-[#EA5410] px-5 py-2.5 rounded-xl active:opacity-90 cursor-pointer"
                  >
                    <Text className="text-white font-bold text-xs">Sign In to Post</Text>
                  </Pressable>
                )}
              </View>
            </View>
          )
        }
        initialNumToRender={6}
        maxToRenderPerBatch={8}
        windowSize={5}
        removeClippedSubviews={Platform.OS !== "web"}
        onEndReached={loadMorePosts}
        onEndReachedThreshold={0.5}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={handleRefresh}
            colors={["#EA5410"]}
            tintColor="#EA5410"
          />
        }
        contentContainerStyle={{ paddingBottom: 20 }}
        showsVerticalScrollIndicator={false}
      />

      {/* 3. WRITE REVIEW FLOATING MODAL (Required Store Tag Autofill + 5-Star Rating + Live Validation) */}
      <Modal
        visible={showCreateModal}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!isUploadingImage) setShowCreateModal(false);
        }}
        statusBarTranslucent
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          style={styles.modalBackdrop}
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => {
              if (!isUploadingImage) setShowCreateModal(false);
            }}
            accessibilityRole="button"
            accessibilityLabel="Close write review modal"
          />

          <View
            style={[styles.createModalCard, { maxHeight: Math.round(windowHeight * 0.88) }]}
            className="bg-white rounded-2xl border border-gray-100 overflow-hidden"
          >
            {/* Header */}
            <View className="px-5 py-4 border-b border-gray-100 flex-row items-center justify-between">
              <View>
                <Text className="text-base font-bold text-gray-900 tracking-tight">
                  Write Food Review
                </Text>
                <Text className="text-xs text-gray-500 mt-0.5">
                  Posting as {user?.name || "Customer"}
                </Text>
              </View>
              <Pressable
                onPress={() => {
                  if (!isUploadingImage) setShowCreateModal(false);
                }}
                accessibilityRole="button"
                accessibilityLabel="Close write review modal"
                className="w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 items-center justify-center cursor-pointer"
              >
                <Ionicons name="close" size={17} color="#374151" />
              </Pressable>
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ padding: 20, gap: 16 }}
            >
              {/* 1. Required Restaurant & Optional Dish Autofill Searchbar */}
              <StoreTagAutofillInput
                stores={storeSearchOptions}
                dishes={liveDishes}
                selectedStoreName={selectedStore?.name || ""}
                selectedStoreId={selectedStore?.id}
                selectedDishName={newPostDish}
                onSelectStore={(store) => {
                  setSelectedStore(store);
                  setTouchedPostFields((prev) => ({ ...prev, taggedRestaurant: true }));
                }}
                onChangeDish={setNewPostDish}
                storeError={postDraftErrors.taggedRestaurant}
                showStoreError={Boolean(touchedPostFields.taggedRestaurant)}
                disabled={isUploadingImage}
              />

              {/* 2. Required 5-Star Rating Selector */}
              <View>
                <Text className="text-xs font-bold text-gray-700 mb-1.5">
                  Your Rating *
                </Text>
                <View className="flex-row items-center gap-1.5 bg-gray-50 border border-gray-200 rounded-xl px-3.5 py-2.5">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <Pressable
                      key={star}
                      onPress={() => {
                        setNewPostRating(star);
                        setTouchedPostFields((prev) => ({ ...prev, rating: true }));
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`Rate ${star} ${star === 1 ? "star" : "stars"}`}
                      className="p-0.5 cursor-pointer"
                    >
                      <Ionicons
                        name={newPostRating >= star ? "star" : "star-outline"}
                        size={24}
                        color={newPostRating >= star ? "#EA5410" : "#CBD5E1"}
                      />
                    </Pressable>
                  ))}
                  <Text className="text-xs font-bold text-gray-700 ml-2">
                    {newPostRating > 0 ? `${newPostRating}.0 / 5.0` : "Tap to rate"}
                  </Text>
                </View>
                <FieldValidationRow
                  error={postDraftErrors.rating}
                  validMessage={
                    newPostRating > 0 ? `Rated ${newPostRating}.0 out of 5.0 stars.` : undefined
                  }
                  showError={Boolean(touchedPostFields.rating && postDraftErrors.rating)}
                  showValid={newPostRating >= 1 && newPostRating <= 5}
                />
              </View>

              {/* 3. Required Food Experience Text */}
              <View>
                <View className="flex-row items-center justify-between mb-1.5">
                  <Text className="text-xs font-bold text-gray-700">Your Review *</Text>
                  <Text className="text-[11px] text-gray-400">
                    {newPostText.trim().length}/1000
                  </Text>
                </View>
                <TextInput
                  multiline
                  numberOfLines={4}
                  placeholder="Share what you ordered, the taste, portion size, and service..."
                  value={newPostText}
                  onChangeText={(text) => setNewPostText(text.slice(0, 1000))}
                  onBlur={() => setTouchedPostFields((prev) => ({ ...prev, content: true }))}
                  editable={!isUploadingImage}
                  className={`bg-gray-50 border rounded-xl p-3 text-xs text-gray-900 min-h-[96px] font-medium ${
                    (touchedPostFields.content || newPostText.length > 0) &&
                    postDraftErrors.content
                      ? "border-red-300"
                      : newPostText.trim().length >= 10 && !postDraftErrors.content
                      ? "border-emerald-300"
                      : "border-gray-200"
                  }`}
                  placeholderTextColor="#9CA3AF"
                  textAlignVertical="top"
                />
                <FieldValidationRow
                  error={postDraftErrors.content}
                  validMessage="Review looks good."
                  showError={Boolean(
                    (touchedPostFields.content || newPostText.length > 0) &&
                      postDraftErrors.content
                  )}
                  showValid={Boolean(
                    newPostText.trim().length >= 10 && !postDraftErrors.content
                  )}
                />
              </View>

              {/* 4. Optional Dish Photo */}
              <View>
                <Text className="text-xs font-bold text-gray-700 mb-1.5">
                  Dish Photo (Optional)
                </Text>
                {selectedImageUri ? (
                  <View className="relative rounded-xl overflow-hidden border border-gray-200 bg-gray-100 h-40">
                    <Image
                      source={{ uri: selectedImageUri }}
                      style={{ width: "100%", height: "100%" }}
                      resizeMode="cover"
                    />
                    <Pressable
                      onPress={() => setSelectedImageUri(null)}
                      accessibilityRole="button"
                      accessibilityLabel="Remove attached photo"
                      className="absolute top-2 right-2 bg-black/70 w-7 h-7 rounded-full items-center justify-center cursor-pointer"
                    >
                      <Ionicons name="close" size={16} color="white" />
                    </Pressable>
                  </View>
                ) : (
                  <Pressable
                    onPress={handlePickDishPhoto}
                    disabled={isUploadingImage}
                    className="border border-dashed border-gray-300 bg-gray-50 hover:border-[#EA5410]/70 rounded-xl py-3.5 px-4 items-center justify-center flex-row gap-2 cursor-pointer"
                  >
                    <Ionicons name="camera-outline" size={17} color="#4B5563" />
                    <Text className="text-xs font-semibold text-gray-700">
                      Attach a Dish Photo
                    </Text>
                  </Pressable>
                )}
              </View>
            </ScrollView>

            {/* Footer Publish Button — Grayed out unless all required fields are validated */}
            <View className="px-5 py-4 border-t border-gray-100 bg-white">
              <Pressable
                onPress={handleCreatePost}
                disabled={isUploadingImage}
                accessibilityRole="button"
                accessibilityState={{ disabled: !canPublishPost }}
                className={`w-full py-3 rounded-xl items-center justify-center flex-row gap-2 ${
                  canPublishPost
                    ? "bg-[#EA5410] hover:bg-[#D04508] active:opacity-95 cursor-pointer"
                    : "bg-gray-300 cursor-pointer"
                }`}
                style={{ opacity: canPublishPost ? 1 : 0.7 }}
              >
                {isUploadingImage ? (
                  <>
                    <ActivityIndicator size="small" color="white" />
                    <Text className="text-white font-bold text-xs">Publishing Review...</Text>
                  </>
                ) : (
                  <Text className="text-white font-bold text-xs">Publish Review</Text>
                )}
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* 4. FOCUSED POST DETAIL + COMMENTS MODAL */}
      <PostDetailModal
        visible={Boolean(activeDetailPost)}
        post={activeDetailPost}
        isLoggedIn={isLoggedIn}
        commentText={newCommentText}
        isSubmittingComment={isSubmittingComment}
        onChangeCommentText={setNewCommentText}
        onSubmitComment={handleAddComment}
        onToggleLike={handleToggleLike}
        onShare={handleSharePost}
        onReport={handleInitiateReport}
        onPressAuthor={handlePressAuthor}
        onPressRestaurant={handleOpenRestaurant}
        onSignInPress={() => {
          setActivePostDetailId(null);
          router.push("/(mobile)/auth/customer-login");
        }}
        onClose={() => setActivePostDetailId(null)}
      />

      {/* 5. CLEAN FLOATING REPORT MODAL */}
      <Modal
        visible={showReportModal}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!isSubmittingReport) setShowReportModal(false);
        }}
        statusBarTranslucent
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          style={styles.modalBackdrop}
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => {
              if (!isSubmittingReport) setShowReportModal(false);
            }}
            accessibilityRole="button"
            accessibilityLabel="Close report modal"
          />

          <View
            style={[styles.reportModalCard, { maxHeight: Math.round(windowHeight * 0.84) }]}
            className="bg-white rounded-2xl border border-gray-100 overflow-hidden"
          >
            {/* Header */}
            <View className="px-5 py-4 border-b border-gray-100 flex-row items-center justify-between">
              <View>
                <Text className="text-base font-bold text-gray-900 tracking-tight">
                  Report Post
                </Text>
                <Text className="text-xs text-gray-500 mt-0.5">
                  Posted by {reportingPost?.author || "Customer"}
                </Text>
              </View>
              <Pressable
                onPress={() => {
                  if (!isSubmittingReport) setShowReportModal(false);
                }}
                accessibilityRole="button"
                accessibilityLabel="Close report modal"
                className="w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 items-center justify-center cursor-pointer"
              >
                <Ionicons name="close" size={17} color="#374151" />
              </Pressable>
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ padding: 20, gap: 14 }}
            >
              {reportingPost?.content ? (
                <View className="bg-gray-50 border border-gray-200 p-3 rounded-xl">
                  <Text className="text-xs text-gray-600 italic" numberOfLines={2}>
                    "{reportingPost.content}"
                  </Text>
                </View>
              ) : null}

              <View>
                <Text className="text-xs font-bold text-gray-700 mb-2">
                  Reason for Reporting *
                </Text>
                <View className="gap-2">
                  {COMMUNITY_REPORT_REASONS.map((reason) => {
                    const isSelected = reportReason === reason;
                    return (
                      <Pressable
                        key={reason}
                        onPress={() => setReportReason(reason)}
                        className={`px-3.5 py-2.5 rounded-xl border flex-row items-center gap-2.5 cursor-pointer ${
                          isSelected
                            ? "bg-orange-50/70 border-[#EA5410]"
                            : "bg-white border-gray-200 hover:bg-gray-50"
                        }`}
                      >
                        <Ionicons
                          name={isSelected ? "radio-button-on" : "radio-button-off"}
                          size={16}
                          color={isSelected ? "#EA5410" : "#9CA3AF"}
                        />
                        <Text
                          className={`text-xs ${
                            isSelected ? "text-gray-900 font-bold" : "text-gray-700 font-medium"
                          }`}
                        >
                          {reason}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              <View>
                <View className="flex-row items-center justify-between mb-1.5">
                  <Text className="text-xs font-bold text-gray-700">
                    Additional Details (Optional)
                  </Text>
                  <Text className="text-[11px] text-gray-400">
                    {reportDetails.trim().length}/400
                  </Text>
                </View>
                <TextInput
                  value={reportDetails}
                  onChangeText={(text) => setReportDetails(text.slice(0, 400))}
                  placeholder="Share any context that helps our moderation team..."
                  placeholderTextColor="#9CA3AF"
                  multiline
                  numberOfLines={3}
                  className="bg-gray-50 border border-gray-200 rounded-xl p-3 text-xs text-gray-900 font-medium min-h-[72px]"
                  textAlignVertical="top"
                />
              </View>
            </ScrollView>

            <View className="px-5 py-4 border-t border-gray-100 flex-row gap-2.5 bg-white">
              <Pressable
                onPress={() => {
                  if (!isSubmittingReport) setShowReportModal(false);
                }}
                className="flex-1 py-2.5 bg-white border border-gray-200 hover:bg-gray-50 rounded-xl items-center cursor-pointer"
              >
                <Text className="text-xs font-semibold text-gray-700">Cancel</Text>
              </Pressable>
              <Pressable
                onPress={handleSubmitReport}
                disabled={isSubmittingReport || !reportReason}
                className={`flex-1 py-2.5 rounded-xl items-center ${
                  isSubmittingReport || !reportReason
                    ? "bg-gray-300 cursor-not-allowed"
                    : "bg-red-600 hover:bg-red-700 cursor-pointer"
                }`}
              >
                {isSubmittingReport ? (
                  <ActivityIndicator size="small" color="white" />
                ) : (
                  <Text className="text-xs font-bold text-white">Submit Report</Text>
                )}
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* 6. PUBLIC CUSTOMER PROFILE MODAL (Guest & Registered Users) */}
      <CustomerPublicProfileModal
        visible={Boolean(viewingAuthor)}
        authorId={viewingAuthor?.id || null}
        authorName={viewingAuthor?.name || ""}
        isCurrentUser={Boolean(isLoggedIn && user?.id && viewingAuthor?.id === user.id)}
        onViewOwnProfile={() => router.push("/(mobile)/(tabs)/profile")}
        onSelectPost={(post) => {
          setSocialPosts((prev) =>
            prev.some((p) => p.id === post.id) ? prev : [post, ...prev]
          );
          setActivePostDetailId(post.id);
        }}
        onClose={() => setViewingAuthor(null)}
      />

      {/* 7. GUEST SIGN-IN MODAL */}
      <GuestGateModal
        visible={showGuestGateModal}
        onClose={() => setShowGuestGateModal(false)}
        actionDescription={guestGateAction}
        onQuickSignIn={() => {
          setShowGuestGateModal(false);
          router.push("/(mobile)/auth/customer-login");
        }}
        onNavigateToAuth={() => {
          setShowGuestGateModal(false);
          router.push("/(mobile)/auth/customer-register");
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.55)",
    justifyContent: "center",
    alignItems: "center",
    padding: 16,
    zIndex: 9999,
  },
  createModalCard: {
    width: "100%",
    maxWidth: 460,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 0.25,
    shadowRadius: 28,
    elevation: 18,
  },
  reportModalCard: {
    width: "100%",
    maxWidth: 400,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 0.25,
    shadowRadius: 28,
    elevation: 18,
  },
});
