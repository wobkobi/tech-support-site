// src/features/social/lib/open-post.server.ts
// Server-side loader for the composer's open post and everything around it. The shapes it
// returns live in open-post-types.ts, which client components import.

import "server-only";

import { insertDetailsOf } from "@/features/admin/lib/insertables";
import { promoWording } from "@/features/mailing/lib/context.server";
import { docHash, parseDesignDoc } from "@/features/social-design/lib/doc";
import { loadBoundValues } from "@/features/social-design/lib/load-bound.server";
import { PLATFORMS } from "@/features/social/lib/adapters.server";
import {
  designEmailPicture,
  loadPostEmail,
  type EmailPicture,
} from "@/features/social/lib/email-step.server";
import { IS_CONTENT } from "@/features/social/lib/filters";
import { loadPostStats } from "@/features/social/lib/insights/analytics.server";
import type { OpenPost, PostDesign } from "@/features/social/lib/open-post-types";
import { SOCIAL_PLATFORMS, type SocialPlatformKey } from "@/features/social/lib/platforms";
import { toPostRow } from "@/features/social/lib/post-row";
import { aiConfigured } from "@/shared/lib/ai/json-completion";
import { canUploadImages } from "@/shared/lib/image-upload";
import { prisma } from "@/shared/lib/prisma";
import { getSettings } from "@/shared/lib/settings/get-settings";
import { getSiteUrl } from "@/shared/lib/site-url";
import type { SocialPost } from "@prisma/client";

/**
 * The design last linked to a post, whether the post still shows its pictures, and its wide
 * picture for email.
 * @param post - Post as stored.
 * @returns Linked design and email picture, each null when there's none.
 */
async function linkedDesign(
  post: SocialPost,
): Promise<{ design: PostDesign | null; emailPicture: EmailPicture | null }> {
  const design = await prisma.socialDesign.findFirst({
    where: { postId: post.id, isTemplate: false },
    orderBy: { updatedAt: "desc" },
  });
  if (!design) return { design: null, emailPicture: null };
  const parsed = parseDesignDoc(design.doc);
  if ("error" in parsed) return { design: { id: design.id, stale: true }, emailPicture: null };
  const bound = await loadBoundValues();
  const hash = docHash(parsed.doc, bound);
  const feed = design.renders.find((r) => r.format === "feed-4x5");
  return {
    design: {
      id: design.id,
      stale: !feed || feed.docHash !== hash || post.imageUrl !== feed.url,
    },
    emailPicture: designEmailPicture(design, bound),
  };
}

/**
 * Loads the composer's data for a post.
 * @param post - Post as stored.
 * @returns Composer data.
 */
export async function loadOpenPost(post: SocialPost): Promise<OpenPost> {
  const [{ promo }, linked, { identity, social }, { design, emailPicture }, email, source, stats] =
    await Promise.all([
      promoWording(post.promoId),
      post.promoId
        ? prisma.promo.findUnique({ where: { id: post.promoId }, select: { title: true } })
        : Promise.resolve(null),
      getSettings(),
      linkedDesign(post),
      loadPostEmail(post),
      post.sourceId
        ? prisma.socialPost.findFirst({
            where: { id: post.sourceId, ...IS_CONTENT },
            select: { id: true, name: true },
          })
        : Promise.resolve(null),
      post.isContent ? Promise.resolve(null) : loadPostStats(new Date(), post),
    ]);
  return {
    post: toPostRow(post),
    promo,
    promoTitle: linked?.title ?? null,
    canUpload: canUploadImages(),
    missingEnv: Object.fromEntries(
      SOCIAL_PLATFORMS.map((p) => [p, PLATFORMS[p].missingEnv()]),
    ) as Record<SocialPlatformKey, string[]>,
    details: insertDetailsOf(identity, getSiteUrl()),
    design,
    captionAi: aiConfigured()
      ? { hashtags: social.brand.hashtagsOn, emoji: social.brand.emojiOn }
      : null,
    email,
    emailSkipped: post.emailSkipped === true,
    emailPicture,
    watermark: social.watermark,
    source,
    stats,
  };
}
