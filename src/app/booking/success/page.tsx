// src/app/booking/success/page.tsx
// Booking success page.

import {
  buildAppointmentDescription,
  combineUnitAndAddress,
  parseBookingNotes,
} from "@/features/booking/lib/booking";
import { googleCalendarUrl } from "@/features/booking/lib/ics";
import { cancellationCopy } from "@/features/business/lib/pricing-policy";
import { getPolicy } from "@/features/business/lib/pricing-policy.server";
import { Button } from "@/shared/components/Button";
import { CARD, CardPage } from "@/shared/components/PageLayout";
import { renderParagraphs } from "@/shared/components/renderEmphasised";
import { getIdentity } from "@/shared/lib/business-identity.server";
import { cn } from "@/shared/lib/cn";
import { formatDateTimeLong } from "@/shared/lib/date-format";
import { prisma } from "@/shared/lib/prisma";
import { getSettings } from "@/shared/lib/settings/get-settings";
import { getSiteUrl } from "@/shared/lib/site-url";
import type { Metadata } from "next";
import type React from "react";
import {
  FaCalendarPlus,
  FaCircleCheck,
  FaDownload,
  FaHouse,
  FaPenToSquare,
  FaTag,
} from "react-icons/fa6";
import { BookingConversion } from "./BookingConversion";

/**
 * Only reachable after submitting the form, so kept out of search results.
 * @param props - Page props.
 * @param props.searchParams - URL search params; `edited=1` marks a saved edit.
 * @returns Page metadata.
 */
export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const { edited } = await searchParams;
  return {
    title: edited === "1" ? "Booking updated" : "Booking confirmed",
    robots: { index: false, follow: false },
  };
}

/**
 * Appointment length from the booked window (legacy rows lack the `duration` enum).
 * @param startAt - Appointment start.
 * @param endAt - Appointment end.
 * @returns Length such as "45 minutes", "1 hour", "1 hour 30 minutes".
 */
function formatLength(startAt: Date, endAt: Date): string {
  const mins = Math.max(0, Math.round((endAt.getTime() - startAt.getTime()) / 60_000));
  const hours = Math.floor(mins / 60);
  const rest = mins % 60;
  const hourPart = hours === 1 ? "1 hour" : hours > 1 ? `${hours} hours` : "";
  const minPart = rest === 1 ? "1 minute" : rest > 1 ? `${rest} minutes` : "";
  return [hourPart, minPart].filter(Boolean).join(" ") || "Less than a minute";
}

/**
 * One label/value row in the appointment details card.
 * @param props - Component props.
 * @param props.label - Row label.
 * @param props.children - Row value.
 * @returns A details row.
 */
function DetailRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
      <dt className="shrink-0 font-semibold text-russian-violet sm:w-36">{label}</dt>
      <dd className="text-rich-black/80">{children}</dd>
    </div>
  );
}

/**
 * Booking success page component.
 * @param props - Page props.
 * @param props.searchParams - URL search params.
 * @returns The success page element.
 */
