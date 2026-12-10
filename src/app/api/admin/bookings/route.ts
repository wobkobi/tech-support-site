// src/app/api/admin/bookings/route.ts
// Admin endpoint to create a manual booking at any startAt + duration.

import {
  BOOKING_CONFIG,
  BOOKING_FIELD_LIMITS,
  buildAppointmentDescription,
  combineUnitAndAddress,
  splitUnitFromAddress,
  validateEmail,
} from "@/features/booking/lib/booking";
import { lookupBookingSnapshots } from "@/features/booking/lib/booking-snapshots.server";
import {
  createBookingEvent,
  fetchAllCalendarEvents,
  SCHEDULE_CALENDAR_TAG,
} from "@/features/calendar/lib/google-calendar";
import { removeBookingEvent } from "@/features/calendar/lib/pending-calendar-deletes";
import { findOrCreateContactByEmail } from "@/features/contacts/lib/find-or-create";
import { syncContactToGoogle } from "@/features/contacts/lib/google-contacts";
import { sendCustomerBookingConfirmation } from "@/features/reviews/lib/email-booking";
import { errorResponse } from "@/shared/lib/api-response";
import { isAdminRequest } from "@/shared/lib/auth";
import { getIdentity } from "@/shared/lib/business-identity.server";
import { resolveAddress } from "@/shared/lib/normalise-address";
import { normaliseEmail } from "@/shared/lib/normalise-email";
import { normaliseName } from "@/shared/lib/normalise-name";
import { validatePhone } from "@/shared/lib/normalise-phone";
import { prisma } from "@/shared/lib/prisma";
import { getSettings } from "@/shared/lib/settings/get-settings";
import { getSiteUrl } from "@/shared/lib/site-url";
import { Prisma } from "@prisma/client";
import { randomUUID } from "crypto";
import { revalidateTag } from "next/cache";
import { type NextRequest, NextResponse } from "next/server";

interface AdminBookingPayload {
  name?: string;
  email?: string;
  phone?: string | null;
  address?: string | null;
  notes?: string;
  startAt?: string;
  durationMinutes?: number;
  sendConfirmation?: boolean;
}

