/// <reference types="node" />
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  calculateEngagementScore,
  isPopularMatiEatery,
  ENGAGEMENT_WEIGHTS,
} from "../../services/community";
import { SEED_SOCIAL_POSTS } from "../../mock/posts";
import {
  applyPersonalizedFeedRanking,
  formatCompactStarRating,
  isOwnCommunityPost,
  searchCommunityStores,
  searchStoreDishes,
  validateCommunityComment,
  validateCommunityPostDraft,
  validateCommunityReport,
} from "../../lib/community-validation";

test("isPopularMatiEatery identifies canonical Mati culinary spots case-insensitively", () => {
  assert.equal(isPopularMatiEatery("Mama Letty's Karenderia"), true);
  assert.equal(isPopularMatiEatery("mama letty"), true);
  assert.equal(isPopularMatiEatery("MATI BAYWALK SEAFOOD GRILL"), true);
  assert.equal(isPopularMatiEatery("Subangan Street Grills"), true);
  assert.equal(isPopularMatiEatery("Dahican Beach Bites"), true);
  assert.equal(isPopularMatiEatery("Aling Nena's Kitchen"), true);

  // Unrelated or empty restaurant names
  assert.equal(isPopularMatiEatery("Random Manila Bistro"), false);
  assert.equal(isPopularMatiEatery(""), false);
  assert.equal(isPopularMatiEatery(null), false);
  assert.equal(isPopularMatiEatery(undefined), false);
});

test("calculateEngagementScore awards photo bonus for verified dish photos", () => {
  const refTime = Date.now();
  const createdAt = new Date(refTime).toISOString();

  const photoReview = calculateEngagementScore(
    {
      likesCount: 5,
      commentsCount: 2,
      hasPhoto: true,
      rating: 5,
      taggedRestaurant: "Mama Letty's Karenderia",
      createdAt,
    },
    refTime
  );

  const textOnlyReview = calculateEngagementScore(
    {
      likesCount: 5,
      commentsCount: 2,
      hasPhoto: false,
      rating: 5,
      taggedRestaurant: "Mama Letty's Karenderia",
      createdAt,
    },
    refTime
  );

  assert.equal(photoReview.photoBonus, ENGAGEMENT_WEIGHTS.PHOTO_BONUS);
  assert.equal(textOnlyReview.photoBonus, 0);
  assert.equal(photoReview.baseScore - textOnlyReview.baseScore, ENGAGEMENT_WEIGHTS.PHOTO_BONUS);
  assert.ok(photoReview.finalScore > textOnlyReview.finalScore);
});

test("calculateEngagementScore boosts popular Mati eateries with tagged bonuses", () => {
  const refTime = Date.now();
  const createdAt = new Date(refTime).toISOString();

  const popularEateryReview = calculateEngagementScore(
    {
      likesCount: 3,
      commentsCount: 1,
      hasPhoto: true,
      rating: 5,
      taggedRestaurant: "Mati Baywalk Seafood Grill",
      createdAt,
    },
    refTime
  );

  const genericTaggedReview = calculateEngagementScore(
    {
      likesCount: 3,
      commentsCount: 1,
      hasPhoto: true,
      rating: 5,
      taggedRestaurant: "Generic Cafe XYZ",
      createdAt,
    },
    refTime
  );

  const untaggedReview = calculateEngagementScore(
    {
      likesCount: 3,
      commentsCount: 1,
      hasPhoto: true,
      rating: 5,
      taggedRestaurant: undefined,
      createdAt,
    },
    refTime
  );

  // Tagged popular eatery gets both TAGGED_RESTAURANT_BONUS and POPULAR_EATERY_BONUS
  assert.equal(popularEateryReview.restaurantBonus, ENGAGEMENT_WEIGHTS.TAGGED_RESTAURANT_BONUS);
  assert.equal(popularEateryReview.popularEateryBonus, ENGAGEMENT_WEIGHTS.POPULAR_EATERY_BONUS);

  // Generic tagged gets only TAGGED_RESTAURANT_BONUS
  assert.equal(genericTaggedReview.restaurantBonus, ENGAGEMENT_WEIGHTS.TAGGED_RESTAURANT_BONUS);
  assert.equal(genericTaggedReview.popularEateryBonus, 0);

  // Untagged gets neither
  assert.equal(untaggedReview.restaurantBonus, 0);
  assert.equal(untaggedReview.popularEateryBonus, 0);

  assert.ok(popularEateryReview.finalScore > genericTaggedReview.finalScore);
  assert.ok(genericTaggedReview.finalScore > untaggedReview.finalScore);
});

