// src/features/business/lib/pricing-policy.ts
// Billable rules (travel, cancellation, minimums, GST) and their shared customer copy.
// Constants are DEFAULTS; live values come from getPolicy() in pricing-policy.server.ts. Client-safe (no Prisma).

import { hourLabel } from "@/features/booking/lib/booking";
import { formatMoneyCompact } from "@/features/business/lib/business-format";
import type { TravelEntry } from "@/features/business/types/business";
import { formatDateShort } from "@/shared/lib/date-format";
import { roundCents } from "@/shared/lib/money";

/** GST is back-calculated from the inclusive total via calcGstFromInclusive when enabled. */
export const GST_RATE = 0.15;

/**
 * Default GST flag. When true, rates are GST-inclusive and invoices show an "Includes GST"
 * line; the live flag is a pricing setting, and the identity GST number makes it a "TAX INVOICE".
 */
export const GST_REGISTERED = false;

/** Minimum a WHOLE job bills (not per task); a multiple of BILLING_INCREMENT_MINS so floor + round don't double-snap. */
export const MIN_BILLABLE_MINS = 15;

/** Round-to-nearest step for billable time; see {@link billableMins}. */
export const BILLING_INCREMENT_MINS = 5;

/**
 * Fallback minimum (NZD) for a non-zero auto-calculated trip (see splitTravel in business.ts);
 * the live value comes from pricing settings.
 */
export const MIN_TRAVEL_CHARGE = 10;

/**
 * Rounds a duration to the nearest {@link BILLING_INCREMENT_MINS} slot, symmetrically so
 * one minute over never bumps a full slot.
 * @param mins - Actual duration in minutes
 * @param incrementMins - Billing increment; a missing or non-positive value uses the code const.
 * @returns Billable duration rounded to the nearest billing increment
 */
export function billableMins(mins: number, incrementMins: number = BILLING_INCREMENT_MINS): number {
  const inc = incrementMins > 0 ? incrementMins : BILLING_INCREMENT_MINS;
  if (mins <= 0) return 0;
  return Math.round(mins / inc) * inc;
}

/** Fallback fraction charged for an unsuccessful visit (0.5 = half price). */
const UNSUCCESSFUL_WORK_FACTOR = 0.5;
/** Fallback grace period (minutes) covered free at the start of a visit returning to finish an unfixed job. */
const NO_FIX_FREE_MINS = 30;

/** Fallback workmanship-guarantee window (days): fallout from a prior visit's changes is fixed free inside it. */
const WORKMANSHIP_WINDOW_DAYS = 30;

/** Fallback gap (minutes) under which the calculator offers to bill two same-day events as one job. */
export const MERGE_SUGGEST_GAP_MINS = 90;

/** Fallback Standard base rate ($/hr) when no default hourly RateConfig row exists; mirrors the seed default. */
export const FALLBACK_BASE_RATE = 65;

/** Fallback Business modifier ($/hr on top of the base rate) when no Business RateConfig row exists; mirrors the seed default. */
export const FALLBACK_BUSINESS_DELTA = 20;

/**
 * Default RateConfig rows, seeded by the rates route when a label is missing: Standard plus
 * $/hr modifiers. Standard and Business read the fallbacks above so they agree. Weekend,
 * after-hours and holiday surcharges are pricing settings, not rows.
 */
export const DEFAULT_RATE_ROWS = [
  {
    label: "Standard",
    ratePerHour: FALLBACK_BASE_RATE,
    flatRate: null,
    hourlyDelta: null,
    percentDelta: null,
    unit: "hour",
    isDefault: true,
  },
  {
    // Company on-site work; shown on /business, kept off the consumer pricing accordion.
    label: "Business",
    ratePerHour: null,
    flatRate: null,
    hourlyDelta: FALLBACK_BUSINESS_DELTA,
    percentDelta: null,
    unit: "modifier",
    isDefault: false,
  },
  {
    label: "At home",
    ratePerHour: null,
    flatRate: null,
    hourlyDelta: -15,
    percentDelta: null,
    unit: "modifier",
    isDefault: false,
  },
  {
    label: "Remote",
    ratePerHour: null,
    flatRate: null,
    hourlyDelta: -25,
    percentDelta: null,
    unit: "modifier",
    isDefault: false,
  },
];

/** Region label for nationwide NZ public holidays in the PublicHoliday table. */
export const NZ_REGION = "NZ";
/** Region for the operator's regional anniversary day (also charged the holiday surcharge). */
export const HOME_REGION = "Auckland";

/**
 * Cancellation rules. Remote only costs the slot (no drive), so it gets a shorter free
 * window, a smaller flat fee and no call-out tier.
 */
