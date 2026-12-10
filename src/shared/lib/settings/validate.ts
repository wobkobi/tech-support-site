// src/shared/lib/settings/validate.ts
// Settings write-path validation: validateGroup checks one group's fields; checkGuardrails checks
// cross-setting coherence as BLOCK or WARN. Hand-rolled, no zod.

import type { IetcConfig, TaxBracket } from "@/features/business/lib/tax/types";
import { parseDateKey } from "@/shared/lib/date-format";
import { MAX_BRAND_HASHTAGS, parseHashtags } from "@/shared/lib/hashtags";
import {
  HASHTAGS_DEFAULT_LABELS,
  QUEUE_FILL_DAYS_RANGE,
  SLOT_MINUTE_RANGE,
  SLOT_MINUTE_STEP,
  VEHICLE_FUEL_LABELS,
  WATERMARK_CORNER_LABELS,
  WATERMARK_LOGO_LABELS,
  WATERMARK_OPACITY_RANGE,
  WATERMARK_SIZE_RANGE,
} from "@/shared/lib/settings/field-meta";
import type {
  AvailabilitySettings,
  CommsSettings,
  EstimatorSettings,
  IdentitySettings,
  PricingSettings,
  ReviewsSettings,
  SchedulingSettings,
  Settings,
  SettingsGroup,
  SocialSettings,
  TaxSettings,
} from "@/shared/lib/settings/types";
import { DAY_NAMES, WEEKDAYS } from "@/shared/lib/timezone-utils";

/** A single rejected field plus the reason, surfaced inline by the form. */
export interface FieldError {
  field: string;
  message: string;
}

/** A coherence finding across groups. `block` rejects the save; `warn` confirms. */
export interface GuardrailIssue {
  level: "block" | "warn";
  message: string;
}

/**
 * Finite-number guard with an inclusive range.
 * @param n - Candidate value.
 * @param min - Lower bound (inclusive).
 * @param max - Upper bound (inclusive).
 * @returns Whether `n` is a finite number within `[min, max]`.
 */
function inRange(n: unknown, min: number, max: number): n is number {
  return typeof n === "number" && Number.isFinite(n) && n >= min && n <= max;
}

/**
 * True for a non-negative finite number (fees, minutes, counts that allow 0 = off).
 * @param n - Candidate value.
 * @returns Whether `n` is a finite number >= 0.
 */
function nonNeg(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && n >= 0;
}

/** Most income-tax bands the settings accept (NZ has five). */
export const MAX_TAX_BANDS = 10;

/**
 * True for a plain `{}` object; also tells {@link deepMerge} what it can merge into.
 * @param v - Candidate value.
 * @returns Whether `v` is a plain object.
 */
export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Overlays an override onto a base: plain objects merge recursively; arrays, scalars and an
 * explicit `null` ("off") replace. Extra override keys are kept. Used to resolve stored rows
 * over the defaults, both on read and when the admin restores an older version.
 * @param base - Default value for this branch.
 * @param override - Stored override (may be partial or undefined).
 * @returns Merged value of the base's type.
 */
export function deepMerge<T>(base: T, override: unknown): T {
  if (override === undefined) return base;
  if (!isPlainObject(base) || !isPlainObject(override)) return override as T;
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (value === undefined) continue;
    out[key] = key in base ? deepMerge((base as Record<string, unknown>)[key], value) : value;
  }
  return out as T;
}

/**
 * Validates the income-tax bands: 1 to {@link MAX_TAX_BANDS} of them, each rate a
 * fraction, limits rising, and only the last band open-ended (`upTo: null`).
 * @param brackets - Proposed bands, lowest first.
 * @returns List of field errors (empty when valid).
 */
function validateBrackets(brackets: TaxBracket[]): FieldError[] {
  if (!Array.isArray(brackets) || brackets.length === 0 || brackets.length > MAX_TAX_BANDS)
    return [{ field: "brackets", message: `Needs 1-${MAX_TAX_BANDS} tax bands.` }];
  if (!brackets.every(isPlainObject))
    return [{ field: "brackets", message: "Each band needs a limit and a rate." }];
  const errors: FieldError[] = [];
  const last = brackets.length - 1;
  let prevUpTo = 0;
  brackets.forEach((b, i) => {
    if (!inRange(b.rate, 0, 1))
      errors.push({ field: `brackets.${i}.rate`, message: "Must be 0-100%." });
    if (i === last) {
      if (b.upTo !== null)
        errors.push({ field: `brackets.${i}.upTo`, message: "The top band has no upper limit." });
    } else if (!nonNeg(b.upTo) || b.upTo <= prevUpTo) {
      errors.push({
        field: `brackets.${i}.upTo`,
        message: "Each limit must be above the one before.",
      });
    } else {
      prevUpTo = b.upTo;
    }
  });
  return errors;
}

/**
 * Validates the IETC settings: dollar figures 0 or more, the reduction a fraction of a
 * dollar, and start <= full-credit limit <= cut-off.
 * @param ietc - Proposed IETC settings.
 * @returns List of field errors (empty when valid).
 */
