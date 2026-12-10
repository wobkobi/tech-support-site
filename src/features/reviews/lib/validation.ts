// src/features/reviews/lib/validation.ts
// Shared review validation (text 10-1000 characters, names up to 60) used by the public
// submission form and the server routes.

import { normaliseName } from "@/shared/lib/normalise-name";

/** Longest first or last name a review accepts; matches the form inputs' maxLength. */
export const REVIEW_NAME_MAX = 60;

/**
 * Validates review text type and length.
 * @param text - Review text as received; anything but a string fails.
 * @returns An error message string if invalid, or null if valid.
 */
export function reviewTextError(text: unknown): string | null {
  if (text !== undefined && text !== null && typeof text !== "string") {
    return "Review must be text.";
  }
  const t = typeof text === "string" ? text.trim() : "";
  if (t.length < 10) return "Review must be at least 10 characters.";
  if (t.length > 1000) return "Review must be 1000 characters or less.";
  return null;
}

/**
 * Normalises an optional name field from a request body.
 * @param raw - Name as received; null and undefined count as blank.
 * @param label - Field label for the error message, e.g. "First name".
 * @returns The tidied name ("" when blank), or an error message when it isn't a string or is
 *   longer than {@link REVIEW_NAME_MAX}.
 */
export function parseReviewName(
  raw: unknown,
  label: string,
): { name: string; error: null } | { name: null; error: string } {
  if (raw === undefined || raw === null) return { name: "", error: null };
  if (typeof raw !== "string") return { name: null, error: `${label} must be text.` };
  const name = normaliseName(raw);
  if (name.length > REVIEW_NAME_MAX) {
    return { name: null, error: `${label} must be ${REVIEW_NAME_MAX} characters or less.` };
  }
  return { name, error: null };
}
