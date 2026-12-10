// src/app/api/reviews/[id]/route.ts
// PATCH /api/reviews/[id] - lets a customer edit their review through their review link. The
// edit goes back through the same approval rule as a new review.

import { fillBlankContactDetails } from "@/features/reviews/lib/contact-details.server";
import { revalidateReviewPaths } from "@/features/reviews/lib/revalidate";
import { parseReviewName, reviewTextError } from "@/features/reviews/lib/validation";
import { errorResponse } from "@/shared/lib/api-response";
import { normaliseEmailOrNull } from "@/shared/lib/normalise-email";
import { normaliseContactPhone } from "@/shared/lib/normalise-phone";
import { prisma } from "@/shared/lib/prisma";
import { rateLimitOrReject } from "@/shared/lib/rate-limit";
import { getSettings } from "@/shared/lib/settings/get-settings";
import { NextRequest, NextResponse } from "next/server";

/**
 * PATCH /api/reviews/[id] - Allows a customer to edit their review.
 * @param request - The incoming request with review data and customerRef.
 * @param root0 - Route context.
 * @param root0.params - Resolved route params containing the review ID.
 * @returns `{ ok, status, previousStatus }` so the form can say whether the review is live,
 *   or an error.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const limited = rateLimitOrReject(request, "review-edit", 5, 60_000);
  if (limited) return limited;

  try {
    const { id } = await params;
    const body = (await request.json()) as Record<string, unknown>;
    const { text, firstName, lastName, isAnonymous, customerRef } = body;

    // Same text and name rules as the create path, so a review accepted on submit can
    // always be edited.
    const textErr = reviewTextError(text);
    if (textErr) return errorResponse(textErr, 400);
    const first = parseReviewName(firstName, "First name");
    if (first.error !== null) return errorResponse(first.error, 400);
    const last = parseReviewName(lastName, "Last name");
    if (last.error !== null) return errorResponse(last.error, 400);
    const cleanFirst = first.name;
    const cleanLast = last.name;
    // A string like "false" is truthy, so a loose check would publish the review as Anonymous.
    if (isAnonymous !== undefined && typeof isAnonymous !== "boolean") {
      return errorResponse("Invalid anonymous setting.", 400);
    }
    if (!isAnonymous && !cleanFirst) {
      return errorResponse("First name required unless posting anonymously.", 400);
    }

    // Find review and check customerRef
    const review = await prisma.review.findUnique({ where: { id } });
    if (!review) {
      console.error("[PATCH] Not found: returning 404");
      return errorResponse("Review not found.", 404);
    }
    // Authorised when the supplied ref matches the review's stored ref, OR when
    // it is one of the linked contact's tokens (primary or merge-inherited alt)
    // - a person editing via a different link of theirs is still the same person.
    const directMatch = !!review.customerRef && review.customerRef === customerRef;
    let contactTokenMatch = false;
    if (!directMatch && review.contactId && typeof customerRef === "string" && customerRef) {
      const owner = await prisma.contact.findFirst({
        where: {
          id: review.contactId,
          OR: [{ reviewToken: customerRef }, { altReviewTokens: { has: customerRef } }],
        },
        select: { id: true },
      });
      contactTokenMatch = !!owner;
    }
    if (!directMatch && !contactTokenMatch) {
      console.error("[PATCH] Unauthorized: returning 403");
      return errorResponse(
        "I couldn't match this review to your review link. Please open the link from your email again, or get in touch and I'll send you a fresh one.",
        403,
      );
    }

    // Same approval rule as POST, but only a review that is live now stays live: a pending one
    // may have been taken down by the operator, and an edit mustn't republish it.
    const { reviews: reviewSettings } = await getSettings();
    const status =
      review.status === "approved" && review.verified && reviewSettings.autoApproveVerified
        ? "approved"
        : "pending";
    const updated = await prisma.review.update({
      where: { id },
      data: {
        text: (text as string).trim(),
        firstName: isAnonymous ? null : cleanFirst,
        lastName: isAnonymous ? null : cleanLast || null,
        isAnonymous: isAnonymous === true,
        status,
      },
    });

    // Refresh the public pages now rather than after the 24h cache TTL: the text changed, and a
    // pending edit has to drop off the marquee and /reviews.
    revalidateReviewPaths();

    const contactEmail = normaliseEmailOrNull(
      typeof body.contactEmail === "string" ? body.contactEmail : null,
    );
    const contactPhone = normaliseContactPhone(
      typeof body.contactPhone === "string" ? body.contactPhone : null,
    );
    if (updated.contactId) {
      await fillBlankContactDetails(updated.contactId, {
        email: contactEmail,
        phone: contactPhone,
      });
    }

    // Awaited, not detached: Vercel freezes the instance once the response is sent, and a
    // detached rejection escapes this try/catch entirely.
    try {
      const { sendOwnerReviewNotification } = await import("@/features/reviews/lib/email");
      await sendOwnerReviewNotification({
        id: updated.id,
        text: updated.text,
        firstName: updated.firstName,
        lastName: updated.lastName,
        isAnonymous: updated.isAnonymous,
        verified: !!updated.verified,
        status,
        edited: true,
        contactEmail,
        contactPhone,
      });
    } catch (e) {
      console.warn("[PATCH] Failed to send owner notification after edit", e);
    }

    return NextResponse.json({ ok: true, status, previousStatus: review.status }, { status: 200 });
  } catch (error) {
    console.error("[reviews] PATCH error:", error);
    return errorResponse("Failed to update review.", 500);
  }
}
