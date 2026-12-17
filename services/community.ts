import { getSupabaseClient } from "../lib/supabase/client";
import { DEFAULT_AVATAR, DEFAULT_COVER_PHOTO } from "../lib/customer-profile";
import type { AuthPortalScope } from "../types/auth";
import { Database } from "../types/database";
import { SocialPost, FeedComment } from "../types/post";

export type CommunityPostRow = Database["public"]["Tables"]["community_posts"]["Row"];
export type CommunityCommentRow = Database["public"]["Tables"]["community_comments"]["Row"];

export interface CreatePostInput {
  content: string;
  taggedRestaurant: string;
  taggedDish?: string;
  rating?: number;
  imageUrl?: string;
  authorNameOverride?: string;
}

export interface PublicCustomerProfile {
  authorId: string;
  name: string;
  initial: string;
  avatarUrl: string | null;
  coverPhotoUrl: string | null;
  isStoreAccount?: boolean;
  storeId?: string;
  totalReviews: number;
  totalLikes: number;
  reviewedRestaurants: string[];
  posts: SocialPost[];
}

export interface StoreCommunityIdentity {
  storeId: string;
  storeName: string;
  logoUrl: string | null;
  coverPhotoUrl: string | null;
  subscriptionTier: string | null;
}

const storageAssetCache = new Map<string, string | null>();
const STORE_IDENTITY_CACHE_TTL_MS = 30_000;
let storeIdentityDirectoryCache: {
  fetchedAt: number;
  byNormalizedName: Map<string, StoreCommunityIdentity>;
  byStoreId: Map<string, StoreCommunityIdentity>;
} | null = null;

