// src/features/booking/lib/booking-form.ts
// Pure helpers, constants and types for the public BookingForm.

import {
  BOOKING_FIELD_LIMITS,
  checkDescription,
  DESCRIPTION_NO_WORDS_MESSAGE,
  PHONE_INVALID_MESSAGE,
  type BookableDay,
  type JobDuration,
  type StartMinute,
  type TimeOfDay,
} from "@/features/booking/lib/booking";
import { formatMoneyCompact } from "@/features/business/lib/business-format";
import {
  FREE_CANCEL_GRACE_HOURS,
  hours,
  isWithinCancellationWindow,
  type CancellationPolicy,
} from "@/features/business/lib/pricing-policy";
import { focusAndReveal } from "@/shared/lib/focus-and-reveal";
import { isPlausibleName } from "@/shared/lib/normalise-name";
import { validatePhone } from "@/shared/lib/normalise-phone";
import { validateEmail } from "@/shared/lib/validate-email";

/** localStorage key for the new-booking draft. Bumped when the shape changes. */
export const DRAFT_KEY = "booking-draft-v2";
/** Soft warning kicks in this many chars before the notes hard cap. */
export const NOTES_WARN_GAP = 50;

/** Element id of the day picker, the fallback while the time picker is not rendered. */
export const DAY_ANCHOR = "booking-day";

/**
 * Field-error key > element id, in form order (the "N issues" link jumps to the first).
 */
export const FIELD_ANCHORS: Record<string, string> = {
  duration: "booking-duration",
  day: DAY_ANCHOR,
  time: "booking-time",
  name: "booking-name",
  email: "booking-email",
  phone: "booking-phone",
  meetingType: "booking-meeting-type",
  address: "booking-address",
  notes: "booking-notes",
};

/**
 * Moves focus to the field an error names; a button group focuses its selected (or
 * first enabled) button.
 * @param key - Field-error key from {@link FIELD_ANCHORS}.
 */
export function focusField(key: string): void {
  const anchor = FIELD_ANCHORS[key];
  // The time picker only renders once a day is picked; fall back to the days.
  const el =
    (anchor ? document.getElementById(anchor) : null) ?? document.getElementById(DAY_ANCHOR);
  if (!el) return;
  const target = el.matches("input, textarea, button")
    ? el
    : (el.querySelector<HTMLElement>('[aria-pressed="true"]') ??
      el.querySelector<HTMLElement>("input, textarea, button:not(:disabled)") ??
      el);
  focusAndReveal(target);
}

/**
 * Formats a job duration in minutes as a short label ("1 hour", "2 hours", "90 min").
 * @param mins - Duration in minutes.
 * @returns Human label.
 */
export function durationText(mins: number): string {
  if (mins % 60 === 0) {
    const h = mins / 60;
    return `${h} hour${h === 1 ? "" : "s"}`;
  }
  return `${mins} min`;
}

/**
 * Compact duration label ("45m", "1h", "1h 15m").
 * @param mins - Duration in minutes.
 * @returns Compact label.
 */
