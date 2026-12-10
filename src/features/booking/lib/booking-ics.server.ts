// src/features/booking/lib/booking-ics.server.ts
// The booking's calendar file, shared by the success-page download and the booking emails so
// the UID, SEQUENCE and wording can't drift between them.

import "server-only";

import { buildAppointmentDescription, parseBookingNotes } from "@/features/booking/lib/booking";
import { buildIcs } from "@/features/booking/lib/ics";
import { getIdentity } from "@/shared/lib/business-identity.server";
import { getSiteUrl } from "@/shared/lib/site-url";

/** Filename the download and the email attachment both use. */
export const BOOKING_ICS_FILENAME = "appointment.ics";

/** The booking fields the calendar file is built from. */
export interface BookingIcsInput {
  id: string;
  startAt: Date;
  endAt: Date;
  cancelToken: string;
  notes?: string | null;
  accessNotes?: string | null;
  meetingType?: "in_person" | "remote" | null;
  /** On-site address with any unit; omit for remote jobs. */
  location?: string;
  /** Rises on each move; the file's SEQUENCE. */
  rescheduleCount?: number | null;
}

/**
 * Builds the booking's `.ics`. The UID is the booking id, so a later file updates the event a
 * customer already imported. A cancel file goes one SEQUENCE past the last move, since the
 * client drops a cancel that doesn't outrank the copy it holds.
 * @param booking - The booking to describe.
 * @param options - Optional flags.
 * @param options.cancelled - True to build the cancel file that removes the event.
 * @returns The `.ics` contents.
 */
export async function buildBookingIcs(
  booking: BookingIcsInput,
  options?: { cancelled?: boolean },
): Promise<string> {
  const identity = await getIdentity();
  const site = getSiteUrl();
  const token = encodeURIComponent(booking.cancelToken);
  const manageUrl = `${site}/booking/edit?token=${token}`;
  const cancelled = options?.cancelled === true;
  const sequence = (booking.rescheduleCount ?? 0) + (cancelled ? 1 : 0);

  return buildIcs({
    uid: `booking-${booking.id}@tothepointtech.co.nz`,
    start: booking.startAt,
    end: booking.endAt,
    summary: `${identity.company} appointment`,
    // Only the customer's own words: the rest of the notes blob is time, address and meeting
    // type, which already have their own fields. A cancel file needs no links.
    description: cancelled
      ? undefined
      : buildAppointmentDescription({
          company: identity.company,
          phone: identity.phone,
          email: identity.email,
          isRemote: booking.meetingType === "remote",
          userNotes: parseBookingNotes(booking.notes ?? "").userNotes,
          accessNotes: booking.accessNotes,
          manageUrl,
          cancelUrl: `${site}/booking/cancel?token=${token}`,
        }),
    location: booking.location || undefined,
    url: cancelled ? undefined : manageUrl,
    sequence,
    organiserEmail: identity.email,
    status: cancelled ? "cancelled" : "confirmed",
  });
}