function normalizeStoreAuthorKey(name: string | null | undefined): string {
  return (name || "").trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Pure helper that resolves a store's community branding (profile logo + cover photo)
 * from a directory map keyed by normalized store name.
 */
export function matchStoreIdentityByAuthorName(
  authorName: string | null | undefined,
  directory: ReadonlyMap<string, StoreCommunityIdentity>
): StoreCommunityIdentity | null {
  const key = normalizeStoreAuthorKey(authorName);
  if (!key) return null;
  return directory.get(key) ?? null;
}

/**
 * Loads live public store logos and cover photos from `public.stores` (readable by
 * guests and signed-in users alike) with a short TTL cache so commercial store posts
 * and author modals always display the store's real profile picture and cover photo.
 */
async function resolveStoreIdentityDirectory(
  scope: AuthPortalScope = "customer"
): Promise<{
  byNormalizedName: Map<string, StoreCommunityIdentity>;
  byStoreId: Map<string, StoreCommunityIdentity>;
}> {
  const now = Date.now();
  if (
    storeIdentityDirectoryCache &&
    now - storeIdentityDirectoryCache.fetchedAt < STORE_IDENTITY_CACHE_TTL_MS
  ) {
    return {
      byNormalizedName: storeIdentityDirectoryCache.byNormalizedName,
      byStoreId: storeIdentityDirectoryCache.byStoreId,
    };
  }

  const byNormalizedName = new Map<string, StoreCommunityIdentity>();
  const byStoreId = new Map<string, StoreCommunityIdentity>();

  try {
    const supabase = getSupabaseClient(scope);
    const { data, error } = await supabase
      .from("stores")
      .select("id, name, logo_url, cover_image_url, subscription_tier, approval_status")
      .is("archived_at", null);

    if (!error && Array.isArray(data)) {
      for (const row of data) {
        const key = normalizeStoreAuthorKey(row.name);
        if (!key) continue;
        const logoUrl =
          typeof row.logo_url === "string" && row.logo_url.trim().length > 0
            ? row.logo_url.trim()
            : null;
        const coverPhotoUrl =
          typeof row.cover_image_url === "string" && row.cover_image_url.trim().length > 0
            ? row.cover_image_url.trim()
            : null;

        const identity: StoreCommunityIdentity = {
          storeId: row.id,
          storeName: row.name,
          logoUrl,
          coverPhotoUrl,
          subscriptionTier: row.subscription_tier ?? null,
        };

        byStoreId.set(row.id, identity);
        const existing = byNormalizedName.get(key);
        // Prefer approved stores or entries with real branding media if duplicate names exist
        if (
          !existing ||
          (row.approval_status === "approved" && (!existing.logoUrl || logoUrl))
        ) {
          byNormalizedName.set(key, identity);
        }
      }
      storeIdentityDirectoryCache = {
        fetchedAt: now,
        byNormalizedName,
        byStoreId,
      };
    }
  } catch {
    // Non-fatal: fall back cleanly to customer storage avatars
  }

  return { byNormalizedName, byStoreId };
}

/**
 * Best-effort fallback lookup by user_id via `store_memberships` when accessible
 * (e.g., merchant viewing their own account or platform admin). Silently returns
 * null when RLS restricts `store_memberships` for guests/customers.
 */
async function resolveStoreIdentityByUserId(
  userId: string | null | undefined,
  scope: AuthPortalScope,
  byStoreId: ReadonlyMap<string, StoreCommunityIdentity>
): Promise<StoreCommunityIdentity | null> {
  if (!userId) return null;
  try {
    const supabase = getSupabaseClient(scope);
    const { data, error } = await supabase
      .from("store_memberships")
      .select("store_id")
      .eq("user_id", userId)
      .eq("is_active", true)
      .limit(1);

    if (error || !data || data.length === 0 || !data[0]?.store_id) {
      return null;
    }
    return byStoreId.get(data[0].store_id) ?? null;
  } catch {
    return null;
  }
}

async function resolveCustomerStorageAssetUrl(
  userId: string | null | undefined,
  kind: "avatar" | "cover",
  scope: "customer" | "merchant" | "rider" | "admin" = "customer"
): Promise<string | null> {
  if (!userId) return null;
  const safeUserId = userId.replace(/[^a-zA-Z0-9_-]/g, "");
  if (!safeUserId) return null;

  const cacheKey = `${safeUserId}:${kind}`;
  if (storageAssetCache.has(cacheKey)) {
    return storageAssetCache.get(cacheKey) ?? null;
  }

  try {
    const supabase = getSupabaseClient(scope);
    const folder = `customer-profiles/${safeUserId}/${kind}`;
    const { data, error } = await supabase.storage
      .from("foodie-uploads")
      .list(folder, {
        limit: 1,
        sortBy: { column: "created_at", order: "desc" },
      });

    if (error || !data || data.length === 0 || !data[0]?.name) {
      return null;
    }

    const { data: pub } = supabase.storage
      .from("foodie-uploads")
      .getPublicUrl(`${folder}/${data[0].name}`);
    const url = pub?.publicUrl || null;
    if (url) {
      storageAssetCache.set(cacheKey, url);
    }
    return url;
  } catch {
    return null;
  }
}

export async function resolveUserAvatarUrl(
  userId: string | null | undefined,
  scope: "customer" | "merchant" | "rider" | "admin" = "customer"
): Promise<string | null> {
  return resolveCustomerStorageAssetUrl(userId, "avatar", scope);
}

async function resolveAvatarsForUsers(
  userIds: Iterable<string>
): Promise<Map<string, string | null>> {
  const uniqueIds = Array.from(new Set(Array.from(userIds).filter(Boolean)));
  const entries = await Promise.all(
    uniqueIds.map(async (id) => [id, await resolveCustomerStorageAssetUrl(id, "avatar")] as const)
  );
  return new Map(entries);
}

/**
 * Formats a relative timestamp (e.g. "5m ago", "2h ago", "1d ago").
 */
function formatRelativeTime(dateString: string): string {
  const diffMs = Date.now() - new Date(dateString).getTime();
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays}d ago`;
}

/**
 * Recognized and popular Mati City culinary destinations.
 * Tagging these establishments boosts community relevance and promotes notable local eateries.
 */
export const POPULAR_MATI_EATERIES = [
  "mama letty's karenderia",
  "mama letty",
  "mati baywalk seafood grill",
  "baywalk seafood grill",
  "subangan street grills",
  "subangan grills",
  "dahican beach bites",
  "dahican beach",
  "aling nena's kitchen",
  "aling nena",
  "ciudades",
  "mening's",
  "lanit",
  "karenderia",
  "seafood grill",
];

/**
 * Checks whether a restaurant name matches a recognized/popular Mati dining spot.
 */
export function isPopularMatiEatery(restaurantName?: string | null): boolean {
  if (!restaurantName || !restaurantName.trim()) return false;
  const normalized = restaurantName.toLowerCase().trim();
  return POPULAR_MATI_EATERIES.some((eatery) => normalized.includes(eatery));
}

export interface PostEngagementInput {
  likesCount: number;
  commentsCount: number;
  hasPhoto: boolean;
  rating?: number | null;
  taggedRestaurant?: string | null;
  createdAt: string;
}

export interface EngagementScoreResult {
  finalScore: number;
  baseScore: number;
  timeDecayFactor: number;
  photoBonus: number;
  restaurantBonus: number;
  popularEateryBonus: number;
  likesScore: number;
  commentsScore: number;
  ratingScore: number;
}

/**
 * Smart Foodie Feed Algorithm Constants
 *
 * Weightings:
 * - Photo Bonus: +35 points (Real dish photos provide visual proof & credibility)
 * - Tagged Restaurant Bonus: +15 points (Contextual eatery review)
 * - Popular Mati Eatery Bonus: +25 points (Promotes established local culinary spots)
 * - Likes: +3 points per like
 * - Comments: +5 points per comment (Higher weight for active diner conversation)
 * - Rating: +2 points per star (Quality indicator)
 * - Time Decay: Half-life gravity decay so fresh posts trend, but high-engagement classics retain rank
 */
export const ENGAGEMENT_WEIGHTS = {
  PHOTO_BONUS: 35,
  TAGGED_RESTAURANT_BONUS: 15,
  POPULAR_EATERY_BONUS: 25,
  LIKE_MULTIPLIER: 3,
  COMMENT_MULTIPLIER: 5,
  RATING_MULTIPLIER: 2,
  DECAY_HALF_LIFE_HOURS: 12,
  GRAVITY_POWER: 0.75,
};

/**
 * Calculates the smart engagement score for a foodie review.
 * Formula ensures verified photo reviews and popular Mati eateries trend at the top.
 */
export function calculateEngagementScore(
  input: PostEngagementInput,
  referenceTimeMs: number = Date.now()
): EngagementScoreResult {
  const photoBonus = input.hasPhoto ? ENGAGEMENT_WEIGHTS.PHOTO_BONUS : 0;

  const hasTaggedRestaurant = Boolean(
    input.taggedRestaurant && input.taggedRestaurant.trim().length > 0
  );
  const restaurantBonus = hasTaggedRestaurant
    ? ENGAGEMENT_WEIGHTS.TAGGED_RESTAURANT_BONUS
    : 0;

  const isPopular = isPopularMatiEatery(input.taggedRestaurant);
  const popularEateryBonus = isPopular
    ? ENGAGEMENT_WEIGHTS.POPULAR_EATERY_BONUS
    : 0;

  const likesScore =
    Math.max(0, input.likesCount || 0) * ENGAGEMENT_WEIGHTS.LIKE_MULTIPLIER;
  const commentsScore =
    Math.max(0, input.commentsCount || 0) * ENGAGEMENT_WEIGHTS.COMMENT_MULTIPLIER;

  const ratingValue =
    input.rating !== undefined && input.rating !== null
      ? Math.min(5, Math.max(1, input.rating))
      : 5;
  const ratingScore = ratingValue * ENGAGEMENT_WEIGHTS.RATING_MULTIPLIER;

  const baseScore =
    photoBonus +
    restaurantBonus +
    popularEateryBonus +
    likesScore +
    commentsScore +
    ratingScore;

  // Calculate elapsed hours since creation
  const postDate = new Date(input.createdAt);
  const postTimeMs = isNaN(postDate.getTime()) ? referenceTimeMs : postDate.getTime();
  const hoursElapsed = Math.max(0, (referenceTimeMs - postTimeMs) / (1000 * 60 * 60));

  // Time decay factor using standard gravity model
  const timeDecayFactor =
    1 /
    Math.pow(
      hoursElapsed / ENGAGEMENT_WEIGHTS.DECAY_HALF_LIFE_HOURS + 1,
      ENGAGEMENT_WEIGHTS.GRAVITY_POWER
    );

  const finalScore = Math.round(baseScore * timeDecayFactor * 10) / 10;

  return {
    finalScore,
    baseScore,
    timeDecayFactor: Math.round(timeDecayFactor * 1000) / 1000,
    photoBonus,
    restaurantBonus,
    popularEateryBonus,
    likesScore,
    commentsScore,
    ratingScore,
  };
}

export type FeedSortOption = "trending" | "recent";

/**
 * Fetches community foodie feed posts with smart photo ranking and engagement scores.
 * Open to both guests (read-only) and authenticated foodies.
 */
export async function fetchCommunityPosts(
  page: number = 1,
  pageSize: number = 10,
  sortBy: FeedSortOption = "trending",
  scope: AuthPortalScope = "customer"
): Promise<SocialPost[]> {
  const supabase = getSupabaseClient(scope);
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const currentUserId = session?.user?.id;

  const from = Math.max(0, (page - 1) * pageSize);
  const to = from + pageSize - 1;

  let postsQuery = supabase.from("community_posts").select("*").neq("is_hidden", true);

  // In "recent" mode: order strictly by created_at desc with database range
  // In "trending" mode: fetch generous candidate window to score and rank intelligently
  if (sortBy === "recent") {
    postsQuery = postsQuery.order("created_at", { ascending: false }).range(from, to);
  } else {
    // Trending mode: fetch recent candidates pool (up to 50 posts)
    postsQuery = postsQuery.order("created_at", { ascending: false }).limit(50);
  }

  const { data: posts, error: postsError } = await postsQuery;

  if (postsError) {
    console.warn("[services/community] fetchCommunityPosts notice:", postsError.message);
    return [];
  }

  if (!posts || posts.length === 0) {
    return [];
  }

  const postIds = posts.map((p) => p.id);

  // 2. Fetch comments for these posts (sorted chronologically by date)
  const { data: comments } = await supabase
    .from("community_comments")
    .select("*")
    .in("post_id", postIds)
    .order("created_at", { ascending: true });

  // Resolve real customer profile pictures from Supabase Storage + live Store logos
  const authorIds = new Set<string>();
  for (const p of posts) {
    if (p.author_id) authorIds.add(p.author_id);
  }
  for (const c of comments || []) {
    if (c.author_id) authorIds.add(c.author_id);
  }
  const [avatarMap, storeDirectory] = await Promise.all([
    resolveAvatarsForUsers(authorIds),
    resolveStoreIdentityDirectory(scope),
  ]);

  const resolveAuthorAvatar = (
    authorId: string | null | undefined,
    authorName: string | null | undefined
  ): string | undefined => {
    const matchedStore = matchStoreIdentityByAuthorName(
      authorName,
      storeDirectory.byNormalizedName
    );
    if (matchedStore) {
      const storeAvatar = matchedStore.logoUrl || matchedStore.coverPhotoUrl;
      if (storeAvatar) return storeAvatar;
      return undefined;
    }
    return (authorId ? avatarMap.get(authorId) : null) || DEFAULT_AVATAR;
  };

  const commentsByPost: Record<string, FeedComment[]> = {};
  for (const c of comments || []) {
    if (!commentsByPost[c.post_id]) {
      commentsByPost[c.post_id] = [];
    }
    commentsByPost[c.post_id].push({
      id: c.id,
      authorId: c.author_id || undefined,
      author: c.author_name,
      authorAvatarUrl: resolveAuthorAvatar(c.author_id, c.author_name),
      avatarColor: "bg-[#EA5410]",
      text: c.text,
      timestamp: formatRelativeTime(c.created_at),
      createdAt: c.created_at,
    });
  }

  // 3. Fetch user's likes if signed in
  const userLikedPostIds = new Set<string>();
  if (currentUserId) {
    const { data: userLikes } = await supabase
      .from("community_likes")
      .select("post_id")
      .eq("user_id", currentUserId)
      .in("post_id", postIds);

    for (const l of userLikes || []) {
      userLikedPostIds.add(l.post_id);
    }
  }

  // 4. Map and score posts
  const mappedPosts: SocialPost[] = posts.map((p) => {
    const postComments = commentsByPost[p.id] || [];
    const hasPhoto = Boolean(p.image_url && p.image_url.trim().length > 0);
    const popularEatery = isPopularMatiEatery(p.tagged_restaurant);

    const scoreResult = calculateEngagementScore({
      likesCount: p.likes_count,
      commentsCount: postComments.length,
      hasPhoto,
      rating: p.rating,
      taggedRestaurant: p.tagged_restaurant,
      createdAt: p.created_at,
    });

    return {
      id: p.id,
      authorId: p.author_id || undefined,
      author: p.author_name,
      authorInitial: p.author_name.charAt(0).toUpperCase() || "F",
      authorAvatarUrl: resolveAuthorAvatar(p.author_id, p.author_name),
      avatarBg: "bg-[#EA5410]",
      timestamp: formatRelativeTime(p.created_at),
      createdAt: p.created_at,
      content: p.content,
      rating: typeof p.rating === "number" ? p.rating : undefined,
      taggedRestaurant: p.tagged_restaurant || undefined,
      taggedDish: p.tagged_dish || undefined,
      imageUrl: p.image_url && p.image_url.trim() ? p.image_url.trim() : undefined,
      likes: p.likes_count,
      hasLiked: userLikedPostIds.has(p.id),
      comments: postComments,
      engagementScore: scoreResult.finalScore,
      isTrending: scoreResult.finalScore >= 25,
      isPhotoVerified: hasPhoto,
      isPopularEatery: popularEatery,
    };
  });

  // 5. In trending mode: Sort by engagementScore descending, then slice for pagination
  if (sortBy === "trending") {
    mappedPosts.sort((a, b) => (b.engagementScore || 0) - (a.engagementScore || 0));
    return mappedPosts.slice(from, to + 1);
  }

  return mappedPosts;
}

/**
 * Fetches a customer's public profile summary and live community reviews
 * so both guests and registered users can tap any post author to view their profile.
 */
export async function fetchPublicCustomerProfile(
  authorId: string,
  fallbackName: string = "Mati Customer",
  scope: AuthPortalScope = "customer"
): Promise<PublicCustomerProfile> {
  const supabase = getSupabaseClient(scope);
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const currentUserId = session?.user?.id;

  const [customerAvatarUrl, customerCoverPhotoUrl, storeDirectory, postsRes] = await Promise.all([
    resolveCustomerStorageAssetUrl(authorId, "avatar"),
    resolveCustomerStorageAssetUrl(authorId, "cover"),
    resolveStoreIdentityDirectory(scope),
    supabase
      .from("community_posts")
      .select("*")
      .eq("author_id", authorId)
      .neq("is_hidden", true)
      .order("created_at", { ascending: false })
      .limit(30),
  ]);

  const rows = postsRes.data || [];
  const postIds = rows.map((p) => p.id);
  const resolvedName = rows[0]?.author_name || fallbackName;

  // Match Commercial/Partner Store branding (logo_url + cover_image_url) before falling back to customer storage
  let matchedStore =
    matchStoreIdentityByAuthorName(resolvedName, storeDirectory.byNormalizedName) ||
    matchStoreIdentityByAuthorName(fallbackName, storeDirectory.byNormalizedName);
  if (!matchedStore) {
    matchedStore = await resolveStoreIdentityByUserId(authorId, scope, storeDirectory.byStoreId);
  }

  const isMatchedStore = Boolean(matchedStore);
  const avatarUrl =
    (matchedStore ? matchedStore.logoUrl || matchedStore.coverPhotoUrl : null) ||
    customerAvatarUrl ||
    (!isMatchedStore ? DEFAULT_AVATAR : null);
  const coverPhotoUrl =
    (matchedStore ? matchedStore.coverPhotoUrl || matchedStore.logoUrl : null) ||
    customerCoverPhotoUrl ||
    (!isMatchedStore ? DEFAULT_COVER_PHOTO : null);

  let commentsByPost: Record<string, FeedComment[]> = {};
  const userLikedPostIds = new Set<string>();

  if (postIds.length > 0) {
    const [commentsRes, likesRes] = await Promise.all([
      supabase
        .from("community_comments")
        .select("*")
        .in("post_id", postIds)
        .order("created_at", { ascending: true }),
      currentUserId
        ? supabase
            .from("community_likes")
            .select("post_id")
            .eq("user_id", currentUserId)
            .in("post_id", postIds)
        : Promise.resolve({ data: [] as Array<{ post_id: string }> }),
    ]);

    const commentAuthorIds = new Set<string>();
    for (const c of commentsRes.data || []) {
      if (c.author_id) commentAuthorIds.add(c.author_id);
    }
    const commentAvatars = await resolveAvatarsForUsers(commentAuthorIds);

    for (const c of commentsRes.data || []) {
      if (!commentsByPost[c.post_id]) commentsByPost[c.post_id] = [];
      const commentStore = matchStoreIdentityByAuthorName(
        c.author_name,
        storeDirectory.byNormalizedName
      );
      const commentAvatarUrl =
        (commentStore ? commentStore.logoUrl || commentStore.coverPhotoUrl : null) ||
        (c.author_id ? commentAvatars.get(c.author_id) : null) ||
        undefined;
      commentsByPost[c.post_id].push({
        id: c.id,
        authorId: c.author_id || undefined,
        author: c.author_name,
        authorAvatarUrl: commentAvatarUrl,
        avatarColor: "bg-[#EA5410]",
        text: c.text,
        timestamp: formatRelativeTime(c.created_at),
        createdAt: c.created_at,
      });
    }

    for (const l of likesRes.data || []) {
      userLikedPostIds.add(l.post_id);
    }
  }

  const posts: SocialPost[] = rows.map((p) => ({
    id: p.id,
    authorId: p.author_id || undefined,
    author: p.author_name,
    authorInitial: p.author_name.charAt(0).toUpperCase() || "F",
    authorAvatarUrl: avatarUrl || undefined,
    avatarBg: "bg-[#EA5410]",
    timestamp: formatRelativeTime(p.created_at),
    createdAt: p.created_at,
    content: p.content,
    rating: typeof p.rating === "number" ? p.rating : undefined,
    taggedRestaurant: p.tagged_restaurant || undefined,
    taggedDish: p.tagged_dish || undefined,
    imageUrl: p.image_url && p.image_url.trim() ? p.image_url.trim() : undefined,
    likes: p.likes_count,
    hasLiked: userLikedPostIds.has(p.id),
    comments: commentsByPost[p.id] || [],
  }));

  const totalLikes = posts.reduce((sum, p) => sum + (p.likes || 0), 0);
  const reviewedRestaurants = Array.from(
    new Set(posts.map((p) => p.taggedRestaurant).filter((v): v is string => Boolean(v)))
  );

  return {
    authorId,
    name: matchedStore?.storeName || resolvedName,
    initial: (matchedStore?.storeName || resolvedName).charAt(0).toUpperCase() || "C",
    avatarUrl,
    coverPhotoUrl,
    isStoreAccount: Boolean(matchedStore),
    storeId: matchedStore?.storeId,
    totalReviews: posts.length,
    totalLikes,
    reviewedRestaurants,
    posts,
  };
}

/**
 * Fetches post IDs previously reported by the currently signed-in customer.
 */
export async function fetchUserReportedPostIds(
  scope: AuthPortalScope = "customer"
): Promise<string[]> {
  try {
    const supabase = getSupabaseClient(scope);
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session?.user?.id) return [];

    const { data, error } = await supabase
      .from("post_reports")
      .select("post_id")
      .eq("reporter_id", session.user.id);

    if (error || !data) return [];
    return Array.from(new Set(data.map((row) => row.post_id).filter(Boolean)));
  } catch {
    return [];
  }
}

/**
 * Creates a new community post review with mandatory store tag and exact 1-5 rating.
 */
export async function createCommunityPost(
  input: CreatePostInput,
  scope: AuthPortalScope = "customer"
): Promise<CommunityPostRow> {
  const supabase = getSupabaseClient(scope);
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session?.user) {
    throw new Error("You must be signed in to post a food review.");
  }

  const cleanContent = input.content.trim();
  const cleanRestaurant = input.taggedRestaurant.trim();
  const optionalRating =
    typeof input.rating === "number" && Number.isFinite(input.rating)
      ? Math.min(5, Math.max(1, Math.round(input.rating)))
      : undefined;

  if (!cleanContent) {
    throw new Error("Please write your review before publishing.");
  }
  if (!cleanRestaurant) {
    throw new Error("Please tag a Mati restaurant before publishing.");
  }

  const authorName =
    input.authorNameOverride?.trim() ||
    session.user.user_metadata?.display_name ||
    session.user.email?.split("@")[0] ||
    "Customer";

  const { data, error } = await supabase
    .from("community_posts")
    .insert({
      author_id: session.user.id,
      author_name: authorName,
      content: cleanContent,
      tagged_restaurant: cleanRestaurant,
      tagged_dish: input.taggedDish?.trim() || "",
      ...(optionalRating !== undefined ? { rating: optionalRating } : {}),
      image_url: input.imageUrl?.trim() || "",
    })
    .select()
    .single();

  if (error || !data) {
    console.error("[services/community] createCommunityPost error:", error);
    throw new Error(error?.message || "Failed to publish your review.");
  }

  return data;
}

/**
 * Toggles a like on a post atomically via RPC.
 */
export async function togglePostLike(
  postId: string,
  scope: AuthPortalScope = "customer"
): Promise<boolean> {
  const supabase = getSupabaseClient(scope);
  const { data, error } = await supabase.rpc("toggle_post_like", {
    p_post_id: postId,
  });

  if (error) {
    console.error("[services/community] togglePostLike error:", error);
    throw new Error(error.message);
  }

  return !!data;
}

/**
 * Adds a comment to a community post.
 */
export async function addCommunityComment(
  postId: string,
  text: string,
  scope: AuthPortalScope = "customer",
  authorNameOverride?: string
): Promise<FeedComment> {
  const supabase = getSupabaseClient(scope);
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session?.user) {
    throw new Error("You must be signed in to comment.");
  }

  const authorName =
    authorNameOverride?.trim() ||
    session.user.user_metadata?.display_name ||
    session.user.email?.split("@")[0] ||
    "Foodie";

  const { data, error } = await supabase
    .from("community_comments")
    .insert({
      post_id: postId,
      author_id: session.user.id,
      author_name: authorName,
      text: text.trim(),
    })
    .select()
    .single();

  if (error || !data) {
    console.error("[services/community] addCommunityComment error:", error);
    throw new Error(error?.message || "Failed to add comment");
  }

  const [storeDirectory, customerAvatarUrl] = await Promise.all([
    resolveStoreIdentityDirectory(scope),
    resolveCustomerStorageAssetUrl(session.user.id, "avatar"),
  ]);
  const matchedStore = matchStoreIdentityByAuthorName(
    data.author_name,
    storeDirectory.byNormalizedName
  );
  const avatarUrl =
    (matchedStore ? matchedStore.logoUrl || matchedStore.coverPhotoUrl : null) ||
    customerAvatarUrl;

  return {
    id: data.id,
    authorId: session.user.id,
    author: data.author_name,
    authorAvatarUrl: avatarUrl || undefined,
    avatarColor: "bg-[#EA5410]",
    text: data.text,
    timestamp: "Just now",
    createdAt: data.created_at,
  };
}

/**
 * Subscribes to real-time changes on community posts and comments.
 */
export function subscribeToCommunityFeed(
  onChange: () => void,
  scope: AuthPortalScope = "customer"
) {
  const supabase = getSupabaseClient(scope);
  const channel = supabase
    .channel(`community_realtime_feed_${scope}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "community_posts",
      },
      () => {
        onChange();
      }
    )
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "community_comments",
      },
      () => {
        onChange();
      }
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}

