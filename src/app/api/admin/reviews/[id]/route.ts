// src/app/api/admin/reviews/[id]/route.ts
// Admin API for approving, revoking and deleting reviews.

import { findOrCreateContactByEmail } from "@/features/contacts/lib/find-or-create";
import { revalidateReviewPaths } from "@/features/reviews/lib/revalidate";
import { errorResponse } from "@/shared/lib/api-response";
import { isAdminRequest } from "@/shared/lib/auth";
import { prisma } from "@/shared/lib/prisma";
import { NextRequest, NextResponse } from "next/server";

/**
 * PATCH /api/admin/reviews/[id] - admin-auth gated.
 * `{ action: "approve" | "revoke" }` moderates (approve also best-effort links a Contact);
 * `{ contactId: string | null }` sets the link directly.
 * @param request - Incoming request.
 * @param params - Route segment params wrapper.
 * @param params.params - Promise resolving to the route segment containing the review ID.
 * @returns JSON response.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  if (!(await isAdminRequest(request))) {
    return errorResponse("Unauthorized", 401);
  }

  const body = (await request.json().catch(() => null)) as {
    action?: string;
    contactId?: string | null;
  } | null;
  if (!body) {
    return errorResponse("Invalid request body.", 400);
  }

  // Contact-link flow.
  if ("contactId" in body) {
    const { id } = await params;
    const newContactId = body.contactId ?? null;

    try {
      // No FK enforcement in MongoDB, so require a live contact when linking.
      if (newContactId) {
        const target = await prisma.contact.findFirst({
          where: { id: newContactId, deletedAt: null },
          select: { id: true },
        });
        if (!target) {
          return errorResponse("Contact not found.", 404);
        }
      }
      await prisma.review.update({
        where: { id },
        data: { contactId: newContactId },
      });
      return NextResponse.json({ ok: true });
    } catch (error) {
      console.error("[admin/reviews] PATCH contactId error for %s:", id, error);
      return errorResponse("Failed to update review", 500);
    }
  }

  const { action } = body;
  if (action !== "approve" && action !== "revoke") {
    return errorResponse("Invalid action", 400);
  }

  const { id } = await params;

  try {
    // Fetch the review before updating to keep source info for the auto-link.
    const review = await prisma.review.findUnique({
      where: { id },
      select: {
        bookingId: true,
        customerRef: true,
        contactId: true,
        firstName: true,
        lastName: true,
      },
    });

    await prisma.review.update({
      where: { id },
      data: { status: action === "approve" ? "approved" : "pending" },
    });

    let linkedContactId = review?.contactId ?? null;

    // Auto-link review to a Contact on approve (best-effort, non-fatal).
    if (action === "approve" && review && !review.contactId) {
      try {
        let email: string | null = null;
        let contactName: string | null = null;
        let directContactId: string | null = null;

        if (review.bookingId) {
          const booking = await prisma.booking.findUnique({
            where: { id: review.bookingId },
            select: { email: true, name: true },
          });
          email = booking?.email ?? null;
          contactName = booking?.name ?? null;
        } else if (review.customerRef) {
          // Standalone reviews carry the magic-link token (possibly a merge-inherited alt).
          const linkedContact = await prisma.contact.findFirst({
            where: {
              OR: [
                { reviewToken: review.customerRef },
                { altReviewTokens: { has: review.customerRef } },
              ],
              deletedAt: null,
            },
            select: { id: true },
          });
          directContactId = linkedContact?.id ?? null;
        }

        if (directContactId) {
          await prisma.review.update({
            where: { id },
            data: { contactId: directContactId },
          });
          linkedContactId = directContactId;
        } else if (email) {
          const fallbackName =
            [review.firstName, review.lastName].filter(Boolean).join(" ") || "Unknown";
          const { contact } = await findOrCreateContactByEmail(email, {
            name: contactName ?? fallbackName,
          });
          await prisma.review.update({
            where: { id },
            data: { contactId: contact.id },
          });
          linkedContactId = contact.id;
        }
      } catch (err) {
        console.error("[admin/reviews] Auto-link contact failed for review %s:", id, err);
      }
    }

    // Trigger ISR revalidation so public pages update immediately
    revalidateReviewPaths();

    // Hand back the link so the admin card can drop its "Link contact" prompt without a reload.
    const linked = linkedContactId
      ? await prisma.contact
          .findUnique({ where: { id: linkedContactId }, select: { id: true, name: true } })
          .catch(() => null)
      : null;
    return NextResponse.json({
      ok: true,
      contactId: linked?.id ?? null,
      contactName: linked?.name ?? null,
    });
  } catch (error) {
    console.error("[admin/reviews] PATCH error for %s:", id, error);
    return errorResponse("Failed to update review", 500);
  }
}

/**
 * DELETE /api/admin/reviews/[id]
 * Permanently deletes a review.
 * @param request - Incoming request.
 * @param params - Route segment params wrapper.
 * @param params.params - Promise resolving to the route segment containing the review ID.
 * @returns JSON response.
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  if (!(await isAdminRequest(request))) {
    return errorResponse("Unauthorized", 401);
  }

  const { id } = await params;

  try {
    const review = await prisma.review.findUnique({
      where: { id },
      select: { bookingId: true, contactId: true },
    });
    await prisma.review.delete({ where: { id } });

    // Clear the source's "submitted" flag unless another review still references it.
    if (review?.bookingId) {
      const others = await prisma.review.count({ where: { bookingId: review.bookingId } });
      if (others === 0) {
        await prisma.booking
          .update({ where: { id: review.bookingId }, data: { reviewSubmittedAt: null } })
          .catch(() => null);
      }
    }
    if (review?.contactId) {
      const others = await prisma.review.count({ where: { contactId: review.contactId } });
      if (others === 0) {
        await prisma.contact
          .update({ where: { id: review.contactId }, data: { reviewLinkSubmittedAt: null } })
          .catch(() => null);
      }
    }

    // Trigger ISR revalidation so public pages update immediately
    revalidateReviewPaths();

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[admin/reviews] DELETE error for %s:", id, error);
    return errorResponse("Failed to delete review", 500);
  }
}
