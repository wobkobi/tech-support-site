"use client";
// src/app/booking/cancel/CancelContent.tsx
// Cancel flow: a confirmation gate with a three-state fee banner, so the customer sees
// the cancellation cost before they fire the cancel.

import { isBookingClosed } from "@/features/booking/lib/booking";
import { formatMoneyCompact } from "@/features/business/lib/business-format";
import {
  assessCancellation,
  CANCELLATION,
  FREE_CANCEL_GRACE_HOURS,
  hours,
  type CancellationCharge,
  type CancellationPolicy,
  type CancelMeetingType,
} from "@/features/business/lib/pricing-policy";
import { Button } from "@/shared/components/Button";
import { CARD, CardPage } from "@/shared/components/PageLayout";
import { PhoneLink } from "@/shared/components/PhoneLink";
import { cn } from "@/shared/lib/cn";
import { formatDateTimeLong } from "@/shared/lib/date-format";
import { useSearchParams } from "next/navigation";
import type React from "react";
import { useEffect, useState } from "react";

/** Live cancellation figures handed down from the cancel-info API. */
type CancellationInfo = Pick<
  CancellationPolicy,
  | "freeNoticeHours"
  | "travelChargeHours"
  | "callOutFee"
  | "fullCallOutFee"
  | "remoteFreeNoticeHours"
  | "remoteFee"
>;

type LoadState =
  | { kind: "loading" }
  | {
      kind: "ready";
      startAt: Date;
      bookedAt: Date | null;
      meetingType: CancelMeetingType;
      policy: CancellationInfo;
      /** Round-trip travel a late cancel bills, from the booking's snapshot; null when unknown. */
      travelCharge: number | null;
    }
  | { kind: "alreadyCancelled" }
  | { kind: "closed" }
  | { kind: "error"; message: string };

type ReadyState = Extract<LoadState, { kind: "ready" }>;

type SubmitState =
  | { kind: "idle" }
  | { kind: "submitting" }
  | { kind: "done"; fee: number; travelApplies: boolean; travelCharge: number | null }
  | { kind: "error"; message: string };

/** How often the fee banner re-checks the clock, so a tier boundary passing shows up. */
const REASSESS_MS = 30_000;

/**
 * Runs the same assessment as the cancel itself, so the figure shown is the one charged.
 * @param booking - The loaded booking.
 * @param at - The moment to assess at.
 * @returns The charge, and whether it is free only thanks to the just-booked grace period.
 */
function assessAt(
  booking: ReadyState,
  at: Date,
): { charge: CancellationCharge; graceWaived: boolean } {
  const terms = {
    reason: "late-cancellation",
    meetingType: booking.meetingType,
    policy: { ...CANCELLATION, ...booking.policy },
  } as const;
  const charge = assessCancellation(booking.startAt, at, {
    ...terms,
    bookedAt: booking.bookedAt ?? undefined,
  });
  const graceWaived = charge.fee === 0 && assessCancellation(booking.startAt, at, terms).fee > 0;
  return { charge, graceWaived };
}

/**
 * The fee line, with the travel figure when the booking's snapshot has one.
 * @param fee - Cancellation fee in dollars.
 * @param travelApplies - Whether round-trip travel is added.
 * @param travelCharge - Travel in dollars, or null when unknown.
 * @param label - The fee's name, e.g. "late-cancellation fee".
 * @returns e.g. "$65 late-cancellation fee plus $30 round-trip travel".
 */
function feeText(
  fee: number,
  travelApplies: boolean,
  travelCharge: number | null,
  label: string,
): string {
  const base = `${formatMoneyCompact(fee)} ${label}`;
  if (!travelApplies) return base;
  return travelCharge !== null
    ? `${base} plus ${formatMoneyCompact(travelCharge)} round-trip travel`
    : `${base} plus round-trip travel`;
}

/** Props shared by the cancel flow's pieces that offer the phone number. */
interface PhoneProps {
  /** Display phone number. */
  phone: string;
  /** tel: URI for the same number. */
  phoneTel: string;
}

