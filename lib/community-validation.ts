import type { SocialPost } from "../types/post";

export interface CommunityPostDraftInput {
  content: string;
  taggedRestaurant: string;
  taggedDish?: string;
}

export interface CommunityPostFieldErrors {
  content?: string;
  taggedRestaurant?: string;
}

export interface CommunityStoreSearchOption {
  id: string;
  name: string;
  barangay?: string;
  category?: string;
  categories?: string[];
  rating?: number;
  reviewsCount?: number;
}

export interface CommunityDishSearchOption {
  id: string;
  name: string;
  storeName: string;
  storeId?: string;
  category?: string;
  price?: number;
}

export interface UserFeedPreferences {
  dismissedPostIds: string[];
  reportedPostIds: string[];
  dislikedRestaurants: Record<string, number>;
  likedRestaurants: Record<string, number>;
}

const EMPTY_PREFS: UserFeedPreferences = {
  dismissedPostIds: [],
  reportedPostIds: [],
  dislikedRestaurants: {},
  likedRestaurants: {},
};

const PREFS_STORAGE_PREFIX = "mff_community_prefs_";

export function validateCommunityPostDraft(
  input: CommunityPostDraftInput
): CommunityPostFieldErrors {
  const errors: CommunityPostFieldErrors = {};

  const cleanContent = input.content.trim();
  if (!cleanContent) {
    errors.content = "Please write about your food experience.";
  } else if (cleanContent.length < 10) {
    errors.content = "Write at least 10 characters about the food or restaurant.";
  } else if (cleanContent.length > 1000) {
    errors.content = "Review must be 1,000 characters or fewer.";
  }

  const cleanStore = input.taggedRestaurant.trim();
  if (!cleanStore || cleanStore.toLowerCase() === "none") {
    errors.taggedRestaurant = "Select a Mati restaurant or dish to tag.";
  }

  return errors;
}

/**
 * Formats a store's live overall star rating concisely (e.g. "5", "4", "4.8"),
 * or returns null when the store has no ratings yet.
 */
export function formatCompactStarRating(
  rating: number | string | null | undefined,
  reviewsCount?: number
): string | null {
  if (typeof reviewsCount === "number" && reviewsCount <= 0) return null;
  const numericRating = typeof rating === "string" ? Number(rating) : rating;
  if (typeof numericRating !== "number" || !Number.isFinite(numericRating) || numericRating <= 0) {
    return null;
  }
  const clamped = Math.min(5, Math.max(1, Math.round(numericRating * 10) / 10));
  return Number.isInteger(clamped) ? String(clamped) : clamped.toFixed(1);
}

/**
 * Determines whether the currently signed-in customer authored a given community post.
 * Customers cannot report or close their own posts.
 */
export function isOwnCommunityPost(
  post: Pick<SocialPost, "authorId" | "author">,
  currentUser?: { id?: string | null; name?: string | null } | null
): boolean {
  if (!currentUser) return false;
  if (currentUser.id && post.authorId) {
    return currentUser.id === post.authorId;
  }
  if (currentUser.name && post.author) {
    return currentUser.name.trim().toLowerCase() === post.author.trim().toLowerCase();
  }
  return false;
}

export function validateCommunityComment(text: string): string | undefined {
  const clean = text.trim();
  if (!clean) return "Write a comment before sending.";
  if (clean.length > 500) return "Comment must be 500 characters or fewer.";
  return undefined;
}

export function validateCommunityReport(
  reason: string,
  details?: string
): string | undefined {
  if (!reason || !reason.trim()) {
    return "Select a reason for reporting this post.";
  }
  if (details && details.trim().length > 400) {
    return "Additional details must be 400 characters or fewer.";
  }
  return undefined;
}

/**
 * High-performance ranked store search designed to scale to hundreds or thousands of stores.
 * Ranks exact match -> prefix match -> word-boundary match -> substring/barangay/category match,
 * returning at most `limit` items so dropdown rendering stays fast.
 */
