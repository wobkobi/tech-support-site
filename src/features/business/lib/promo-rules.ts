// src/features/business/lib/promo-rules.ts
// Pure promo rules and wording: the promo shape, recurring windows, rate and quote maths, and the
// customer-facing descriptions. No Prisma or next/cache, so client components can import it;
// the lookups live in promos.server.ts.

import { formatMoneyCompact } from "@/features/business/lib/business-format";
import {
  lockedDeltaShift,
  type LiveDelta,
  type LockedDelta,
} from "@/features/business/lib/promo-locked-rates";
import { promoForSpend, type PromoTierValues } from "@/features/business/lib/promo-tiers";
import { roundCents } from "@/shared/lib/money";
import { NZ_TZ, nzMinuteOfDay, nzWeekday } from "@/shared/lib/timezone-utils";
import type { Prisma } from "@prisma/client";

// Re-exported from the pure tier module: every other promo helper lives here,
// and splitting where they are imported from is how two of them drift.
export { promoForSpend, type PromoTierValues };

/** The fields promo selection needs. Real Promo rows satisfy this structurally. */
export interface PromoCandidate {
  id: string;
  priority: number;
  createdAt: Date;
}

/**
 * Picks the winning promo from overlapping candidates: highest priority, then newest.
 * The queries match this via orderBy; the admin overlap warning uses it so it can't disagree.
 * @param candidates - Promos whose windows all contain the moment in question.
 * @returns The winner, or null when there are no candidates.
 */
export function pickWinningPromo<T extends PromoCandidate>(candidates: T[]): T | null {
  if (candidates.length === 0) return null;
  return candidates.reduce((best, row) => {
    if (row.priority !== best.priority) return row.priority > best.priority ? row : best;
    return row.createdAt > best.createdAt ? row : best;
  });
}

/** Which stage of the quote a promo acts on. */
export type PromoDiscountType = "flat_hourly" | "percent" | "fixed_amount" | "free_travel";

/** How a customer comes by a promo. Mirrors the `PromoKind` enum in the schema. */
export type PromoKind = "automatic" | "code";

/** Plain-data promo shape exposed across the app. */
export interface ActivePromo {
  id: string;
  title: string;
  description: string | null;
  startAt: string;
  endAt: string;
  /** Automatic promos apply to everyone; a code promo only to whoever enters it. */
  kind: PromoKind;
  /** Uppercase code for a code promo, null for an automatic one. */
  code: string | null;
  /** Null on rows written before the column existed; treated as a rate promo. */
  discountType: PromoDiscountType | null;
  flatHourlyRate: number | null;
  percentDiscount: number | null;
  fixedAmount: number | null;
  travelPercent: number | null;
  /** Floor for the pre-discount total, or null when there is none. */
  minSpend: number | null;
  /** Spend bands; when non-empty they supply the discount instead of the columns above. */
  tiers: PromoTierValues[];
  /** NZ weekdays the promo is limited to (0 = Sunday); empty means every day. */
  activeWeekdays: number[];
  /** Start of the NZ time-of-day restriction, in minutes past midnight. */
  activeFromMinute: number | null;
  /** End of the NZ time-of-day restriction, in minutes past midnight. */
  activeToMinute: number | null;
  /** New-customers-only or capped per customer: priced only once the customer is known. */
  customerLimited?: boolean;
  /** Only for someone with no booking or invoice on file yet; named in the offer wording. */
  newCustomersOnly?: boolean;
  /** Uses allowed per customer, or null for no limit; named in the offer wording. */
  perCustomerLimit?: number | null;
  /** Modifier deltas saved at creation, so a flat promo keeps those gaps after rates change. */
  lockedDeltas?: LockedDelta[];
}

/** The parts of a priced job a promo can act on after the band is built. */
export interface QuoteParts {
  /** Low end of the labour band, in dollars. */
  labourLow: number;
  /** High end of the labour band, in dollars. */
  labourHigh: number;
  /** Round-trip travel charge, in dollars. */
  travel: number;
}

/**
 * Applies quote-level promo types after the labour band and travel are priced. Rate-based
 * types stay in {@link applyPromoToHourlyRate}: moving them here would round differently.
 * @param parts - The priced labour band and travel charge.
 * @param promo - Resolved promo, or null.
 * @returns The parts after any quote-level discount.
 */
