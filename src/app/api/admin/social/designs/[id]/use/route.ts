// src/app/api/admin/social/designs/[id]/use/route.ts
// Hands a design's pictures to a social post (4:5 for Facebook and Instagram, 4:3 for
// Google), updating its linked draft or starting a new one.

import { parseObjectId } from "@/features/business/lib/validation";
import { placeholderProblem, usesPromo } from "@/features/social-design/lib/bound";
import { docHash, parseDesignDoc } from "@/features/social-design/lib/doc";
import { loadBoundState } from "@/features/social-design/lib/load-bound.server";
import {
  deleteUnusedMedia,
  writeKeepingUpdatedAt,
} from "@/features/social-design/lib/picture-store.server";
import { autoAltText } from "@/features/social-design/lib/pictures";
import { snapshotBeforeSave } from "@/features/social-design/lib/versions.server";
import { mediaUrlsOf } from "@/features/social/lib/media";
import { syncPostings, type PostingProblem } from "@/features/social/lib/postings.server";
import { defaultTargets } from "@/features/social/lib/targets";
import { errorResponse, okResponse } from "@/shared/lib/api-response";
import { isAdminRequest } from "@/shared/lib/auth";
import { prisma } from "@/shared/lib/prisma";
import type { DesignRender } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";

/** Route context. */
interface Ctx {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/admin/social/designs/[id]/use
 * @param request - Incoming request.
 * @param ctx - Route context.
 * @param ctx.params - Route params with the design id.
 * @returns JSON `{ postId, created, isContent, postingProblems? }` (postingProblems for a
 *   content item whose lined-up postings were updated), 409 when the pictures are out of date or
 *   would show a bracketed reminder like "[No promo running]".
 */
export async function POST(request: NextRequest, { params }: Ctx): Promise<NextResponse> {
  if (!(await isAdminRequest(request))) return errorResponse("Unauthorized", 401);
  const id = parseObjectId((await params).id);
  if (!id) return errorResponse("Design not found.", 404);
  const design = await prisma.socialDesign.findUnique({ where: { id } });
  if (!design) return errorResponse("Design not found.", 404);
  if (design.isTemplate) return errorResponse("Start a design from this template first.", 400);
  const parsed = parseDesignDoc(design.doc);
  if ("error" in parsed) return errorResponse(parsed.error, 400);
  const doc = parsed.doc;

  // Checked against current contact details and promo, so pictures are never stale.
  const { bound, promoId } = await loadBoundState();
  const placeholder = placeholderProblem(doc, bound, ["feed-4x5", "google-4x3"]);
  if (placeholder) return errorResponse(placeholder, 409);
  const hash = docHash(doc, bound);
  /**
   * A size's stored picture, when it matches the design as it is now.
   * @param format - Size.
   * @returns The picture, or null when missing or out of date.
   */
  const current = (format: string): DesignRender | null =>
    design.renders.find((r) => r.format === format && r.docHash === hash) ?? null;
  if (!doc.formats.includes("feed-4x5")) {
    return errorResponse(
      "Add the 4:5 size first: it's the picture Facebook and Instagram use.",
      400,
    );
  }
  const feed = current("feed-4x5");
  const google = doc.formats.includes("google-4x3") ? current("google-4x3") : null;
  if (!feed || (doc.formats.includes("google-4x3") && !google)) {
    return errorResponse("The pictures are out of date. Update them first.", 409);
  }

  const alt = (doc.altText.trim() || autoAltText(doc)).slice(0, 1000) || null;
  const caption = doc.caption.trim();

  const linked = design.postId
    ? await prisma.socialPost.findFirst({
        where: { id: design.postId, status: "draft", isPreset: false },
      })
    : null;
  // Facebook and Instagram drop their own pictures; Google takes the 4:3 one if present. A
  // replaced picture's pre-logo original goes with it, so removing the logo can't bring it back.
  const targets = (linked?.targets ?? defaultTargets()).map((t) => {
    if (t.platform === "google" && !google) return t;
    const own = t.platform === "google" ? google : null;
    return {
      ...t,
      imageUrl: own?.url ?? null,
      imageAlt: own ? alt : null,
      imageWidth: own?.width ?? null,
      imageHeight: own?.height ?? null,
      imageOriginalUrl: null,
      cropApprovedFor: null,
    };
  });
  // Promo words in the picture tie the post to that promo, so publishing stops (and schedules
  // retire it) once the promo ends. The hash match means the picture shows the promo running now.
  const promo = usesPromo(doc) && promoId ? { promoId } : {};
  const picture = {
    imageUrl: feed.url,
    imageAlt: alt,
    imageWidth: feed.width,
    imageHeight: feed.height,
    imageOriginalUrl: null,
    targets,
    ...promo,
  };

  let postId: string;
  let postingProblems: PostingProblem[] | undefined;
  if (linked) {
    const updated = await prisma.socialPost.update({
      where: { id: linked.id },
      // The caption only fills an empty post: words already written there stay. A posting
      // given a new picture by hand stops following its content item.
      data: {
        ...picture,
        ...(linked.body.trim() ? {} : { body: caption }),
        ...(linked.sourceId ? { detached: true } : {}),
      },
    });
    postId = linked.id;
    // A content item's lined-up postings take the new picture too, as an edit would give them.
    if (updated.isContent) postingProblems = await syncPostings(updated);
  } else {
    const created = await prisma.socialPost.create({
      data: { name: design.name, body: caption, ...picture },
    });
    postId = created.id;
  }

  await writeKeepingUpdatedAt(id, () => ({ postId }));
  await snapshotBeforeSave(id, true).catch((error: unknown) =>
    console.error("[social-design] %s version copy failed:", id, error),
  );
  if (linked) await deleteUnusedMedia(mediaUrlsOf(linked));
  return okResponse({
    postId,
    created: !linked,
    isContent: linked?.isContent === true,
    ...(postingProblems ? { postingProblems } : {}),
  });
}