export interface CancellationPolicy {
  /** In-person cancellations made more than this many hours before the booking are free. */
  freeNoticeHours: number;
  /** In-person cancellations made within this many hours of the booking bill fullCallOutFee plus round-trip travel (the assumed-driving window). */
  travelChargeHours: number;
  /** Flat fee for an in-person cancellation inside freeNoticeHours but outside travelChargeHours. */
  callOutFee: number;
  /** Full call-out for an in-person cancellation inside travelChargeHours or a no-show; replaces callOutFee, plus travel. */
  fullCallOutFee: number;
  /** Remote cancellations made more than this many hours before the booking are free. */
  remoteFreeNoticeHours: number;
  /** Flat fee for a remote cancellation inside remoteFreeNoticeHours or a remote no-show; never travel. */
  remoteFee: number;
  /** When true, a customer self-cancel via the website auto-sends the fee invoice instead of leaving it as a draft. */
  autoSendCancellationInvoice: boolean;
}

export const CANCELLATION: CancellationPolicy = {
  freeNoticeHours: 12,
  travelChargeHours: 1,
  callOutFee: 35,
  fullCallOutFee: 65,
  remoteFreeNoticeHours: 4,
  remoteFee: 25,
  autoSendCancellationInvoice: true,
};

/**
 * Cancelling within this many hours of making the booking is always free, whatever the notice.
 * Bookings open well inside the free-notice window, so a quick change of mind would otherwise
 * cost the fee. Never applies to a no-show.
 */
export const FREE_CANCEL_GRACE_HOURS = 1;

/** Which cancellation fee is being billed. */
export type CancellationReason = "late-cancellation" | "no-show";

/**
 * Whether the cancelled booking was on site or remote; only in-person has a drive, so
 * {@link CANCELLATION.travelChargeHours} never applies to remote.
 */
export type CancelMeetingType = "in-person" | "remote";

/** What a cancellation actually bills, once the policy has been applied. */
export interface CancellationCharge {
  /** Fee in NZD; 0 when the cancel was made with enough notice to be free. */
  fee: number;
  /** True when the round trip is billed on top of the fee. */
  travelApplies: boolean;
  /** True when the cancel earned the full call-out rather than the flat late fee. */
  isFullCallOut: boolean;
}

/**
 * Applies the cancellation policy to one booking. In person: free, then callOutFee, then full
 * call-out plus travel inside travelChargeHours. Remote: free or remoteFee. No-shows always pay;
 * a cancel within {@link FREE_CANCEL_GRACE_HOURS} of booking never does.
 * @param bookingStart - When the booking was due to start.
 * @param cancelledAt - When the client called it off; ignored for a no-show.
 * @param options - Booking shape.
 * @param options.reason - Late cancellation or no-show.
 * @param options.meetingType - On site or remote.
 * @param options.policy - Live policy (defaults to the module constant).
 * @param options.bookedAt - When the booking was made, for the grace period; omit to skip it.
 * @returns The fee, whether travel is added, and which tier applied.
 */
export function assessCancellation(
  bookingStart: Date,
  cancelledAt: Date,
  options: {
    reason: CancellationReason;
    meetingType: CancelMeetingType;
    policy?: CancellationPolicy;
    bookedAt?: Date;
  },
): CancellationCharge {
  const p = options.policy ?? CANCELLATION;
  const noShow = options.reason === "no-show";

  if (!noShow && options.bookedAt && isWithinBookingGrace(options.bookedAt, cancelledAt)) {
    return { fee: 0, travelApplies: false, isFullCallOut: false };
  }

  if (options.meetingType === "remote") {
    const charged =
      noShow || isWithinCancellationWindow(bookingStart, cancelledAt, p.remoteFreeNoticeHours);
    return { fee: charged ? p.remoteFee : 0, travelApplies: false, isFullCallOut: false };
  }

  const feeApplies =
    noShow || isWithinCancellationWindow(bookingStart, cancelledAt, p.freeNoticeHours);
  if (!feeApplies) return { fee: 0, travelApplies: false, isFullCallOut: false };

  const isFullCallOut =
    noShow || isWithinTravelWindow(bookingStart, cancelledAt, p.travelChargeHours);
  return {
    fee: isFullCallOut ? p.fullCallOutFee : p.callOutFee,
    travelApplies: isFullCallOut,
    isFullCallOut,
  };
}

/**
 * Invoice line wording for a cancellation fee, shared by the auto-draft and the calculator.
 * @param reason - Which fee this is.
 * @param date - The cancelled booking's original start.
 * @returns Line description, e.g. "Late cancellation fee - 15 Jul 2026".
 */
export function cancellationFeeLabel(reason: CancellationReason, date: Date | string): string {
  const when = formatDateShort(date);
  return reason === "no-show" ? `No-show fee - ${when}` : `Late cancellation fee - ${when}`;
}

/**
 * Customer-facing invoice note for a cancellation fee.
 * @param reason - Which fee this is.
 * @param date - The cancelled booking's original start.
 * @returns Note text written onto the invoice.
 */