function validateIetc(ietc: IetcConfig): FieldError[] {
  if (!isPlainObject(ietc))
    return [{ field: "ietc.enabled", message: "Missing the IETC settings." }];
  const errors: FieldError[] = [];
  if (typeof ietc.enabled !== "boolean")
    errors.push({ field: "ietc.enabled", message: "Must be on or off." });
  for (const key of ["annual", "from", "fullTo", "cutoff"] as const) {
    if (!nonNeg(ietc[key])) errors.push({ field: `ietc.${key}`, message: "Must be $0 or more." });
  }
  if (!inRange(ietc.abatementPerDollar, 0, 1))
    errors.push({ field: "ietc.abatementPerDollar", message: "Must be 0-100 cents per dollar." });
  if (nonNeg(ietc.from) && nonNeg(ietc.fullTo) && ietc.from > ietc.fullTo)
    errors.push({ field: "ietc.fullTo", message: "Must be at or above where the credit starts." });
  if (nonNeg(ietc.fullTo) && nonNeg(ietc.cutoff) && ietc.fullTo > ietc.cutoff)
    errors.push({ field: "ietc.cutoff", message: "Must be at or above the full-credit limit." });
  return errors;
}

/**
 * Validates the availability group's shape + bounds.
 * @param a - Proposed availability settings.
 * @returns List of field errors (empty when valid).
 */
function validateAvailability(a: AvailabilitySettings): FieldError[] {
  const errors: FieldError[] = [];
  if (typeof a.acceptingBookings !== "boolean")
    errors.push({ field: "acceptingBookings", message: "Must be on or off." });
  if (!inRange(a.maxAdvanceDays, 1, 365))
    errors.push({ field: "maxAdvanceDays", message: "Must be between 1 and 365 days." });
  if (!nonNeg(a.minHoursNotice))
    errors.push({ field: "minHoursNotice", message: "Must be 0 or more hours (0 = off)." });
  if (!inRange(a.gapAfterJobMin, 0, 240))
    errors.push({ field: "gapAfterJobMin", message: "Must be 0-240 minutes." });
  if (!inRange(a.noticeWhileOutHours, 0, 24))
    errors.push({ field: "noticeWhileOutHours", message: "Must be 0-24 hours." });
  if (a.sameDayCutoffHour !== null && !inRange(a.sameDayCutoffHour, 0, 23))
    errors.push({
      field: "sameDayCutoffHour",
      message: "Must be an hour 0-23, or blank to disable.",
    });
  if (!nonNeg(a.bufferMin))
    errors.push({ field: "bufferMin", message: "Must be 0 or more minutes." });
  if (!nonNeg(a.bookingBufferAfterMin))
    errors.push({ field: "bookingBufferAfterMin", message: "Must be 0 or more minutes." });
  if (!inRange(a.durations?.short, 5, 600))
    errors.push({ field: "durations.short", message: "Standard duration must be 5-600 minutes." });
  if (!inRange(a.durations?.long, 5, 600))
    errors.push({ field: "durations.long", message: "Extended duration must be 5-600 minutes." });
  if (a.maxJobsPerDay !== null && !nonNeg(a.maxJobsPerDay))
    errors.push({
      field: "maxJobsPerDay",
      message: "Must be 0/blank (unlimited) or a positive count.",
    });
  if (a.maxBillableHoursPerDay !== null && !nonNeg(a.maxBillableHoursPerDay))
    errors.push({
      field: "maxBillableHoursPerDay",
      message: "Must be 0/blank (unlimited) or positive.",
    });
  if (!Array.isArray(a.subSlotMinutes) || a.subSlotMinutes.some((m) => !inRange(m, 0, 59)))
    errors.push({ field: "subSlotMinutes", message: "Each sub-slot offset must be 0-59." });

  if (!Array.isArray(a.morningGuards)) {
    errors.push({ field: "morningGuards", message: "Must be a list of guard rules." });
  } else {
    a.morningGuards.forEach((g, i) => {
      if (typeof g?.enabled !== "boolean")
        errors.push({ field: `morningGuards.${i}.enabled`, message: "Must be on or off." });
      if (!inRange(g?.triggerDay, 0, 6))
        errors.push({ field: `morningGuards.${i}.triggerDay`, message: "Day must be 0-6." });
      if (!inRange(g?.triggerHour, 0, 23))
        errors.push({ field: `morningGuards.${i}.triggerHour`, message: "Hour must be 0-23." });
      if (!inRange(g?.earliestHour, 0, 23))
        errors.push({ field: `morningGuards.${i}.earliestHour`, message: "Hour must be 0-23." });
      if (
        !Array.isArray(g?.protectedDays) ||
        g.protectedDays.length === 0 ||
        g.protectedDays.some((d) => !inRange(d, 0, 6))
      )
        errors.push({
          field: `morningGuards.${i}.protectedDays`,
          message: "Pick at least one day (0-6).",
        });
    });
  }

  // Raw input: a submitted schedule really can be missing a day, so this read
  // stays optional even though the resolved type promises all seven.
  for (const day of WEEKDAYS) {
    const d = a.schedule?.[day];
    if (!d) {
      errors.push({ field: `schedule.${day}`, message: "Missing day window." });
      continue;
    }
    if (!d.enabled) continue;
    if (!inRange(d.open, 0, 23) || !inRange(d.close, 1, 24) || d.open >= d.close)
      errors.push({ field: `schedule.${day}`, message: "Open must be before close (hours 0-24)." });
    if (d.break) {
      if (
        !inRange(d.break.start, d.open, d.close) ||
        !inRange(d.break.end, d.open, d.close) ||
        d.break.start >= d.break.end
      )
        errors.push({
          field: `schedule.${day}.break`,
          message: "Break must sit inside the day's window.",
        });
    }
  }
  return errors;
}

