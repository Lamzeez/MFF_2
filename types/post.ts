/**
 * Social Foodie Feed Types for Mati FoodFinder
 */

export interface FeedComment {
  id: string;
  authorId?: string;
  author: string;
  authorAvatarUrl?: string;
  avatarColor: string;
  text: string;
  timestamp: string;
  createdAt?: string;
}

export interface SocialPost {
  id: string;
  authorId?: string;
  author: string;
  authorInitial: string;
  authorAvatarUrl?: string;
  avatarBg: string;
  roleBadge?: string;
  timestamp: string;
  content: string;
  rating?: number;
  taggedRestaurant?: string;
  taggedDish?: string;
  photoEmoji?: string;
  photoBg?: string;
  photoCaption?: string;
  imageUrl?: string;
  likes: number;
  hasLiked: boolean;
  comments: FeedComment[];
  createdAt?: string;
  engagementScore?: number;
  isTrending?: boolean;
  isPhotoVerified?: boolean;
  isPopularEatery?: boolean;
}
