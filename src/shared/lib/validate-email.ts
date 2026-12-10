// src/shared/lib/validate-email.ts
// The one email validator for forms and API routes. Client-safe.

/** Longest accepted address: the RFC 5321 path-length max. */
export const EMAIL_MAX_LENGTH = 320;

/**
 * Minimal email regex rejecting "a@", "@b" and "a@b". Domain segments are dot-free so
 * there's no ReDoS backtracking. Use {@link validateEmail}.
 */
const EMAIL_REGEX = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;

/**
 * Result of {@link validateEmail}; callers decide whether "empty" is allowed.
 */
export type EmailValidationResult = "empty" | "invalid" | "too-long" | "ok";

/**
 * The canonical email validator; returns a discriminator so callers pick their wording.
 * @param raw - Raw email input.
 * @returns Validation result.
 */
export function validateEmail(raw: string): EmailValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) return "empty";
  if (!EMAIL_REGEX.test(trimmed)) return "invalid";
  if (trimmed.length > EMAIL_MAX_LENGTH) return "too-long";
  return "ok";
}