export function cancellationNotes(reason: CancellationReason, date: Date | string): string {
  const when = formatDateShort(date);
  return reason === "no-show"
    ? `Charge for missing the appointment originally booked for ${when}.`
    : `Late cancellation fee for the appointment originally booked for ${when}.`;
}

export interface TravelChargeBreakdown {
  /** Raw round-trip cost before any rounding or floor: ((thereMins + backMins)/60) * ratePerHour. */
  rawCost: number;
  /** rawCost snapped to the nearest $5. */
  roundedCost: number;
  /** Final billed cost after the MIN_TRAVEL_CHARGE floor is applied. */
  finalCost: number;
  /** True when finalCost was lifted up to MIN_TRAVEL_CHARGE. */
  minimumApplied: boolean;
}

/**
 * Step-by-step travel-charge math behind {@link calcTravelCharge} and the operator breakdown,
 * so both match. Returns zeros for no travel (remote, or geocoded to origin).
 * @param thereMins - Outbound drive time in minutes.
 * @param backMins - Return drive time in minutes; pass thereMins again when no separate figure exists.
 * @param travelRatePerHour - Travel hourly rate, sourced from the pricing settings.
 * @param minTravelCharge - Travel floor (live pricing setting); defaults to the code const.
 * @returns Per-step breakdown of the round-trip charge.
 */
export function breakdownTravelCharge(
  thereMins: number,
  backMins: number,
  travelRatePerHour: number,
  minTravelCharge: number = MIN_TRAVEL_CHARGE,
): TravelChargeBreakdown {
  if (thereMins + backMins <= 0 || travelRatePerHour <= 0) {
    return { rawCost: 0, roundedCost: 0, finalCost: 0, minimumApplied: false };
  }
  const rawCost = roundCents(((thereMins + backMins) / 60) * travelRatePerHour);
  const roundedCost = Math.round(rawCost / 5) * 5;
  const finalCost = Math.max(minTravelCharge, roundedCost);
  return {
    rawCost,
    roundedCost,
    finalCost,
    minimumApplied: roundedCost < minTravelCharge,
  };
}

/**
 * Round-trip travel charge: sums both legs, snaps to $5, and floors at
 * {@link MIN_TRAVEL_CHARGE}. Returns 0 for no travel (remote, or geocoded
 * to origin) so the floor doesn't invent a charge.
 * @param thereMins - Outbound drive time in minutes.
 * @param backMins - Return drive time in minutes; pass thereMins again when no separate figure exists.
 * @param travelRatePerHour - Travel hourly rate, sourced from the pricing settings.
 * @param minTravelCharge - Travel floor (live pricing setting); defaults to the code const.
 * @returns Charge in NZD (whole dollars after $5 rounding), or 0 when no travel.
 */
export function calcTravelCharge(
  thereMins: number,
  backMins: number,
  travelRatePerHour: number,
  minTravelCharge: number = MIN_TRAVEL_CHARGE,
): number {
  return breakdownTravelCharge(thereMins, backMins, travelRatePerHour, minTravelCharge).finalCost;
}

/**
 * The automatic travel entry for a job with known drive minutes, as the calculator and the
 * quick price page prefill it. Labelled by the job address, else by the drive time.
 * @param input - Job and drive details.
 * @param input.jobAddress - Visit address, or "" when unknown.
 * @param input.there - Outbound drive minutes (above 0).
 * @param input.back - Return drive minutes; defaults to `there`.
 * @param input.travelRatePerHour - Live travel rate.
 * @param input.minTravelCharge - Live travel minimum.
 * @param input.distanceKm - One-way distance, when a lookup supplied it.
 * @returns The travel entry.
 */
export function travelEntryFromMinutes(input: {
  jobAddress: string;
  there: number;
  back?: number | null;
  travelRatePerHour: number;
  minTravelCharge: number;
  distanceKm?: number;
}): TravelEntry {
  const back = input.back ?? input.there;
  const label = input.jobAddress || `${input.there} min drive`;
  return {
    label,
    cost: calcTravelCharge(input.there, back, input.travelRatePerHour, input.minTravelCharge),
    isAuto: true,
    destination: label,
    durationMinsOneWay: input.there,
    durationMinsBack: back,
    ...(input.distanceKm !== undefined ? { distanceKmOneWay: input.distanceKm } : {}),
  };
}

/**
 * True when cancelling now would trigger the call-out fee. Compared against
 * server clock so a skewed client cannot argue around the boundary.
 * @param bookingStart - The booking's startAt.
 * @param now - Reference time (defaults to current time).
 * @param freeNoticeHours - Live free-notice window (defaults to the constant).
 * @returns True when the booking is less than freeNoticeHours away.
 */
