// src/features/booking/lib/existing-bookings.server.ts
// Loads the bookings and calendar events that can block a slot; shared so no flow lets a
// double-booking through.

import type { ExistingBooking } from "@/features/booking/lib/booking";
import {
  CALENDAR_CACHE_STALE_MS,
  writeCalendarCache,
} from "@/features/calendar/lib/calendar-cache";
import {
  fetchAllCalendarEvents,
  fetchAllCalendarEventsStrict,
} from "@/features/calendar/lib/google-calendar";
import { prisma } from "@/shared/lib/prisma";

/** A blocking calendar event, in the shape buildAvailableDays and validateBookingRequest take. */
export interface BlockingEvent {
  id: string;
  start: string;
  end: string;
}

/**
 * The cache ids a booking's own event holds: the event plus the synthetic travel blocks the
 * cache refresh writes around it. A reschedule leaves them out so it can keep its slot.
 * @param eventId - The booking's calendar event id, or null when it has none.
 * @returns The ids to leave out (empty when there is no event).
 */
export function ownEventIds(eventId: string | null): Set<string> {
  return new Set(eventId ? [eventId, `travel-before:${eventId}`, `travel-after:${eventId}`] : []);
}

/**
 * Loads confirmed bookings that have not finished yet - the only ones that can conflict.
 * @param now - Cutoff instant; bookings ending before it are ignored.
 * @param options - Optional refinements.
 * @param options.excludeId - Booking to leave out, so a reschedule can reuse its own slot.
 * @returns Bookings in {@link ExistingBooking} shape.
 */
export async function loadBlockingBookings(
  now: Date,
  options: { excludeId?: string } = {},
): Promise<ExistingBooking[]> {
  return prisma.booking.findMany({
    where: {
      ...(options.excludeId ? { id: { not: options.excludeId } } : {}),
      status: "confirmed",
      endAt: { gte: now },
    },
    // Exactly the ExistingBooking fields.
    select: { id: true, startAt: true, endAt: true, bufferBeforeMin: true, bufferAfterMin: true },
  });
}

/**
 * Calendar events that can block a slot, for the submit-time check: live events from every
 * calendar plus the cached travel blocks the booking grid greys out. Throws when any calendar
 * failed to answer, since its events would read as free time.
 * @param now - Start of the window.
 * @param windowEnd - End of the window (bookingWindowEnd).
 * @param excludeEventId - A rescheduled booking's own event, so it can keep its time and travel.
 * @returns Events in the shape validateBookingRequest takes.
 */
export async function loadBlockingEvents(
  now: Date,
  windowEnd: Date,
  excludeEventId: string | null = null,
): Promise<BlockingEvent[]> {
  const [live, travel] = await Promise.all([
    fetchAllCalendarEventsStrict(now, windowEnd),
    // Travel only lives in the cache; same freshness rule as the booking grid's read.
    prisma.calendarEventCache.findMany({
      where: {
        eventId: { startsWith: "travel-" },
        endAt: { gte: now },
        fetchedAt: { gt: new Date(now.getTime() - CALENDAR_CACHE_STALE_MS) },
      },
      select: { eventId: true, startAt: true, endAt: true },
    }),
  ]);

  const own = ownEventIds(excludeEventId);
  return [
    ...live.map((e) => ({ id: e.id, start: e.start, end: e.end })),
    ...travel.map((t) => ({
      id: t.eventId,
      start: t.startAt.toISOString(),
      end: t.endAt.toISOString(),
    })),
  ].filter((e) => !own.has(e.id));
}

/**
 * Reads Google live, writes the result to the cache in the background and returns it.
 * @param now - Start of the window.
 * @param windowEnd - End of the window.
 * @returns The live events.
 */
async function fetchLiveAndCache(now: Date, windowEnd: Date): Promise<BlockingEvent[]> {
  const live = await fetchAllCalendarEvents(now, windowEnd);
  console.log(`[booking-grid] Fetched ${live.length} live calendar events`);
  void writeCalendarCache(live, now).catch((err) =>
    console.error("[booking-grid] Failed to populate calendar cache:", err),
  );
  return live.map((e) => ({ id: e.id, start: e.start, end: e.end }));
}

/**
 * Calendar events for the booking and edit pages' slot grids: cached rows while they are
 * inside the stale window (refreshing in the background once any has expired), and a
 * blocking live read only when nothing usable is cached. The submit-time check reads the
 * calendars live, so a stale row can't let a clash through.
 * @param now - Start of the window.
 * @param windowEnd - End of the window (bookingWindowEnd).
 * @param options - Optional refinements.
 * @param options.excludeEventId - A rescheduled booking's own event, left out with its travel.
 * @returns The events, and `degraded` when nothing was cached and the live read failed, so
 *   the page must not offer times.
 */
export async function loadGridEvents(
  now: Date,
  windowEnd: Date,
  options: { excludeEventId?: string | null } = {},
): Promise<{ events: BlockingEvent[]; degraded: boolean }> {
  const own = ownEventIds(options.excludeEventId ?? null);
  const cached = await prisma.calendarEventCache.findMany({
    where: {
      fetchedAt: { gt: new Date(now.getTime() - CALENDAR_CACHE_STALE_MS) },
      endAt: { gte: now },
    },
    select: { eventId: true, startAt: true, endAt: true, expiresAt: true },
  });

  let events: BlockingEvent[];
  if (cached.length > 0) {
    // Missed cron: serve the expired rows and refresh behind them.
    if (cached.some((e) => e.expiresAt <= now)) {
      console.log("[booking-grid] Serving %s stale cached events; refreshing", cached.length);
      void fetchLiveAndCache(now, windowEnd).catch((err) =>
        console.error("[booking-grid] Background calendar refresh failed:", err),
      );
    }
    events = cached.map((e) => ({
      id: e.eventId,
      start: e.startAt.toISOString(),
      end: e.endAt.toISOString(),
    }));
  } else {
    try {
      events = await fetchLiveAndCache(now, windowEnd);
    } catch (err) {
      console.error("[booking-grid] Failed to fetch live calendar events:", err);
      return { events: [], degraded: true };
    }
  }
  return { events: events.filter((e) => !own.has(e.id)), degraded: false };
}
