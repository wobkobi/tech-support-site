// src/app/api/reviews/route.ts
// API routes for reviews with verification support.

import { parseObjectId, parseString } from "@/features/business/lib/validation";
import { sendOwnerPush } from "@/features/notifications/lib/push";
import { fillBlankContactDetails } from "@/features/reviews/lib/contact-details.server";
import { sendOwnerReviewNotification } from "@/features/reviews/lib/email";
import { revalidateReviewPaths } from "@/features/reviews/lib/revalidate";
import { parseReviewName, reviewTextError } from "@/features/reviews/lib/validation";
import { errorResponse } from "@/shared/lib/api-response";
import { normaliseEmailOrNull } from "@/shared/lib/normalise-email";
import { normaliseContactPhone } from "@/shared/lib/normalise-phone";
import { prisma as prismaClient } from "@/shared/lib/prisma";
import { rateLimitOrReject } from "@/shared/lib/rate-limit";
import { getSettings } from "@/shared/lib/settings/get-settings";
import { NextRequest, NextResponse } from "next/server";

/**
 * Factory for reviews API handlers, allows dependency injection of Prisma client.
 * @param prisma - Prisma client instance to use for DB operations.
 * @returns Handlers for GET (and optionally POST).
 */
export function createReviewsHandlers(prisma = prismaClient): {
  GET: () => Promise<NextResponse>;
} {
  return {
    /**
     * Handles GET requests for reviews.
     * @returns JSON response with approved reviews or error.
     */
    async GET(): Promise<NextResponse> {
      try {
        const reviews = await prisma.review.findMany({
          where: { status: "approved" },
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            text: true,
            firstName: true,
            lastName: true,
            isAnonymous: true,
            verified: true,
            createdAt: true,
          },
        });
        return NextResponse.json({ reviews });
      } catch (error) {
        console.error("[reviews] GET error:", error);
        return NextResponse.json({ reviews: [] }, { status: 500 });
      }
    },
  };
}

// Default export for Next.js API route
export const GET = createReviewsHandlers().GET;