/**
 * Pre-cancellation fee banner. Green = no fee, amber = the cancellation fee, red = the
 * late-cancellation fee plus round-trip travel.
 * @param props - Component props.
 * @param props.charge - The assessed charge (see {@link assessAt}).
 * @param props.graceWaived - Free only because the booking was made moments ago.
 * @param props.meetingType - Whether the booking is on site or remote.
 * @param props.policy - Live cancellation figures from the cancel-info API.
 * @param props.travelCharge - Round-trip travel from the booking's snapshot, or null.
 * @param props.phone - Display phone number.
 * @param props.phoneTel - tel: URI for the same number.
 * @returns Banner element for the current cancellation timing.
 */
function FeeBanner({
  charge,
  graceWaived,
  meetingType,
  policy,
  travelCharge,
  phone,
  phoneTel,
}: PhoneProps & {
  charge: CancellationCharge;
  graceWaived: boolean;
  meetingType: CancelMeetingType;
  policy: CancellationInfo;
  travelCharge: number | null;
}): React.ReactElement {
  if (charge.travelApplies) {
    return (
      <div
        role="alert"
        className="border-2 border-coquelicot-500/60 bg-coquelicot-50 p-4 text-base text-rich-black sm:text-lg"
      >
        <strong>{feeText(charge.fee, true, travelCharge, "late-cancellation fee")}</strong> will
        apply. You're within {hours(policy.travelChargeHours)} of the appointment, when I would
        normally be on the way to you. If anything has changed, call or text me on{" "}
        <PhoneLink phone={phone} phoneTel={phoneTel} /> first.
      </div>
    );
  }
  if (charge.fee > 0) {
    const windowHours =
      meetingType === "remote" ? policy.remoteFreeNoticeHours : policy.freeNoticeHours;
    return (
      <div
        role="alert"
        className="border-2 border-mustard-300/60 bg-mustard-50/40 p-4 text-base text-rich-black sm:text-lg"
      >
        <strong>{formatMoneyCompact(charge.fee)} cancellation fee</strong> will apply. You're within{" "}
        {hours(windowHours)} of the appointment.
      </div>
    );
  }
  return (
    <div className="border-2 border-moonstone-500/50 bg-moonstone-400/10 p-4 text-base text-rich-black sm:text-lg">
      {graceWaived ? (
        <>
          <strong>No fee</strong> applies. You're cancelling within {hours(FREE_CANCEL_GRACE_HOURS)}{" "}
          of making the booking.
        </>
      ) : (
        <>
          <strong>No fee</strong> applies for this cancellation. Thanks for the heads up.
        </>
      )}
    </div>
  );
}

/**
 * The way out of a dead end: fresh links by email, or the phone.
 * @param props - Component props.
 * @param props.message - What went wrong, in plain words.
 * @param props.phone - Display phone number.
 * @param props.phoneTel - tel: URI for the same number.
 * @param props.variant - Primary when it's the only action; outline beside "Confirm cancellation".
 * @returns The error block.
 */
function CancelProblem({
  message,
  phone,
  phoneTel,
  variant,
}: PhoneProps & { message: string; variant: "primary" | "outline" }): React.ReactElement {
  return (
    <div role="alert" className="space-y-4">
      <p className="text-base font-medium text-error sm:text-lg">{message}</p>
      <p className="text-base text-rich-black sm:text-lg">
        I can email you fresh links to change or cancel, or you can call or text me on{" "}
        <PhoneLink phone={phone} phoneTel={phoneTel} /> and I'll sort it out.
      </p>
      <Button href="/booking/manage" variant={variant}>
        Email me fresh links
      </Button>
    </div>
  );
}

/**
 * The cancel flow. Wrapped in Suspense by the page because {@link useSearchParams}
 * requires it.
 * @param props - Component props.
 * @param props.phone - Display phone number.
 * @param props.phoneTel - tel: URI for the same number.
 * @returns The cancel UI element.
 */