export function applyPromoToQuote(parts: QuoteParts, promo: ActivePromo | null): QuoteParts {
  if (!promo) return parts;

  if (promo.discountType === "free_travel" && promo.travelPercent !== null) {
    const factor = Math.min(1, Math.max(0, promo.travelPercent));
    return { ...parts, travel: roundCents(parts.travel * factor) };
  }

  if (promo.discountType === "fixed_amount" && promo.fixedAmount !== null) {
    // Off labour only, floored at zero: travel is real driving time, not margin.
    const off = Math.max(0, promo.fixedAmount);
    return {
      ...parts,
      labourLow: roundCents(Math.max(0, parts.labourLow - off)),
      labourHigh: roundCents(Math.max(0, parts.labourHigh - off)),
    };
  }

  return parts;
}

/** The recurring restriction a promo can carry inside its outer window. */
export interface RecurringWindow {
  /** NZ weekdays the promo applies on (0 = Sunday); empty means every day. */
  activeWeekdays: number[];
  /** Start of the NZ time-of-day range, in minutes past midnight. */
  activeFromMinute: number | null;
  /** End of the NZ time-of-day range, in minutes past midnight. */
  activeToMinute: number | null;
}

/**
 * Whether a promo's recurring restriction admits an appointment. Read in NZ time (a UTC
 * weekday puts the day boundary at 11am or noon NZ) and judged at the appointment, not now.
 * The end is exclusive: "9am to 5pm" admits 4:59pm but not a 5pm start. A range that ends
 * before it starts wraps midnight, and its small hours belong to the night before, so
 * "Fridays 8pm to 2am" admits 1am Saturday but not 1am Friday.
 * @param window - The promo's weekday and time-of-day restriction.
 * @param at - The appointment instant.
 * @returns Whether the restriction admits it.
 */
export function matchesRecurringWindow(window: RecurringWindow, at: Date): boolean {
  const weekday = nzWeekday(at);
  /**
   * Whether the weekday list admits a day.
   * @param day - NZ weekday, 0 = Sunday.
   * @returns True when there is no list or it names the day.
   */
  const dayAllowed = (day: number): boolean =>
    window.activeWeekdays.length === 0 || window.activeWeekdays.includes(day);
  const from = window.activeFromMinute;
  const to = window.activeToMinute;
  // Half a range is not a range; treating it as open-ended would silently widen it.
  if (from == null || to == null) return dayAllowed(weekday);
  const minute = nzMinuteOfDay(at);
  if (from < to) return dayAllowed(weekday) && minute >= from && minute < to;
  if (minute >= from) return dayAllowed(weekday);
  return minute < to && dayAllowed((weekday + 6) % 7);
}

/**
 * Whether a promo restricts itself to part of its window.
 * @param window - The promo's weekday and time-of-day restriction.
 * @returns True when any restriction is set.
 */
export function hasRecurringWindow(window: RecurringWindow): boolean {
  return (
    window.activeWeekdays.length > 0 ||
    (window.activeFromMinute != null && window.activeToMinute != null)
  );
}

/**
 * The promo a quote may be priced with. A restricted or customer-limited promo is still
 * advertised ({@link summariseForBanner}) but prices nothing until the appointment and
 * customer are checked, or the quote promises a price the invoice won't honour.
 * @param promo - The resolved promo, or null.
 * @param at - The appointment instant, or null when none has been chosen.
 * @param options - What the server already judged.
 * @param options.customerChecked - True when resolved against the customer's email, so
 *   per-customer limits are settled.
 * @returns The promo to price with, or null.
 */
export function promoForAppointment(
  promo: ActivePromo | null,
  at: Date | null,
  { customerChecked = false }: { customerChecked?: boolean } = {},
): ActivePromo | null {
  if (!promo) return null;
  if (promo.customerLimited && !customerChecked) return null;
  if (!hasRecurringWindow(promo)) return promo;
  if (!at) return null;
  return matchesRecurringWindow(promo, at) ? promo : null;
}

/**
 * The promo a page may price its published rates with (no appointment or job total).
 * Customer-limited promos drop out via {@link promoForAppointment}; spend-floor or tiered
 * promos are named but not priced, since a one-hour job may never earn them.
 * @param promo - The resolved promo, or null.
 * @returns The promo to price the rate card with, or null.
 */
export function promoForRateCard(promo: ActivePromo | null): ActivePromo | null {
  const priced = promoForAppointment(promo, null);
  if (!priced || priced.minSpend != null || priced.tiers.length > 0) return null;
  return priced;
}

