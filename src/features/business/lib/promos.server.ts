// src/features/business/lib/promos.server.ts
// Server-only promo lookups: the Prisma queries, eligibility limits and the cached active promo.
// The cache is busted by admin writes, a redemption on a capped promo or the publish cron's
// refreshPromoCacheAtBoundary. The pure rules and wording live in promo-rules.ts.

import "server-only";

import {
  hasRecurringWindow,
  jobBookedAt,
  matchesRecurringWindow,
  normalisePromoCode,
  resolutionInstants,
  type ActivePromo,
  type PromoContext,
} from "@/features/business/lib/promo-rules";
import { normaliseEmail } from "@/shared/lib/normalise-email";
import { prisma } from "@/shared/lib/prisma";
import type { Prisma, Promo } from "@prisma/client";
import { revalidateTag, unstable_cache } from "next/cache";

/** Cache tag invalidated by the promo CRUD routes. */
export const ACTIVE_PROMO_TAG = "active-promo";

/** Ordering for every promo lookup: highest priority wins, then newest. */
export const PROMO_ORDER = [{ priority: "desc" as const }, { createdAt: "desc" as const }];

/**
 * Maps a database row to the plain cross-app shape. One copy, so a new column
 * can't reach only some of the lookups.
 * @param row - The promo row as stored.
 * @returns The promo in its cross-app shape.
 */
function toActivePromo(row: Promo): ActivePromo {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    startAt: row.startAt.toISOString(),
    endAt: row.endAt.toISOString(),
    kind: row.kind,
    code: row.code,
    discountType: row.discountType,
    flatHourlyRate: row.flatHourlyRate,
    percentDiscount: row.percentDiscount,
    fixedAmount: row.fixedAmount,
    travelPercent: row.travelPercent,
    minSpend: row.minSpend,
    tiers: row.tiers.map((t) => ({
      minSpend: t.minSpend,
      flatHourlyRate: t.flatHourlyRate,
      percentDiscount: t.percentDiscount,
      fixedAmount: t.fixedAmount,
      travelPercent: t.travelPercent,
    })),
    activeWeekdays: row.activeWeekdays,
    activeFromMinute: row.activeFromMinute,
    activeToMinute: row.activeToMinute,
    customerLimited: row.newCustomersOnly || row.perCustomerLimit != null,
    newCustomersOnly: row.newCustomersOnly,
    perCustomerLimit: row.perCustomerLimit,
    lockedDeltas: row.lockedDeltas.map((d) => ({ label: d.label, hourlyDelta: d.hourlyDelta })),
  };
}

/**
 * Promos of one kind that are switched on and inside their start and end dates.
 * @param kind - Promo kind to match.
 * @param now - The instant to test against.
 * @returns Prisma where clause.
 */
export function inWindowWhere(kind: "automatic" | "code", now: Date): Prisma.PromoWhereInput {
  return { isActive: true, kind, startAt: { lte: now }, endAt: { gt: now } };
}

/**
 * The redemptions that use up a promo's caps. A $0 settlement gave nothing, and a booking-time
 * row for a promo with a spend floor or tiers isn't earned until an invoice settles it.
 * Null and unset are matched separately: Mongo's null match misses an unset field.
 * @param promo - The promo whose caps are being counted.
 * @returns Prisma where clause over PromoRedemption.
 */
export function countedRedemptionsWhere(
  promo: Pick<Promo, "id" | "minSpend" | "tiers">,
): Prisma.PromoRedemptionWhereInput {
  const conditional = promo.minSpend != null || promo.tiers.length > 0;
  return {
    promoId: promo.id,
    AND: [
      {
        OR: [
          { discountValue: null },
          { discountValue: { isSet: false } },
          { discountValue: { gt: 0 } },
        ],
      },
      ...(conditional ? [{ invoiceId: { isSet: true } }, { invoiceId: { not: null } }] : []),
    ],
  };
}

/**
 * Whether a promo's total cap is used up.
 * @param promo - The promo row.
 * @returns True when it has a cap and the counted redemptions reach it.
 */
async function capReached(promo: Promo): Promise<boolean> {
  if (promo.maxRedemptions == null) return false;
  const used = await prisma.promoRedemption.count({ where: countedRedemptionsWhere(promo) });
  return used >= promo.maxRedemptions;
}

/**
 * The automatic promo the banner and /pricing advertise, uncached: the highest-priority one
 * inside its dates whose total cap isn't used up. Per-customer limits are left to the quote.
 * @param now - The instant to judge the dates at.
 * @returns The promo, or null.
 */
export async function loadAdvertisedPromo(now: Date = new Date()): Promise<ActivePromo | null> {
  const rows = await prisma.promo.findMany({
    where: inWindowWhere("automatic", now),
    orderBy: PROMO_ORDER,
  });
  for (const row of rows) {
    if (!(await capReached(row))) return toActivePromo(row);
  }
  return null;
}