export function searchCommunityStores(
  stores: readonly CommunityStoreSearchOption[],
  rawQuery: string,
  limit: number = 25
): { results: CommunityStoreSearchOption[]; totalMatches: number } {
  const query = rawQuery.trim().toLowerCase();
  if (!query) {
    return {
      results: stores.slice(0, limit),
      totalMatches: stores.length,
    };
  }

  const tokens = query.split(/\s+/).filter(Boolean);
  const scored: Array<{ store: CommunityStoreSearchOption; rank: number }> = [];

  for (const store of stores) {
    const nameLower = store.name.toLowerCase();
    const barangayLower = (store.barangay || "").toLowerCase();
    const catLower = (store.category || "").toLowerCase();
    const haystack = `${nameLower} ${barangayLower} ${catLower}`;

    if (!tokens.every((t) => haystack.includes(t))) {
      continue;
    }

    let rank = 4;
    if (nameLower === query) {
      rank = 0;
    } else if (nameLower.startsWith(query)) {
      rank = 1;
    } else if (nameLower.split(/\s+/).some((w) => w.startsWith(query))) {
      rank = 2;
    } else if (nameLower.includes(query)) {
      rank = 3;
    }

    scored.push({ store, rank });
  }

  scored.sort((a, b) => a.rank - b.rank || a.store.name.localeCompare(b.store.name));
  return {
    results: scored.slice(0, limit).map((item) => item.store),
    totalMatches: scored.length,
  };
}

/**
 * Filters dishes belonging to a selected store (or across all stores) with prefix-first ranking.
 */
export function searchStoreDishes(
  dishes: readonly CommunityDishSearchOption[],
  storeName: string,
  storeId: string | undefined,
  rawQuery: string,
  limit: number = 20
): CommunityDishSearchOption[] {
  const targetStoreLower = storeName.trim().toLowerCase();
  const query = rawQuery.trim().toLowerCase();

  const storeDishes = dishes.filter((d) => {
    if (storeId && d.storeId && d.storeId === storeId) return true;
    return d.storeName.trim().toLowerCase() === targetStoreLower;
  });

  if (!query) return storeDishes.slice(0, limit);

  return storeDishes
    .filter(
      (d) =>
        d.name.toLowerCase().includes(query) ||
        (d.category || "").toLowerCase().includes(query)
    )
    .sort((a, b) => {
      const aStarts = a.name.toLowerCase().startsWith(query) ? 0 : 1;
      const bStarts = b.name.toLowerCase().startsWith(query) ? 0 : 1;
      return aStarts - bStarts || a.name.localeCompare(b.name);
    })
    .slice(0, limit);
}

/**
 * Computes a personalized relevance adjustment for a post based on the user's
 * behavior (dismissed/disliked restaurants lower rank; liked restaurants boost rank).
 */
export function applyPersonalizedFeedRanking(
  posts: readonly SocialPost[],
  prefs: UserFeedPreferences,
  sortBy: "trending" | "recent"
): SocialPost[] {
  if (sortBy === "recent") {
    return [...posts].sort((a, b) => {
      const aTime = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const bTime = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return bTime - aTime;
    });
  }

  return [...posts].sort((a, b) => {
    const scoreOf = (post: SocialPost) => {
      let score = post.engagementScore ?? 0;
      const restoKey = (post.taggedRestaurant || "").trim().toLowerCase();
      if (restoKey) {
        const likesAffinity = prefs.likedRestaurants[restoKey] || 0;
        const dislikePenalty = prefs.dislikedRestaurants[restoKey] || 0;
        score += likesAffinity * 8;
        score -= dislikePenalty * 18;
      }
      return score;
    };
    return scoreOf(b) - scoreOf(a);
  });
}

function getWebStorage(): Storage | null {
  if (typeof window !== "undefined" && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

export function loadUserFeedPreferences(userId?: string | null): UserFeedPreferences {
  const storage = getWebStorage();
  if (!storage) return { ...EMPTY_PREFS };
  try {
    const raw = storage.getItem(`${PREFS_STORAGE_PREFIX}${userId || "guest"}`);
    if (!raw) return { ...EMPTY_PREFS };
    const parsed = JSON.parse(raw) as Partial<UserFeedPreferences>;
    return {
      dismissedPostIds: Array.isArray(parsed.dismissedPostIds) ? parsed.dismissedPostIds : [],
      reportedPostIds: Array.isArray(parsed.reportedPostIds) ? parsed.reportedPostIds : [],
      dislikedRestaurants:
        parsed.dislikedRestaurants && typeof parsed.dislikedRestaurants === "object"
          ? parsed.dislikedRestaurants
          : {},
      likedRestaurants:
        parsed.likedRestaurants && typeof parsed.likedRestaurants === "object"
          ? parsed.likedRestaurants
          : {},
    };
  } catch {
    return { ...EMPTY_PREFS };
  }
}

export function saveUserFeedPreferences(
  userId: string | null | undefined,
  prefs: UserFeedPreferences
): void {
  const storage = getWebStorage();
  if (!storage) return;
  try {
    storage.setItem(`${PREFS_STORAGE_PREFIX}${userId || "guest"}`, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}