/**
 * Validates the pricing group's shape + bounds.
 * @param p - Proposed pricing settings.
 * @returns List of field errors (empty when valid).
 */
function validatePricing(p: PricingSettings): FieldError[] {
  const errors: FieldError[] = [];
  if (typeof p.gstRegistered !== "boolean")
    errors.push({ field: "gstRegistered", message: "Must be on or off." });
  if (
    typeof p.gstRegisteredFrom !== "string" ||
    (p.gstRegisteredFrom.trim() !== "" && parseDateKey(p.gstRegisteredFrom) === null)
  )
    errors.push({
      field: "gstRegisteredFrom",
      message: "Must be a date, or blank for from the business start.",
    });
  if (!nonNeg(p.minBillableMins))
    errors.push({ field: "minBillableMins", message: "Must be 0 or more minutes (0 = no floor)." });
  if (!inRange(p.billingIncrementMins, 1, 60))
    errors.push({ field: "billingIncrementMins", message: "Must be 1-60 minutes." });
  if (!inRange(p.shortTaskMins, 1, 240))
    errors.push({ field: "shortTaskMins", message: "Must be 1-240 minutes." });
  if (!inRange(p.minTaskMins, 1, 240))
    errors.push({ field: "minTaskMins", message: "Must be 1-240 minutes." });
  if (!inRange(p.maxJobMins, 60, 1440))
    errors.push({ field: "maxJobMins", message: "Must be 60-1440 minutes (1-24 hours)." });
  if (!inRange(p.publicHolidayPerHour, 0, 500))
    errors.push({ field: "publicHolidayPerHour", message: "Must be $0-500 an hour (0 = off)." });
  if (!inRange(p.weekendPerHour, 0, 500))
    errors.push({ field: "weekendPerHour", message: "Must be $0-500 an hour (0 = off)." });
  if (p.afterHoursFromHour !== null && !inRange(p.afterHoursFromHour, 0, 23))
    errors.push({ field: "afterHoursFromHour", message: "Must be an hour 0-23, or Off." });
  if (!nonNeg(p.minTravelCharge))
    errors.push({ field: "minTravelCharge", message: "Must be 0 or more (0 = no floor)." });
  if (!nonNeg(p.travelRatePerHour))
    errors.push({ field: "travelRatePerHour", message: "Must be 0 or more (0 = free travel)." });
  if (!inRange(p.unsuccessfulWorkFactor, 0, 1))
    errors.push({
      field: "unsuccessfulWorkFactor",
      message: "Must be a fraction 0-1 (0.5 = half price, 0 = free).",
    });
  if (!inRange(p.noFixFreeMins, 0, 480))
    errors.push({
      field: "noFixFreeMins",
      message: "Must be 0-480 minutes (0 = no stated grace period).",
    });
  if (!nonNeg(p.workmanshipWindowDays))
    errors.push({
      field: "workmanshipWindowDays",
      message: "Must be 0 or more days (0 = no stated guarantee).",
    });
  if (!inRange(p.mergeSuggestGapMins, 0, 720))
    errors.push({
      field: "mergeSuggestGapMins",
      message: "Must be 0-720 minutes (0 = never suggest a merge).",
    });
  if (!nonNeg(p.cancellation?.freeNoticeHours))
    errors.push({ field: "cancellation.freeNoticeHours", message: "Must be 0 or more hours." });
  if (!nonNeg(p.cancellation?.travelChargeHours))
    errors.push({ field: "cancellation.travelChargeHours", message: "Must be 0 or more hours." });
  if (!nonNeg(p.cancellation?.callOutFee))
    errors.push({ field: "cancellation.callOutFee", message: "Must be 0 or more dollars." });
  if (!nonNeg(p.cancellation?.fullCallOutFee))
    errors.push({ field: "cancellation.fullCallOutFee", message: "Must be 0 or more dollars." });
  if (!nonNeg(p.cancellation?.remoteFreeNoticeHours))
    errors.push({
      field: "cancellation.remoteFreeNoticeHours",
      message: "Must be 0 or more hours.",
    });
  if (!nonNeg(p.cancellation?.remoteFee))
    errors.push({ field: "cancellation.remoteFee", message: "Must be 0 or more dollars." });
  // The full call-out replaces the flat fee inside the travel window, so a
  // smaller one would make cancelling later cheaper than cancelling earlier.
  if (
    nonNeg(p.cancellation?.callOutFee) &&
    nonNeg(p.cancellation?.fullCallOutFee) &&
    (p.cancellation?.fullCallOutFee ?? 0) < (p.cancellation?.callOutFee ?? 0)
  )
    errors.push({
      field: "cancellation.fullCallOutFee",
      message: "Must be at least the cancellation fee, or cancelling later would cost less.",
    });
  // travelCharge must sit inside freeNotice, or the flat-fee tier between them can
  // never be reached.
  if (
    nonNeg(p.cancellation?.freeNoticeHours) &&
    nonNeg(p.cancellation?.travelChargeHours) &&
    (p.cancellation?.travelChargeHours ?? 0) > (p.cancellation?.freeNoticeHours ?? 0)
  )
    errors.push({
      field: "cancellation.travelChargeHours",
      message: "Must be no more than the free-notice hours, or that window can never apply.",
    });
  if (typeof p.cancellation?.autoSendCancellationInvoice !== "boolean")
    errors.push({
      field: "cancellation.autoSendCancellationInvoice",
      message: "Must be on or off.",
    });
  if (!nonNeg(p.reschedule?.cutoffHours))
    errors.push({ field: "reschedule.cutoffHours", message: "Must be 0 or more hours (0 = off)." });
  if (p.reschedule?.maxReschedules !== null && !nonNeg(p.reschedule?.maxReschedules))
    errors.push({
      field: "reschedule.maxReschedules",
      message: "Must be 0/blank (no limit) or positive.",
    });
  return errors;
}