/** What a promo resolution depends on beyond the moment. */
export interface PromoContext {
  /**
   * The appointment instant for the weekday/time restriction. Omitted means now; null means
   * none chosen yet, so figures stay gated by {@link promoForAppointment}.
   */
  at?: Date | null;
  /**
   * When the booking was made, judged against the promo's dates: booking during a promo
   * locks the rate in. Defaults to `at` (a walk-up job booked and done the same day).
   */
  bookedAt?: Date;
  /** The booking being priced; its own redemption is left out of limit counts. */
  bookingId?: string | null;
  /** A code the customer entered, if any. */
  code?: string | null;
  /** The customer, when they are already on file. */
  contactId?: string | null;
  /** The email being booked with when no contact exists yet, so customer limits still apply. */
  email?: string | null;
}

/**
 * Uppercases and trims a customer-entered code to match the stored uppercase codes,
 * or returns null when there was not one.
 * @param raw - The code as typed.
 * @returns The comparable code, or null.
 */
export function normalisePromoCode(raw: unknown): string | null {
  // Typed unknown: public routes pass raw JSON, and .trim() on a non-string would throw.
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toUpperCase();
  return trimmed ? trimmed : null;
}

/**
 * The two instants a promo resolution judges, with defaults applied. Exported for
 * scripts/check-promo-selection.ts; a null appointment skips the weekday restriction.
 * @param context - The resolution context.
 * @param context.at - The appointment, null when none is chosen, omitted for now.
 * @param context.bookedAt - When the booking was made, if known.
 * @param now - The current instant.
 * @returns `windowAt` for the weekday/time restriction (null skips it) and `datesAt` for
 *   the promo's start and end dates.
 */
export function resolutionInstants(
  context: Pick<PromoContext, "at" | "bookedAt">,
  now: Date,
): { windowAt: Date | null; datesAt: Date } {
  const windowAt = context.at === undefined ? now : context.at;
  return { windowAt, datesAt: context.bookedAt ?? windowAt ?? now };
}

/**
 * When a job was booked, for judging promo dates: its booking's creation, else when its calendar
 * event was made (a job put straight into the calendar from the phone).
 * @param bookingCreatedAt - The booking row's creation, when the job has one.
 * @param eventCreated - Google's creation stamp (ISO) for the job's calendar event, if known.
 * @returns The booked instant, or undefined so {@link resolutionInstants} falls back to the job.
 */
export function jobBookedAt(
  bookingCreatedAt: Date | null | undefined,
  eventCreated: string | null | undefined,
): Date | undefined {
  if (bookingCreatedAt) return bookingCreatedAt;
  if (!eventCreated) return undefined;
  const made = new Date(eventCreated);
  return Number.isNaN(made.getTime()) ? undefined : made;
}

/**
 * The booking columns that lock a promo in, shared by a new booking and a reschedule so the
 * two snapshots can't drift. The full terms are what the invoice prices from.
 * @param promo - The promo the booking gets, or null for none.
 * @returns The promo columns to write on the booking.
 */
export function bookingPromoColumns(promo: ActivePromo | null): {
  promoIdAtBooking: string | null;
  promoTitleAtBooking: string | null;
  promoFlatHourlyRateAtBooking: number | null;
  promoPercentDiscountAtBooking: number | null;
  promoTermsAtBooking: Prisma.InputJsonValue | null;
} {
  // A tiered promo's band is resolved against the real subtotal, so it has no single rate.
  const untiered = promo && promo.tiers.length === 0 ? promo : null;
  return {
    promoIdAtBooking: promo?.id ?? null,
    promoTitleAtBooking: promo?.title ?? null,
    promoFlatHourlyRateAtBooking: untiered?.flatHourlyRate ?? null,
    promoPercentDiscountAtBooking: untiered?.percentDiscount ?? null,
    promoTermsAtBooking: promo ? (promo as unknown as Prisma.InputJsonValue) : null,
  };
}

/**
 * Applies a promo to one hourly rate. Percent multiplies; a flat promo sets Standard and prices
 * every other home rate at Standard plus its modifiers' deltas as they stood when the promo was
 * created, so pass Standard as `baseRate` and the modifiers for a modified rate.
 * @param rate - Pre-promo $/hr.
 * @param promo - Active promo or null.
 * @param baseRate - The undiscounted Standard rate the flat promo replaces; defaults to `rate`.
 * @param modifiers - The live $/hr modifiers making up `rate`, empty for Standard.
 * @returns Effective $/hr.
 */
