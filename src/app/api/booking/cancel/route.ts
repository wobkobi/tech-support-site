// src/app/api/booking/cancel/route.ts
// Cancel a booking by cancel token. GET feeds the cancel page's fee banner; POST cancels
// and drafts a cancellation invoice when inside the fee window.

import { isBookingClosed } from "@/features/booking/lib/booking";
import { createDraftCancellationInvoice } from "@/features/business/lib/cancellation-invoice";
import { assessCancellation, calcTravelCharge } from "@/features/business/lib/pricing-policy";
import { getPolicy } from "@/features/business/lib/pricing-policy.server";
import { releaseBookingRedemptions } from "@/features/business/lib/promo-redemption";
import { parseString } from "@/features/business/lib/validation";
import { removeBookingEvent } from "@/features/calendar/lib/pending-calendar-deletes";
import { sendOwnerPush } from "@/features/notifications/lib/push";
import {
  sendCustomerBookingCancellation,
  sendOwnerBookingCancellation,
} from "@/features/reviews/lib/email-booking";
import { cancelHeldBookingEmails } from "@/features/reviews/lib/email-core";
import { errorResponse } from "@/shared/lib/api-response";
import { formatDateTimeShort } from "@/shared/lib/date-format";
import { prisma } from "@/shared/lib/prisma";
import { rateLimitOrReject } from "@/shared/lib/rate-limit";
import { getSettings } from "@/shared/lib/settings/get-settings";
import { NextRequest, NextResponse } from "next/server";

interface CancelPayload {
  cancelToken: string;
}

/**
 * Round-trip travel a late cancel would bill, worked out as the cancellation invoice does from
 * the booking's drive-time snapshot. Null when there's no snapshot (remote, or an older row the
 * invoice looks up live), so the page names travel without a figure.
 * @param booking - The booking's drive legs and quoted travel rate.
 * @param booking.travelMinsAtBooking - Outbound drive minutes at booking, or null.
 * @param booking.travelMinsBackAtBooking - Return drive minutes at booking, or null.
 * @param booking.travelRatePerHourAtBooking - Travel rate quoted at booking, or null.
 * @param policy - Live travel rate and floor, for rows without a quoted rate.
 * @param policy.TRAVEL_RATE_PER_HOUR - Live travel $/hr.
 * @param policy.MIN_TRAVEL_CHARGE - Live travel floor.
 * @returns Travel in dollars, or null when unknown.
 */
function snapshotTravelCharge(
  booking: {
    travelMinsAtBooking: number | null;
    travelMinsBackAtBooking: number | null;
    travelRatePerHourAtBooking: number | null;
  },
  policy: { TRAVEL_RATE_PER_HOUR: number; MIN_TRAVEL_CHARGE: number },
): number | null {
  const there = booking.travelMinsAtBooking ?? 0;
  if (there <= 0) return null;
  const charge = calcTravelCharge(
    there,
    booking.travelMinsBackAtBooking || there,
    booking.travelRatePerHourAtBooking || policy.TRAVEL_RATE_PER_HOUR,
    policy.MIN_TRAVEL_CHARGE,
  );
  return charge > 0 ? charge : null;
}

