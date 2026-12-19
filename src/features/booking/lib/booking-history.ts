// src/features/booking/lib/booking-history.ts
// Builds the Booking.history entries each booking writer pushes alongside its change.

import { combineUnitAndAddress, parseBookingNotes } from "@/features/booking/lib/booking";
import { formatDateTimeShort } from "@/shared/lib/date-format";
import type { Booking, BookingChange, ChangeActor } from "@prisma/client";

/** When a booking runs. */
type BookingTimes = Pick<Booking, "startAt" | "endAt">;

/** The details an edit can change. */
type BookingDetails = Pick<
  Booking,
  "name" | "email" | "phone" | "address" | "unit" | "meetingType" | "accessNotes" | "notes"
>;

/** Who made a change, and when. */
interface ChangeStamp {
  by: ChangeActor;
  at: Date;
}

/**
 * Entry for a time change. A reschedule is always recorded, as it also raises rescheduleCount
 * and the timeline compares the two; a correction that moves nothing is not.
 * @param kind - A real reschedule, or a correction to the recorded times.
 * @param before - Times before the write.
 * @param after - Times being written.
 * @param stamp - Who made the change, and when.
 * @returns The entries to push, empty when nothing moved.
 */
export function bookingMoveEntries(
  kind: "rescheduled" | "time_corrected",
  before: BookingTimes,
  after: BookingTimes,
  stamp: ChangeStamp,
): BookingChange[] {
  const startMoved = before.startAt.getTime() !== after.startAt.getTime();
  const endMoved = before.endAt.getTime() !== after.endAt.getTime();
  if (!startMoved && !endMoved && kind !== "rescheduled") return [];
  const detail = startMoved
    ? `${formatDateTimeShort(before.startAt)} > ${formatDateTimeShort(after.startAt)}`
    : endMoved
      ? `Finish ${formatDateTimeShort(before.endAt)} > ${formatDateTimeShort(after.endAt)}`
      : "Length changed";
  return [{ kind, detail, ...stamp }];
}

/**
 * The customer's own words in a notes blob. Drops the generated metadata, and an "Address:"
 * line an admin address edit appends to notes that have no metadata block.
 * @param notes - Raw notes column.
 * @returns The typed text.
 */
function typedNotes(notes: string | null): string {
  return parseBookingNotes(notes)
    .userNotes.replace(/^Address:.*$/gim, "")
    .trim();
}

/**
 * The visit address with its unit, from the notes on rows without the column.
 * @param b - Booking details.
 * @returns The address, or "" when there is none.
 */
function fullAddress(b: BookingDetails): string {
  return combineUnitAndAddress(b.unit ?? "", b.address ?? "") || parseBookingNotes(b.notes).address;
}

/**
 * Entry naming the details that changed. Old values are left out so a replaced phone number
 * or address isn't kept.
 * @param before - Details before the write.
 * @param after - Details being written.
 * @param stamp - Who made the change, and when.
 * @returns The entries to push, empty when nothing changed.
 */
export function bookingEditEntries(
  before: BookingDetails,
  after: BookingDetails,
  stamp: ChangeStamp,
): BookingChange[] {
  const changed: string[] = [];
  if (before.name !== after.name) changed.push("name");
  if (before.email !== after.email) changed.push("email");
  if ((before.phone ?? "") !== (after.phone ?? "")) changed.push("phone");
  // Rows without the column get it filled in on their next edit, which isn't a change.
  if (before.meetingType && before.meetingType !== after.meetingType) changed.push("meeting type");
  if (fullAddress(before) !== fullAddress(after)) changed.push("address");
  if (typedNotes(before.notes) !== typedNotes(after.notes)) changed.push("notes");
  if ((before.accessNotes ?? "") !== (after.accessNotes ?? "")) changed.push("access notes");
  if (changed.length === 0) return [];
  const list = changed.join(", ");
  return [{ kind: "edited", detail: list.charAt(0).toUpperCase() + list.slice(1), ...stamp }];
}
