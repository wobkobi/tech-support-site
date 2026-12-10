// src/features/social/lib/open-post-types.ts
// The shapes the composer's open post loader returns, apart from open-post.server.ts so client
// components can import them.

import type { InsertDetails } from "@/features/admin/lib/insertables";
import type { PromoWording } from "@/features/mailing/lib/render";
import type { EmailPicture, PostEmail } from "@/features/social/lib/email-step.server";
import type { PostStatsView } from "@/features/social/lib/insights/analytics.server";
import type { SocialPlatformKey } from "@/features/social/lib/platforms";
import type { SocialPostRow } from "@/features/social/lib/post-row";
import type { HashtagsDefault, WatermarkSettings } from "@/shared/lib/settings/types";

/** The post maker design linked to a post. */
export interface PostDesign {
  id: string;
  /** The picture no longer matches the design: the design or its live values changed, or it was swapped. */
  stale: boolean;
}

/** Write with AI's starting choices, from the brand profile. */
export interface CaptionAiSetup {
  hashtags: HashtagsDefault;
  emoji: boolean;
}

/** The content item a posting was made from. */
export interface PostingSource {
  id: string;
  name: string;
}

/** Everything the composer needs for one post. */
export interface OpenPost {
  post: SocialPostRow;
  promo: PromoWording | null;
  promoTitle: string | null;
  canUpload: boolean;
  missingEnv: Record<SocialPlatformKey, string[]>;
  details: InsertDetails;
  design: PostDesign | null;
  /** Null when no AI key is set, which hides Write with AI. */
  captionAi: CaptionAiSetup | null;
  /** The email linked to the post, either way round. */
  email: PostEmail | null;
  /** Email this too was turned down, so publishing doesn't offer it. */
  emailSkipped: boolean;
  /** The linked design's current wide picture, which Email this too can open with. */
  emailPicture: EmailPicture | null;
  /** How Add my logo marks a photo, and whether new uploads get it. */
  watermark: WatermarkSettings;
  /** The content item a posting came from; null for other posts, or once the item is deleted. */
  source: PostingSource | null;
  /** Its figures once it has gone out, for the Stats card; null before. */
  stats: PostStatsView | null;
}
