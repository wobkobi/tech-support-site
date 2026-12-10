// src/app/api/cron/send-booking-reminders/route.ts
// Cron (every 30 min, must not be slowed) sending a 24h-out reminder for confirmed
// bookings, idempotent via emailReminderSentAt (claimed before the send). The lower bound
// (freeNoticeHours + 1) keeps reminders inside free cancellation, and a booking made too close
// to the start is skipped (reminderWindow). The window can be just 1 hour wide and a
// stepped-over booking is never revisited.

import {
  CALENDAR_EVENT_PRESENT_FILTER,
  combineUnitAndAddress,
} from "@/features/booking/lib/booking";
import { reminderGapCleared, reminderWindow } from "@/features/booking/lib/booking-reminder";
import { getPolicy } from "@/features/business/lib/pricing-policy.server";
import { sendBookingReminderEmail } from "@/features/reviews/lib/email-booking";
import { outreachHoldUntil } from "@/features/reviews/lib/email-core";
import { errorResponse } from "@/shared/lib/api-response";
import { isCronAuthorised } from "@/shared/lib/auth";
import { prisma } from "@/shared/lib/prisma";
import { getSettings } from "@/shared/lib/settings/get-settings";
import { NextRequest, NextResponse } from "next/server";

/**
 * GET /api/cron/send-booking-reminders
 * @param request - Incoming cron request.
 * @returns JSON `{ ok, emailsSent, failed, errors }`.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  if (!isCronAuthorised(request)) {
    return errorResponse("Unauthorized", 401);
  }

  try {
    const { comms } = await getSettings();
    if (!comms.notifyReminder) {
      return NextResponse.json({ ok: true, skipped: "reminders disabled", emailsSent: 0 });
    }

    const now = new Date();
    const { CANCELLATION } = await getPolicy();
    const bounds = reminderWindow(now, {
      leadHours: comms.reminderLeadHours,
      freeNoticeHours: CANCELLATION.freeNoticeHours,
    });

    const unsent = {
      OR: [{ emailReminderSentAt: null }, { emailReminderSentAt: { isSet: false } }],
    };
    const emailCandidates = await prisma.booking.findMany({
      where: {
        status: "confirmed",
        startAt: { gt: bounds.startAfter, lte: bounds.startBy },
        // A fresh confirmation already did the reminder's job.
        createdAt: { lte: bounds.bookedBy },
        // Under AND: a second top-level OR would overwrite the first.
        AND: [unsent, CALENDAR_EVENT_PRESENT_FILTER],
      },
      select: {
        id: true,
        name: true,
        email: true,
        notes: true,
        accessNotes: true,
        startAt: true,
        endAt: true,
        cancelToken: true,
        promoTitleAtBooking: true,
        address: true,
        unit: true,
        meetingType: true,
        rescheduleCount: true,
        createdAt: true,
      },
    });

    console.log(`[cron/send-booking-reminders] found ${emailCandidates.length} email candidate(s)`);

    const results = { emailsSent: 0, failed: 0, errors: [] as string[] };

    for (const b of emailCandidates) {
      // The confirmation may have been held for quiet hours; a later run picks this up once
      // the gap from when it landed has passed.
      const landed = (await outreachHoldUntil(b.createdAt)) ?? b.createdAt;
      if (!reminderGapCleared(landed, bounds)) continue;
      // Claim before sending, so an overlapping run skips this booking; a failed send hands
      // the claim back for the next run.
      const claimed = await prisma.booking.updateMany({
        where: { id: b.id, status: "confirmed", ...unsent },
        data: { emailReminderSentAt: now },
      });
      if (claimed.count === 0) continue;
      let ok = false;
      try {
        ok = await sendBookingReminderEmail({
          id: b.id,
          name: b.name,
          email: b.email,
          notes: b.notes ?? "",
          accessNotes: b.accessNotes,
          startAt: b.startAt,
          endAt: b.endAt,
          cancelToken: b.cancelToken,
          promoTitleAtBooking: b.promoTitleAtBooking,
          address: combineUnitAndAddress(b.unit ?? "", b.address ?? ""),
          meetingType: b.meetingType,
          rescheduleCount: b.rescheduleCount,
        });
      } catch (error) {
        results.errors.push(`email ${b.id}: ${String(error)}`);
        console.error("[cron/send-booking-reminders] email for %s failed:", b.id, error);
      }
      if (ok) {
        results.emailsSent++;
        continue;
      }
      results.failed++;
      await prisma.booking
        .updateMany({
          where: { id: b.id, emailReminderSentAt: now },
          data: { emailReminderSentAt: null },
        })
        .catch((err: unknown) =>
          console.error("[cron/send-booking-reminders] Couldn't release %s:", b.id, err),
        );
    }

    console.log(
      "[cron/send-booking-reminders] done: emails=%s failed=%s",
      results.emailsSent,
      results.failed,
    );
    // A failed send was handed back for the next run; the 500 makes cron-job.org flag the run,
    // so a Resend outage that fails every reminder doesn't pass as done.
    return NextResponse.json(
      { ok: results.failed === 0, ...results },
      { status: results.failed > 0 ? 500 : 200 },
    );
  } catch (error) {
    console.error("[cron/send-booking-reminders] error:", error);
    return NextResponse.json(
      { ok: false, error: "Failed to send booking reminders" },
      { status: 500 },
    );
  }
}