export function isWithinCancellationWindow(
  bookingStart: Date,
  now: Date = new Date(),
  freeNoticeHours: number = CANCELLATION.freeNoticeHours,
): boolean {
  const msUntil = bookingStart.getTime() - now.getTime();
  return msUntil < freeNoticeHours * 60 * 60 * 1000;
}

/**
 * True when a cancel lands inside the free grace period after the booking was made.
 * @param bookedAt - When the booking was made (Booking.createdAt).
 * @param now - Reference time (defaults to current time).
 * @returns True when less than {@link FREE_CANCEL_GRACE_HOURS} have passed since booking.
 */
export function isWithinBookingGrace(bookedAt: Date, now: Date = new Date()): boolean {
  const msSince = now.getTime() - bookedAt.getTime();
  return msSince >= 0 && msSince < FREE_CANCEL_GRACE_HOURS * 60 * 60 * 1000;
}

/**
 * True when cancelling now would also add round-trip travel on top of the
 * call-out fee (the assumed-driving window).
 * @param bookingStart - The booking's startAt.
 * @param now - Reference time (defaults to current time).
 * @param travelChargeHours - Live travel-charge window (defaults to the constant).
 * @returns True when the booking is less than travelChargeHours away.
 */
export function isWithinTravelWindow(
  bookingStart: Date,
  now: Date = new Date(),
  travelChargeHours: number = CANCELLATION.travelChargeHours,
): boolean {
  const msUntil = bookingStart.getTime() - now.getTime();
  return msUntil < travelChargeHours * 60 * 60 * 1000;
}

/**
 * Snaps to the billing increment, applies the minimum floor (even to 0), then optionally caps.
 * Shared by the public estimate route and the admin job parser.
 * @param rawMins - Raw duration in minutes (may be 0 or negative).
 * @param minBillableMins - Minimum billable floor (live setting; defaults to the const).
 * @param incrementMins - Rounding increment (live setting; defaults to the const).
 * @param ceilingMins - Optional hard cap (pass the live `maxJobMins`); omit for no ceiling.
 * @returns Billable minutes after snap, floor, and optional ceiling.
 */
export function clampBillableMins(
  rawMins: number,
  minBillableMins: number = MIN_BILLABLE_MINS,
  incrementMins: number = BILLING_INCREMENT_MINS,
  ceilingMins?: number,
): number {
  const snapped = billableMins(Math.max(0, rawMins), incrementMins);
  const floored = Math.max(minBillableMins, snapped);
  return ceilingMins != null ? Math.min(ceilingMins, floored) : floored;
}

/**
 * A parsed task's decimal-hours qty as billed grid minutes, at least one increment. Stated
 * durations round UP ("took 12 mins" never bills 10). The qty goes to whole minutes first:
 * the model writes hours to 2 dp, so a stated 10 min arrives as 0.17h = 10.2 min, and
 * rounding that up would bill 15. A 2 dp qty is never more than 0.3 min off.
 * @param qty - Task quantity in decimal hours, as the model emitted it.
 * @param explicit - Whether the operator stated this task's duration.
 * @param incrementMins - Live billing increment.
 * @returns Billed minutes, a multiple of the increment.
 */
export function snapTaskQtyMins(qty: number, explicit: boolean, incrementMins: number): number {
  const steps = Math.round((qty || 0) * 60) / incrementMins;
  return Math.max(incrementMins, (explicit ? Math.ceil(steps) : Math.round(steps)) * incrementMins);
}

// > Copy generators
// Figures are passed in so text matches live values; `**…**` marks bold for the pricing page.

/**
 * Renders an hour count for customer-facing copy, singular at 1.
 * @param n - Number of hours.
 * @returns e.g. "1 hour", "12 hours".
 */
export function hours(n: number): string {
  return `${n} hour${n === 1 ? "" : "s"}`;
}

/**
 * Renders a day count for customer-facing copy, singular at 1.
 * @param n - Number of days.
 * @returns e.g. "1 day", "30 days".
 */
function days(n: number): string {
  return `${n} day${n === 1 ? "" : "s"}`;
}

/**
 * Renders a minute count for customer-facing copy, as hours when whole ("1 hour", not "60 minutes").
 * @param n - Number of minutes.
 * @returns e.g. "30 minutes", "1 hour", "90 minutes".
 */
function minutes(n: number): string {
  return n % 60 === 0 ? hours(n / 60) : `${n} minute${n === 1 ? "" : "s"}`;
}

/**
 * The three in-person cancellation tiers as a short inline list, for the FAQ
 * line that tells people the cancel page shows which tier they are in.
 * @param p - Cancellation policy (defaults to the module constant).
 * @returns e.g. "free / $35 cancellation fee / $65 late-cancellation fee + travel".
 */
export function cancellationTiersCopy(p: CancellationPolicy = CANCELLATION): string {
  return `free / ${formatMoneyCompact(p.callOutFee)} cancellation fee / ${formatMoneyCompact(p.fullCallOutFee)} late-cancellation fee + travel`;
}