export interface ModerationReport {
  id: string;
  postId: string;
  reporterId?: string | null;
  reporterName?: string;
  reason: string;
  details?: string | null;
  status: "pending" | "resolved" | "dismissed";
  actionTaken?: string | null;
  postAuthor?: string;
  postContent?: string;
  postTaggedRestaurant?: string;
  createdAt: string;
}

export const COMMUNITY_REPORT_REASONS = [
  "Spam / Commercial Bot",
  "Inappropriate / Offensive Content",
  "Misleading / Fake Food Review",
  "Harassment / Abusive Language",
] as const;

export type CommunityReportReason = (typeof COMMUNITY_REPORT_REASONS)[number];

/**
 * Customer reports an offensive, inappropriate, or spam community post.
 */
export async function reportCommunityPost(
  postId: string,
  reason: string,
  details?: string,
  scope: AuthPortalScope = "customer"
): Promise<void> {
  const supabase = getSupabaseClient(scope);
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.user) {
    throw new Error("You must be signed in to report a post.");
  }

  const { error } = await supabase.rpc("report_community_post", {
    p_post_id: postId,
    p_reason: reason.trim(),
    p_details: details?.trim() || undefined,
  });

  if (error) {
    // Graceful fallback to direct insert if RPC pending
    const { error: insertError } = await supabase.from("post_reports").insert({
      post_id: postId,
      reporter_id: session.user.id,
      reason: reason.trim(),
      details: details?.trim() || null,
      status: "pending",
    });
    if (insertError) {
      throw new Error(insertError.message || error.message);
    }
  }
}

