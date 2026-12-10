// src/features/booking/lib/booking-snapshots.server.ts
// What a new booking freezes when it's made: the drive there and back, the hourly and
// travel rates, and any public holiday, so a late cancel or the invoice bills the terms
// the customer booked under rather than today's.

import { lookupPublicHoliday } from "@/features/business/lib/pricing-policy.server";
import { lookupDriveRoundTrip } from "@/features/business/lib/travel-distance";
import { prisma } from "@/shared/lib/prisma";

/** The drive legs a booking freezes, in minutes. */
export interface DriveLegColumns {
  travelMinsAtBooking: number;
  travelMinsBackAtBooking: number;
}

/**
 * The public holiday on a booking's date, for the holiday stamp. A failed lookup is logged
 * and reads as no holiday.
 * @param startAt - Booking start.
 * @param logTag - Route name for the warning log.
 * @returns The holiday's name, or null.
 */
export async function lookupHolidayName(startAt: Date, logTag: string): Promise<string | null> {
  try {
    return (await lookupPublicHoliday(startAt))?.name ?? null;
  } catch (err) {
    console.warn("[%s] public-holiday lookup failed:", logTag, err);
    return null;
  }
}

/**
 * Times the drive there (arriving by the start) and back (leaving at the end). A failed or
 * unroutable lookup is logged and gives null, leaving the caller to decide what to keep.
 * @param address - Visit address.
 * @param startAt - Booking start.
 * @param endAt - Booking end.
 * @param logTag - Route name for the warning log.
 * @returns Both legs, or null when they couldn't be timed.
 */
export async function snapshotDriveLegs(
  address: string,
  startAt: Date,
  endAt: Date,
  logTag: string,
): Promise<DriveLegColumns | null> {
  try {
    const drive = await lookupDriveRoundTrip(address, startAt, endAt);
    if (drive.status !== "ok") return null;
    return {
      travelMinsAtBooking: drive.data.there.durationMins,
      travelMinsBackAtBooking: drive.data.back.durationMins,
    };
  } catch (err) {
    console.warn("[%s] travel-time snapshot failed:", logTag, err);
    return null;
  }
}

/** The snapshot columns a new booking row stores. */
export interface BookingSnapshotColumns {
  travelMinsAtBooking: number | null;
  travelMinsBackAtBooking: number | null;
  baseRateAtBooking: number | null;
  travelRatePerHourAtBooking: number;
  publicHolidayName: string | null;
}

/**
 * Looks up every snapshot in parallel. Each lookup that fails is logged and saved as null,
 * as if there were nothing to snapshot, so a booking never fails over one.
 * @param params - Lookup inputs.
 * @param params.startAt - Booking start; the drive there is timed to arrive by it.
 * @param params.endAt - Booking end; the drive back leaves then.
 * @param params.address - Visit address, or null for a remote session (no drive).
 * @param params.travelRatePerHour - The live travel rate setting, frozen onto the row.
 * @param params.logTag - Route name for the warning logs.
 * @returns The columns to spread into `prisma.booking.create`.
 */
export async function lookupBookingSnapshots(params: {
  startAt: Date;
  endAt: Date;
  address: string | null;
  travelRatePerHour: number;
  logTag: string;
}): Promise<BookingSnapshotColumns> {
  const { startAt, endAt, address, logTag } = params;
  const [defaults, legs, publicHolidayName] = await Promise.all([
    prisma.rateConfig.findMany({ where: { isDefault: true } }).catch((err: unknown) => {
      console.warn("[%s] RateConfig snapshot fetch failed:", logTag, err);
      return [];
    }),
    address ? snapshotDriveLegs(address, startAt, endAt, logTag) : null,
    lookupHolidayName(startAt, logTag),
  ]);
  return {
    travelMinsAtBooking: legs?.travelMinsAtBooking ?? null,
    travelMinsBackAtBooking: legs?.travelMinsBackAtBooking ?? null,
    baseRateAtBooking: defaults.find((r) => r.ratePerHour !== null)?.ratePerHour ?? null,
    travelRatePerHourAtBooking: params.travelRatePerHour,
    publicHolidayName,
  };
}
