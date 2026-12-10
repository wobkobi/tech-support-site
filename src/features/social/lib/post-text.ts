// src/features/social/lib/post-text.ts
// Pure text helpers the post rules share: app-style character counts, phone-number spotting,
// date keys and the 24-hour time pattern.

/** A 24-hour "HH:MM" time. */
export const TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
// An emoji character, apart from the copyright, registered and trademark signs, which apps
// count as one like any letter.
const EMOJI_CHAR_RE = /(?![©®™])[\p{Extended_Pictographic}\p{Regional_Indicator}]/u;
const GRAPHEMES =
  typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter("en", { granularity: "grapheme" })
    : null;

// Digits with phone separators (spaces, dashes, brackets, leading +). Slashes, dots and colons
// aren't separators, so "14/10/2026" and "10.00-17.00" never match.
const PHONE_CANDIDATE_RE = /\+?\(?\d[\d\s()-]{5,}\d/g;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Length as the apps count it: each emoji counts at least two, and a character built from
 * several code units (an emoji family, an accent typed separately) counts every unit.
 * @param text - Text to measure.
 * @returns The count to hold against an app's limit.
 */
export function charCount(text: string): number {
  if (!GRAPHEMES) return text.length;
  let count = 0;
  for (const { segment } of GRAPHEMES.segment(text)) {
    count += Math.max(segment.length, EMOJI_CHAR_RE.test(segment) ? 2 : 1);
  }
  return count;
}

/**
 * Whether text holds a phone number: 7 to 15 digits in one run (NZ landlines, mobiles, 0800, +64).
 * @param text - Text to scan.
 * @returns True when a phone number is found.
 */
export function hasPhoneNumber(text: string): boolean {
  for (const [match] of text.matchAll(PHONE_CANDIDATE_RE)) {
    const trimmed = match.trim();
    if (ISO_DATE_RE.test(trimmed)) continue;
    const digits = trimmed.replace(/\D/g, "").length;
    if (digits >= 7 && digits <= 15) return true;
  }
  return false;
}

/**
 * A Date or YYYY-MM-DD as YYYY-MM-DD; stored at UTC midnight, so the UTC date is the day.
 * @param value - Stored Date, composer string, or nothing.
 * @returns The date key, or null when unset or blank.
 */
export function dateKey(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return typeof value === "string" ? value.trim() || null : value.toISOString().slice(0, 10);
}