/**
 * FAQ answer for a missed appointment. A no-show bills like a cancel inside travelChargeHours,
 * so only notice beyond that window avoids travel.
 * @param p - Cancellation policy (defaults to the module constant).
 * @returns The charge sentence and the how-to-avoid-it sentence.
 */
export function noShowCopy(p: CancellationPolicy = CANCELLATION): {
  charge: string;
  notice: string;
} {
  return {
    charge:
      `A missed in-person appointment is billed like a cancellation inside ` +
      `${hours(p.travelChargeHours)}: the ${formatMoneyCompact(p.fullCallOutFee)} late-cancellation fee plus the round-trip ` +
      `travel I would have made to your address. A missed remote session is the ${formatMoneyCompact(p.remoteFee)} ` +
      `remote fee.`,
    notice:
      `If you realise you can't make it, let me know as soon as you can. With more than ` +
      `${hours(p.travelChargeHours)} notice it drops to the ${formatMoneyCompact(p.callOutFee)} cancellation fee ` +
      `with no travel, and with ${hours(p.freeNoticeHours)} or more there's no fee at all.`,
  };
}

/**
 * Cancellation policy text (pricing accordion, FAQ, booking emails, success page). Paragraphs
 * are separated by a blank line, so render it one paragraph per "\n\n" part.
 * @param p - Cancellation policy (defaults to the module constant).
 * @param opts - Optional narrowing for a context that knows the meeting type.
 * @param opts.only - Show just this tier; omit to show both (the general case).
 * @param opts.inEmail - True inside a booking email, whose closing points at its own Cancel
 * button rather than "the link in your confirmation email".
 * @returns Copy describing the cancellation rules, paragraphs split by "\n\n".
 */
export function cancellationCopy(
  p: CancellationPolicy = CANCELLATION,
  opts?: { only?: "in_person" | "remote"; inEmail?: boolean },
): string {
  const inPerson =
    `**In-person visits:** free if cancelled at least **${hours(p.freeNoticeHours)}** before your ` +
    `appointment. Inside that window, a **${formatMoneyCompact(p.callOutFee)} cancellation fee** applies. If ` +
    `cancelled within **${hours(p.travelChargeHours)}** of the appointment (when I would already ` +
    `be on the way), or if nobody is there when I arrive, a **${formatMoneyCompact(p.fullCallOutFee)} ` +
    `late-cancellation fee** applies instead, plus **round-trip travel**.`;
  const remote =
    `**Remote sessions:** free if cancelled at least **${hours(p.remoteFreeNoticeHours)}** before ` +
    `your appointment. Inside that window, or if you are not there, a **${formatMoneyCompact(p.remoteFee)} fee** ` +
    `applies.`;
  const grace =
    `Changed your mind? Cancelling within **${hours(FREE_CANCEL_GRACE_HOURS)}** of making the ` +
    `booking is always free.`;
  // One channel list everywhere: the link or button, a reply to the email, or phone or text.
  const closing = opts?.inEmail
    ? `To cancel, use the Cancel appointment button above, reply to this email, or phone or text me.`
    : `To cancel, use the link in your confirmation email, reply to that email, or phone or text me.`;

  // A booking's emails show just its own tier; general pages (pricing, FAQ) get both.
  const tiers =
    opts?.only === "in_person"
      ? [inPerson]
      : opts?.only === "remote"
        ? [remote]
        : [inPerson, remote];

  return [...tiers, grace, closing].join("\n\n");
}

/**
 * Unsuccessful-visit rule copy: full rate only when fixed, discounted labour otherwise, plus a
 * free grace period on the return visit (sentence dropped when 0). Which returns qualify is the
 * operator's call at invoicing, since no booking field records it.
 * @param factor - Unsuccessful-visit charge fraction (defaults to the constant).
 * @param freeMins - Minutes covered free at the start of a return visit (defaults to the constant).
 * @returns Multi-paragraph copy describing the unsuccessful-visit rule.
 */
export function unsuccessfulWorkCopy(
  factor: number = UNSUCCESSFUL_WORK_FACTOR,
  freeMins: number = NO_FIX_FREE_MINS,
): string {
  const chargePhrase =
    factor <= 0
      ? "**No charge**"
      : factor === 0.5
        ? "**Half price**"
        : `**${Math.round(factor * 100)}% of the agreed rate**`;
  const paragraphs = [
    "A visit bills at the agreed rate when the problem is **fixed** - the issue described no longer reproduces by the end of the visit. A partial fix counts as a fix.",
    `${chargePhrase} applies to the labour whenever I can't put the problem right - even when I leave you with a clear diagnosis of what's wrong and what to do next (for example, 'the drive is failing - here is the replacement to order'). Travel and any parts are charged as normal.`,
  ];
  if (freeMins > 0) {
    paragraphs.push(
      `If I leave without fixing the problem, the first **${minutes(freeMins)}** of the return visit are free, whether I'm back at your place or picking it up remotely. That's different from simply running out of time: if the job was going fine and just needed longer, the next visit carries on at the normal rate.`,
    );
  }
  return paragraphs.join("\n\n");
}