test("verified photo review of a popular Mati eatery outranks text-only review with higher likes", () => {
  const refTime = Date.now();
  // Both posted 2 hours ago
  const twoHoursAgo = new Date(refTime - 2 * 60 * 60 * 1000).toISOString();

  // Photo review of Mama Letty's with only 4 likes and 1 comment
  const photoMamaLetty = calculateEngagementScore(
    {
      likesCount: 4,
      commentsCount: 1,
      hasPhoto: true,
      rating: 5,
      taggedRestaurant: "Mama Letty's Karenderia",
      createdAt: twoHoursAgo,
    },
    refTime
  );

  // Text-only review with 15 likes but no photo and no restaurant
  const textOnlyHighLikes = calculateEngagementScore(
    {
      likesCount: 15,
      commentsCount: 0,
      hasPhoto: false,
      rating: 5,
      taggedRestaurant: undefined,
      createdAt: twoHoursAgo,
    },
    refTime
  );

  // Verified photo of popular spot trends higher despite lower like count
  assert.ok(
    photoMamaLetty.finalScore > textOnlyHighLikes.finalScore,
    `Expected photo score (${photoMamaLetty.finalScore}) to exceed text score (${textOnlyHighLikes.finalScore})`
  );
});

test("time decay factor applies gravity so fresh posts trend over aged posts", () => {
  const refTime = Date.now();
  const freshPostTime = new Date(refTime - 1 * 60 * 60 * 1000).toISOString(); // 1 hour ago
  const oldPostTime = new Date(refTime - 96 * 60 * 60 * 1000).toISOString(); // 4 days ago

  const freshPost = calculateEngagementScore(
    {
      likesCount: 10,
      commentsCount: 3,
      hasPhoto: true,
      rating: 5,
      taggedRestaurant: "Dahican Beach Bites",
      createdAt: freshPostTime,
    },
    refTime
  );

  const oldPost = calculateEngagementScore(
    {
      likesCount: 10,
      commentsCount: 3,
      hasPhoto: true,
      rating: 5,
      taggedRestaurant: "Dahican Beach Bites",
      createdAt: oldPostTime,
    },
    refTime
  );

  assert.equal(freshPost.baseScore, oldPost.baseScore);
  assert.ok(freshPost.timeDecayFactor > oldPost.timeDecayFactor);
  assert.ok(freshPost.finalScore > oldPost.finalScore);
});

test("SEED_SOCIAL_POSTS provides rich initial reviews and fallback for guest browsing", () => {
  assert.ok(SEED_SOCIAL_POSTS.length >= 4);
  for (const post of SEED_SOCIAL_POSTS) {
    assert.ok(post.id.length > 0);
    assert.ok(post.author.length > 0);
    assert.ok(post.content.length > 0);
    assert.equal(typeof post.likes, "number");
    assert.ok(Array.isArray(post.comments));
  }
});

