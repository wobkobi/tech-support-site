// src/features/social/lib/platforms.ts
// The platforms a post can go to, their labels, Google's post kinds and buttons, and each
// platform's text limit. No imports, so client components and the server share it.

/** Platforms a post can go to. */
export const SOCIAL_PLATFORMS = ["facebook", "instagram", "google"] as const;
export type SocialPlatformKey = (typeof SOCIAL_PLATFORMS)[number];

export const PLATFORM_LABEL: Record<SocialPlatformKey, string> = {
  facebook: "Facebook",
  instagram: "Instagram",
  google: "Google",
};

/** Google post kinds, mirroring the GooglePostType enum. */
export type GooglePostType = "STANDARD" | "OFFER" | "EVENT";
/** Google post buttons, mirroring the GooglePostCta enum. */
export type GooglePostCta = "BOOK" | "ORDER" | "SHOP" | "LEARN_MORE" | "SIGN_UP" | "CALL";

/** Google's button wording, in the order the composer lists them. */
export const GOOGLE_CTA_LABEL: Record<GooglePostCta, string> = {
  BOOK: "Book",
  ORDER: "Order online",
  SHOP: "Buy",
  LEARN_MORE: "Learn more",
  SIGN_UP: "Sign up",
  CALL: "Call now",
};

export const FACEBOOK_MAX_CHARS = 63_206;
export const INSTAGRAM_MAX_CHARS = 2_200;
// Not in Google's reference; the limit the Business Profile editor enforces.
export const GOOGLE_MAX_CHARS = 1_500;
