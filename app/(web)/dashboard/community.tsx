import React, { useCallback, useEffect, useMemo, useState } from "react";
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
import * as ImagePicker from "expo-image-picker";
import { useSession } from "../../../context/SessionContext";
import { usePrompt } from "../../../context/PromptContext";
import type { SocialPost } from "../../../types/post";
import type { StoreSubscriptionTier } from "../../../types/restaurant";
import {
  fetchLiveMenuItems,
  fetchLiveStores,
  fetchStoreById,
  fetchUserStoreId,
  type LiveStoreProfile,
} from "../../../services/catalog";
import {
  COMMUNITY_REPORT_REASONS,
  addCommunityComment,
  createCommunityPost,
  fetchCommunityPosts,
  fetchUserReportedPostIds,
  reportCommunityPost,
  subscribeToCommunityFeed,
  togglePostLike,
  type CommunityReportReason,
  type FeedSortOption,
} from "../../../services/community";
import { uploadDishPhoto } from "../../../services/storage";
import { canStoreAccessCommunity, normalizeSubscriptionTier } from "../../../lib/subscription-tiers";
import { subscribeToStoreSubscriptionChanges } from "../../../lib/merchant-subscription-sync";
import { FieldValidationRow } from "../../../components/auth/FieldValidationRow";
import { StoreTagAutofillInput } from "../../../components/community/StoreTagAutofillInput";
import { PostDetailModal } from "../../../components/community/PostDetailModal";
import { CustomerPublicProfileModal } from "../../../components/community/CustomerPublicProfileModal";
import { ExpandablePostText } from "../../../components/community/ExpandablePostText";
import {
  type CommunityDishSearchOption,
  type CommunityStoreSearchOption,
  type UserFeedPreferences,
  applyPersonalizedFeedRanking,
  formatCompactStarRating,
  isOwnCommunityPost,
  loadUserFeedPreferences,
  saveUserFeedPreferences,
  validateCommunityComment,
  validateCommunityPostDraft,
  validateCommunityReport,
} from "../../../lib/community-validation";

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