/** Upper bound on benchmark rows, to keep the estimator prompt a sane size. */
const MAX_BENCHMARKS = 40;

/**
 * Validates estimator benchmarks: unique non-empty labels with sane minute counts.
 * @param e - Proposed estimator settings.
 * @returns List of field errors (empty when valid).
 */
function validateEstimator(e: EstimatorSettings): FieldError[] {
  const errors: FieldError[] = [];
  if (!Array.isArray(e.benchmarks)) {
    errors.push({ field: "benchmarks", message: "Must be a list of benchmarks." });
    return errors;
  }
  if (e.benchmarks.length === 0)
    errors.push({ field: "benchmarks", message: "Add at least one benchmark." });
  if (e.benchmarks.length > MAX_BENCHMARKS)
    errors.push({
      field: "benchmarks",
      message: `Keep it to ${MAX_BENCHMARKS} benchmarks or fewer.`,
    });
  const seen = new Set<string>();
  e.benchmarks.forEach((b, i) => {
    const label = typeof b?.label === "string" ? b.label.trim() : "";
    if (!label) {
      errors.push({ field: `benchmarks.${i}.label`, message: "Label is required." });
    } else if (label.length > 80) {
      errors.push({
        field: `benchmarks.${i}.label`,
        message: "Keep the label under 80 characters.",
      });
    } else {
      const key = label.toLowerCase();
      if (seen.has(key))
        errors.push({
          field: `benchmarks.${i}.label`,
          message: "Duplicate label - each must be unique.",
        });
      seen.add(key);
    }
    if (!inRange(b?.mins, 1, 1440))
      errors.push({ field: `benchmarks.${i}.mins`, message: "Minutes must be 1-1440." });
  });

  // Confidence-scaled range: each band's factors are fractions, high >= low.
  const range = e.range;
  if (!range || typeof range !== "object") {
    errors.push({ field: "range", message: "Range config is required." });
  } else {
    for (const level of ["high", "medium", "low"] as const) {
      const band = range[level];
      if (!band || !inRange(band.lowFactor, 0, 5) || !inRange(band.highFactor, 0, 5)) {
        errors.push({ field: `range.${level}`, message: "Low and high must be 0-500%." });
      } else if (band.highFactor < band.lowFactor) {
        errors.push({ field: `range.${level}`, message: "High % must be at least the low %." });
      }
    }
    if (!nonNeg(range.minSpread))
      errors.push({
        field: "range.minSpread",
        message: "Minimum spread must be 0 or more dollars.",
      });
  }

  if (!inRange(e.maxJobHours, 1, 24))
    errors.push({ field: "maxJobHours", message: "Max job length must be 1-24 hours." });
  if (!inRange(e.stackHandsOnFactor, 0, 1))
    errors.push({ field: "stackHandsOnFactor", message: "Must be a fraction 0-1 (0.5 = 50%)." });
  if (!inRange(e.stackBackgroundFactor, 0, 1))
    errors.push({ field: "stackBackgroundFactor", message: "Must be a fraction 0-1 (0.2 = 20%)." });
  if (!inRange(e.lowEndFloorFactor, 0, 1))
    errors.push({ field: "lowEndFloorFactor", message: "Must be a fraction 0-1 (0.75 = 75%)." });
  return errors;
}

/**
 * Validates the comms group's shape + bounds.
 * @param c - Proposed comms settings.
 * @returns List of field errors (empty when valid).
 */