/**
 * Workmanship-guarantee text (pricing accordion + FAQ): fallout from a prior visit's changes is
 * fixed free inside the window. Callers hide it when the window is 0.
 * @param windowDays - Days after a visit the guarantee covers (defaults to the constant).
 * @returns Copy describing the workmanship guarantee.
 */
export function workmanshipCopy(windowDays: number = WORKMANSHIP_WINDOW_DAYS): string {
  return (
    `If something I changed on a previous visit causes a new problem within ` +
    `**${days(windowDays)}**, I put it right at **no charge** - labour and travel. ` +
    `That is how I stand behind my work.\n\n` +
    `This covers fallout from my own work. A separate new issue, or a fault ` +
    `outside what I touched, is billed as its own job at the agreed rate.`
  );
}

/**
 * Parts-billing text (pricing accordion + FAQ). No settings input - the
 * at-cost promise has no figure to track.
 * @returns Copy describing how parts and hardware are billed.
 */
export function partsCopy(): string {
  return (
    `Parts and hardware are billed **at cost** - what the supplier charged, ` +
    `receipt included, **no markup** and no commission. You approve the price ` +
    `before I buy anything on your behalf.`
  );
}

/**
 * Travel-policy text, quoting the live travel rate.
 * @param travelRatePerHour - Current travel rate from the pricing settings.
 * @param minTravelCharge - Live minimum travel charge (defaults to the constant).
 * @returns Copy describing the travel charge model.
 */
export function travelCopy(
  travelRatePerHour: number,
  minTravelCharge: number = MIN_TRAVEL_CHARGE,
): string {
  return (
    // Formatted: a promo can halve these into cents, and raw maths prints "$7.5".
    `Travel is **one round trip** billed at **${formatMoneyCompact(travelRatePerHour)}/hr** - a separate, ` +
    `lower rate than labour, with the total **rounded to the nearest $5**. ` +
    `**Minimum ${formatMoneyCompact(minTravelCharge)}** when there is any travel at all. ` +
    `If a job runs long and needs a second visit, **that second trip is on me**.`
  );
}

/**
 * Minimum-charge text used on the pricing page accordion.
 * @param minBillableMins - Live minimum billable time (defaults to the constant).
 * @param billingIncrementMins - Live rounding increment (defaults to the constant).
 * @returns Copy describing the minimum billable time.
 */
export function minimumsCopy(
  minBillableMins: number = MIN_BILLABLE_MINS,
  billingIncrementMins: number = BILLING_INCREMENT_MINS,
): string {
  return (
    `**${minBillableMins} minutes minimum** per job, then ` +
    `**${billingIncrementMins}-minute increments** after that. ` +
    `Quick calls and emails stay **free** - time counts once I log in to your computer ` +
    `or we start fixing something over the phone.`
  );
}

/** Where the figure goes in a rate sentence ("Remote or phone help is {rate}."). */
export const RATE_SLOT = "{rate}";

/** One hourly rate as public copy quotes it. */
export interface RateCopyLine {
  /** $/hr charged, after any promo. */
  price: number;
  /** Words after the figure in a short list, e.g. "at your place". */
  shortPhrase: string;
  /** Full sentence with {@link RATE_SLOT} where the figure goes. */
  sentence: string;
}

/**
 * The hourly rates as one short list, for meta descriptions and one-line summaries.
 * @param lines - Rates in display order.
 * @returns e.g. "$100/hr at your place, $75/hr remote or by phone and $70/hr for work I take away".
 */