export function CancelContent({ phone, phoneTel }: PhoneProps): React.ReactElement {
  const searchParams = useSearchParams();
  const token = searchParams.get("token") ?? undefined;
  // Seed from token presence so the effect doesn't synchronously setState
  // (react-hooks/set-state-in-effect).
  const [load, setLoad] = useState<LoadState>(() =>
    token
      ? { kind: "loading" }
      : { kind: "error", message: "This cancel link is missing part of its address." },
  );
  const [submit, setSubmit] = useState<SubmitState>({ kind: "idle" });
  // The clock the banner is assessed at, ticked so a tier boundary passing shows up.
  const [now, setNow] = useState(() => new Date());
  // Set when the fee moved between what was shown and the confirm click.
  const [feeChanged, setFeeChanged] = useState(false);

  const ready = load.kind === "ready" ? load : null;
  useEffect(() => {
    if (!ready) return;
    const timer = setInterval(() => setNow(new Date()), REASSESS_MS);
    return () => clearInterval(timer);
  }, [ready]);
  const shown = ready ? assessAt(ready, now) : null;

  useEffect(() => {
    if (!token) return;
    let cancelled = false;

    /** Loads the booking's startAt + status so the banner can render. */
    async function loadInfo(): Promise<void> {
      try {
        const res = await fetch(`/api/booking/cancel?token=${encodeURIComponent(token!)}`, {
          method: "GET",
        });
        const data = (await res.json()) as {
          ok?: boolean;
          startAt?: string;
          bookedAt?: string;
          status?: string;
          meetingType?: CancelMeetingType;
          cancellation?: CancellationInfo;
          travelCharge?: number | null;
          error?: string;
        };
        if (cancelled) return;
        if (!data.ok || !data.startAt) {
          setLoad({
            kind: "error",
            message:
              res.status === 404
                ? "I couldn't find a booking for this link. It may be from an older email."
                : (data.error ?? "Your booking couldn't be loaded just now."),
          });
          return;
        }
        if (data.status === "cancelled") {
          setLoad({ kind: "alreadyCancelled" });
          return;
        }
        const startAt = new Date(data.startAt);
        if (isBookingClosed({ status: data.status ?? "", startAt }, new Date())) {
          setLoad({ kind: "closed" });
          return;
        }
        setLoad({
          kind: "ready",
          startAt,
          bookedAt: data.bookedAt ? new Date(data.bookedAt) : null,
          meetingType: data.meetingType === "remote" ? "remote" : "in-person",
          policy: data.cancellation ?? CANCELLATION,
          travelCharge: data.travelCharge ?? null,
        });
        setNow(new Date());
      } catch {
        if (cancelled) return;
        setLoad({
          kind: "error",
          message: "Your booking couldn't be loaded - check your connection and try again.",
        });
      }
    }
    void loadInfo();
    return () => {
      cancelled = true;
    };
  }, [token]);

  /** Fires the actual cancellation POST after the user confirms. */
  async function runCancel(): Promise<void> {
    if (!token) {
      setSubmit({ kind: "error", message: "This cancel link is missing part of its address." });
      return;
    }
    // A tier boundary may have passed since the banner last updated: show the new fee and
    // ask again rather than charge something the customer didn't see.
    if (ready && shown) {
      const at = new Date();
      const fresh = assessAt(ready, at).charge;
      if (fresh.fee !== shown.charge.fee || fresh.travelApplies !== shown.charge.travelApplies) {
        setNow(at);
        setFeeChanged(true);
        return;
      }
    }
    setFeeChanged(false);
    setSubmit({ kind: "submitting" });
    try {
      const res = await fetch("/api/booking/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cancelToken: token }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        fee?: number;
        travelChargeApplies?: boolean;
        travelCharge?: number | null;
      };
      if (data.ok) {
        setSubmit({
          kind: "done",
          fee: data.fee ?? 0,
          travelApplies: data.travelChargeApplies === true,
          travelCharge: data.travelCharge ?? null,
        });
      } else {
        // A 500's message is the server's shorthand, not something to show a customer.
        setSubmit({
          kind: "error",
          message:
            res.status >= 500 || !data.error
              ? "Your booking couldn't be cancelled just now."
              : data.error,
        });
      }
    } catch {
      setSubmit({
        kind: "error",
        message: "Your booking couldn't be cancelled - check your connection and try again.",
      });
    }
  }

  return (
    <CardPage maxWidth="56rem">
      <section className={cn(CARD)}>
        <h1 className="mb-3 text-2xl font-extrabold text-rich-black sm:text-3xl md:text-4xl">
          Cancel booking
        </h1>

        {load.kind === "loading" && (
          <p className="text-base text-rich-black">Loading booking details...</p>
        )}

        {load.kind === "error" && (
          <CancelProblem
            message={load.message}
            phone={phone}
            phoneTel={phoneTel}
            variant="primary"
          />
        )}

        {load.kind === "alreadyCancelled" && (
          <p className="text-base text-rich-black">
            This booking has already been cancelled - no further action needed.
          </p>
        )}

        {load.kind === "closed" && (
          <p className="text-base text-rich-black sm:text-lg">
            This appointment has already started or finished, so there's nothing to cancel online.
            If something isn't right, call or text me on{" "}
            <PhoneLink phone={phone} phoneTel={phoneTel} /> and I'll sort it out.
          </p>
        )}

        {load.kind === "ready" && submit.kind === "done" && (
          <p role="status" className="text-base text-rich-black sm:text-lg">
            Booking cancelled.{" "}
            {submit.fee > 0
              ? `A ${feeText(submit.fee, submit.travelApplies, submit.travelCharge, "cancellation fee")} applies. `
              : "No fee applies. "}
            A confirmation email will follow shortly.
          </p>
        )}

        {load.kind === "ready" && submit.kind !== "done" && (
          <div className="space-y-4">
            <p className="text-base text-rich-black sm:text-lg">
              You're about to cancel your appointment on{" "}
              <strong>{formatDateTimeLong(load.startAt)}</strong>.
            </p>
            {shown && (
              <FeeBanner
                charge={shown.charge}
                graceWaived={shown.graceWaived}
                meetingType={load.meetingType}
                policy={load.policy}
                travelCharge={load.travelCharge}
                phone={phone}
                phoneTel={phoneTel}
              />
            )}
            {feeChanged && (
              <p role="alert" className="text-base font-medium text-error sm:text-lg">
                The fee has changed since this page loaded. Please check it above and confirm again.
              </p>
            )}
            {submit.kind === "error" && (
              <CancelProblem
                message={submit.message}
                phone={phone}
                phoneTel={phoneTel}
                variant="outline"
              />
            )}
            <div className="flex flex-wrap gap-3">
              <Button
                variant="primary"
                onClick={() => void runCancel()}
                disabled={submit.kind === "submitting"}
                aria-busy={submit.kind === "submitting"}
              >
                {submit.kind === "submitting" ? "Cancelling..." : "Confirm cancellation"}
              </Button>
              {/* Moving the appointment is usually what someone actually wants here, but not
                  once a fee applies: a move out past the fee window then a free cancel would
                  dodge it. */}
              {token && shown?.charge.fee === 0 && (
                <Button href={`/booking/edit?token=${encodeURIComponent(token)}`} variant="outline">
                  Reschedule instead
                </Button>
              )}
              <Button href="/" variant="outline">
                Keep my booking
              </Button>
            </div>
          </div>
        )}

        {(load.kind === "alreadyCancelled" ||
          load.kind === "closed" ||
          load.kind === "error" ||
          submit.kind === "done") && (
          <div className="mt-4 flex flex-wrap gap-3">
            {/* Beside an error, "Email me fresh links" is the filled button;
                      a second filled one would compete with it. */}
            <Button href="/" variant={load.kind === "error" ? "outline" : "primary"}>
              Back to home
            </Button>
            <Button href="/booking" variant="outline">
              Book another time
            </Button>
          </div>
        )}
      </section>
    </CardPage>
  );
}