export function applyPromoToHourlyRate(
  rate: number,
  promo: ActivePromo | null,
  baseRate: number = rate,
  modifiers: readonly LiveDelta[] = [],
): number {
  if (!promo) return rate;
  // fixed_amount and free_travel act on the priced quote, not the rate.
  if (promo.discountType === "fixed_amount" || promo.discountType === "free_travel") {
    return rate;
  }
  if (promo.flatHourlyRate !== null) {
    // Never raise the price: the cut floors at zero and the result stays at or under `rate`.
    const cut = Math.max(0, baseRate - promo.flatHourlyRate);
    const promoRate = rate + lockedDeltaShift(promo.lockedDeltas, modifiers) - cut;
    return roundCents(Math.min(rate, Math.max(0, promoRate)));
  }
  if (promo.percentDiscount !== null) {
    const factor = Math.max(0, 1 - promo.percentDiscount);
    return roundCents(rate * factor);
  }
  return rate;
}

/**
 * The last instant a promo applies. `endAt` is exclusive (ending Sat 31 Oct is stored as
 * Sun 1 Nov 00:00 NZ), so show this, not `endAt`.
 * @param endIso - Promo `endAt` ISO timestamp.
 * @returns One millisecond before `endAt`.
 */
export function promoLastDay(endIso: string): Date {
  return new Date(Date.parse(endIso) - 1);
}

/**
 * Friendly end-date phrase: "this Saturday" within a week, "Sat 16 May" beyond.
 * @param endIso - Promo `endAt` ISO timestamp.
 * @param now - Reference time (injected for tests).
 * @param fixedDate - Always give the date, never "this Saturday".
 * @returns Short date phrase naming the promo's last day.
 */