/**
 * GET /api/booking/cancel?token=...
 * Booking info for the confirmation gate. Never mutates state.
 * @param request - Incoming request, expects ?token=... in the query string.
 * @returns JSON `{ ok, startAt, bookedAt, status, meetingType, cancellation, travelCharge }` or
 *   `{ ok: false, error }`.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const limited = rateLimitOrReject(request, "booking-cancel-info", 10, 60_000);
  if (limited) return limited;

  const token = request.nextUrl.searchParams.get("token");
  if (!token) {
    return errorResponse("Missing cancel token.", 400);
  }

  const booking = await prisma.booking.findFirst({
    where: { cancelToken: token },
    select: {
      startAt: true,
      createdAt: true,
      status: true,
      meetingType: true,
      travelMinsAtBooking: true,
      travelMinsBackAtBooking: true,
      travelRatePerHourAtBooking: true,
    },
  });
  if (!booking) {
    return errorResponse("Booking not found.", 404);
  }

  // Live policy and the booking's own meeting type, so the fee banner runs the same
  // assessment as the cancel below and quotes the figure actually charged.
  const policy = await getPolicy();
  const { CANCELLATION } = policy;
  return NextResponse.json({
    ok: true,
    startAt: booking.startAt.toISOString(),
    // For the grace period: a cancel soon after booking is free.
    bookedAt: booking.createdAt.toISOString(),
    status: booking.status,
    meetingType: booking.meetingType === "remote" ? "remote" : "in-person",
    cancellation: {
      freeNoticeHours: CANCELLATION.freeNoticeHours,
      travelChargeHours: CANCELLATION.travelChargeHours,
      callOutFee: CANCELLATION.callOutFee,
      fullCallOutFee: CANCELLATION.fullCallOutFee,
      remoteFreeNoticeHours: CANCELLATION.remoteFreeNoticeHours,
      remoteFee: CANCELLATION.remoteFee,
    },
    // Only billed inside the travel window; the banner shows it there.
    travelCharge: booking.meetingType === "remote" ? null : snapshotTravelCharge(booking, policy),
  });
}

/**
 * POST /api/booking/cancel
 * Cancel the booking, remove its calendar event and draft a fee invoice when late.
 * @param request - The incoming cancel request.
 * @returns JSON response indicating success or failure.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const limited = rateLimitOrReject(request, "booking-cancel", 5, 60_000);
  if (limited) return limited;

  try {
    const body = (await request.json()) as CancelPayload;
    // A filter object here would match somebody else's booking.
    const cancelToken = parseString(body.cancelToken);

    if (!cancelToken) {
      return errorResponse("Missing cancel token.", 400);
    }

    // Load the booking
    const booking = await prisma.booking.findFirst({
      where: { cancelToken },
    });

    if (!booking) {
      return errorResponse("Booking not found.", 404);
    }

    if (booking.status === "cancelled") {
      return errorResponse("Booking already cancelled.", 400);
    }

    // Server clock decides the fee flags so a skewed client can't move the boundary.
    // In-person and remote have their own windows and fees.
    const now = new Date();
    if (isBookingClosed(booking, now)) {
      return errorResponse(
        "This appointment has already started or finished, so it can't be cancelled online. Please call or text me and I'll sort it.",
        400,
      );
    }
    const policy = await getPolicy();
    const { CANCELLATION } = policy;
    const charge = assessCancellation(booking.startAt, now, {
      reason: "late-cancellation",
      meetingType: booking.meetingType === "remote" ? "remote" : "in-person",
      policy: CANCELLATION,
      bookedAt: booking.createdAt,
    });
    const lateCancellation = charge.fee > 0;
    const travelChargeApplies = charge.travelApplies;

    // Claim the cancel: only one request can flip an active, not-yet-started booking, so a
    // double click or a race with the operator never sends two fee invoices.
    const claim = await prisma.booking.updateMany({
      where: { id: booking.id, status: "confirmed", startAt: { gt: now } },
      data: {
        status: "cancelled",
        activeSlotKey: `released:${booking.id}`,
        cancelledAt: now,
        cancelledBy: "customer",
        lateCancellation,
        travelChargeApplies,
      },
    });
    if (claim.count === 0) {
      return errorResponse("Booking already cancelled.", 409);
    }
    const updated = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });

    // After the claim, so a refused or duplicate cancel never touches the calendar. The
    // re-read row has the event a reschedule just made; a Google failure is queued for retry.
    if (updated.calendarEventId) {
      await removeBookingEvent({ eventId: updated.calendarEventId });
    }

    // Unused promo stops counting against its caps. Both helpers never throw.
    await releaseBookingRedemptions(booking.id);
    // A reminder held overnight would otherwise still land in the morning.
    await cancelHeldBookingEmails(booking.id);

    // Awaited: Vercel freezes the instance after the response, so a detached call never runs.
    // Failure is swallowed - the cancellation has committed.
    if (lateCancellation) {
      try {
        await createDraftCancellationInvoice(updated, {
          cancelledAt: now,
          reason: "late-cancellation",
          // Auto-send only on customer self-cancel; operator cancels stay drafts.
          autoSend: CANCELLATION.autoSendCancellationInvoice,
        });
      } catch (err) {
        console.error("[booking/cancel] Failed to draft cancellation invoice:", err);
      }
    }

    // Wrapped because the settings read can throw, and the cancel has committed -
    // a throw would report success as failure and invite a retry.
    try {
      const cancelled = {
        id: updated.id,
        name: updated.name,
        email: updated.email,
        notes: updated.notes ?? "",
        startAt: updated.startAt,
        endAt: updated.endAt,
        cancelToken: updated.cancelToken,
        rescheduleCount: updated.rescheduleCount,
      };
      await Promise.all([
        sendOwnerBookingCancellation(cancelled, { lateCancellation }),
        sendCustomerBookingCancellation(cancelled, { lateCancellation, cancelledBy: "customer" }),
      ]);

      const { comms } = await getSettings();
      if (comms.pushOnCancellation) {
        await sendOwnerPush({
          title: "Booking cancelled",
          // Name and time only - this renders on a lock screen.
          body: `${updated.name} - was ${formatDateTimeShort(updated.startAt)}`,
          url: `/admin/bookings/${updated.id}`,
          tag: `booking-${updated.id}`,
        });
      }
    } catch (err) {
      console.error("[booking/cancel] Failed to notify the owner:", err);
    }

    // The figures charged, so the done screen states them rather than the banner's guess.
    return NextResponse.json({
      ok: true,
      lateCancellation,
      travelChargeApplies,
      fee: charge.fee,
      travelCharge: travelChargeApplies ? snapshotTravelCharge(updated, policy) : null,
    });
  } catch (error) {
    console.error("[booking/cancel] Error:", error);
    return errorResponse("Failed to cancel booking.", 500);
  }
}