function validateComms(c: CommsSettings): FieldError[] {
  const errors: FieldError[] = [];
  for (const key of [
    "notifyConfirmation",
    "notifyReminder",
    "pushOnBooking",
    "pushOnCancellation",
    "pushOnReview",
    "pushOnRunningLate",
    "pushDailySummary",
    "pushLeaveReminder",
    "pushPhoneQuiet",
  ] as const) {
    if (typeof c[key] !== "boolean") errors.push({ field: key, message: "Must be on or off." });
  }
  if (!inRange(c.runningLateThresholdMin, 1, 60))
    errors.push({ field: "runningLateThresholdMin", message: "Must be 1-60 minutes." });
  if (!inRange(c.runningLateWindowHours, 1, 12))
    errors.push({ field: "runningLateWindowHours", message: "Must be 1-12 hours." });
  if (!inRange(c.runningLateRepeatMin, 1, 120))
    errors.push({ field: "runningLateRepeatMin", message: "Must be 1-120 minutes." });
  if (!inRange(c.phoneLocationFreshHours, 1, 24))
    errors.push({ field: "phoneLocationFreshHours", message: "Must be 1-24 hours." });
  if (!inRange(c.phoneLocationMaxAccuracyM, 50, 5000))
    errors.push({ field: "phoneLocationMaxAccuracyM", message: "Must be 50-5000 metres." });
  if (!inRange(c.phoneCheckGapMin, 1, 60))
    errors.push({ field: "phoneCheckGapMin", message: "Must be 1-60 minutes." });
  if (!inRange(c.leaveReminderLeadMin, 0, 60))
    errors.push({ field: "leaveReminderLeadMin", message: "Must be 0-60 minutes." });
  if (!inRange(c.atHomeRadiusM, 50, 2000))
    errors.push({ field: "atHomeRadiusM", message: "Must be 50-2000 metres." });
  if (!inRange(c.reminderLeadHours, 1, 168))
    errors.push({ field: "reminderLeadHours", message: "Must be 1-168 hours." });
  if (!inRange(c.priceEstimateRetentionDays, 1, 3650))
    errors.push({ field: "priceEstimateRetentionDays", message: "Must be 1-3650 days." });
  if (typeof c.invoiceRemindersEnabled !== "boolean")
    errors.push({ field: "invoiceRemindersEnabled", message: "Must be on or off." });
  if (!inRange(c.invoiceReminderFirstDays, 1, 365))
    errors.push({ field: "invoiceReminderFirstDays", message: "Must be 1-365 days." });
  if (!inRange(c.invoiceReminderSecondDays, 1, 365))
    errors.push({ field: "invoiceReminderSecondDays", message: "Must be 1-365 days." });
  if (c.invoiceReminderSecondDays <= c.invoiceReminderFirstDays)
    errors.push({
      field: "invoiceReminderSecondDays",
      message: "Second reminder must be later than the first.",
    });
  if (!inRange(c.invoiceReminderMaxCount, 0, 10))
    errors.push({ field: "invoiceReminderMaxCount", message: "Must be 0-10 reminders." });
  if (typeof c.invoiceApologyEnabled !== "boolean")
    errors.push({ field: "invoiceApologyEnabled", message: "Must be on or off." });
  if (typeof c.quietHoursEnabled !== "boolean")
    errors.push({ field: "quietHoursEnabled", message: "Must be on or off." });
  if (!inRange(c.quietHoursStart, 0, 23))
    errors.push({ field: "quietHoursStart", message: "Must be an hour from 0-23." });
  if (!inRange(c.quietHoursEnd, 0, 23))
    errors.push({ field: "quietHoursEnd", message: "Must be an hour from 0-23." });
  // Equal hours would read as "quiet all day" but mean "never quiet", so it is
  // rejected rather than silently doing nothing.
  if (c.quietHoursEnabled && c.quietHoursStart === c.quietHoursEnd)
    errors.push({ field: "quietHoursEnd", message: "Pick a different hour from the start." });
  return errors;
}

/**
 * Validates the reviews group's shape + bounds.
 * @param r - Proposed reviews settings.
 * @returns List of field errors (empty when valid).
 */
function validateReviews(r: ReviewsSettings): FieldError[] {
  const errors: FieldError[] = [];
  if (typeof r.autoApproveVerified !== "boolean")
    errors.push({ field: "autoApproveVerified", message: "Must be on or off." });
  if (typeof r.googleReviewUrl !== "string")
    errors.push({ field: "googleReviewUrl", message: "Must be a link or blank." });
  else if (r.googleReviewUrl.trim() && !/^https:\/\/\S+$/.test(r.googleReviewUrl.trim()))
    errors.push({
      field: "googleReviewUrl",
      message: "Must be a full https:// link, or blank to hide it.",
    });
  if (typeof r.reviewAskEnabled !== "boolean")
    errors.push({ field: "reviewAskEnabled", message: "Must be on or off." });
  if (!inRange(r.reviewAskDelayDays, 1, 30) || !Number.isInteger(r.reviewAskDelayDays))
    errors.push({ field: "reviewAskDelayDays", message: "Must be 1-30 whole days." });
  if (!inRange(r.reviewAskGapDays, 0, 365) || !Number.isInteger(r.reviewAskGapDays))
    errors.push({ field: "reviewAskGapDays", message: "Must be 0-365 whole days." });
  return errors;
}

/** Longest each brand profile text may be, so the prompts it feeds stay a sensible size. */
export const BRAND_TEXT_MAX = {
  notes: 1500,
  audience: 300,
  tone: 300,
  avoid: 500,
} as const;

/**
 * Validates the social group: the brand profile's text lengths, hashtag list and two Write
 * with AI defaults, the logo choices and ranges for photos, and the schedule fill settings.
 * @param s - Proposed social settings.
 * @returns List of field errors (empty when valid).
 */