/**
 * Superadmin fetches pending and recent moderation reports.
 */
export async function fetchAdminModerationReportsWithStatus(): Promise<{
  reports: ModerationReport[];
  error?: string;
}> {
  try {
    const supabase = getSupabaseClient("admin");
    const { data, error } = await (supabase
      .from("post_reports") as any)
      .select(`
        id,
        post_id,
        reporter_id,
        reason,
        details,
        status,
        action_taken,
        created_at,
        community_posts:post_id (
          author_name,
          content,
          tagged_restaurant
        ),
        reporter:reporter_id (
          display_name
        )
      `)
      .order("created_at", { ascending: false });

    if (error) {
      console.warn("[services/community] fetchAdminModerationReports notice:", error);
      return {
        reports: [],
        error: error.message || "Could not load moderation reports.",
      };
    }

    const mapped: ModerationReport[] = (data || []).map((row: any) => ({
      id: row.id,
      postId: row.post_id,
      reporterId: row.reporter_id,
      reporterName: row.reporter?.display_name || "Mati Diner",
      reason: row.reason,
      details: row.details,
      status: row.status,
      actionTaken: row.action_taken,
      postAuthor: row.community_posts?.author_name || "Unknown Author",
      postContent: row.community_posts?.content || "[Post content removed]",
      postTaggedRestaurant: row.community_posts?.tagged_restaurant || undefined,
      createdAt: row.created_at,
    }));

    return { reports: mapped };
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Could not load moderation reports.";
    console.warn("[services/community] fetchAdminModerationReports exception:", err);
    return { reports: [], error: message };
  }
}

export async function fetchAdminModerationReports(): Promise<ModerationReport[]> {
  const { reports } = await fetchAdminModerationReportsWithStatus();
  return reports;
}

/**
 * Superadmin resolves a moderation report with 1-tap action ('hide', 'delete', or 'dismiss').
 */
export async function moderateReportedPost(
  reportId: string,
  action: "hide" | "delete" | "dismiss"
): Promise<void> {
  const supabase = getSupabaseClient("admin");
  const { error } = await supabase.rpc("moderate_community_post", {
    p_report_id: reportId,
    p_action: action,
  });

  if (error) {
    const rawMessage = error.message || "";
    if (error.code === "P0002" || rawMessage.toLowerCase().includes("report not found")) {
      throw new Error(
        "This report is no longer available because the post was already deleted or the report was already resolved."
      );
    }
    throw new Error(rawMessage || `Failed to execute ${action} on report.`);
  }
}