/**
 * Cached {@link loadAdvertisedPromo}. Automatic only: every caller is a display surface. No
 * time-based revalidate, as it would become every public page's ISR interval;
 * {@link refreshPromoCacheAtBoundary} handles starts, ends and filled caps.
 * @returns Active automatic promo or null.
 */
export const getActivePromo = unstable_cache(
  async (): Promise<ActivePromo | null> => loadAdvertisedPromo(),
  ["active-promo"],
  { tags: [ACTIVE_PROMO_TAG], revalidate: false },
);

/**
 * One automatic promo by id, only while switched on, inside its window and under its cap.
 * Backs the "Email this promo" and post links; code promos are skipped as in {@link getActivePromo}.
 * @param id - Promo id.
 * @returns The promo, or null when it is missing, a code promo, off, outside its window or used up.
 */
export async function findAdvertisablePromo(id: string): Promise<ActivePromo | null> {
  const row = await prisma.promo.findFirst({
    where: { id, ...inWindowWhere("automatic", new Date()) },
  });
  return row && !(await capReached(row)) ? toActivePromo(row) : null;
}

/**
 * Whether any code promo is inside its dates, so the booking form only offers a code box
 * while one could work. Weekday/time windows are ignored: the booked slot may fall inside.
 * @returns True when at least one code promo is inside its start and end dates.
 */
export const hasActivePromoCode = unstable_cache(
  async (): Promise<boolean> => {
    const count = await prisma.promo.count({ where: inWindowWhere("code", new Date()) });
    return count > 0;
  },
  ["has-active-promo-code"],
  { tags: [ACTIVE_PROMO_TAG], revalidate: false },
);

/** Who a promo's per-customer limits are being judged against. */
interface CustomerIdentity {
  /** Contact row, when one exists. Redemptions are counted against this. */
  contactId: string | null;
  /** Every lowercased address for this customer; prior-booking checks key on these. */
  emails: string[];
}

/**
 * Works out who is being served from a contact id or the booking email. Matches like the
 * booking form's lookup (primary or alternate, soft-deleted excluded) and adds the contact's other addresses.
 * @param context - The resolution context.
 * @returns The contact id and every address that identifies the customer.
 */
async function resolveCustomer(context: PromoContext): Promise<CustomerIdentity> {
  const email = normaliseEmail(context.email);
  // Nothing to match on; an empty-address query could match a contact.
  if (!context.contactId && !email) return { contactId: null, emails: [] };

  const contact = await prisma.contact
    .findFirst({
      where: {
        deletedAt: null,
        ...(context.contactId
          ? { id: context.contactId }
          : {
              OR: [
                { email: { equals: email, mode: "insensitive" } },
                { altEmails: { has: email } },
              ],
            }),
      },
      select: { id: true, email: true, altEmails: true },
    })
    .catch(() => null);

  if (!contact) {
    return { contactId: context.contactId ?? null, emails: email ? [email] : [] };
  }
  const emails = new Set<string>();
  if (email) emails.add(email);
  if (contact.email) emails.add(normaliseEmail(contact.email));
  for (const alt of contact.altEmails) emails.add(normaliseEmail(alt));
  return { contactId: contact.id, emails: [...emails].filter(Boolean) };
}

/**
 * Whether a promo's eligibility limits admit this customer. Anything uncheckable passes;
 * maxRedemptions is approximate (no lock). Caps count {@link countedRedemptionsWhere} only.
 * The priced booking's own rows are subtracted, not filtered with `not`, whose SQL null
 * semantics would also drop walk-up redemptions.
 * @param promo - The promo row being considered.
 * @param customer - Who the limits are judged against.
 * @param bookingId - The booking being priced, whose own rows do not count.
 * @returns Whether the promo may be used.
 */
async function passesLimits(
  promo: Promo,
  customer: CustomerIdentity,
  bookingId: string | null,
): Promise<boolean> {
  const counted = countedRedemptionsWhere(promo);
  /**
   * Counted redemptions of this promo matching a filter, less the booking's own.
   * @param where - Extra filter on top of the counted rows.
   * @param where.contactId - Customer to count for, when counting per customer.
   * @returns The count other bookings and jobs account for.
   */
  const countOthers = async (where: { contactId?: string }): Promise<number> => {
    const [all, own] = await Promise.all([
      prisma.promoRedemption.count({ where: { ...counted, ...where } }),
      bookingId ? prisma.promoRedemption.count({ where: { ...counted, bookingId, ...where } }) : 0,
    ]);
    return all - own;
  };

  if (promo.maxRedemptions != null) {
    if ((await countOthers({})) >= promo.maxRedemptions) return false;
  }

  if (promo.perCustomerLimit != null && customer.contactId) {
    const used = await countOthers({ contactId: customer.contactId });
    if (used >= promo.perCustomerLimit) return false;
  }

  if (promo.newCustomersOnly && (await hasJobOnFile(customer, bookingId))) return false;

  return true;
}