/**
 * POST /api/reviews - submit a review through a personal review link. The booking or contact
 * token must resolve to a live record; anything else is refused with a 403 before any owner
 * email or push goes out.
 * @param request - Review text, optional names, and the link's verification fields.
 * @returns `{ ok, id, verified, status }` (201), or an error.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const limited = rateLimitOrReject(request, "reviews-post", 5, 60_000);
  if (limited) return limited;

  const prisma = prismaClient;
  try {
    // Fields are typed unknown: the body is untrusted, and each is checked below.
    const body = (await request.json()) as {
      text?: unknown;
      firstName?: unknown;
      lastName?: unknown;
      isAnonymous?: unknown;
      bookingId?: unknown;
      contactId?: unknown;
      reviewToken?: unknown;
      contactEmail?: unknown;
      contactPhone?: unknown;
    };

    const textErr = reviewTextError(body.text);
    if (textErr) return errorResponse(textErr, 400);
    const text = (body.text as string).trim();

    const first = parseReviewName(body.firstName, "First name");
    if (first.error !== null) return errorResponse(first.error, 400);
    const last = parseReviewName(body.lastName, "Last name");
    if (last.error !== null) return errorResponse(last.error, 400);
    const firstName = first.name || null;
    const lastName = last.name || null;
    if (body.isAnonymous !== undefined && typeof body.isAnonymous !== "boolean") {
      return errorResponse("Invalid anonymous setting.", 400);
    }
    const isAnonymous = body.isAnonymous ?? false;

    if (!isAnonymous && !firstName) {
      return NextResponse.json(
        { error: "First name required unless posting anonymously." },
        { status: 400 },
      );
    }

    // Read before any claim below, so a failed read leaves nothing to undo.
    const { reviews: reviewSettings, comms } = await getSettings();

    let verified = false;
    let bookingId: string | null = null;
    let customerRef: string | null = null;
    let autoContactId: string | null = null;
    // Undoes the "reviewed" stamp if the review then can't be saved, so the link still
    // offers the form rather than an empty "edit your review".
    let releaseClaim: (() => Promise<unknown>) | null = null;
    /**
     * The one-review-per-link refusal.
     * @returns A 409 pointing them at their review link.
     */
    const alreadyReviewed = (): NextResponse =>
      errorResponse("You've already left a review - open your review link to edit it.", 409);

    // Validate before any reaches a `where`: Prisma accepts a filter object in place of
    // a scalar, which would let a caller match a booking without its token.
    const claimedToken = parseString(body.reviewToken);
    const claimedBookingId = parseObjectId(body.bookingId);
    const claimedContactId = parseObjectId(body.contactId);

    // Verify against a real booking
    if (claimedBookingId && claimedToken) {
      const booking = await prisma.booking.findFirst({
        where: { id: claimedBookingId, reviewToken: claimedToken },
      });

      if (booking) {
        // One review per booking; edits go through PATCH.
        const existing = await prisma.review.findFirst({
          where: { bookingId: booking.id },
          select: { id: true },
        });
        if (existing) return alreadyReviewed();
        // Claimed before the review is written: of two quick submits, only one gets past.
        const claim = await prisma.booking.updateMany({
          where: {
            id: booking.id,
            OR: [{ reviewSubmittedAt: null }, { reviewSubmittedAt: { isSet: false } }],
          },
          data: { reviewSubmittedAt: new Date() },
        });
        if (claim.count === 0) return alreadyReviewed();
        /**
         * Clears the booking's reviewed stamp.
         * @returns The cleared booking.
         */
        releaseClaim = () =>
          prisma.booking.update({ where: { id: booking.id }, data: { reviewSubmittedAt: null } });
        verified = true;
        bookingId = booking.id;
        customerRef = booking.reviewToken;
        // Best-effort link to a live Contact by email; unmatched reviews are linked
        // later by matchReviewsToContacts.
        try {
          const bookingEmail = booking.email.toLowerCase();
          const contact = await prisma.contact.findFirst({
            where: {
              OR: [
                { email: { equals: bookingEmail, mode: "insensitive" } },
                { altEmails: { has: bookingEmail } },
              ],
              deletedAt: null,
            },
            select: { id: true },
          });
          if (contact) autoContactId = contact.id;
        } catch {
          // best-effort
        }
      }
    }

    // Contact-level link: the token may be primary or inherited from a merge (altReviewTokens).
    if (!verified && claimedContactId && claimedToken) {
      const contact = await prisma.contact.findFirst({
        where: {
          id: claimedContactId,
          OR: [{ reviewToken: claimedToken }, { altReviewTokens: { has: claimedToken } }],
          deletedAt: null,
        },
        select: { id: true },
      });

      if (contact) {
        // One review per contact; edits go through PATCH.
        const existing = await prisma.review.findFirst({
          where: { contactId: contact.id },
          select: { id: true },
        });
        if (existing) return alreadyReviewed();
        const claim = await prisma.contact.updateMany({
          where: {
            id: contact.id,
            OR: [{ reviewLinkSubmittedAt: null }, { reviewLinkSubmittedAt: { isSet: false } }],
          },
          data: { reviewLinkSubmittedAt: new Date() },
        });
        if (claim.count === 0) return alreadyReviewed();
        /**
         * Clears the contact's reviewed stamp.
         * @returns The cleared contact.
         */
        releaseClaim = () =>
          prisma.contact.update({
            where: { id: contact.id },
            data: { reviewLinkSubmittedAt: null },
          });
        verified = true;
        customerRef = claimedToken;
        autoContactId = contact.id;
      }
    }

    // No live booking or contact behind the link: refuse, so nothing is saved and the owner
    // isn't emailed or pushed. Matches the /review page, which shows no form without a link.
    if (!verified) {
      console.warn(
        "[reviews] submission refused: no live booking or contact for the token (bookingId=%s, contactId=%s).",
        claimedBookingId,
        claimedContactId,
      );
      return errorResponse(
        "I couldn't match this review to your review link. Please open the link from your email again, or get in touch and I'll send you a fresh one.",
        403,
      );
    }

    // Verified reviews auto-approve only when the operator opts in.
    const status = reviewSettings.autoApproveVerified ? "approved" : "pending";

    let review;
    try {
      review = await prisma.review.create({
        data: {
          text,
          firstName: isAnonymous ? null : firstName,
          lastName: isAnonymous ? null : lastName,
          isAnonymous,
          verified,
          bookingId,
          customerRef,
          contactId: autoContactId,
          status,
        },
      });
    } catch (error) {
      await releaseClaim?.().catch((err: unknown) =>
        console.error("[reviews] Couldn't clear the reviewed stamp after a failed save:", err),
      );
      throw error;
    }

    // Shared helper covers every review surface, including the home-page marquee.
    revalidateReviewPaths();

    const contactEmail = normaliseEmailOrNull(
      typeof body.contactEmail === "string" ? body.contactEmail : null,
    );
    const contactPhone = normaliseContactPhone(
      typeof body.contactPhone === "string" ? body.contactPhone : null,
    );
    if (autoContactId) {
      await fillBlankContactDetails(autoContactId, { email: contactEmail, phone: contactPhone });
    }

    // Awaited: Vercel freezes the instance after the response. Swallows its own errors.
    await sendOwnerReviewNotification({
      id: review.id,
      text: review.text,
      firstName: review.firstName,
      lastName: review.lastName,
      isAnonymous: review.isAnonymous,
      verified,
      status,
      contactEmail,
      contactPhone,
    });

    if (comms.pushOnReview) {
      await sendOwnerPush({
        title: "New review",
        // Reviews carry no rating field, so report approval state - never stars.
        body: `${review.firstName ?? "Someone"} - ${
          status === "approved" ? "published" : "waiting on approval"
        }`,
        url: "/admin/reviews",
        tag: `review-${review.id}`,
      });
    }

    // `status` tells the thank-you screen whether the review is live yet.
    return NextResponse.json({ ok: true, id: review.id, verified, status }, { status: 201 });
  } catch (error) {
    console.error("[reviews] POST error:", error);
    return errorResponse("Failed to submit review.", 500);
  }
}
