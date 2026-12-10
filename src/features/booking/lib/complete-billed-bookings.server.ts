// src/features/booking/lib/complete-billed-bookings.server.ts
// Marks the bookings behind a freshly billed invoice as completed: billing a timeslot
// means the job happened.

import { SCHEDULE_CALENDAR_TAG } from "@/features/calendar/lib/google-calendar";
import { prisma } from "@/shared/lib/prisma";
import { revalidateTag } from "next/cache";

/** What an invoice carries that ties it back to booked timeslots. */
export interface BilledBookingRefs {
  bookingId?: string | null;
  calendarEventId?: string | null;
  calendarEventIds?: string[];
}

/**
 * Completes every confirmed, already-started booking the invoice bills, matching merged
 * jobs by calendar event id. Future slots stay so nobody books over them. Never throws.
 * @param refs - Booking id and calendar event ids from the invoice.
 * @param logTag - Log prefix of the calling route.
 * @returns How many bookings were marked completed.
 */
export async function completeBilledBookings(
  refs: BilledBookingRefs,
  logTag: string,
): Promise<number> {
  const eventIds = [
    ...new Set([refs.calendarEventId, ...(refs.calendarEventIds ?? [])].filter(Boolean)),
  ] as string[];
  const or = [
    ...(refs.bookingId ? [{ id: refs.bookingId }] : []),
    ...(eventIds.length > 0 ? [{ calendarEventId: { in: eventIds } }] : []),
  ];
  if (or.length === 0) return 0;

  try {
    const bookings = await prisma.booking.findMany({
      where: { OR: or, status: "confirmed", startAt: { lte: new Date() } },
      select: { id: true },
    });
    // One update per row: the released slot key embeds the row's own id.
    for (const { id } of bookings) {
      await prisma.booking.update({
        where: { id },
        data: { status: "completed", activeSlotKey: `released:${id}` },
      });
    }
    if (bookings.length > 0) revalidateTag(SCHEDULE_CALENDAR_TAG, { expire: 0 });
    return bookings.length;
  } catch (err) {
    console.error("%s Couldn't mark billed bookings completed:", logTag, err);
    return 0;
  }
}