/**
 * Whether a customer already has a job on file: a confirmed or completed booking, or an
 * invoice that isn't voided or a quote (phone and calendar jobs have no booking).
 * @param customer - Who is being served.
 * @param bookingId - The booking being priced, which doesn't count against itself.
 * @returns True when an earlier booking or invoice exists.
 */
async function hasJobOnFile(
  customer: CustomerIdentity,
  bookingId: string | null,
): Promise<boolean> {
  if (customer.emails.length > 0) {
    // A cancelled booking would deny a first-timer, so only these two count.
    const prior = await prisma.booking.count({
      where: {
        email: { in: customer.emails },
        status: { in: ["confirmed", "completed"] },
        ...(bookingId ? { id: { not: bookingId } } : {}),
      },
    });
    if (prior > 0) return true;
  }

  const who: Prisma.InvoiceWhereInput[] = customer.emails.map((email) => ({
    clientEmail: { equals: email, mode: "insensitive" },
  }));
  if (customer.contactId) who.push({ contactId: customer.contactId });
  if (who.length === 0) return false;
  const invoices = await prisma.invoice.count({
    where: {
      status: { not: "VOIDED" },
      AND: [
        { OR: who },
        { OR: [{ isQuote: false }, { isQuote: null }, { isQuote: { isSet: false } }] },
        // The booking's own invoice isn't an earlier job; an `id: not` filter would drop nulls.
        ...(bookingId
          ? [
              {
                OR: [
                  { bookingId: null },
                  { bookingId: { isSet: false } },
                  { bookingId: { not: bookingId } },
                ],
              },
            ]
          : []),
      ],
    },
  });
  return invoices > 0;
}

/**
 * The highest-priority candidate that clears its recurring window and limits. Walked in
 * order so a promo failing its cap lets the next one apply. With no appointment chosen, one
 * that applies at any time wins over a restricted one ranked above it, so a price without a
 * slot never rests on a day the customer may not pick; the restricted one is returned only
 * when nothing else applies, so it can still be named.
 * @param rows - Candidate promos, already ordered.
 * @param at - The appointment instant, or null when none has been chosen.
 * @param customer - Who the limits are judged against.
 * @param bookingId - The booking being priced, whose own rows do not count.
 * @returns The promo that applies, or null.
 */
async function firstEligible(
  rows: Promo[],
  at: Date | null,
  customer: CustomerIdentity,
  bookingId: string | null,
): Promise<ActivePromo | null> {
  let restricted: Promo | null = null;
  for (const row of rows) {
    if (at && !matchesRecurringWindow(row, at)) continue;
    const heldBack = !at && hasRecurringWindow(row);
    if (heldBack && restricted) continue;
    if (!(await passesLimits(row, customer, bookingId))) continue;
    if (!heldBack) return toActivePromo(row);
    restricted = row;
  }
  return restricted ? toActivePromo(restricted) : null;
}

/**
 * The promo that applies to one request (uncached, unlike {@link getActivePromo}: it depends on
 * the code). Dates are judged at `bookedAt`, the weekday/time restriction at `at`. A valid code
 * wins outright; an invalid one falls through to the automatic promo.
 * @param context - The appointment, booking date, customer and any entered code.
 * @returns The promo that applies, or null.
 */
export async function resolvePromo(context: PromoContext): Promise<ActivePromo | null> {
  const { windowAt: at, datesAt: bookedAt } = resolutionInstants(context, new Date());
  const bookingId = context.bookingId ?? null;
  const code = normalisePromoCode(context.code);
  // Resolved once for both passes, not per candidate.
  const customer = await resolveCustomer(context);
  const dateBounds = { startAt: { lte: bookedAt }, endAt: { gt: bookedAt } };

  if (code) {
    // A failure here costs the code, never the automatic promo below it.
    const hit = await prisma.promo
      .findMany({
        where: { isActive: true, kind: "code", code, ...dateBounds },
        orderBy: PROMO_ORDER,
      })
      .then((hits) => firstEligible(hits, at, customer, bookingId))
      .catch(() => null);
    if (hit) return hit;
  }

  const autos = await prisma.promo
    .findMany({
      where: { isActive: true, kind: "automatic", ...dateBounds },
      orderBy: PROMO_ORDER,
    })
    .catch(() => []);
  return firstEligible(autos, at, customer, bookingId);
}