function compactDuration(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

/**
 * Formats a minute band as a compact range ("15 - 30m", "45m - 1h 15m"); equal ends collapse.
 * @param low - Low end in minutes.
 * @param high - High end in minutes.
 * @returns Human range label.
 */
export function durationRangeText(low: number, high: number): string {
  if (low >= high) return compactDuration(high);
  if (high < 60) return `${low} - ${high}m`;
  return `${compactDuration(low)} - ${compactDuration(high)}`;
}

/**
 * Format a sub-slot time label, e.g. startHour=14, minute=15 > "2:15pm".
 * @param startHour - The hour in 24h format (e.g. 14 for 2pm)
 * @param minute - Minutes past the hour (0, 15, 30, or 45)
 * @returns Formatted time string (e.g. "2:15pm")
 */
export function subSlotLabel(startHour: number, minute: StartMinute): string {
  const period = startHour < 12 ? "am" : "pm";
  const h = startHour > 12 ? startHour - 12 : startHour;
  return minute === 0 ? `${h}:00${period}` : `${h}:${String(minute).padStart(2, "0")}${period}`;
}

/** One choice in the duration picker. */
export interface DurationOption {
  /** Job duration key. */
  value: JobDuration;
  /** Button label carrying the live length. */
  label: string;
  /** Fixed one-line description. */
  description: string;
}

/**
 * Duration choices labelled with the live short/long lengths.
 * @param durations - Live job lengths in minutes.
 * @param durations.short - Standard job length.
 * @param durations.long - Extended job length.
 * @returns The two picker options, short first.
 */
export function buildDurationOptions(durations: { short: number; long: number }): DurationOption[] {
  return [
    {
      value: "short",
      label: `Standard (${durationText(durations.short)})`,
      description: "Most common appointment length",
    },
    {
      value: "long",
      label: `Extended (${durationText(durations.long)})`,
      description: "For complex issues or multiple tasks",
    },
  ];
}

/** Inline rough estimate shown under the description. */
export interface InlineQuote {
  /** Low end of the labour range in dollars. */
  low: number;
  /** High end of the labour range in dollars. */
  high: number;
  /** Round-trip travel charge in dollars (0 when remote or unknown). */
  travelCharge: number;
  /** Low end of the time band in minutes. */
  minsLow: number;
  /** High end of the time band in minutes. */
  minsHigh: number;
  /** Says the labour range includes a weekend or public-holiday surcharge; null when none. */
  surchargeNote: string | null;
  /** True when no address (or no visit type) was given, so travel isn't in the figure. */
  travelLeftOut: boolean;
}

/** Saved new-booking draft, persisted to localStorage under {@link DRAFT_KEY}. */
export interface BookingDraft {
  duration: JobDuration;
  name: string;
  email: string;
  phone: string;
  meetingType: "in-person" | "remote" | "";
  unit: string;
  address: string;
  addressVerified: boolean;
  notes: string;
  accessNotes?: string;
  mailingList?: boolean;
  dateKey?: string;
  timeOfDay?: TimeOfDay;
  startMinute?: StartMinute;
}

/**
 * Whether a start slot is still bookable for a job of the given length.
 * @param day - The day the slot falls on.
 * @param time - Time window within the day.
 * @param minute - Start minute within the window.
 * @param duration - Job length being booked.
 * @returns True when the sub-slot exists and has room for that duration.
 */
export function isSlotAvailable(
  day: BookableDay,
  time: TimeOfDay,
  minute: StartMinute,
  duration: JobDuration,
): boolean {
  const window = day.timeWindows.find((w) => w.value === time);
  const sub = window?.subSlots.find((s) => s.minute === minute);
  return duration === "short" ? !!sub?.availableShort : !!sub?.availableLong;
}

/**
 * A validated saved draft; each field is present only when safe to apply.
 */
export interface RestoredBookingDraft {
  duration?: JobDuration;
  name?: string;
  email?: string;
  phone?: string;
  meetingType?: "in-person" | "remote";
  /** Present even when empty, so a draft saved without a unit clears one. */
  unit?: string;
  address?: string;
  /** Set alongside `address`; true only for a Places pick or fallback mode. */
  addressVerified?: boolean;
  notes?: string;
  accessNotes?: string;
  /** The mailing-list tickbox, so an untick isn't lost to a reload. */
  mailingList?: boolean;
  /** The saved pick, kept only when it is still bookable for the saved duration. */
  slot?: { dateKey: string; timeOfDay: TimeOfDay; startMinute: StartMinute };
}

/**
 * Validates a raw localStorage draft against allowed values and today's availability.
 * @param raw - JSON as written by {@link saveBookingDraft}.
 * @param availableDays - Current bookable days; the saved slot is dropped unless it is still free.
 * @returns The fields worth restoring. Throws on malformed JSON.
 */
export function parseBookingDraft(raw: string, availableDays: BookableDay[]): RestoredBookingDraft {
  const draft = JSON.parse(raw) as Partial<BookingDraft>;
  const out: RestoredBookingDraft = {};
  if (draft.duration === "short" || draft.duration === "long") out.duration = draft.duration;
  if (typeof draft.name === "string" && draft.name) out.name = draft.name;
  if (typeof draft.email === "string" && draft.email) out.email = draft.email;
  if (typeof draft.phone === "string" && draft.phone) out.phone = draft.phone;
  if (draft.meetingType === "in-person" || draft.meetingType === "remote") {
    out.meetingType = draft.meetingType;
  }
  if (typeof draft.unit === "string") out.unit = draft.unit;
  if (typeof draft.address === "string" && draft.address) {
    out.address = draft.address;
    // A raw typed-but-unpicked address must still face the submit-time geocode gate.
    out.addressVerified = draft.addressVerified === true;
  }
  if (typeof draft.notes === "string" && draft.notes) out.notes = draft.notes;
  if (typeof draft.accessNotes === "string" && draft.accessNotes) {
    out.accessNotes = draft.accessNotes;
  }
  if (typeof draft.mailingList === "boolean") out.mailingList = draft.mailingList;

  // Restore the pick only if it is still bookable.
  if (draft.dateKey && draft.timeOfDay) {
    const day = availableDays.find((d) => d.dateKey === draft.dateKey);
    const minute = draft.startMinute ?? 0;
    const desiredDuration = draft.duration === "long" ? "long" : "short";
    if (day && isSlotAvailable(day, draft.timeOfDay, minute, desiredDuration)) {
      out.slot = { dateKey: day.dateKey, timeOfDay: draft.timeOfDay, startMinute: minute };
    }
  }
  return out;
}

/** Form values checked by {@link validateBookingFields}. */
export interface BookingFieldValues {
  /** Chosen job duration. */
  duration: JobDuration;
  /** Chosen day, or null when none is picked. */
  selectedDay: BookableDay | null;
  /** Chosen time window, or null when none is picked. */
  selectedTime: TimeOfDay | null;
  /** Customer name as typed. */
  name: string;
  /** Customer email as typed. */
  email: string;
  /** Customer phone as typed. */
  phone: string;
  /** Meeting type, or "" when not chosen. */
  meetingType: "in-person" | "remote" | "";
  /** Street address (without unit) as typed. */
  address: string;
  /** Issue description as typed. */
  notes: string;
}

/**
 * Collects all submit-time failures, keyed as in {@link FIELD_ANCHORS}.
 * @param values - Current form values.
 * @returns Field-error key > message; empty when the form is valid.
 */
export function validateBookingFields(values: BookingFieldValues): Record<string, string> {
  const { duration, selectedDay, selectedTime, name, email, phone, meetingType, address, notes } =
    values;
  const fe: Record<string, string> = {};
  if (!duration) fe.duration = "Please select job duration.";
  if (!selectedDay) fe.day = "Please select a day and time.";
  if (!selectedTime) fe.time = "Please select a time.";
  if (!name.trim()) fe.name = "Please enter your name.";
  else if (!isPlausibleName(name)) fe.name = "Please enter your full name.";
  if (validateEmail(email) !== "ok") {
    fe.email = "Please enter a valid email address.";
  }
  const phoneCheck = validatePhone(phone, { nzOnly: true }).result;
  if (meetingType === "in-person") {
    if (!phone.trim()) {
      fe.phone = "Please enter a phone number so I can contact you about arrival.";
    } else if (phoneCheck === "invalid") {
      fe.phone = PHONE_INVALID_MESSAGE;
    }
  } else if (phoneCheck === "invalid") {
    fe.phone = `${PHONE_INVALID_MESSAGE} Or leave it blank.`;
  }
  if (!meetingType) fe.meetingType = "Please select in-person or remote.";
  if (meetingType === "in-person" && !address.trim()) {
    fe.address = "Please enter your address for in-person appointments.";
  }
  const description = checkDescription(notes);
  if (description === "empty") {
    fe.notes = "Please describe what you need help with.";
  } else if (description === "too-short") {
    fe.notes = `Please describe the issue in at least ${BOOKING_FIELD_LIMITS.notesMin} characters so I have enough context.`;
  } else if (description === "no-words") {
    fe.notes = DESCRIPTION_NO_WORDS_MESSAGE;
  }
  return fe;
}

/**
 * Whether a draft holds anything the customer typed. Defaults and a picked slot alone aren't
 * worth keeping, or every visit would leave a draft behind.
 * @param d - Saved or current draft fields.
 * @returns True when a typed field is non-empty.
 */
export function hasTypedDraftField(
  d: Pick<
    RestoredBookingDraft,
    "name" | "email" | "phone" | "unit" | "address" | "notes" | "accessNotes"
  >,
): boolean {
  return [d.name, d.email, d.phone, d.unit, d.address, d.notes, d.accessNotes].some(
    (v) => typeof v === "string" && v.trim() !== "",
  );
}

/**
 * Writes the new-booking draft to localStorage (best-effort).
 * @param json - The current form values as a serialised {@link BookingDraft}.
 */
export function saveBookingDraft(json: string): void {
  try {
    window.localStorage.setItem(DRAFT_KEY, json);
  } catch {
    // Quota / private-mode: persistence is best-effort.
  }
}

/** Removes the saved new-booking draft. Best-effort; a no-op during SSR. */
export function removeBookingDraft(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(DRAFT_KEY);
  } catch {
    // Ignore - removal is best-effort.
  }
}