function validateSocial(s: SocialSettings): FieldError[] {
  const errors: FieldError[] = [];
  const b = s.brand;
  for (const [key, max] of Object.entries(BRAND_TEXT_MAX) as [
    keyof typeof BRAND_TEXT_MAX,
    number,
  ][]) {
    const value = b?.[key];
    const field = `brand.${key}`;
    if (typeof value !== "string") errors.push({ field, message: "Must be text or blank." });
    else if (value.length > max)
      errors.push({ field, message: `Keep it under ${max} characters (now ${value.length}).` });
  }
  if (typeof b?.hashtags !== "string") {
    errors.push({ field: "brand.hashtags", message: "Must be text or blank." });
  } else {
    const { tags, bad } = parseHashtags(b.hashtags);
    if (bad.length > 0)
      errors.push({
        field: "brand.hashtags",
        message: `A hashtag can only hold letters, numbers and _ (check ${bad.join(" ")}).`,
      });
    else if (tags.length > MAX_BRAND_HASHTAGS)
      errors.push({
        field: "brand.hashtags",
        message: `Keep it to ${MAX_BRAND_HASHTAGS} hashtags (now ${tags.length}).`,
      });
  }
  if (typeof b?.hashtagsOn !== "string" || !Object.hasOwn(HASHTAGS_DEFAULT_LABELS, b.hashtagsOn))
    errors.push({ field: "brand.hashtagsOn", message: "Pick one of the listed choices." });
  if (typeof b?.emojiOn !== "boolean")
    errors.push({ field: "brand.emojiOn", message: "Must be on or off." });

  const w = s.watermark;
  if (typeof w?.on !== "boolean")
    errors.push({ field: "watermark.on", message: "Must be on or off." });
  if (typeof w?.logo !== "string" || !Object.hasOwn(WATERMARK_LOGO_LABELS, w.logo))
    errors.push({ field: "watermark.logo", message: "Pick one of the listed logos." });
  if (typeof w?.corner !== "string" || !Object.hasOwn(WATERMARK_CORNER_LABELS, w.corner))
    errors.push({ field: "watermark.corner", message: "Pick one of the listed corners." });
  if (!inRange(w?.size, WATERMARK_SIZE_RANGE.min, WATERMARK_SIZE_RANGE.max))
    errors.push({
      field: "watermark.size",
      message: `Size must be ${WATERMARK_SIZE_RANGE.min}-${WATERMARK_SIZE_RANGE.max}%.`,
    });
  if (!inRange(w?.opacity, WATERMARK_OPACITY_RANGE.min, WATERMARK_OPACITY_RANGE.max))
    errors.push({
      field: "watermark.opacity",
      message: `How solid must be ${WATERMARK_OPACITY_RANGE.min}-${WATERMARK_OPACITY_RANGE.max}%.`,
    });

  const q = s.schedules;
  if (
    !inRange(q?.fillDays, QUEUE_FILL_DAYS_RANGE.min, QUEUE_FILL_DAYS_RANGE.max) ||
    !Number.isInteger(q.fillDays)
  )
    errors.push({
      field: "schedules.fillDays",
      message: `Must be a whole number of days, ${QUEUE_FILL_DAYS_RANGE.min}-${QUEUE_FILL_DAYS_RANGE.max}.`,
    });
  if (
    !inRange(q?.defaultMinute, SLOT_MINUTE_RANGE.min, SLOT_MINUTE_RANGE.max) ||
    q.defaultMinute % SLOT_MINUTE_STEP !== 0
  )
    errors.push({
      field: "schedules.defaultMinute",
      message: "Pick one of the listed times.",
    });
  return errors;
}

/** Placeholders the email signature accepts; keep in step with `signaturePlaceholders` in the email layer. */
const SIGNATURE_PLACEHOLDERS = ["name", "company", "phone", "email", "website", "location"];

/**
 * Validates the business identity group's shape + bounds.
 * @param i - Proposed identity settings.
 * @returns List of field errors (empty when valid).
 */
function validateIdentity(i: IdentitySettings): FieldError[] {
  const errors: FieldError[] = [];
  if (!i.name.trim()) errors.push({ field: "name", message: "Operator name is required." });
  if (!i.company.trim()) errors.push({ field: "company", message: "Business name is required." });
  if (!i.email.includes("@"))
    errors.push({ field: "email", message: "Enter a valid email address." });
  if (!nonNeg(i.paymentTermsDays))
    errors.push({ field: "paymentTermsDays", message: "Must be 0 or more days." });
  if (!inRange(i.serviceRadiusKm, 1, 500))
    errors.push({ field: "serviceRadiusKm", message: "Service radius must be 1-500 km." });
  if (i.publishedHours !== null) {
    if (!inRange(i.publishedHours.open, 0, 23) || !inRange(i.publishedHours.close, 1, 24))
      errors.push({
        field: "publishedHours.open",
        message: "Published hours must be within the day.",
      });
    else if (i.publishedHours.open >= i.publishedHours.close)
      errors.push({
        field: "publishedHours.close",
        message: "Published closing time must be after the opening time.",
      });
  }
  if (!i.emailSignature.trim())
    errors.push({ field: "emailSignature", message: "Email signature cannot be empty." });
  // A misspelt placeholder renders as literal "{pone}" in a customer's inbox,
  // which no test would catch, so reject it at the point it is typed.
  const unknownPlaceholders = [...i.emailSignature.matchAll(/\{(\w+)\}/g)]
    .map((m) => m[1])
    .filter((key): key is string => key !== undefined && !SIGNATURE_PLACEHOLDERS.includes(key));
  if (unknownPlaceholders.length > 0)
    errors.push({
      field: "emailSignature",
      message: `Unknown placeholder${unknownPlaceholders.length > 1 ? "s" : ""}: ${[...new Set(unknownPlaceholders)].map((k) => `{${k}}`).join(", ")}. Available: ${SIGNATURE_PLACEHOLDERS.map((k) => `{${k}}`).join(", ")}.`,
    });
  if (i.baseAddress.lat !== null && !inRange(i.baseAddress.lat, -90, 90))
    errors.push({ field: "baseAddress.lat", message: "Latitude must be -90 to 90." });
  if (i.baseAddress.lng !== null && !inRange(i.baseAddress.lng, -180, 180))
    errors.push({ field: "baseAddress.lng", message: "Longitude must be -180 to 180." });
  return errors;
}