export default function MerchantCommunityScreen() {
  const { identity } = useSession("merchant");
  const { showError, showSuccess } = usePrompt();
  const { height: windowHeight } = useWindowDimensions();

  const [storeId, setStoreId] = useState<string | null>(null);
  const [storeProfile, setStoreProfile] = useState<LiveStoreProfile | null>(null);
  const [subscriptionTier, setSubscriptionTier] = useState<StoreSubscriptionTier>("basic");
  const [loadingStore, setLoadingStore] = useState(true);

  // Live Supabase Feed & Catalog State (identical look, feel & rules as Customer Community Feed)
  const [socialPosts, setSocialPosts] = useState<SocialPost[]>([]);
  const [isLoadingInitial, setIsLoadingInitial] = useState(true);
  const [liveStores, setLiveStores] = useState<LiveStoreProfile[]>([]);
  const [liveDishes, setLiveDishes] = useState<CommunityDishSearchOption[]>([]);
  const [feedSort, setFeedSort] = useState<FeedSortOption>("trending");
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Feed Preferences (dismissed / reported posts)
  const [feedPrefs, setFeedPrefs] = useState<UserFeedPreferences>(() =>
    loadUserFeedPreferences(identity?.id)
  );
  const [rankingPrefsSnapshot, setRankingPrefsSnapshot] = useState<UserFeedPreferences>(() =>
    loadUserFeedPreferences(identity?.id)
  );
  const [sessionDismissedIds, setSessionDismissedIds] = useState<Record<string, boolean>>({});
  const [removedNoticeIds, setRemovedNoticeIds] = useState<Record<string, boolean>>({});
  const [sessionReportedIds, setSessionReportedIds] = useState<Record<string, boolean>>({});

  // Modals
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [activePostDetailId, setActivePostDetailId] = useState<string | null>(null);
  const [returnToPostDetailId, setReturnToPostDetailId] = useState<string | null>(null);
  const [viewingAuthor, setViewingAuthor] = useState<{ id: string; name: string } | null>(null);
  const [showReportModal, setShowReportModal] = useState(false);
  const [reportingPost, setReportingPost] = useState<SocialPost | null>(null);
  const [reportReason, setReportReason] = useState<CommunityReportReason | "">(
    COMMUNITY_REPORT_REASONS[0]
  );
  const [reportDetails, setReportDetails] = useState("");
  const [isSubmittingReport, setIsSubmittingReport] = useState(false);

  // Write Post / Review Form State (mandatory store tag + optional dish + review text + optional photo)
  const [newPostText, setNewPostText] = useState("");
  const [selectedStore, setSelectedStore] = useState<CommunityStoreSearchOption | null>(null);
  const [newPostDish, setNewPostDish] = useState("");
  const [selectedImageUri, setSelectedImageUri] = useState<string | null>(null);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [touchedPostFields, setTouchedPostFields] = useState<{
    content?: boolean;
    taggedRestaurant?: boolean;
  }>({});

  // Comment Input State
  const [newCommentText, setNewCommentText] = useState("");
  const [isSubmittingComment, setIsSubmittingComment] = useState(false);

  const merchantAuthorName =
    storeProfile?.name || identity?.profile?.display_name || "Commercial Store";
  const merchantAvatarUrl = storeProfile?.logo_url || storeProfile?.logoUrl || null;
  const merchantUserRef = useMemo(
    () =>
      identity?.id
        ? { id: identity.id, name: merchantAuthorName }
        : null,
    [identity?.id, merchantAuthorName]
  );

  // Resolve merchant store + subscription tier
  useEffect(() => {
    let active = true;
    if (!identity?.id) {
      setLoadingStore(false);
      return;
    }

    fetchUserStoreId(identity.id)
      .then(async (id) => {
        if (!active) return;
        setStoreId(id);
        if (!id) {
          setLoadingStore(false);
          return;
        }
        const fetched = await fetchStoreById(id);
        if (!active) return;
        if (fetched) {
          setStoreProfile(fetched);
          setSubscriptionTier(normalizeSubscriptionTier(fetched.subscription_tier));
        }
        setLoadingStore(false);
      })
      .catch(() => {
        if (active) setLoadingStore(false);
      });

    return () => {
      active = false;
    };
  }, [identity?.id]);

  // Listen to instant cross-tab subscription upgrades & Realtime store changes (no refresh needed)
  useEffect(() => {
    if (!storeId) return;
    return subscribeToStoreSubscriptionChanges(storeId, (update) => {
      setSubscriptionTier(update.subscriptionTier);
      setStoreProfile((prev) =>
        prev
          ? {
              ...prev,
              subscription_tier: update.subscriptionTier,
              subscription_status: update.subscriptionStatus ?? prev.subscription_status,
            }
          : prev
      );
      void fetchStoreById(storeId)
        .then((fresh) => {
          if (fresh) {
            setStoreProfile(fresh);
            setSubscriptionTier(normalizeSubscriptionTier(fresh.subscription_tier));
          }
        })
        .catch(() => {});
    });
  }, [storeId]);

  const hasCommunityAccess = canStoreAccessCommunity(subscriptionTier);

  // Sync user preferences whenever account changes
  useEffect(() => {
    const loaded = loadUserFeedPreferences(identity?.id);
    setFeedPrefs(loaded);
    setRankingPrefsSnapshot(loaded);
    setSessionDismissedIds({});
    setRemovedNoticeIds({});
    setSessionReportedIds({});
  }, [identity?.id]);

  const updatePrefs = useCallback(
    (updater: (prev: UserFeedPreferences) => UserFeedPreferences) => {
      setFeedPrefs((prev) => {
        const next = updater(prev);
        saveUserFeedPreferences(identity?.id, next);
        return next;
      });
    },
    [identity?.id]
  );

  const loadInitialPosts = useCallback(
    async (sortOption: FeedSortOption = feedSort) => {
      try {
        setPage(1);
        setHasMore(true);
        const [data, remoteReportedIds] = await Promise.all([
          fetchCommunityPosts(1, 15, sortOption, "merchant"),
          identity?.id ? fetchUserReportedPostIds("merchant") : Promise.resolve([]),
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
    [feedSort, identity?.id, showError, updatePrefs]
  );

  const loadMorePosts = async () => {
    if (isLoadingMore || !hasMore) return;
    setIsLoadingMore(true);
    try {
      const nextPage = page + 1;
      const morePosts = await fetchCommunityPosts(nextPage, 15, feedSort, "merchant");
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

  // Load live feed + realtime updates whenever Commercial Plan is active
  useEffect(() => {
    if (!hasCommunityAccess) return;
    void loadInitialPosts();
    const unsub = subscribeToCommunityFeed(() => {
      void loadInitialPosts();
    }, "merchant");
    return () => unsub();
  }, [hasCommunityAccess, loadInitialPosts]);

  // Load 100% live stores & dishes from Supabase for the autofill searchbar
  useEffect(() => {
    if (!hasCommunityAccess) return;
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
  }, [hasCommunityAccess]);

  const storeSearchOptions = useMemo<CommunityStoreSearchOption[]>(
    () =>
      liveStores.map((s) => ({
        id: s.id,
        name: s.name,
        barangay: s.barangay,
        category: s.category,
        categories: s.categories,
        rating: s.rating ? Number(s.rating) : 0,
        reviewsCount: s.reviews,
      })),
    [liveStores]
  );

  const ownStoreSearchOption = useMemo<CommunityStoreSearchOption | null>(() => {
    if (!storeId && !storeProfile?.name) return null;
    const match = storeSearchOptions.find(
      (s) =>
        (storeId && s.id === storeId) ||
        (storeProfile?.name &&
          s.name.toLowerCase().trim() === storeProfile.name.toLowerCase().trim())
    );
    if (match) return match;
    if (storeProfile) {
      return {
        id: storeProfile.id,
        name: storeProfile.name,
        barangay: storeProfile.barangay,
        category: storeProfile.category,
        categories: storeProfile.categories,
        rating: storeProfile.rating ? Number(storeProfile.rating) : 0,
        reviewsCount: storeProfile.reviews,
      };
    }
    return null;
  }, [storeSearchOptions, storeId, storeProfile]);

  const storeRatingByName = useMemo<Record<string, string | null>>(() => {
    const map: Record<string, string | null> = {};
    for (const store of liveStores) {
      map[store.name.trim().toLowerCase()] = formatCompactStarRating(store.rating, store.reviews);
    }
    return map;
  }, [liveStores]);

  const navigateMerchantTab = (tab: "overview" | "revenue" | "menu" | "profile" | "billing" | "community") => {
    if (Platform.OS === "web" && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("mff:merchant-navigate-tab", { detail: { tab } }));
    }
  };

  const handleOpenCreateModal = () => {
    if (!selectedStore && ownStoreSearchOption) {
      setSelectedStore(ownStoreSearchOption);
    }
    setShowCreateModal(true);
  };

  const handleSwitchFeedSort = (newSort: FeedSortOption) => {
    if (newSort === feedSort) return;
    setRankingPrefsSnapshot(feedPrefs);
    setFeedSort(newSort);
    void loadInitialPosts(newSort);
  };

  const handleRefresh = async () => {
    setIsRefreshing(true);
    setRankingPrefsSnapshot(feedPrefs);
    setSessionDismissedIds({});
    setSessionReportedIds({});
    setRemovedNoticeIds({});
    await Promise.all([
      loadInitialPosts(feedSort),
      fetchLiveStores()
        .then((stores) => setLiveStores(stores))
        .catch(() => {}),
      fetchLiveMenuItems()
        .then((items) =>
          setLiveDishes(
            items.map((item) => ({
              id: item.menuItemId || String(item.id),
              name: item.name,
              storeName: item.store,
              storeId: item.storeId,
              category: item.category,
              price: item.price,
            }))
          )
        )
        .catch(() => {}),
    ]);
    setIsRefreshing(false);
  };

  const handlePressAuthor = (authorId: string | undefined, authorName: string) => {
    if (!authorId) {
      showError("Profile Unavailable", "This user's public profile could not be found.");
      return;
    }
    setReturnToPostDetailId(activePostDetailId);
    setActivePostDetailId(null);
    setViewingAuthor({ id: authorId, name: authorName });
  };

  const handleToggleLike = async (postId: string) => {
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
      await togglePostLike(postId, "merchant");
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Could not update like.";
      showError("Like Failed", message);
      void loadInitialPosts();
    }
  };

  const handleDismissPost = (post: SocialPost) => {
    if (isOwnCommunityPost(post, merchantUserRef)) return;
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

  const handleCloseDismissNotice = (postId: string) => {
    setRemovedNoticeIds((prev) => ({ ...prev, [postId]: true }));
  };

  const handleOpenPostDetail = (post: SocialPost) => {
    setNewCommentText("");
    setActivePostDetailId(post.id);
  };

  const activeDetailPost = useMemo(
    () => socialPosts.find((p) => p.id === activePostDetailId) || null,
    [socialPosts, activePostDetailId]
  );

  const handleAddComment = async () => {
    if (!activeDetailPost) return;

    const validationError = validateCommunityComment(newCommentText);
    if (validationError) {
      showError("Invalid Comment", validationError);
      return;
    }

    const commentText = newCommentText.trim();
    setIsSubmittingComment(true);
    try {
      const createdComment = await addCommunityComment(
        activeDetailPost.id,
        commentText,
        "merchant",
        merchantAuthorName
      );
      const commentWithAvatar = {
        ...createdComment,
        authorAvatarUrl: createdComment.authorAvatarUrl || merchantAvatarUrl || undefined,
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
      showSuccess("Link Copied", `Post link for ${post.author} has been copied.`);
    } catch {
      showError("Share Unavailable", "Could not copy the link to your clipboard.");
    }
  };

  const handleInitiateReport = (post: SocialPost) => {
    if (isOwnCommunityPost(post, merchantUserRef)) return;
    setActivePostDetailId(null);
    setReportingPost(post);
    setReportReason(COMMUNITY_REPORT_REASONS[0]);
    setReportDetails("");
    setShowReportModal(true);
  };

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
      await reportCommunityPost(reportedId, reportReason, reportDetails, "merchant");
      setShowReportModal(false);
      setReportingPost(null);
      setSessionReportedIds((prev) => ({ ...prev, [reportedId]: true }));
      updatePrefs((prev) => ({
        ...prev,
        reportedPostIds: prev.reportedPostIds.includes(reportedId)
          ? prev.reportedPostIds
          : [...prev.reportedPostIds, reportedId],
      }));
      showSuccess("Report Submitted", "Thank you. Our moderation team will review this post.");
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "Could not submit report. Please try again.";
      showError("Report Failed", message);
    } finally {
      setIsSubmittingReport(false);
    }
  };

  // Pick Food / Dish Photo with ImagePicker (same as Customer Community)
  const handlePickDishPhoto = async () => {
    try {
      const permissionResult = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permissionResult.granted) {
        showError(
          "Photo Permission Required",
          "Please allow photo library access to attach a food photo to your post."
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

  // Live Post Validation (enforces mandatory restaurant tag + content rules, identical to Customer feed)
  const postDraftErrors = useMemo(
    () =>
      validateCommunityPostDraft({
        content: newPostText,
        taggedRestaurant: selectedStore?.name || "",
        taggedDish: newPostDish,
      }),
    [newPostText, selectedStore, newPostDish]
  );
  const canPublishPost = Object.keys(postDraftErrors).length === 0 && !isUploadingImage;

  const resetCreateForm = () => {
    setNewPostText("");
    setSelectedStore(ownStoreSearchOption);
    setNewPostDish("");
    setSelectedImageUri(null);
    setTouchedPostFields({});
  };

  const handleCreatePost = async () => {
    setTouchedPostFields({ content: true, taggedRestaurant: true });

    const firstError = postDraftErrors.taggedRestaurant || postDraftErrors.content;
    if (firstError) {
      showError("Incomplete Post", firstError);
      return;
    }

    setIsUploadingImage(true);
    let finalImageUrl: string | undefined;

    try {
      if (selectedImageUri) {
        const uploadRes = await uploadDishPhoto(selectedImageUri, {
          scope: "merchant",
          folder: "dishes",
        });
        if (!uploadRes.publicUrl) {
          showError(
            "Photo Upload Failed",
            uploadRes.error || "Could not upload your food photo. Please try another image."
          );
          return;
        }
        finalImageUrl = uploadRes.publicUrl;
      }

      await createCommunityPost(
        {
          content: newPostText.trim(),
          taggedRestaurant: selectedStore!.name,
          taggedDish: newPostDish.trim() || undefined,
          imageUrl: finalImageUrl,
          authorNameOverride: merchantAuthorName,
        },
        "merchant"
      );

      await loadInitialPosts(feedSort);
      setShowCreateModal(false);
      resetCreateForm();
      showSuccess("Post Published", "Your post is now live in the Mati FoodFinder Community.");
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Could not publish your post.";
      showError("Publish Failed", message);
    } finally {
      setIsUploadingImage(false);
    }
  };

  const visibleFeedPosts = useMemo(() => {
    const persistedDismissed = new Set(feedPrefs.dismissedPostIds);
    const persistedReported = new Set(feedPrefs.reportedPostIds);

    const filtered = socialPosts.filter((post) => {
      if (removedNoticeIds[post.id]) return false;
      if (persistedReported.has(post.id) && !sessionReportedIds[post.id]) return false;
      if (persistedDismissed.has(post.id) && !sessionDismissedIds[post.id]) return false;
      return true;
    });

    return applyPersonalizedFeedRanking(filtered, rankingPrefsSnapshot, feedSort);
  }, [
    socialPosts,
    feedPrefs.dismissedPostIds,
    feedPrefs.reportedPostIds,
    rankingPrefsSnapshot,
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

  // Commercial Plan Guard (automatically unlocks the instant payment completes without page refresh)
  if (!loadingStore && !hasCommunityAccess) {
    return (
      <View className="flex-1 p-4 lg:p-6 w-full max-w-2xl self-center justify-center">
        <View className="bg-white rounded-2xl border border-gray-200 p-8 items-center">
          <View className="w-12 h-12 rounded-2xl bg-orange-50 border border-orange-200 items-center justify-center mb-3">
            <Ionicons name="lock-closed-outline" size={22} color="#EA5410" />
          </View>
          <Text className="text-base font-bold text-gray-900 text-center">
            Foodie Community is a Commercial Plan Feature
          </Text>
          <Text className="text-xs text-gray-500 text-center mt-1.5 mb-5 max-w-md leading-5">
            Upgrade to the Commercial Plan (₱699/month) to unlock the live Mati Foodie Community feed, share dish photos, tag restaurants, and engage directly with Mati diners.
          </Text>
          <Pressable
            onPress={() => navigateMerchantTab("billing")}
            className="bg-[#EA5410] hover:bg-[#D04508] px-5 py-2.5 rounded-xl flex-row items-center gap-2 cursor-pointer"
          >
            <Ionicons name="card-outline" size={14} color="white" />
            <Text className="text-white font-bold text-xs">Upgrade in Billing & Plans</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View className="flex-1 p-4 lg:p-6 w-full max-w-2xl self-center">
      {/* Page Header */}
      <View className="flex-row items-center justify-between gap-3 mb-4">
        <View className="flex-1 min-w-0">
          <Text className="text-xl lg:text-2xl font-bold text-gray-900 tracking-tight">
            Foodie Community
          </Text>
          <Text className="text-xs text-gray-500 mt-0.5">
            Posting as {merchantAuthorName} · Commercial Plan
          </Text>
        </View>

        <View className="flex-row items-center gap-2 shrink-0">
          <Pressable
            onPress={() => void handleRefresh()}
            disabled={isRefreshing || isLoadingInitial}
            className="h-9 px-3 rounded-xl bg-white border border-gray-200 hover:bg-gray-50 flex-row items-center gap-1.5 cursor-pointer"
          >
            {isRefreshing ? (
              <ActivityIndicator size="small" color="#374151" />
            ) : (
              <Ionicons name="refresh" size={13} color="#374151" />
            )}
            <Text className="text-xs font-semibold text-gray-700">Refresh</Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            onPress={handleOpenCreateModal}
            className="h-9 bg-[#EA5410] hover:bg-[#D04508] px-3.5 rounded-full flex-row items-center gap-1.5 active:opacity-90 cursor-pointer"
          >
            <Ionicons name="create-outline" size={14} color="white" />
            <Text className="text-white font-bold text-xs">Write Post</Text>
          </Pressable>
        </View>
      </View>

      {/* Compose Card — Matches Customer Community Feed */}
      <View className="mb-3 p-3.5 bg-white border border-gray-200 rounded-2xl">
        <View className="flex-row items-center gap-2.5 mb-2.5">
          <CircularAvatar
            uri={merchantAvatarUrl}
            initial={merchantAuthorName.charAt(0).toUpperCase() || "S"}
            size={36}
          />
          <Pressable
            onPress={handleOpenCreateModal}
            className="flex-1 bg-gray-50 border border-gray-200 rounded-xl px-3.5 py-2.5 cursor-pointer"
          >
            <Text className="text-xs text-gray-400 font-medium" numberOfLines={1}>
              Share a featured dish, store update, or Mati food review...
            </Text>
          </Pressable>
        </View>
        <View className="flex-row items-center justify-between pt-2.5 border-t border-gray-100">
          <Pressable
            onPress={handleOpenCreateModal}
            className="flex-row items-center gap-1.5 cursor-pointer"
          >
            <Ionicons name="camera-outline" size={15} color="#4B5563" />
            <Text className="text-xs font-semibold text-gray-700">Add Photo</Text>
          </Pressable>
          <Pressable
            onPress={handleOpenCreateModal}
            className="bg-[#EA5410] hover:bg-[#D04508] px-3.5 py-1.5 rounded-lg cursor-pointer active:opacity-90"
          >
            <Text className="text-xs font-bold text-white">Write Post</Text>
          </Pressable>
        </View>
      </View>

      {/* Feed Sort Selector — Matches Customer Community Feed */}
      <View className="mb-3 flex-row items-center justify-between gap-2">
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
          {activeReviewCount} {activeReviewCount === 1 ? "post" : "posts"}
        </Text>
      </View>

      {/* Feed List */}
      {isLoadingInitial ? (
        <View className="py-14 items-center justify-center">
          <ActivityIndicator size="large" color="#EA5410" />
          <Text className="text-xs text-gray-500 font-medium mt-3">
            Loading Mati community feed...
          </Text>
        </View>
      ) : visibleFeedPosts.length === 0 ? (
        <View className="bg-white p-7 rounded-2xl border border-gray-200 items-center justify-center my-4">
          <Ionicons name="chatbubbles-outline" size={30} color="#9CA3AF" />
          <Text className="text-sm font-bold text-gray-900 mt-2">
            No Community Posts Yet
          </Text>
          <Text className="text-xs text-gray-500 text-center mt-1 mb-4 max-w-xs leading-5">
            Be the first to share a restaurant highlight or dish photo in Mati City.
          </Text>
          <Pressable
            onPress={handleOpenCreateModal}
            className="bg-[#EA5410] px-5 py-2.5 rounded-xl active:opacity-90 cursor-pointer"
          >
            <Text className="text-white font-bold text-xs">Write the First Post</Text>
          </Pressable>
        </View>
      ) : (
        <View>
          {visibleFeedPosts.map((post) => {
            if (sessionReportedIds[post.id]) {
              return (
                <View
                  key={post.id}
                  className="bg-white rounded-2xl border border-gray-200 px-4 py-3.5 mb-3 flex-row items-center gap-2.5"
                >
                  <Ionicons name="shield-checkmark-outline" size={18} color="#6B7280" />
                  <Text className="text-xs text-gray-600 font-medium flex-1 leading-5">
                    You reported this post. It is no longer showing in your feed.
                  </Text>
                </View>
              );
            }

            if (sessionDismissedIds[post.id]) {
              return (
                <View
                  key={post.id}
                  className="bg-white rounded-2xl border border-gray-200 px-4 py-3 mb-3 flex-row items-center justify-between gap-3"
                >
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
              );
            }

            const isOwnPost = isOwnCommunityPost(post, merchantUserRef);
            const avatarUri =
              post.authorAvatarUrl ||
              (post.authorId && identity?.id && post.authorId === identity.id
                ? merchantAvatarUrl
                : null);
            const storeKey = (post.taggedRestaurant || "").trim().toLowerCase();
            const storeRatingLabel = storeKey ? storeRatingByName[storeKey] ?? null : null;

            return (
              <View
                key={post.id}
                className="bg-white rounded-2xl border border-gray-200 p-3.5 mb-3"
              >
                {/* Author Row */}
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
                      <Text className="text-[11px] text-gray-400 font-medium">
                        {post.timestamp}
                      </Text>
                    </View>
                  </Pressable>

                  <Pressable
                    onPress={() => handleOpenPostDetail(post)}
                    accessibilityRole="button"
                    accessibilityLabel="Open post details"
                    className="flex-1 h-9 cursor-pointer"
                  />

                  {!isOwnPost && (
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
                  )}
                </View>

                {/* Tagged Store, Optional Tagged Dish & Live Store Rating */}
                {post.taggedRestaurant ? (
                  <View className="flex-row flex-wrap items-center gap-1.5 mb-2.5">
                    <View className="bg-gray-100 px-2.5 py-1 rounded-lg flex-row items-center gap-1.5">
                      <Ionicons name="storefront-outline" size={12} color="#EA5410" />
                      <Text className="text-[11px] font-bold text-gray-900">
                        {post.taggedRestaurant}
                      </Text>
                    </View>

                    {post.taggedDish ? (
                      <View className="bg-orange-50/70 border border-orange-100 px-2.5 py-1 rounded-lg flex-row items-center gap-1">
                        <Ionicons name="restaurant-outline" size={11} color="#EA5410" />
                        <Text className="text-[11px] font-semibold text-gray-800">
                          {post.taggedDish}
                        </Text>
                      </View>
                    ) : null}

                    <View className="flex-row items-center gap-1 bg-gray-50 border border-gray-200 px-2 py-1 rounded-lg shrink-0">
                      <Ionicons
                        name={storeRatingLabel ? "star" : "star-outline"}
                        size={12}
                        color={storeRatingLabel ? "#EA5410" : "#9CA3AF"}
                      />
                      <Text
                        className={`text-[11px] font-bold ${
                          storeRatingLabel ? "text-gray-800" : "text-gray-500"
                        }`}
                      >
                        {storeRatingLabel || "No ratings"}
                      </Text>
                    </View>
                  </View>
                ) : null}

                {/* Post Body */}
                <ExpandablePostText text={post.content} maxLines={3} />

                {/* Food Photo */}
                {post.imageUrl ? (
                  <Pressable
                    onPress={() => handleOpenPostDetail(post)}
                    className="h-52 w-full rounded-xl overflow-hidden mb-3 bg-gray-100 cursor-pointer"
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
                      <Text className="text-xs font-bold text-gray-700">
                        {post.comments.length}
                      </Text>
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
            );
          })}

          {hasMore && (
            <Pressable
              onPress={() => void loadMorePosts()}
              disabled={isLoadingMore}
              className="mt-1 mb-6 py-2.5 bg-white border border-gray-200 hover:bg-gray-50 rounded-xl items-center justify-center flex-row gap-2 cursor-pointer"
            >
              {isLoadingMore ? (
                <>
                  <ActivityIndicator size="small" color="#EA5410" />
                  <Text className="text-xs font-semibold text-gray-600">Loading more posts...</Text>
                </>
              ) : (
                <Text className="text-xs font-semibold text-gray-700">Load More Posts</Text>
              )}
            </Pressable>
          )}
        </View>
      )}

      {/* WRITE POST FLOATING MODAL (Required Store Tag + Optional Dish + Photo + Live Validation) */}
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
            accessibilityLabel="Close write post modal"
          />

          <View
            style={[styles.createModalCard, { maxHeight: Math.round(windowHeight * 0.88) }]}
            className="bg-white rounded-2xl border border-gray-100 overflow-hidden"
          >
            {/* Header */}
            <View className="px-5 py-4 border-b border-gray-100 flex-row items-center justify-between">
              <View>
                <Text className="text-base font-bold text-gray-900 tracking-tight">
                  Create Community Post
                </Text>
                <Text className="text-xs text-gray-500 mt-0.5">
                  Posting as {merchantAuthorName}
                </Text>
              </View>
              <Pressable
                onPress={() => {
                  if (!isUploadingImage) setShowCreateModal(false);
                }}
                accessibilityRole="button"
                accessibilityLabel="Close write post modal"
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

              {/* 2. Required Post Content */}
              <View>
                <View className="flex-row items-center justify-between mb-1.5">
                  <Text className="text-xs font-bold text-gray-700">Your Post *</Text>
                  <Text className="text-[11px] text-gray-400">
                    {newPostText.trim().length}/1000
                  </Text>
                </View>
                <TextInput
                  multiline
                  numberOfLines={4}
                  placeholder="Share your featured dish, special menu update, or dining experience in Mati..."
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
                  validMessage="Post looks good."
                  showError={Boolean(
                    (touchedPostFields.content || newPostText.length > 0) &&
                      postDraftErrors.content
                  )}
                  showValid={Boolean(
                    newPostText.trim().length >= 10 && !postDraftErrors.content
                  )}
                />
              </View>

              {/* 3. Optional Dish / Food Photo */}
              <View>
                <Text className="text-xs font-bold text-gray-700 mb-1.5">
                  Food / Dish Photo (Optional)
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

            {/* Footer Publish Button */}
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
                    <Text className="text-white font-bold text-xs">Publishing Post...</Text>
                  </>
                ) : (
                  <Text className="text-white font-bold text-xs">Publish Post</Text>
                )}
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* FOCUSED POST DETAIL + COMMENTS MODAL */}
      <PostDetailModal
        visible={Boolean(activeDetailPost)}
        post={activeDetailPost}
        isLoggedIn={true}
        isOwnPost={activeDetailPost ? isOwnCommunityPost(activeDetailPost, merchantUserRef) : false}
        storeRatingLabel={
          activeDetailPost?.taggedRestaurant
            ? storeRatingByName[activeDetailPost.taggedRestaurant.trim().toLowerCase()] ?? null
            : null
        }
        commentText={newCommentText}
        isSubmittingComment={isSubmittingComment}
        onChangeCommentText={setNewCommentText}
        onSubmitComment={handleAddComment}
        onToggleLike={handleToggleLike}
        onShare={handleSharePost}
        onReport={handleInitiateReport}
        onPressAuthor={handlePressAuthor}
        onPressRestaurant={() => {}}
        onSignInPress={() => {}}
        onClose={() => setActivePostDetailId(null)}
      />

      {/* CLEAN FLOATING REPORT MODAL */}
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
            <View className="px-5 py-4 border-b border-gray-100 flex-row items-center justify-between">
              <View>
                <Text className="text-base font-bold text-gray-900 tracking-tight">
                  Report Post
                </Text>
                <Text className="text-xs text-gray-500 mt-0.5">
                  Posted by {reportingPost?.author || "Member"}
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

      {/* PUBLIC PROFILE MODAL (returns to exact post when closed if opened from PostDetailModal) */}
      <CustomerPublicProfileModal
        visible={Boolean(viewingAuthor)}
        authorId={viewingAuthor?.id || null}
        authorName={viewingAuthor?.name || ""}
        isCurrentUser={Boolean(identity?.id && viewingAuthor?.id === identity.id)}
        scope="merchant"
        storeRatingByName={storeRatingByName}
        onViewOwnProfile={() => {
          setReturnToPostDetailId(null);
          setViewingAuthor(null);
          navigateMerchantTab("profile");
        }}
        onSelectPost={(post) => {
          setReturnToPostDetailId(null);
          setViewingAuthor(null);
          setSocialPosts((prev) =>
            prev.some((p) => p.id === post.id) ? prev : [post, ...prev]
          );
          setActivePostDetailId(post.id);
        }}
        onClose={() => {
          setViewingAuthor(null);
          if (returnToPostDetailId) {
            setActivePostDetailId(returnToPostDetailId);
            setReturnToPostDetailId(null);
          }
        }}
      />
    </View>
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