test("Guest users can browse community feed while all write interactions and comment input are strictly gated", () => {
  const communitySource = fs.readFileSync(
    path.join(process.cwd(), "app/(mobile)/(tabs)/community.tsx"),
    "utf8"
  );
  const postDetailSource = fs.readFileSync(
    path.join(process.cwd(), "components/community/PostDetailModal.tsx"),
    "utf8"
  );
  const serviceSource = fs.readFileSync(
    path.join(process.cwd(), "services/community.ts"),
    "utf8"
  );

  // 1. Loading and fetch state for seamless live feed synchronization
  assert.equal(communitySource.includes("isLoadingInitial"), true);

  // 2. Gating on write interactions
  assert.equal(communitySource.includes('verifyRegisteredUser("like posts in the foodie community")'), true);
  assert.equal(communitySource.includes('verifyRegisteredUser("comment on foodie community posts")'), true);
  assert.equal(communitySource.includes('verifyRegisteredUser("post in the foodie community")'), true);
  assert.equal(communitySource.includes('verifyRegisteredUser("report community content")'), true);
  assert.equal(communitySource.includes("GuestGateModal"), true);

  // 3. Clean Guest card & NO comment TextInput rendered for Guests in PostDetailModal
  assert.equal(communitySource.includes("Sign In or Register"), true);
  assert.equal(postDetailSource.includes("Sign in to leave a comment on this review."), true);
  assert.equal(postDetailSource.includes("{isLoggedIn ? ("), true);

  // 4. Zero mock fallbacks, Rate Restaurant removed, and floating error prompt used
  assert.equal(serviceSource.includes("SEED_SOCIAL_POSTS"), false);
  assert.equal(communitySource.includes("DEFAULT_MATI_STORES"), false);
  assert.equal(communitySource.includes("Rate Restaurant"), false);
  assert.equal(communitySource.includes("Alert.alert"), false);
  assert.equal(communitySource.includes("usePrompt"), true);

  // 5. Required UX features: ExpandablePostText (inline See More), focused PostDetailModal, public profiles, in-place dismiss/report notices
  const expandableSource = fs.readFileSync(
    path.join(process.cwd(), "components/community/ExpandablePostText.tsx"),
    "utf8"
  );
  const tabsLayoutSource = fs.readFileSync(
    path.join(process.cwd(), "app/(mobile)/(tabs)/_layout.tsx"),
    "utf8"
  );
  const discoverSource = fs.readFileSync(
    path.join(process.cwd(), "app/(mobile)/(tabs)/discover.tsx"),
    "utf8"
  );

  assert.equal(communitySource.includes("ExpandablePostText"), true);
  assert.equal(expandableSource.includes("See More..."), true);
  assert.equal(expandableSource.includes("See Less"), true);
  assert.equal(expandableSource.includes("scrollHeight"), true);
  assert.equal(communitySource.includes("PostDetailModal"), true);
  assert.equal(communitySource.includes("CustomerPublicProfileModal"), true);
  assert.equal(communitySource.includes("StoreTagAutofillInput"), true);
  assert.equal(
    communitySource.includes("You reported this post. It is no longer showing in your feed."),
    true
  );
  assert.equal(communitySource.includes("handleUndoDismissPost"), true);
  assert.equal(communitySource.includes("rankingPrefsSnapshot"), true);

  // 6. Star rating selector removed from Write Review; single star icon + live store rating displayed
  assert.equal(communitySource.includes("Your Rating *"), false);
  assert.equal(communitySource.includes("[1, 2, 3, 4, 5].map"), false);
  assert.equal(postDetailSource.includes("[1, 2, 3, 4, 5].map"), false);
  assert.equal(communitySource.includes("storeRatingByName"), true);
  assert.equal(communitySource.includes("isOwnCommunityPost"), true);
  assert.equal(postDetailSource.includes("!isOwnPost"), true);

  // 7. Shared brand topnav ("Mati FoodFinder" + logo) on both Home and Feed - no standalone
  //    "Home"/"Community"/"Mati City" title node; bottom tab bar has non-clipping height/label sizing
  assert.equal(discoverSource.includes("Mati FoodFinder"), true);
  assert.equal(discoverSource.includes('accessibilityLabel="Mati FoodFinder logo"'), true);
  assert.equal(discoverSource.includes(">\n                  Mati City\n                <"), false);
  assert.equal(communitySource.includes("Mati FoodFinder"), true);
  assert.equal(communitySource.includes('accessibilityLabel="Mati FoodFinder logo"'), true);
  assert.equal(communitySource.includes(">\n                  Mati City\n                <"), false);
  assert.equal(tabsLayoutSource.includes("const tabHeight = 68 + bottomInset"), true);
  assert.equal(tabsLayoutSource.includes("lineHeight: 14"), true);
});

test("validateCommunityPostDraft enforces tagged restaurant and valid review text without post-level star rating", () => {
  // Missing everything -> invalid
  const emptyErrors = validateCommunityPostDraft({
    content: "",
    taggedRestaurant: "",
  });
  assert.ok(emptyErrors.taggedRestaurant);
  assert.ok(emptyErrors.content);

  // "None" store name -> invalid
  const noneStoreErrors = validateCommunityPostDraft({
    content: "Great food and super fast service here in Mati City!",
    taggedRestaurant: "None",
  });
  assert.ok(noneStoreErrors.taggedRestaurant);
  assert.equal(noneStoreErrors.content, undefined);

  // Short review -> invalid
  const shortContentErrors = validateCommunityPostDraft({
    content: "Good!",
    taggedRestaurant: "Estoy Watapamps Store",
  });
  assert.ok(shortContentErrors.content);

  // Valid restaurant and review content -> valid (no field errors)
  const validErrors = validateCommunityPostDraft({
    content: "Loved the freshly grilled tuna belly and warm service.",
    taggedRestaurant: "Estoy Watapamps Store",
    taggedDish: "Grilled Tuna Belly",
  });
  assert.deepEqual(validErrors, {});
});

test("formatCompactStarRating formats whole and decimal live store ratings cleanly and handles unrated stores", () => {
  assert.equal(formatCompactStarRating(5.0, 12), "5");
  assert.equal(formatCompactStarRating(4.0, 3), "4");
  assert.equal(formatCompactStarRating(4.76, 8), "4.8");
  assert.equal(formatCompactStarRating(0, 0), null);
  assert.equal(formatCompactStarRating(5, 0), null);
  assert.equal(formatCompactStarRating(null, undefined), null);
});