/**
 * Validates the tax group; rates are fractions (0.0175 = 1.75%).
 * @param t - Proposed tax settings.
 * @returns List of field errors (empty when valid).
 */
function validateTax(t: TaxSettings): FieldError[] {
  const errors: FieldError[] = [];
  if (!inRange(t.acc, 0, 1))
    errors.push({ field: "acc", message: "Must be a fraction 0-1 (e.g. 0.0175 = 1.75%)." });
  if (!inRange(t.kiwiSaver, 0, 1))
    errors.push({ field: "kiwiSaver", message: "Must be a fraction 0-1 (e.g. 0.12 = 12%)." });
  errors.push(...validateBrackets(t.brackets), ...validateIetc(t.ietc));
  if (!nonNeg(t.lowValueThreshold))
    errors.push({ field: "lowValueThreshold", message: "Must be $0 or more." });
  if (!nonNeg(t.provisionalThreshold))
    errors.push({ field: "provisionalThreshold", message: "Must be $0 or more." });
  if (
    typeof t.vehicleFuel !== "string" ||
    !Object.keys(VEHICLE_FUEL_LABELS).includes(t.vehicleFuel)
  )
    errors.push({ field: "vehicleFuel", message: "Pick one of the listed fuel types." });
  if (!isPlainObject(t.categoryBusinessUse)) {
    errors.push({ field: "categoryBusinessUse", message: "Must be a percent per category." });
  } else {
    // Keys aren't checked against EXPENSE_CATEGORIES: a renamed category's old entry is
    // harmless (nothing matches it) and the editor only writes current categories.
    for (const [category, pct] of Object.entries(t.categoryBusinessUse)) {
      if (!inRange(pct, 0, 100))
        errors.push({ field: `categoryBusinessUse.${category}`, message: "Must be 0-100%." });
    }
  }
  return errors;
}

/**
 * Validates the scheduling group: non-negative buffers, 0 disabling each rule.
 * @param s - Proposed scheduling settings.
 * @returns List of field errors (empty when valid).
 */
function validateScheduling(s: SchedulingSettings): FieldError[] {
  const errors: FieldError[] = [];
  if (!nonNeg(s.travelRoundBufferMin))
    errors.push({ field: "travelRoundBufferMin", message: "Must be 0 or more minutes." });
  if (!nonNeg(s.minHomeDwellMin))
    errors.push({
      field: "minHomeDwellMin",
      message: "Must be 0 or more minutes (0 = never suppress travel-back).",
    });
  if (!nonNeg(s.travelBackDepartureBufferMin))
    errors.push({ field: "travelBackDepartureBufferMin", message: "Must be 0 or more minutes." });
  if (!inRange(s.smartOriginLookaheadHours, 0, 24))
    errors.push({ field: "smartOriginLookaheadHours", message: "Must be 0-24 hours." });
  if (!inRange(s.pastEditLockHours, 0, 720))
    errors.push({ field: "pastEditLockHours", message: "Must be 0-720 hours." });
  if (!inRange(s.travelQuoteHour, 0, 23))
    errors.push({ field: "travelQuoteHour", message: "Must be an hour 0-23." });
  if (!inRange(s.suggestEndHour, 1, 24))
    errors.push({ field: "suggestEndHour", message: "Must be an hour 1-24." });
  if (!inRange(s.suggestWeekendEndHour, 1, 24))
    errors.push({ field: "suggestWeekendEndHour", message: "Must be an hour 1-24." });
  return errors;
}

/**
 * Validates one group's payload; groups without a validator pass (read-side clamping guards them).
 * @param group - Which group is being saved.
 * @param value - Proposed value for that group.
 * @returns Field errors (empty when valid).
 */
export function validateGroup<G extends SettingsGroup>(group: G, value: Settings[G]): FieldError[] {
  switch (group) {
    case "availability":
      return validateAvailability(value as AvailabilitySettings);
    case "pricing":
      return validatePricing(value as PricingSettings);
    case "estimator":
      return validateEstimator(value as EstimatorSettings);
    case "comms":
      return validateComms(value as CommsSettings);
    case "reviews":
      return validateReviews(value as ReviewsSettings);
    case "identity":
      return validateIdentity(value as IdentitySettings);
    case "tax":
      return validateTax(value as TaxSettings);
    case "scheduling":
      return validateScheduling(value as SchedulingSettings);
    case "social":
      return validateSocial(value as SocialSettings);
    default:
      return [];
  }
}

/**
 * Cross-setting coherence checks: BLOCK stops the save, WARN prompts a confirm.
 * @param s - The full settings with the edited group already applied.
 * @returns Guardrail issues (empty when fully coherent).
 */
