// src/features/admin/lib/new-booking-start.ts
// Default start for a manual booking opened without a clicked slot (agenda "Add booking",
// the quick actions "New booking").

import { dateKeyParts, nzMinuteOfDay, nzWallClockUtc } from "@/shared/lib/timezone-utils";

/**
 * Start time for a new manual booking on a day: the next half-hour (kept within 6am-9pm)
 * when the day is today, otherwise 9am NZ.
 * @param dayKey - NZ YYYY-MM-DD of the day the booking is for.
 * @param todayKey - NZ YYYY-MM-DD for today.
 * @param now - Current instant.
 * @returns ISO start time for ManualBookingModal.
 */
export function newBookingStartIso(dayKey: string, todayKey: string, now: Date): string {
  const [yy, mm, dd] = dateKeyParts(dayKey);
  if (dayKey !== todayKey) return nzWallClockUtc(yy, mm, dd, 9).toISOString();
  // +1 so 10:30 exactly moves on to 11:00 rather than starting in the past.
  const totalMin = Math.min(
    21 * 60,
    Math.max(6 * 60, Math.ceil((nzMinuteOfDay(now) + 1) / 30) * 30),
  );
  return nzWallClockUtc(yy, mm, dd, Math.floor(totalMin / 60), totalMin % 60).toISOString();
}