test("isOwnCommunityPost accurately identifies posts authored by the current customer", () => {
  assert.equal(
    isOwnCommunityPost(
      { authorId: "user-123", author: "Carlos Mendoza" },
      { id: "user-123", name: "Carlos Mendoza" }
    ),
    true
  );
  assert.equal(
    isOwnCommunityPost(
      { authorId: "user-999", author: "Ana Santos" },
      { id: "user-123", name: "Carlos Mendoza" }
    ),
    false
  );
  assert.equal(
    isOwnCommunityPost(
      { authorId: undefined, author: "Carlos Mendoza" },
      { id: "user-123", name: "carlos mendoza" }
    ),
    true
  );
  assert.equal(isOwnCommunityPost({ authorId: "user-123", author: "Carlos" }, null), false);
});

test("validateCommunityComment and validateCommunityReport reject empty or overly long inputs", () => {
  assert.ok(validateCommunityComment(""));
  assert.ok(validateCommunityComment("   "));
  assert.equal(validateCommunityComment("Looks delicious!"), undefined);

  assert.ok(validateCommunityReport(""));
  assert.ok(validateCommunityReport("   "));
  assert.ok(validateCommunityReport("Spam", "x".repeat(401)));
  assert.equal(validateCommunityReport("Spam or Unrelated Promotion"), undefined);
});

test("searchCommunityStores scales cleanly across hundreds of stores with prefix-first ranking", () => {
  const manyStores = Array.from({ length: 400 }, (_, i) => ({
    id: `store-${i}`,
    name: i === 250 ? "Mati Bay Grill" : i === 300 ? "Central Mati Diner" : `Eatery #${i}`,
    category: i % 2 === 0 ? "Meals" : "Seafood",
    barangay: i % 3 === 0 ? "Dahican" : "Central",
  }));

  const search = searchCommunityStores(manyStores, "mati", 25);
  assert.equal(search.totalMatches, 2);
  assert.equal(search.results[0].name, "Mati Bay Grill");
  assert.equal(search.results[1].name, "Central Mati Diner");

  // Empty query caps returned results to keep dropdown fast even with 400+ stores
  const capped = searchCommunityStores(manyStores, "", 25);
  assert.equal(capped.totalMatches, 400);
  assert.equal(capped.results.length, 25);

  // Dish search filters strictly by tagged store
  const dishes = searchStoreDishes(
    [
      { id: "d1", name: "Grilled Tuna", storeId: "store-250", storeName: "Mati Bay Grill", price: 180 },
      { id: "d2", name: "Halo-Halo", storeId: "store-300", storeName: "Central Mati Diner", price: 95 },
    ],
    "Mati Bay Grill",
    "store-250",
    "tuna"
  );
  assert.equal(dishes.length, 1);
  assert.equal(dishes[0].name, "Grilled Tuna");
});

test("applyPersonalizedFeedRanking adjusts feed order based on likes and closed posts", () => {
  const posts = [
    {
      id: "p1",
      author: "Ana",
      authorInitial: "A",
      avatarBg: "bg-[#EA5410]",
      content: "Review 1",
      timestamp: "1h ago",
      likes: 1,
      hasLiked: false,
      comments: [],
      taggedRestaurant: "Disliked Store",
      engagementScore: 10,
    },
    {
      id: "p2",
      author: "Ben",
      authorInitial: "B",
      avatarBg: "bg-[#EA5410]",
      content: "Review 2",
      timestamp: "1h ago",
      likes: 1,
      hasLiked: false,
      comments: [],
      taggedRestaurant: "Favorite Store",
      engagementScore: 10,
    },
  ];

  const ranked = applyPersonalizedFeedRanking(
    posts,
    {
      dismissedPostIds: [],
      reportedPostIds: [],
      dislikedRestaurants: { "disliked store": 2 },
      likedRestaurants: { "favorite store": 2 },
    },
    "trending"
  );

  assert.equal(ranked[0].id, "p2");
  assert.equal(ranked[1].id, "p1");
});

test("Root layout mounts global PromptProvider for system-wide floating dimmed error prompts", () => {
  const layoutSource = fs.readFileSync(path.join(process.cwd(), "app/_layout.tsx"), "utf8");
  const promptContextSource = fs.readFileSync(
    path.join(process.cwd(), "context/PromptContext.tsx"),
    "utf8"
  );
  const discoverSource = fs.readFileSync(
    path.join(process.cwd(), "app/(mobile)/(tabs)/discover.tsx"),
    "utf8"
  );

  assert.equal(layoutSource.includes("PromptProvider"), true);
  assert.equal(promptContextSource.includes("FloatingErrorModal"), true);
  assert.equal(promptContextSource.includes("Alert.alert ="), true);
  assert.equal(discoverSource.includes("Alert.alert"), false);
  assert.equal(discoverSource.includes("usePrompt"), true);
});