export function formatPromoEnd(endIso: string, now: Date = new Date(), fixedDate = false): string {
  const end = promoLastDay(endIso);
  const diffDays = Math.ceil((end.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));

  // Within a week: anchor on weekday ("I have until Friday"). Pin to NZ time so
  // a promo ending between NZ midnight and noon isn't labelled the prior day.
  if (!fixedDate && diffDays <= 7 && diffDays > 0) {
    const weekday = new Intl.DateTimeFormat("en-NZ", {
      timeZone: NZ_TZ,
      weekday: "long",
    }).format(end);
    return `this ${weekday}`;
  }

  // Otherwise short date; year only if not current year.
  const sameYear = end.getFullYear() === now.getFullYear();
  return new Intl.DateTimeFormat("en-NZ", {
    timeZone: NZ_TZ,
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(end);
}

/**
 * The labour rate to quote while a promo runs. For a fixed amount this is the
 * one-hour illustration described on {@link promoRateBeforeAfter}; for a travel
 * promo the labour rate is untouched.
 * @param baseRate - The undiscounted hourly rate.
 * @param promo - Active promo, or null.
 * @returns The rate to display.
 */
export function promoDisplayRate(baseRate: number, promo: ActivePromo | null): number {
  if (!promo) return baseRate;
  return promoRateBeforeAfter(baseRate, promo)?.after ?? baseRate;
}

/**
 * The fraction of travel still charged under a promo (1 = full, 0 = free). Multiply
 * any travel figure by it.
 * @param promo - Active promo, or null.
 * @returns The fraction charged, 0 to 1.
 */
export function promoTravelFactor(promo: ActivePromo | null): number {
  if (!promo || promo.discountType !== "free_travel" || promo.travelPercent === null) return 1;
  return Math.min(1, Math.max(0, promo.travelPercent));
}

/**
 * The rate a modified job actually bills at under a promo, mirroring the engine. A "delta"
 * is discounted directly ($40 at 15% off = $34); an "uplift" adds to the promo, both on full
 * labour (base + $25 - 15%, not the surcharged rate x 0.85).
 * @param baseRate - The undiscounted hourly rate.
 * @param modifierRate - The modifier's rate before any promo.
 * @param kind - Whether the modifier changes the rate or adds a surcharge.
 * @param promo - Active promo, or null.
 * @param label - The modifier's label, which looks up the delta a flat promo locked in.
 * @returns The rate actually charged.
 */
export function promoModifierRate(
  baseRate: number,
  modifierRate: number,
  kind: "delta" | "uplift",
  promo: ActivePromo | null,
  label?: string,
): number {
  if (!promo) return modifierRate;
  // A flat promo cuts per hour off Standard, so it needs the Standard rate.
  if (kind === "delta" && promo.flatHourlyRate !== null) {
    const modifiers = label ? [{ label, hourlyDelta: modifierRate - baseRate }] : [];
    return applyPromoToHourlyRate(modifierRate, promo, baseRate, modifiers);
  }
  if (kind === "delta") return promoDisplayRate(modifierRate, promo);
  const discountPerHour = baseRate - promoDisplayRate(baseRate, promo);
  return roundCents(modifierRate - discountPerHour);
}

/** A crossed-out "before" figure and the one a promo leaves in its place. */
export interface PromoBeforeAfter {
  before: number;
  after: number;
}

/**
 * The hourly pair the pricing page crosses out, or null when the hourly figure is unaffected.
 * For a fixed amount it is a one-hour illustration (rate minus discount), at the operator's request.
 * @param baseRate - The undiscounted hourly rate.
 * @param promo - Active promo.
 * @returns The pair, or null when the hourly figure is unaffected.
 */
export function promoRateBeforeAfter(
  baseRate: number,
  promo: ActivePromo,
): PromoBeforeAfter | null {
  if (promo.discountType === "free_travel") return null;
  if (promo.discountType === "fixed_amount" && promo.fixedAmount !== null) {
    const after = Math.max(0, roundCents(baseRate - promo.fixedAmount));
    return after < baseRate ? { before: baseRate, after } : null;
  }
  const after = applyPromoToHourlyRate(baseRate, promo);
  return after < baseRate ? { before: baseRate, after } : null;
}

/**
 * The travel pair the pricing page crosses out, or null when the promo leaves
 * travel alone. Anchored on the minimum travel charge, since the real figure
 * depends on the drive.
 * @param minTravelCharge - The minimum charged for a visit's travel.
 * @param promo - Active promo.
 * @returns The pair, or null when travel is unaffected.
 */
export function promoTravelBeforeAfter(
  minTravelCharge: number,
  promo: ActivePromo,
): PromoBeforeAfter | null {
  if (promo.discountType !== "free_travel" || promo.travelPercent === null) return null;
  const factor = Math.min(1, Math.max(0, promo.travelPercent));
  const after = roundCents(minTravelCharge * factor);
  return after < minTravelCharge ? { before: minTravelCharge, after } : null;
}

/**
 * What a promo gives, with no date attached - "$10 off", "Free travel". Unscoped: the banner is
 * hidden on the business page instead. Split from {@link summariseForBanner} for the pricing page.
 * @param promo - Active promo.
 * @returns The offer phrase.
 */
export function describePromoDiscount(promo: ActivePromo): string {
  // The engine ignores a tiered promo's own columns, so describe the bands, lowest first.
  if (promo.tiers.length > 0) {
    return [...promo.tiers]
      .sort((a, b) => a.minSpend - b.minSpend)
      .map(
        (tier) =>
          `${describePromoDiscount({ ...promo, ...tier, tiers: [] })} over ${formatMoneyCompact(tier.minSpend)}`,
      )
      .join(", ");
  }
  if (promo.discountType === "free_travel" && promo.travelPercent !== null) {
    // 0 means nothing is charged for the drive; anything else is a part-charge.
    return promo.travelPercent === 0
      ? "Free travel"
      : `${formatPercent(1 - promo.travelPercent)} off travel`;
  }
  if (promo.discountType === "fixed_amount" && promo.fixedAmount !== null) {
    return `${formatMoneyCompact(promo.fixedAmount)} off`;
  }
  if (promo.flatHourlyRate !== null) {
    return `${formatMoneyCompact(promo.flatHourlyRate)}/hr`;
  }
  if (promo.percentDiscount !== null) {
    return `${formatPercent(promo.percentDiscount)} off`;
  }
  return "Limited offer";
}

/**
 * A fraction as the percentage the engine applies, to 2dp with trailing zeros dropped, so
 * 12.5% isn't advertised as 13%. The 2dp also cleans float noise like 0.07 * 100.
 * @param fraction - The fraction, e.g. 0.125.
 * @returns The percentage, e.g. "12.5%".
 */
function formatPercent(fraction: number): string {
  return `${Number((fraction * 100).toFixed(2))}%`;
}

// Plural, because a recurring restriction describes every Tuesday rather than
// one particular one.
const WEEKDAY_NAMES = [
  "Sundays",
  "Mondays",
  "Tuesdays",
  "Wednesdays",
  "Thursdays",
  "Fridays",
  "Saturdays",
];

/**
 * Formats minutes past midnight as a plain clock time.
 * @param minute - Minutes past NZ midnight, 0-1439.
 * @returns A time like "9am" or "5:30pm".
 */
function formatMinuteOfDay(minute: number): string {
  const h24 = Math.floor(minute / 60) % 24;
  const m = minute % 60;
  const suffix = h24 < 12 ? "am" : "pm";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return m === 0 ? `${h12}${suffix}` : `${h12}:${String(m).padStart(2, "0")}${suffix}`;
}

/**
 * Plain-English name for a promo's recurring restriction, or null when it has none, so the
 * banner's "20% off" doesn't read as applying now. Returned bare, without "only".
 * @param window - The promo's weekday and time-of-day restriction.
 * @returns A phrase like "Tuesdays 9am to 5pm", or null when unrestricted.
 */
export function describeRecurringWindow(window: RecurringWindow): string | null {
  const days = [...window.activeWeekdays].sort((a, b) => a - b);
  const hasTime = window.activeFromMinute != null && window.activeToMinute != null;
  if (days.length === 0 && !hasTime) return null;

  let dayPart = "";
  if (days.length > 0) {
    const isWeekdays = days.length === 5 && days.every((d) => d >= 1 && d <= 5);
    const isWeekend = days.length === 2 && days[0] === 0 && days[1] === 6;
    if (isWeekdays) {
      dayPart = "weekdays";
    } else if (isWeekend) {
      dayPart = "weekends";
    } else {
      const names = days.map((d) => WEEKDAY_NAMES[d] ?? "");
      dayPart =
        names.length === 1
          ? (names[0] ?? "")
          : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
    }
  }

  if (!hasTime) return dayPart;
  const timePart = `${formatMinuteOfDay(window.activeFromMinute!)} to ${formatMinuteOfDay(window.activeToMinute!)}`;
  return dayPart ? `${dayPart} ${timePart}` : timePart;
}

/**
 * The offer with its spend floor and audience - "20% off for new customers on jobs over $100".
 * @param promo - Active promo.
 * @returns The phrase, with no date or per-customer limit.
 */
function describeOfferCore(promo: ActivePromo): string {
  // Untiered only: a tiered promo already names a floor per band.
  const floor =
    promo.minSpend != null && promo.tiers.length === 0
      ? ` on jobs over ${formatMoneyCompact(promo.minSpend)}`
      : "";
  const audience = promo.newCustomersOnly ? " for new customers" : "";
  return `${describePromoDiscount(promo)}${audience}${floor}`;
}

/**
 * How often one customer can use a promo, or "" when there is no limit.
 * @param promo - Active promo.
 * @returns A phrase like ", once per customer", with its leading comma.
 */
function describePerCustomerLimit(promo: ActivePromo): string {
  const limit = promo.perCustomerLimit;
  if (limit == null) return "";
  return limit === 1 ? ", once per customer" : `, up to ${limit} times per customer`;
}

/**
 * What a promo gives plus its spend floor and who can use it - "20% off for new customers on
 * jobs over $100" - so it doesn't read as unconditional.
 * @param promo - Active promo.
 * @returns The offer phrase with its conditions.
 */
export function describePromoOffer(promo: ActivePromo): string {
  return `${describeOfferCore(promo)}${describePerCustomerLimit(promo)}`;
}

/**
 * The offer with every condition and no date, for a code check: "20% off, Tuesdays only,
 * once per customer".
 * @param promo - Active promo.
 * @returns The offer phrase with its floor, audience, days and per-customer limit.
 */
export function describePromoTerms(promo: ActivePromo): string {
  const restriction = describeRecurringWindow(promo);
  return `${describeOfferCore(promo)}${restriction ? `, ${restriction} only` : ""}${describePerCustomerLimit(promo)}`;
}

/**
 * Customer-facing one-line summary for banner + pricing hero. Says "if you book by", since a
 * promo's dates are judged when the booking is made, so a visit after the end still gets it.
 * @param promo - Active promo.
 * @param options - Formatting options.
 * @param options.fixedDate - Name the end date ("Fri, 17 Oct") instead of "this Friday",
 *   for page metadata Google may cache for days.
 * @returns Banner string.
 */
export function summariseForBanner(
  promo: ActivePromo,
  { fixedDate = false }: { fixedDate?: boolean } = {},
): string {
  const end = formatPromoEnd(promo.endAt, new Date(), fixedDate);
  const restriction = describeRecurringWindow(promo);
  return `${describeOfferCore(promo)} if you book by ${end}${restriction ? `, ${restriction} only` : ""}${describePerCustomerLimit(promo)}`;
}