export default async function BookingSuccessPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<React.ReactElement> {
  const params = await searchParams;
  const tokenValue = params.cancelToken;
  const cancelToken = Array.isArray(tokenValue) ? tokenValue[0] : tokenValue;
  // Edit-mode submits land here too; they must not count as new leads.
  const edited = params.edited === "1";

  // Restate the appointment and the snapshotted promo (rate locked); generic page without a token.
  const booking = cancelToken
    ? await prisma.booking
        .findFirst({
          where: { cancelToken },
          select: {
            promoTitleAtBooking: true,
            startAt: true,
            endAt: true,
            address: true,
            unit: true,
            meetingType: true,
            notes: true,
            accessNotes: true,
            status: true,
          },
        })
        .catch(() => null)
    : null;
  const promoTitle = booking?.promoTitleAtBooking ?? null;
  // Never present a cancelled slot as still booked.
  const appointment = booking && booking.status !== "cancelled" ? booking : null;
  const [{ CANCELLATION }, identity, { comms }] = await Promise.all([
    getPolicy(),
    getIdentity(),
    getSettings(),
  ]);
  // An edit always emails; a new booking only when confirmation emails are on.
  const emailSent = edited || comms.notifyConfirmation;

  // Add-to-calendar for calendars other than the invited address. NZ form ("12/160 Kepa
  // Road"): a comma between unit and street misleads map lookups.
  const calendarLocation =
    appointment && appointment.meetingType !== "remote"
      ? combineUnitAndAddress(appointment.unit ?? "", appointment.address ?? "")
      : "";
  const googleUrl =
    appointment && cancelToken
      ? googleCalendarUrl({
          start: appointment.startAt,
          end: appointment.endAt,
          summary: `${identity.company} appointment`,
          location: calendarLocation || undefined,
          // Same blurb the .ics carries, so both calendar paths read alike.
          description: buildAppointmentDescription({
            company: identity.company,
            phone: identity.phone,
            email: identity.email,
            isRemote: appointment.meetingType === "remote",
            userNotes: parseBookingNotes(appointment.notes).userNotes,
            accessNotes: appointment.accessNotes,
            manageUrl: `${getSiteUrl()}/booking/edit?token=${encodeURIComponent(cancelToken)}`,
            cancelUrl: `${getSiteUrl()}/booking/cancel?token=${encodeURIComponent(cancelToken)}`,
          }),
        })
      : null;

  // A token that matches no live booking: no confirmation, no edit/cancel links, no conversion.
  if (cancelToken && !appointment) {
    const cancelled = booking?.status === "cancelled";
    return (
      <CardPage maxWidth="56rem">
        <section className={cn(CARD, "animate-fade-in")}>
          <h1 className="mb-3 text-2xl font-extrabold text-rich-black sm:text-3xl md:text-4xl">
            {cancelled ? "This booking was cancelled" : "I couldn't find that booking"}
          </h1>
          <p className="mb-4 text-base text-rich-black/80 sm:text-lg">
            {cancelled
              ? "There's nothing booked under this link any more, but you're welcome to book a new time."
              : `This link doesn't match a booking. If you've just booked, check your email for the details, or call or text me on ${identity.phone} and I'll check for you.`}
          </p>
          <div className="flex flex-wrap gap-3">
            <Button href="/booking" variant="primary">
              Book a time
            </Button>
            <Button href="/" variant="outline">
              <FaHouse className="h-4 w-4" aria-hidden />
              Back to home
            </Button>
          </div>
        </section>
      </CardPage>
    );
  }

  return (
    <CardPage maxWidth="56rem">
      {appointment && <BookingConversion bookingRef={cancelToken ?? null} edited={edited} />}
      <div className="flex flex-col gap-6 sm:gap-8">
        <section className={cn(CARD, "text-center")}>
          <div className="mb-4 flex justify-center">
            <FaCircleCheck className="h-16 w-16 text-moonstone-500" aria-hidden />
          </div>

          <h1 className="mb-3 text-2xl font-extrabold text-rich-black sm:text-3xl md:text-4xl">
            {edited ? "Booking updated" : "Booking confirmed!"}
          </h1>

          <p className="mb-6 text-base text-rich-black/80 sm:text-lg">
            {edited
              ? "Your changes are saved. I've emailed you the updated details, and your Google Calendar invite now shows them."
              : emailSent
                ? "Your appointment is confirmed. Check your email for the details and a Google Calendar invite. If you don't see them within a few minutes, check your spam folder."
                : "Your appointment is confirmed. A Google Calendar invite is on its way to your email. If you don't see it within a few minutes, check your spam folder."}
          </p>

          <div className="flex flex-wrap justify-center gap-3">
            <Button href="/" variant="outline">
              <FaHouse className="h-4 w-4" aria-hidden />
              Back to home
            </Button>
            {cancelToken && (
              <Button
                href={`/booking/edit?token=${encodeURIComponent(cancelToken)}`}
                variant="outline"
              >
                <FaPenToSquare className="h-4 w-4" aria-hidden />
                Edit booking
              </Button>
            )}
            {cancelToken && (
              <Button
                href={`/booking/cancel?token=${encodeURIComponent(cancelToken)}`}
                variant="outline"
              >
                Cancel booking
              </Button>
            )}
          </div>
        </section>

        {appointment && (
          <section className={cn(CARD)}>
            <h2 className="mb-3 text-lg font-bold text-rich-black sm:text-xl">Your appointment</h2>
            <dl className="space-y-2 text-base text-rich-black/80 sm:text-lg">
              <DetailRow label="When">{formatDateTimeLong(appointment.startAt)}</DetailRow>
              <DetailRow label="Length">
                {formatLength(appointment.startAt, appointment.endAt)}
              </DetailRow>
              {appointment.meetingType && (
                <DetailRow label="Type">
                  {appointment.meetingType === "in_person" ? "In person" : "Remote (online)"}
                </DetailRow>
              )}
              {/* Older rows may have an address without a meetingType. */}
              {appointment.address && appointment.meetingType !== "remote" && (
                <DetailRow label="Where">
                  {combineUnitAndAddress(appointment.unit ?? "", appointment.address ?? "")}
                </DetailRow>
              )}
            </dl>

            <div className="mt-4 flex flex-wrap gap-3 border-t border-seasalt-200 pt-4">
              {googleUrl && (
                <Button href={googleUrl} variant="primary" target="_blank" rel="noreferrer">
                  <FaCalendarPlus className="h-4 w-4" aria-hidden />
                  Add to Google Calendar
                </Button>
              )}
              {cancelToken && (
                <Button
                  href={`/api/booking/ics?token=${encodeURIComponent(cancelToken)}`}
                  download="appointment.ics"
                  variant="outline"
                >
                  <FaDownload className="h-4 w-4" aria-hidden />
                  Download calendar file
                </Button>
              )}
            </div>
          </section>
        )}

        <section className={cn(CARD)}>
          <h2 className="mb-2 text-lg font-bold text-rich-black sm:text-xl">What happens next?</h2>
          <ol className="list-inside list-decimal space-y-1 text-base text-rich-black/80 sm:text-lg">
            {edited ? (
              <li>An email with the updated details has been sent to you.</li>
            ) : (
              emailSent && (
                <li>A confirmation email has been sent to you with the appointment details.</li>
              )
            )}
            <li>
              {edited
                ? "Your Google Calendar invite has been updated to match."
                : "A Google Calendar invite has been sent. Accept it to add it to your calendar."}
            </li>
            <li>
              To change or cancel, use {cancelToken ? "the buttons above or " : ""}the link in the{" "}
              {emailSent ? "email" : "calendar invite"}.
            </li>
            <li>I'll send you a review link after your appointment.</li>
          </ol>
        </section>

        {promoTitle && (
          <section className="flex items-start gap-3 border border-mustard-400 bg-mustard-50 p-5 sm:p-6">
            <FaTag className="mt-1 h-5 w-5 shrink-0 text-russian-violet" aria-hidden />
            <div>
              <h2 className="mb-1 text-base font-bold text-rich-black sm:text-lg">
                Rate locked in: {promoTitle}
              </h2>
              <p className="text-base text-rich-black/80 sm:text-lg">
                This rate applies to your appointment even if the offer ends before your visit.
              </p>
            </div>
          </section>
        )}

        <section className={cn(CARD)}>
          <h2 className="mb-2 text-lg font-bold text-rich-black sm:text-xl">Cancellation policy</h2>
          <div className="space-y-3 text-base text-rich-black/80 sm:text-lg">
            {renderParagraphs(cancellationCopy(CANCELLATION))}
          </div>
        </section>
      </div>
    </CardPage>
  );
}