/**
 * The promo a booking locked in, for pricing its invoice, from the terms saved on the booking
 * (else the live row). Dates, active flag and limits aren't re-checked; the weekday/time
 * restriction still is, and the spend floor and tiers stay with the caller.
 * @param promoId - The booking's `promoIdAtBooking`.
 * @param at - The appointment instant, or null to skip the restriction (already judged).
 * @param snapshot - The booking's `promoTermsAtBooking`, when it has one.
 * @returns The promo, or null when deleted without saved terms or outside its restriction.
 */
export async function lockedInPromo(
  promoId: string,
  at: Date | null,
  snapshot?: unknown,
): Promise<ActivePromo | null> {
  const saved = isSavedPromoTerms(snapshot, promoId) ? snapshot : null;
  const terms =
    saved ??
    (await prisma.promo
      .findUnique({ where: { id: promoId } })
      .then((row) => (row ? toActivePromo(row) : null))
      .catch(() => null));
  if (!terms || (at && !matchesRecurringWindow(terms, at))) return null;
  return terms;
}

/**
 * The promo a job prices with, shared by the calculator and quick price. A code that takes wins,
 * then the booking's locked-in promo, then whichever promo's dates covered the moment the job
 * was booked ({@link jobBookedAt}).
 * @param context - The job being priced.
 * @param context.at - The appointment instant, for the weekday/time restriction.
 * @param context.bookingId - The job's booking, if it has one.
 * @param context.bookedAt - When the job's calendar event was made (ISO), for a job with no booking.
 * @param context.code - A code typed for the job.
 * @param context.email - The customer's email, so per-customer limits bind.
 * @returns The promo, or null.
 */
export async function promoForJob(context: {
  at: Date;
  bookingId?: string | null;
  bookedAt?: string | null;
  code?: string | null;
  email?: string | null;
}): Promise<ActivePromo | null> {
  const { at, bookingId = null, email } = context;
  const code = normalisePromoCode(context.code);
  const booking = bookingId
    ? await prisma.booking
        .findUnique({
          where: { id: bookingId },
          select: { promoIdAtBooking: true, promoTermsAtBooking: true, createdAt: true },
        })
        .catch(() => null)
    : null;
  // Carry the booked promo through; re-resolving live would lose a booked code.
  const locked = booking?.promoIdAtBooking
    ? await lockedInPromo(booking.promoIdAtBooking, at, booking.promoTermsAtBooking)
    : null;
  if (locked && !code) return locked;

  // The booking's own redemption is left out of its limits.
  const resolved = await resolvePromo({
    at,
    bookedAt: jobBookedAt(booking?.createdAt, context.bookedAt),
    bookingId,
    code,
    email,
  }).catch(() => null);
  const codeTook = code !== null && resolved?.code === code;
  return codeTook ? resolved : (locked ?? resolved);
}

/**
 * Whether a booking's saved promo terms are usable: the same promo, with the
 * arrays the pricing helpers walk. Anything else falls back to the live row.
 * @param value - The stored JSON.
 * @param promoId - The promo id the booking names.
 * @returns True when the value can stand in for the promo.
 */
function isSavedPromoTerms(value: unknown, promoId: string): value is ActivePromo {
  if (!value || typeof value !== "object") return false;
  const terms = value as Partial<ActivePromo>;
  return terms.id === promoId && Array.isArray(terms.tiers) && Array.isArray(terms.activeWeekdays);
}

/**
 * Whether another promo already holds a code. Not a unique index: MongoDB counts a second
 * null as a duplicate, which would reject every automatic promo after the first.
 * @param code - The normalised code being claimed, or null when there is none.
 * @param excludeId - Promo being edited, so it does not conflict with itself.
 * @returns True when the code is already taken.
 */
export async function isPromoCodeTaken(code: string | null, excludeId?: string): Promise<boolean> {
  if (!code) return false;
  const clash = await prisma.promo.findFirst({
    where: { code, ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: { id: true },
  });
  return clash !== null;
}

/**
 * Busts {@link ACTIVE_PROMO_TAG} when {@link getActivePromo} or {@link hasActivePromoCode} differ
 * from the live queries: a promo started or ended, or a total cap filled or freed up. Run by the
 * 5-minute publish cron and after redemption writes on a capped promo.
 * @returns True when the cache was out of date and the tag was busted.
 */
export async function refreshPromoCacheAtBoundary(): Promise<boolean> {
  const now = new Date();
  const [cachedPromo, cachedHasCode, livePromo, liveCodeCount] = await Promise.all([
    getActivePromo(),
    hasActivePromoCode(),
    loadAdvertisedPromo(now),
    prisma.promo.count({ where: inWindowWhere("code", now) }),
  ]);
  const unchanged =
    (cachedPromo?.id ?? null) === (livePromo?.id ?? null) && cachedHasCode === liveCodeCount > 0;
  if (unchanged) return false;
  revalidateTag(ACTIVE_PROMO_TAG, { expire: 0 });
  return true;
}