/** Returning-customer details from the contact lookup. */
export interface BookingContactLookup {
  ok: boolean;
  name?: string;
  address?: string | null;
}

/**
 * Looks up a returning customer by email and phone for the form's pre-fill.
 * @param email - Trimmed, lower-cased email.
 * @param phone - Phone as typed; the server normalises it.
 * @param signal - Aborts the request when a newer lookup supersedes it.
 * @returns The lookup result, or null on a non-OK response; rejects on failure or abort.
 */
export async function lookupBookingContact(
  email: string,
  phone: string,
  signal: AbortSignal,
): Promise<BookingContactLookup | null> {
  const res = await fetch("/api/booking/contact-lookup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, phone }),
    signal,
  });
  if (!res.ok) return null;
  return (await res.json()) as BookingContactLookup;
}

/**
 * Asks Google for matches to a typed-but-not-picked address before booking.
 * @param address - Full address, unit included.
 * @returns Candidates (empty when nothing precise matched), or null when verification
 *   couldn't run; callers submit anyway on null.
 */
export async function verifyBookingAddress(address: string): Promise<string[] | null> {
  try {
    const res = await fetch("/api/booking/verify-address", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ address }),
    });
    if (!res.ok) return null;
    const { candidates } = (await res.json()) as { candidates: string[] };
    return candidates;
  } catch {
    return null;
  }
}