export function checkGuardrails(s: Settings): GuardrailIssue[] {
  const issues: GuardrailIssue[] = [];
  const { availability: a, pricing: p, identity, comms } = s;
  const shortestJob = Math.min(a.durations.short, a.durations.long);

  // The schedule reads below stay defensive even though WeeklySchedule promises
  // all seven days: useSettingsForm runs this against the live admin draft on
  // every keystroke, with no shape validation ahead of it.

  // Each enabled day's largest contiguous window must fit the shortest job + buffer.
  for (const day of WEEKDAYS) {
    const d = a.schedule[day];
    if (!d?.enabled) continue;
    const segments = d.break ? [d.break.start - d.open, d.close - d.break.end] : [d.close - d.open];
    const largestMins = Math.max(...segments) * 60;
    if (largestMins < shortestJob + a.bookingBufferAfterMin) {
      issues.push({
        level: "block",
        message: `${DAY_NAMES[day]}'s open hours are shorter than the shortest job (${shortestJob} min) plus its after-buffer, so nobody could book ${DAY_NAMES[day]}.`,
      });
    }
  }

  // Published SEO hours are allowed to be narrower than the bookable schedule
  // (that is the point of the override), but advertising a time no day can
  // actually take sends customers to a booking form with no such slot.
  if (identity.publishedHours) {
    const open = WEEKDAYS.map((day) => a.schedule[day]).filter((d): d is NonNullable<typeof d> =>
      Boolean(d?.enabled),
    );
    if (open.length > 0) {
      const earliestOpen = Math.min(...open.map((d) => d.open));
      const latestClose = Math.max(...open.map((d) => d.close));
      const { open: pubOpen, close: pubClose } = identity.publishedHours;
      if (pubOpen < earliestOpen || pubClose > latestClose) {
        issues.push({
          level: "warn",
          message: `Published hours (${pubOpen}:00-${pubClose}:00) advertise time outside every bookable day (${earliestOpen}:00-${latestClose}:00), so customers could ask for a slot the booking form never offers.`,
        });
      }
    }
  }

  // Notice that swallows the whole horizon leaves nothing bookable.
  if (a.minHoursNotice >= a.maxAdvanceDays * 24) {
    issues.push({
      level: "block",
      message: `Minimum notice (${a.minHoursNotice}h) is longer than the ${a.maxAdvanceDays}-day booking window, so no time would ever be bookable.`,
    });
  }

  // A daily hours cap below one job blocks every day.
  if (a.maxBillableHoursPerDay && a.maxBillableHoursPerDay * 60 < shortestJob) {
    issues.push({
      level: "block",
      message: `Daily hours cap (${a.maxBillableHoursPerDay}h) is smaller than the shortest job (${shortestJob} min), so no day could take a booking.`,
    });
  }

  // GST on with no number would print "Tax invoice" with a blank GST line.
  if (p.gstRegistered && !identity.gstNumber.trim()) {
    issues.push({
      level: "block",
      message:
        "GST registered is on but no GST number is set - invoices would print 'Tax invoice' with no number. Add the GST number first.",
    });
  }

  // Longest duration that fits nowhere is silently unbookable.
  const longest = Math.max(a.durations.short, a.durations.long);
  const fitsAnywhere = WEEKDAYS.some((day) => {
    const d = a.schedule[day];
    if (!d?.enabled) return false;
    const segments = d.break ? [d.break.start - d.open, d.close - d.break.end] : [d.close - d.open];
    return Math.max(...segments) * 60 >= longest + a.bookingBufferAfterMin;
  });
  if (!fitsAnywhere) {
    issues.push({
      level: "warn",
      message: `The longest job (${longest} min) doesn't fit in any open day, so that duration can never be booked.`,
    });
  }

  // Reschedule cutoff outliving the free-cancel window is allowed but odd.
  if (p.reschedule.cutoffHours > p.cancellation.freeNoticeHours) {
    issues.push({
      level: "warn",
      message:
        "Reschedule cutoff is later than the free-cancellation window, so customers can cancel free but not reschedule. Double-check that's intended.",
    });
  } else if (p.reschedule.cutoffHours < p.cancellation.freeNoticeHours) {
    // 0 (off) counts too: a move inside the fee window can carry the booking clear of it.
    issues.push({
      level: "warn",
      message: `Reschedule cutoff (${p.reschedule.cutoffHours === 0 ? "off" : `${p.reschedule.cutoffHours}h`}) is shorter than the free-cancellation window (${p.cancellation.freeNoticeHours}h), so a customer inside the fee window can move the booking out past it and then cancel free. Set the cutoff to at least ${p.cancellation.freeNoticeHours}h to close that gap.`,
    });
  }

  // The reminder window runs from (free-notice + 1h) up to the lead time; if the
  // lead time isn't beyond that lower bound, no reminder could ever send.
  if (comms.notifyReminder && comms.reminderLeadHours <= p.cancellation.freeNoticeHours + 1) {
    issues.push({
      level: "block",
      message: `Reminder lead time (${comms.reminderLeadHours}h) must be more than the free-cancellation window + 1h (${p.cancellation.freeNoticeHours + 1}h), otherwise reminders would never send.`,
    });
  }

  return issues;
}
