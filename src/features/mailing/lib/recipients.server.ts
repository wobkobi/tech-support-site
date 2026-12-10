// src/features/mailing/lib/recipients.server.ts
// Loads the mailing-list pool and opt-outs from the database and runs the pure selection in
// recipients.ts.

import "server-only";

import type { CampaignAudience } from "@/features/mailing/lib/audience";
import {
  selectRecipients,
  type Recipient,
  type RecipientSelection,
} from "@/features/mailing/lib/recipients";
import { prisma } from "@/shared/lib/prisma";

/**
 * Each live contact's latest site review, matched by contactId or by customerRef against
 * the contact's current or merged review tokens.
 * @param contactIds - Only these contacts; omitted for everyone.
 * @returns Map from contact id to review text.
 */
export async function loadReviewTexts(contactIds?: string[]): Promise<Map<string, string>> {
  const [reviews, contacts] = await Promise.all([
    prisma.review.findMany({
      orderBy: { createdAt: "desc" },
      select: { text: true, contactId: true, customerRef: true },
    }),
    prisma.contact.findMany({
      where: { deletedAt: null, ...(contactIds ? { id: { in: contactIds } } : {}) },
      select: { id: true, reviewToken: true, altReviewTokens: true },
    }),
  ]);
  const live = new Set(contacts.map((c) => c.id));
  const byToken = new Map<string, string>();
  for (const c of contacts) {
    for (const token of [c.reviewToken, ...c.altReviewTokens]) {
      if (token) byToken.set(token, c.id);
    }
  }
  const texts = new Map<string, string>();
  // Newest first, so the first text a contact meets is their latest.
  for (const review of reviews) {
    const owners = [
      review.contactId,
      review.customerRef ? byToken.get(review.customerRef) : undefined,
    ];
    for (const id of owners) {
      if (id && live.has(id) && !texts.has(id)) texts.set(id, review.text);
    }
  }
  return texts;
}

/**
 * Loads live contacts and opt-outs for the audience, then runs {@link selectRecipients}.
 * @param excludedIds - Contact ids unticked in the send dialog.
 * @param audience - Who the email goes to.
 * @returns The three groups, each sorted by name.
 */
export async function loadRecipients(
  excludedIds: string[] = [],
  audience: CampaignAudience = "everyone",
): Promise<RecipientSelection> {
  const reviewers = audience === "site_reviewers";
  const [pool, optOuts, reviewAskOptOuts, reviewTexts] = await Promise.all([
    prisma.contact.findMany({
      where: { deletedAt: null, email: { not: null } },
      select: { id: true, name: true, email: true, altEmails: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.emailOptOut.findMany({ select: { email: true, contactId: true, source: true } }),
    reviewers ? prisma.reviewAskOptOut.findMany({ select: { email: true, contactId: true } }) : [],
    reviewers ? loadReviewTexts() : null,
  ]);
  const selection = selectRecipients(
    pool,
    [...optOuts, ...reviewAskOptOuts],
    new Set(excludedIds),
    reviewTexts ? new Set(reviewTexts.keys()) : undefined,
  );
  /**
   * Alphabetical order by name.
   * @param a - First recipient.
   * @param b - Second recipient.
   * @returns Sort comparison.
   */
  const byName = (a: Recipient, b: Recipient): number => a.name.localeCompare(b.name);
  selection.recipients.sort(byName);
  selection.excluded.sort(byName);
  selection.optedOut.sort(byName);
  return selection;
}
