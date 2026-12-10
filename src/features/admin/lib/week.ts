// src/features/admin/lib/week.ts
// Week-range helpers for the admin schedule view.

import {
  addDaysToDateKey,
  dateKeyParts,
  nzDateKey,
  nzDateParts,
  nzMidnightUtc,
} from "@/shared/lib/timezone-utils";

/**
 * Parses a YYYY-MM-DD week-start string into a UTC Date representing NZ midnight,
 * or computes the Monday of the current NZ week when no string is provided.
 * @param weekStartParam - Optional YYYY-MM-DD string for the requested week start.
 * @param now - Current time reference (used when computing the default).
 * @returns UTC Date corresponding to NZ midnight at the start of the chosen week.
 */
export function resolveWeekStart(weekStartParam: string | undefined, now: Date): Date {
  if (weekStartParam && /^\d{4}-\d{2}-\d{2}$/.test(weekStartParam)) {
    const [y, m, d] = dateKeyParts(weekStartParam);
    return nzMidnightUtc(y, m, d);
  }

  // Default: Monday of the current NZ week.
  const [y, m, d] = nzDateParts(now);

  // JS Date.UTC handles month/day overflow; getUTCDay on noon-UTC gives the
  // right NZ wall-clock day for the offset-shifted construction.
  const nzNoon = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const dow = nzNoon.getUTCDay(); // 0=Sun, 1=Mon, ..., 6=Sat
  const offsetToMonday = (dow + 6) % 7; // Mon=0, Tue=1, ..., Sun=6

  return nzMidnightUtc(y, m, d - offsetToMonday);
}

/**
 * Steps an NZ-midnight instant by whole NZ calendar days. Steps the date key rather than adding
 * 24h per day, so a DST change in the range still lands on NZ midnight.
 * @param date - NZ midnight as a UTC Date.
 * @param days - Number of days to add (negative to go back).
 * @returns NZ midnight of the shifted day as a UTC Date.
 */
export function addDays(date: Date, days: number): Date {
  const [y, m, d] = dateKeyParts(addDaysToDateKey(nzDateKey(date), days));
  return nzMidnightUtc(y, m, d);
}
