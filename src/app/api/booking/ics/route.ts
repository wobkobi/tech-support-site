// src/app/api/booking/ics/route.ts
// Token-gated .ics download (cancel-token auth) - never shared-cacheable, and
// must not leak data for a cancelled slot.

import { combineUnitAndAddress } from "@/features/booking/lib/booking";
import { BOOKING_ICS_FILENAME, buildBookingIcs } from "@/features/booking/lib/booking-ics.server";
import { prisma } from "@/shared/lib/prisma";
import { rateLimitOrReject } from "@/shared/lib/rate-limit";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Streams a single-event `.ics` for the booking identified by `?token=`.
 * @param request - The incoming request.
 * @returns The calendar file, or 404 when the token matches nothing usable.
 */
export async function GET(request: NextRequest): Promise<Response> {
  const limited = rateLimitOrReject(request, "booking-ics", 30, 60_000);
  if (limited) return limited;
  const token = request.nextUrl.searchParams.get("token")?.trim();
  if (!token) return new Response("Missing token", { status: 400 });

  const booking = await prisma.booking
    .findFirst({
      where: { cancelToken: token },
      select: {
        id: true,
        startAt: true,
        endAt: true,
        address: true,
        unit: true,
        meetingType: true,
        notes: true,
        accessNotes: true,
        status: true,
        rescheduleCount: true,
      },
    })
    .catch(() => null);

  // Same 404 for "no such token" and "cancelled": a cancelled booking has no
  // appointment to add, and a distinct response would confirm the token exists.
  if (!booking || booking.status === "cancelled") {
    return new Response("Not found", { status: 404 });
  }

  // Rejoin in the stored NZ form ("12/160 Kepa Road"), not a comma join - a
  // unit separated by a comma reads as a different address to a map lookup.
  const where = combineUnitAndAddress(booking.unit ?? "", booking.address ?? "");
  const ics = await buildBookingIcs({
    ...booking,
    cancelToken: token,
    location: booking.meetingType === "remote" ? undefined : where,
  });

  return new Response(ics, {
    status: 200,
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="${BOOKING_ICS_FILENAME}"`,
      // Token-bearing, per-booking response: never let a shared cache hold it.
      "Cache-Control": "private, no-store",
    },
  });
}