export function ratesListCopy(lines: ReadonlyArray<RateCopyLine>): string {
  const parts = lines.map((l) => `${perHourLabel(l.price)} ${l.shortPhrase}`);
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

/**
 * The hourly rates as full sentences, one per rate, for FAQ-style answers.
 * @param lines - Rates in display order.
 * @returns e.g. "Work at your place is $100/hr. Remote or phone help is $75/hr."
 */
export function rateSentencesCopy(lines: ReadonlyArray<RateCopyLine>): string {
  return lines.map((l) => l.sentence.replace(RATE_SLOT, perHourLabel(l.price))).join(" ");
}

/**
 * A surcharge as customer copy states it.
 * @param perHour - Surcharge in $/hr.
 * @returns e.g. "$10/hr".
 */
function perHourLabel(perHour: number): string {
  return `${formatMoneyCompact(perHour)}/hr`;
}

/**
 * Short wording for the labour share an unsuccessful visit still charges, for the
 * calculator's "Didn't finish" chip and Quick price's "Couldn't fix it" box.
 * @param factor - Charged fraction of the labour (0.5 = half).
 * @returns "half-price labour", "no labour charge", or e.g. "labour at 40%".
 */
export function unsuccessfulShareLabel(factor: number): string {
  if (factor <= 0) return "no labour charge";
  if (factor === 0.5) return "half-price labour";
  return `labour at ${Math.round(factor * 100)}%`;
}

/**
 * One-line caveat for copy that quotes a weekday rate: what weekends, weekday evenings and
 * holidays add. The surcharges are flat, so one figure holds for every rate.
 * @param rules - Live surcharge settings from the pricing group.
 * @param rules.publicHolidayPerHour - Public-holiday surcharge in $/hr (0 = off).
 * @param rules.weekendPerHour - Weekend surcharge in $/hr (0 = off), which after hours shares.
 * @param rules.afterHoursFromHour - NZ hour from which a weekday start bills after hours, or
 * null when only ticked by hand (left unsaid).
 * @returns The sentence, or null when neither surcharge is on.
 */
export function surchargeCaveat(rules: SurchargeRules): string | null {
  const { weekendPerHour, publicHolidayPerHour, afterHoursFromHour } = rules;
  const weekendSubject =
    afterHoursFromHour == null
      ? "Weekends"
      : `Weekends and weekday visits starting from ${hourLabel(afterHoursFromHour)}`;
  if (weekendPerHour > 0 && publicHolidayPerHour > 0) {
    return (
      `${weekendSubject} add ${perHourLabel(weekendPerHour)} to labour, and public holidays ` +
      `add ${perHourLabel(publicHolidayPerHour)}, as do Christmas Eve and New Year's Eve.`
    );
  }
  if (weekendPerHour > 0) {
    return `${weekendSubject} add ${perHourLabel(weekendPerHour)} to labour.`;
  }
  if (publicHolidayPerHour > 0) {
    return `Public holidays add ${perHourLabel(publicHolidayPerHour)} to labour, as do Christmas Eve and New Year's Eve.`;
  }
  return null;
}

/** A labour surcharge: a public holiday, a weekend, or after hours on a weekday. */
export interface DateSurcharge {
  /** Why it applies, for the calculator strip: the holiday's name, "Weekend" or "After hours". */
  reason: string;
  /** Invoice-line wording without the amount, e.g. "Weekend surcharge". */
  label: string;
  /** Dollars added to every billed labour hour, whatever that line's own rate. */
  perHour: number;
}

/** The pricing settings that decide a job's labour surcharge. */
export interface SurchargeRules {
  /** Public-holiday surcharge in $/hr (0 = off). */
  publicHolidayPerHour: number;
  /** Weekend surcharge in $/hr (0 = off), which after hours shares. */
  weekendPerHour: number;
  /** NZ hour from which a weekday start bills after hours; null or absent = only when ticked. */
  afterHoursFromHour?: number | null;
}

/**
 * The labour surcharge for a job's date and start. A public holiday wins over a weekend (never
 * stacked), even when set to $0, and either wins over after hours. After hours starts on the
 * hour itself, so a 6pm start with a 6pm cutoff bills after hours and 5:45pm doesn't.
 * @param holidayName - The NZ public holiday on the job date, or null.
 * @param weekday - NZ weekday of the job, 0 = Sunday through 6 = Saturday.
 * @param rules - Live surcharge settings from the pricing group.
 * @param startMins - NZ start in minutes from midnight, or null when unknown (no after hours).
 * @returns The surcharge to apply, or null when none does.
 */
export function dateSurcharge(
  holidayName: string | null,
  weekday: number,
  rules: SurchargeRules,
  startMins: number | null = null,
): DateSurcharge | null {
  if (holidayName !== null) {
    return rules.publicHolidayPerHour > 0
      ? {
          reason: holidayName,
          label: "Public holiday surcharge",
          perHour: rules.publicHolidayPerHour,
        }
      : null;
  }
  if (weekday === 0 || weekday === 6) return weekendSurcharge(rules.weekendPerHour);
  const from = rules.afterHoursFromHour;
  if (startMins !== null && from != null && startMins >= from * 60) {
    return afterHoursSurcharge(rules.weekendPerHour);
  }
  return null;
}

/**
 * The weekend surcharge at a given amount.
 * @param perHour - Weekend surcharge in $/hr.
 * @returns The surcharge, or null when weekend rates are off (0).
 */
function weekendSurcharge(perHour: number): DateSurcharge | null {
  return perHour > 0 ? { reason: "Weekend", label: "Weekend surcharge", perHour } : null;
}

/**
 * The after-hours surcharge, billed at the weekend amount.
 * @param perHour - Weekend surcharge in $/hr.
 * @returns The surcharge, or null when weekend rates are off (0).
 */
export function afterHoursSurcharge(perHour: number): DateSurcharge | null {
  return perHour > 0 ? { reason: "After hours", label: "After-hours surcharge", perHour } : null;
}

/**
 * The surcharge an operator's tick switches: the date's own, else the weekend surcharge billed
 * as after hours, so an evening call on a weekday reads right on the invoice.
 * @param fromDate - The job's surcharge from {@link dateSurcharge}, or null.
 * @param weekendPerHour - Weekend surcharge in $/hr (0 = off), which after hours shares.
 * @returns The surcharge the tick controls, or null when there's nothing to switch on.
 */
export function surchargeOption(
  fromDate: DateSurcharge | null,
  weekendPerHour: number,
): DateSurcharge | null {
  return fromDate ?? afterHoursSurcharge(weekendPerHour);
}

/**
 * The surcharge a job bills once the operator's tick is applied.
 * @param fromDate - The date's surcharge from {@link dateSurcharge}, or null.
 * @param on - The tick: true bills {@link surchargeOption}, false bills none, null follows the date.
 * @param weekendPerHour - Weekend surcharge in $/hr (0 = off).
 * @returns The surcharge to bill, or null.
 */
export function chosenSurcharge(
  fromDate: DateSurcharge | null,
  on: boolean | null,
  weekendPerHour: number,
): DateSurcharge | null {
  if (on === null) return fromDate;
  return on ? surchargeOption(fromDate, weekendPerHour) : null;
}

/**
 * The labour rise a booking-page note states.
 * @param surcharge - The surcharge.
 * @returns e.g. "labour costs $10/hr more".
 */
function surchargeRise(surcharge: DateSurcharge): string {
  return `labour costs ${perHourLabel(surcharge.perHour)} more`;
}

/**
 * Short customer-facing note beside the start-time heading when a surcharged booking day is
 * picked. Holidays read "holiday rates", since Christmas Eve and New Year's Eve bill them
 * without being public holidays.
 * @param surcharge - The day's surcharge.
 * @returns One line naming the reason and the rise, e.g. "Weekend rates: labour costs $10/hr more".
 */
export function dateSurchargeNote(surcharge: DateSurcharge): string {
  return surcharge.reason === "Weekend"
    ? `Weekend rates: ${surchargeRise(surcharge)}`
    : `${surcharge.reason}: holiday rates, ${surchargeRise(surcharge)}`;
}

/**
 * Label for the booking page's Show evening times tick, stating when after-hours rates start
 * and what they add, so nobody ticks it without seeing the price.
 * @param surcharge - The weekday's after-hours surcharge.
 * @param fromHour - NZ hour from which a weekday start bills after hours.
 * @returns e.g. "Show evening times: from 6pm, labour costs $10/hr more".
 */
export function eveningTickLabel(surcharge: DateSurcharge, fromHour: number): string {
  return `Show evening times: from ${hourLabel(fromHour)}, ${surchargeRise(surcharge)}`;
}

/**
 * Line under a booking estimate whose labour range includes a surcharge.
 * @param surcharge - The picked slot's surcharge from {@link dateSurcharge}.
 * @returns One short sentence naming the surcharge and its amount.
 */
export function quoteSurchargeNote(surcharge: DateSurcharge): string {
  const kind =
    surcharge.reason === "Weekend"
      ? "weekend"
      : surcharge.reason === "After hours"
        ? "after-hours"
        : "holiday";
  return `Includes the ${perHourLabel(surcharge.perHour)} ${kind} surcharge on labour.`;
}

/**
 * GST disclosure text. Reads either the flag default or an explicit override.
 * @param registered - GST-registration state (defaults to the module constant).
 * @returns Copy describing the GST stance.
 */
export function gstCopy(registered: boolean = GST_REGISTERED): string {
  return registered
    ? "Prices **include 15% GST**. The price you see is the price you pay; the invoice shows the GST breakdown."
    : "**Not GST registered.** The price you see is the price you pay.";
}

/** Bundle of every policy value, resolved live by `getPolicy()`. */
export interface Policy {
  GST_REGISTERED: boolean;
  GST_RATE: number;
  MIN_TRAVEL_CHARGE: number;
  TRAVEL_RATE_PER_HOUR: number;
  MIN_BILLABLE_MINS: number;
  BILLING_INCREMENT_MINS: number;
  SHORT_TASK_MINS: number;
  MIN_TASK_MINS: number;
  MAX_JOB_MINS: number;
  PUBLIC_HOLIDAY_PER_HOUR: number;
  WEEKEND_PER_HOUR: number;
  AFTER_HOURS_FROM_HOUR: number | null;
  UNSUCCESSFUL_WORK_FACTOR: number;
  NO_FIX_FREE_MINS: number;
  WORKMANSHIP_WINDOW_DAYS: number;
  MERGE_SUGGEST_GAP_MINS: number;
  CANCELLATION: CancellationPolicy;
}
