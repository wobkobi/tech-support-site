// src/features/reviews/lib/review-ask-coverage.server.ts
// One read of every review-ask stamp and opt-out, for the admin surfaces that ask "who has
// been asked" across the whole contact book. Match rows with lastReviewAskAt and optOutCovers.

import "server-only";

import type { ReviewAskStamps } from "@/features/reviews/lib/review-ask-rules";
import { prisma } from "@/shared/lib/prisma";

/** Every stamped ask plus both opt-out lists, newest asks first. */
export interface ReviewAskIndex extends ReviewAskStamps {
  invoices: {
    id: string;
    contactId: string | null;
    clientEmail: string;
    reviewLinkSentAt: Date | null;
  }[];
  bookings: {
    id: string;
    name: string;
    email: string;
    reviewSentAt: Date | null;
    reviewSubmittedAt: Date | null;
    reviewToken: string | null;
  }[];
  reviewOptOuts: { email: string; contactId: string | null }[];
  mailingOptOuts: { email: string; contactId: string | null }[];
}

/**
 * Loads the invoice and booking ask stamps and both opt-out lists. The contact's own stamp
 * (Contact.reviewLinkSentAt) rides on the contact row each caller already reads. Not capped:
 * a cut-off list would quietly mark asked people as never asked.
 * @returns The index.
 */
export async function loadReviewAskIndex(): Promise<ReviewAskIndex> {
  const [invoices, bookings, reviewOptOuts, mailingOptOuts] = await Promise.all([
    prisma.invoice.findMany({
      where: { reviewLinkSentAt: { not: null } },
      orderBy: { reviewLinkSentAt: "desc" },
      select: { id: true, contactId: true, clientEmail: true, reviewLinkSentAt: true },
    }),
    prisma.booking.findMany({
      where: { reviewSentAt: { not: null } },
      orderBy: { reviewSentAt: "desc" },
      select: {
        id: true,
        name: true,
        email: true,
        reviewSentAt: true,
        reviewSubmittedAt: true,
        reviewToken: true,
      },
    }),
    prisma.reviewAskOptOut.findMany({ select: { email: true, contactId: true } }),
    prisma.emailOptOut.findMany({ select: { email: true, contactId: true } }),
  ]);
  return { invoices, bookings, reviewOptOuts, mailingOptOuts };
}