/** Live cancellation figures the form's short-notice note quotes. */
export type BookingCancelTerms = Pick<
  CancellationPolicy,
  | "freeNoticeHours"
  | "travelChargeHours"
  | "callOutFee"
  | "fullCallOutFee"
  | "remoteFreeNoticeHours"
  | "remoteFee"
>;

/**
 * Note shown under the time picker when the chosen start is already inside the free-cancel
 * window, so a short-notice booking isn't surprised by a fee. An unchosen meeting type reads as
 * in person, the longer window.
 * @param slotStart - The chosen start, or null before a time is picked.
 * @param now - When the form was opened.
 * @param meetingType - The chosen meeting type ("" before one is picked).
 * @param terms - Live cancellation figures.
 * @param isNewBooking - True on a new booking, which still has the free grace period ahead.
 * @returns The note, or null when the chosen time is outside the window.
 */
export function shortNoticeCancelNote(
  slotStart: Date | null,
  now: Date,
  meetingType: "in-person" | "remote" | "",
  terms: BookingCancelTerms,
  isNewBooking: boolean,
): string | null {
  if (!slotStart) return null;
  const remote = meetingType === "remote";
  const windowHours = remote ? terms.remoteFreeNoticeHours : terms.freeNoticeHours;
  if (!isWithinCancellationWindow(slotStart, now, windowHours)) return null;
  const fee = remote
    ? `${formatMoneyCompact(terms.remoteFee)}`
    : `${formatMoneyCompact(terms.callOutFee)} (${formatMoneyCompact(terms.fullCallOutFee)} plus travel in the last ${terms.travelChargeHours === 1 ? "hour" : hours(terms.travelChargeHours)})`;
  const grace = isNewBooking
    ? ` If you change your mind within ${hours(FREE_CANCEL_GRACE_HOURS)} of booking, cancelling is free.`
    : "";
  return `This time is less than ${hours(windowHours)} away, so cancelling it would cost ${fee}.${grace}`;
}