/**
 * POST /api/admin/bookings
 * Creates a confirmed booking, skipping the public slot and notice rules.
 * @param request - Incoming admin request with x-admin-secret header.
 * @returns JSON with the new booking id or an error.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!(await isAdminRequest(request))) {
    return errorResponse("Unauthorized", 401);
  }

  // Parse the payload; trim free-text fields and lowercase the email
  const body = (await request.json().catch(() => null)) as AdminBookingPayload | null;
  if (!body) {
    return errorResponse("Invalid request body.", 400);
  }
  const name = normaliseName(body.name ?? "");
  const email = normaliseEmail(body.email);
  const phoneRaw = body.phone?.trim() || null;
  const typedAddress = body.address?.trim() || null;
  const notes = body.notes?.trim() ?? "";
  const startAtStr = body.startAt;
  const durationMinutes = body.durationMinutes;
  const sendConfirmation = body.sendConfirmation === true;

  // Validate fields
  if (!name || name.length > BOOKING_FIELD_LIMITS.name) {
    return errorResponse("Customer name is required.", 400);
  }
  const emailCheck = validateEmail(email);
  if (emailCheck !== "ok") {
    const msg = emailCheck === "too-long" ? "Email is too long." : "Valid email is required.";
    return errorResponse(msg, 400);
  }
  if (notes.length > BOOKING_FIELD_LIMITS.notes) {
    return errorResponse("Notes too long.", 400);
  }
  if (typedAddress && typedAddress.length > BOOKING_FIELD_LIMITS.address) {
    return errorResponse("Address too long.", 400);
  }
  if (!startAtStr || isNaN(Date.parse(startAtStr))) {
    return errorResponse("Invalid start time.", 400);
  }
  if (durationMinutes !== 60 && durationMinutes !== 120) {
    return NextResponse.json(
      { ok: false, error: "Duration must be 60 or 120 minutes." },
      { status: 400 },
    );
  }

  let phoneE164: string | null = null;
  if (phoneRaw) {
    const phoneCheck = validatePhone(phoneRaw);
    if (phoneCheck.result !== "ok") {
      return errorResponse("Invalid phone number.", 400);
    }
    phoneE164 = phoneCheck.e164;
  }

  // Canonicalise like the public flow; a failed lookup keeps the typed text.
  const resolution = typedAddress ? await resolveAddress(typedAddress) : null;
  const address = resolution?.status === "resolved" ? resolution.address : typedAddress;

  // Resolve start and end times
  const startAt = new Date(startAtStr);
  const endAt = new Date(startAt.getTime() + durationMinutes * 60_000);
  const now = new Date();

  if (startAt.getTime() < now.getTime() - 60 * 60 * 1000) {
    return NextResponse.json(
      { ok: false, error: "Cannot create bookings more than an hour in the past." },
      { status: 400 },
    );
  }

  // Collision check: any confirmed booking or calendar event overlapping
  // the requested window (no buffer applied - admin override).
  const conflictingBooking = await prisma.booking.findFirst({
    where: {
      status: "confirmed",
      startAt: { lt: endAt },
      endAt: { gt: startAt },
    },
    select: { id: true },
  });
  if (conflictingBooking) {
    return NextResponse.json(
      { ok: false, error: "Another booking already occupies this slot." },
      { status: 409 },
    );
  }

  try {
    const rangeStart = new Date(startAt.getTime() - 60 * 60 * 1000);
    const rangeEnd = new Date(endAt.getTime() + 60 * 60 * 1000);
    const calendarEvents = await fetchAllCalendarEvents(rangeStart, rangeEnd);
    const overlap = calendarEvents.find((e) => {
      const eStart = new Date(e.start).getTime();
      const eEnd = new Date(e.end).getTime();
      return eStart < endAt.getTime() && eEnd > startAt.getTime();
    });
    if (overlap) {
      return NextResponse.json(
        {
          ok: false,
          error: `Calendar event "${overlap.summary ?? overlap.id}" overlaps this slot.`,
        },
        { status: 409 },
      );
    }
  } catch (err) {
    console.error("[admin/bookings] Calendar collision check failed:", err);
    // Fall through - admin override accepts the booking even if the live check fails.
  }

  const cancelToken = randomUUID();
  const reviewToken = randomUUID();

  // Internal notes for parseBookingNotes; the invite gets the customer-facing description below.
  let bookingNotes = notes ? `${notes}\n\n` : "";
  bookingNotes += `[Manual entry by admin - ${durationMinutes} min]\n`;
  bookingNotes += `Meeting type: ${address ? "In-person" : "Remote"}\n`;
  if (address) bookingNotes += `Address: ${address}\n`;

  const identity = await getIdentity();
  const siteUrl = getSiteUrl();
  const calendarDescription = buildAppointmentDescription({
    company: identity.company,
    phone: identity.phone,
    email: identity.email,
    isRemote: !address,
    userNotes: notes?.trim() ?? "",
    manageUrl: `${siteUrl}/booking/edit?token=${encodeURIComponent(cancelToken)}`,
    cancelUrl: `${siteUrl}/booking/cancel?token=${encodeURIComponent(cancelToken)}`,
  });

  // Create the calendar event
  let calendarEventId: string | null = null;
  try {
    const summary = `Tech Support: ${name} - ${durationMinutes === 60 ? "1 hour" : "2 hours"}`;
    const result = await createBookingEvent({
      summary,
      description: calendarDescription,
      startAt,
      endAt,
      timeZone: BOOKING_CONFIG.timeZone,
      attendeeEmail: email,
      attendeeName: name,
      location: address ?? undefined,
    });
    calendarEventId = result.eventId;
  } catch (err) {
    console.error("[admin/bookings] Calendar event create failed:", err);
    return NextResponse.json(
      { ok: false, error: "Failed to create calendar event." },
      { status: 500 },
    );
  }

  // Same snapshots as a public booking, so a late cancel bills the drive and rates as booked.
  const { availability, pricing } = await getSettings();
  const snapshots = await lookupBookingSnapshots({
    startAt,
    endAt,
    address,
    travelRatePerHour: pricing.travelRatePerHour,
    logTag: "admin/bookings",
  });

  // Create the booking. Until the row exists, a failure leaves the new event orphaned.
  let bookingCreated = false;
  try {
    const booking = await prisma.booking.create({
      data: {
        name,
        email,
        phone: phoneE164,
        // Unit in its own column, as the public flow stores it, so emails join it back once.
        address: address ? splitUnitFromAddress(address).rest : null,
        unit: address ? splitUnitFromAddress(address).unit || null : null,
        // Same structured columns as the public flow, for the meeting-type and duration chips.
        meetingType: address ? "in_person" : "remote",
        duration: durationMinutes === 60 ? "short" : "long",
        ...snapshots,
        notes: bookingNotes,
        startAt,
        endAt,
        status: "confirmed",
        cancelToken,
        reviewToken,
        calendarEventId,
        activeSlotKey: startAt.toISOString(),
        bufferBeforeMin: 0,
        bufferAfterMin: availability.bookingBufferAfterMin,
      },
    });

    bookingCreated = true;

    // Best-effort contact upsert + Google sync; never fail the booking on errors.
    try {
      const { contact } = await findOrCreateContactByEmail(email, {
        name,
        phone: phoneE164,
        address,
      });
      await syncContactToGoogle(contact.id);
    } catch (contactErr) {
      console.error("[admin/bookings] Contact upsert failed:", contactErr);
    }

    // Send the confirmation email
    if (sendConfirmation) {
      await sendCustomerBookingConfirmation({
        id: booking.id,
        name: booking.name,
        email: booking.email,
        notes: booking.notes ?? "",
        startAt: booking.startAt,
        endAt: booking.endAt,
        cancelToken: booking.cancelToken,
        promoTitleAtBooking: booking.promoTitleAtBooking,
        address: combineUnitAndAddress(booking.unit ?? "", booking.address ?? ""),
        meetingType: booking.meetingType,
        rescheduleCount: booking.rescheduleCount,
      });
    }

    revalidateTag(SCHEDULE_CALENDAR_TAG, { expire: 0 });
    return NextResponse.json({ ok: true, bookingId: booking.id });
  } catch (err) {
    // A failed insert rolls the event back. Past the insert the booking is real: keep its
    // event and report the step that failed instead.
    if (bookingCreated) {
      console.error("[admin/bookings] Booking saved, but a follow-up step failed:", err);
      return errorResponse("The booking was saved, but its confirmation step failed.", 500);
    }
    if (calendarEventId) await removeBookingEvent({ eventId: calendarEventId });
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return errorResponse("This slot was just taken.", 409);
    }
    console.error("[admin/bookings] Booking insert failed:", err);
    return errorResponse("Failed to save booking.", 500);
  }
}
