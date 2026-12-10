// src/features/booking/components/BookingForm.tsx
// Booking form with duration selection (1hr vs 2hr jobs).

"use client";

import { BookingAddressFields } from "@/features/booking/components/BookingAddressFields";
import {
  BookingEmailField,
  BookingMailingListField,
  BookingMeetingTypeField,
  BookingNameField,
  BookingPhoneField,
} from "@/features/booking/components/BookingContactFields";
import { BookingEstimatePanel } from "@/features/booking/components/BookingEstimatePanel";
import {
  BookingAccessNotesField,
  BookingNotesField,
} from "@/features/booking/components/BookingNotesFields";
import { BookingSchedulePicker } from "@/features/booking/components/BookingSchedulePicker";
import {
  BookingErrorSummary,
  BookingSubmitBar,
} from "@/features/booking/components/BookingSubmitSection";
import { BookingSummaryCard } from "@/features/booking/components/BookingSummaryCard";
import { useBookingAddress } from "@/features/booking/hooks/use-booking-address";
import { useBookingDraft } from "@/features/booking/hooks/use-booking-draft";
import { useContactLookup } from "@/features/booking/hooks/use-contact-lookup";
import { useInlineEstimate } from "@/features/booking/hooks/use-inline-estimate";
import { useSubmitAttention } from "@/features/booking/hooks/use-submit-attention";
import { useTravelSlots } from "@/features/booking/hooks/use-travel-slots";
import {
  combineUnitAndAddress,
  isAfterHoursStart,
  SLOT_TAKEN,
  slotSurcharge,
  splitUnitFromAddress,
  withoutAfterHoursStarts,
  type BookableDay,
  type JobDuration,
  type StartMinute,
  type TimeOfDay,
} from "@/features/booking/lib/booking";
import {
  buildDurationOptions,
  focusField,
  isSlotAvailable,
  removeBookingDraft,
  shortNoticeCancelNote,
  subSlotLabel,
  validateBookingFields,
  verifyBookingAddress,
  type BookingCancelTerms,
  type RestoredBookingDraft,
} from "@/features/booking/lib/booking-form";
import { applyTravelBlocks } from "@/features/booking/lib/booking-travel";
import { PromoCodeField } from "@/features/business/components/PromoCodeField";
import { normalisePromoCode } from "@/features/business/lib/promo-rules";
import { parseObjectId } from "@/features/business/lib/validation";
import { Notice } from "@/shared/components/Notice";
import { PhoneLink } from "@/shared/components/PhoneLink";
import { suggestEmailCorrection } from "@/shared/lib/email-typo-suggestion";
import { normaliseEmail } from "@/shared/lib/normalise-email";
import type { EstimatorRange } from "@/shared/lib/settings/types";
import { dateKeyParts, nzWallClockUtc } from "@/shared/lib/timezone-utils";
import { useRouter, useSearchParams } from "next/navigation";
import type React from "react";
import { useMemo, useRef, useState } from "react";
import { FaChevronDown, FaCircleInfo } from "react-icons/fa6";

export interface BookingFormInitialValues {
  duration: JobDuration;
  dateKey: string;
  timeOfDay: TimeOfDay;
  startMinute?: StartMinute;
  name: string;
  email: string;
  phone: string;
  meetingType: "in-person" | "remote" | "";
  address: string;
  notes: string;
  accessNotes?: string;
}

export interface BookingFormProps {
  availableDays: BookableDay[];
  /** Live job durations (minutes) from availability settings; drives the picker labels. */
  durations: { short: number; long: number };
  cancelToken?: string;
  initialValues?: BookingFormInitialValues;
  /** Live estimator range widths - enables the inline "get a rough estimate" (new bookings only). */
  estimatorRange?: EstimatorRange;
  /** Min billable minutes (live setting) for the inline estimate. */
  minBillableMins?: number;
  /** Travel floor (live setting) for the inline estimate. */
  minTravelCharge?: number;
  /** Travel $/hr (live setting) for the inline estimate. */
  travelRatePerHour?: number;
  /** Low-end floor fraction (live setting) for the inline estimate. */
  lowEndFloorFactor?: number;
  /** Display phone number for the "call or text me" fallbacks. */
  phone?: string;
  /** tel: URI for the same fallbacks. */
  phoneTel?: string;
  /** Whether a code promo is active right now; false hides the code box. Defaults to true. */
  showPromoCode?: boolean;
  /** Live cancellation figures; when given, a time inside the free-cancel window gets a note. */
  cancelTerms?: BookingCancelTerms;
  /** Edit mode with the time closed to moves (move limit or cutoff): the time shows but can't change. */
  timeLocked?: boolean;
  /** Why the time is locked, shown above the details; defaults to the move-limit wording. */
  timeLockedReason?: string;
}

/**
 * Booking form component with duration selection
 * @param props - Component props
 * @param props.availableDays - Array of available booking days
 * @param props.durations - Live job durations (minutes) for the picker labels.
 * @param props.cancelToken - Cancel token for edit mode; omit for new bookings
 * @param props.initialValues - Pre-filled values for edit mode
 * @param props.estimatorRange - Live estimator range widths; enables the inline rough estimate.
 * @param props.minBillableMins - Min billable minutes for the inline estimate.
 * @param props.minTravelCharge - Travel floor for the inline estimate.
 * @param props.travelRatePerHour - Travel $/hr for the inline estimate.
 * @param props.lowEndFloorFactor - Low-end floor fraction for the inline estimate.
 * @param props.phone - Display phone number for the call-or-text fallbacks.
 * @param props.phoneTel - tel: URI for the call-or-text fallbacks.
 * @param props.showPromoCode - Whether to offer the promo code box.
 * @param props.cancelTerms - Live cancellation figures for the short-notice note.
 * @param props.timeLocked - Shows the booked time read-only (move limit or cutoff reached).
 * @param props.timeLockedReason - Why the time is locked; defaults to the move-limit wording.
 * @returns Booking form element
 */
export default function BookingForm({
  availableDays,
  durations,
  cancelToken,
  initialValues,
  estimatorRange,
  minBillableMins,
  minTravelCharge,
  travelRatePerHour,
  lowEndFloorFactor,
  phone: ownerPhone,
  phoneTel: ownerPhoneTel,
  showPromoCode = true,
  cancelTerms,
  timeLocked = false,
  timeLockedReason,
}: BookingFormProps): React.ReactElement {
  const router = useRouter();
  const isEditMode = Boolean(cancelToken);
  // Estimate id snapshotting the quote the customer saw; seeded from ?estimate=<id>.
  const searchParams = useSearchParams();
  const estimateParam = searchParams.get("estimate");
  const [estimateId, setEstimateId] = useState<string | undefined>(
    parseObjectId(estimateParam) ?? undefined,
  );
  // Code carried from ?promo=CODE; re-resolved server-side at submit.
  const promoParam = normalisePromoCode(searchParams.get("promo"));
  const [promoCode, setPromoCode] = useState(promoParam ?? "");

  /**
   * Whether a pick is an after-hours start, so an evening booking being edited or restored
   * opens with evening times showing.
   * @param dateKey - The picked day.
   * @param time - The picked hour.
   * @param minute - The picked minute past the hour.
   * @returns True for an after-hours start.
   */
  function isEveningPick(
    dateKey: string | undefined,
    time: TimeOfDay | null | undefined,
    minute: number | undefined,
  ): boolean {
    const day = availableDays.find((d) => d.dateKey === dateKey);
    const window = day?.timeWindows.find((w) => w.value === time);
    return !!day && !!window && isAfterHoursStart(day, window.startHour * 60 + (minute ?? 0));
  }

  // Evening starts stay hidden until the customer ticks Show evening times.
  const [showEvenings, setShowEvenings] = useState(() =>
    isEveningPick(initialValues?.dateKey, initialValues?.timeOfDay, initialValues?.startMinute),
  );

  // Store the key, not the BookableDay, so fresh slot data is read from props after a refresh.
  const [duration, setDuration] = useState<JobDuration>(initialValues?.duration ?? "short");
  const [selectedDateKey, setSelectedDateKey] = useState<string | null>(() => {
    if (initialValues?.dateKey && availableDays.some((d) => d.dateKey === initialValues.dateKey)) {
      return initialValues.dateKey;
    }
    // Open on a day with daytime room, so nobody lands on one with only evening times left.
    return (
      availableDays.find((d) => withoutAfterHoursStarts(d).hasAnySlots)?.dateKey ??
      availableDays.find((d) => d.hasAnySlots)?.dateKey ??
      availableDays[0]?.dateKey ??
      null
    );
  });
  const [selectedTime, setSelectedTime] = useState<TimeOfDay | null>(
    initialValues?.timeOfDay ?? null,
  );
  const [selectedMinute, setSelectedMinute] = useState<StartMinute>(
    initialValues?.startMinute ?? 0,
  );

  const [name, setName] = useState(initialValues?.name ?? "");
  const [email, setEmail] = useState(initialValues?.email ?? "");
  const [phone, setPhone] = useState(initialValues?.phone ?? "");
  const [meetingType, setMeetingType] = useState<"in-person" | "remote" | "">(
    initialValues?.meetingType ?? "",
  );
  const addressState = useBookingAddress(initialValues?.address ?? "");
  const {
    unit,
    setUnit,
    address,
    setAddress,
    addressVerified,
    setAddressVerified,
    addressOverrideAcked,
    setAddressOverrideAcked,
    setAddressCandidates,
    setShowUnit,
    mapsFallback,
  } = addressState;

  // The address comes after the time on this form, so once a picked (verified) address is in,
  // the grid drops the starts the drive between jobs rules out. Edits skip it: the edit route
  // re-checks with the booking's own slot left out.
  const travelBlocked = useTravelSlots(
    !isEditMode && meetingType === "in-person" && addressVerified && address.trim()
      ? address.trim()
      : null,
  );
  const days = useMemo(
    () => (travelBlocked ? applyTravelBlocks(availableDays, travelBlocked) : availableDays),
    [availableDays, travelBlocked],
  );
  // Set when the drive check closed the time already picked, so the form can say why it went.
  const [travelDropped, setTravelDropped] = useState(false);

  /**
   * A day as the picker shows it: evening starts left out until Show evening times is ticked.
   * @param list - The days to look in.
   * @returns The selected day from that list, or null when it's gone.
   */
  function viewOfSelectedDay(list: BookableDay[]): BookableDay | null {
    const picked = selectedDateKey
      ? (list.find((d) => d.dateKey === selectedDateKey) ?? null)
      : null;
    return picked && !showEvenings ? withoutAfterHoursStarts(picked) : picked;
  }

  // Null when the pick has since disappeared, hiding the time picker. Unticking evenings drops
  // an evening pick through the unavailable-time check below.
  const selectedDay = viewOfSelectedDay(days);
  // Email typo correction (gmial.com > gmail.com) offered at submit.
  const [emailSuggestion, setEmailSuggestion] = useState<string | null>(null);
  const [emailSuggestionAcked, setEmailSuggestionAcked] = useState(false);
  const [notes, setNotes] = useState(initialValues?.notes ?? "");
  const [accessNotes, setAccessNotes] = useState(initialValues?.accessNotes ?? "");
  // Unticked opts them out of mailing-list emails; ticked leaves an earlier unsubscribe alone.
  const [mailingList, setMailingList] = useState(true);
  // Honeypot value - see the hidden input in the form markup below.
  const [website, setWebsite] = useState("");
  const [submitting, setSubmitting] = useState(false);
  // Fixed at mount: the short-notice note only needs hour-level accuracy.
  const [openedAt] = useState(() => new Date());

  /**
   * The chosen slot's start, using the NZ offset for that date (DST-correct).
   * @returns The slot start, or null when day or time isn't chosen yet.
   */
  function slotStartInstant(): Date | null {
    if (!selectedDay || !selectedTime) return null;
    const window = selectedDay.timeWindows.find((w) => w.value === selectedTime);
    if (!window) return null;
    const [y, m, d] = dateKeyParts(selectedDay.dateKey);
    return nzWallClockUtc(y, m, d, window.startHour, selectedMinute);
  }

  /**
   * The chosen slot's start in minutes from NZ midnight, which decides after-hours rates.
   * @returns Minutes from midnight, or null when no time is chosen yet.
   */
  function slotStartMins(): number | null {
    const window = selectedDay?.timeWindows.find((w) => w.value === selectedTime);
    return window ? window.startHour * 60 + selectedMinute : null;
  }

  // Inline "get a rough estimate" state (new bookings only).
  const {
    canInlineEstimate,
    estimating,
    quote,
    quoteError,
    quoteStale,
    descriptionReady,
    estimateHelp,
    runInlineEstimate,
    clearQuote,
  } = useInlineEstimate({
    enabled: !isEditMode,
    estimatorRange,
    minBillableMins,
    minTravelCharge,
    travelRatePerHour,
    lowEndFloorFactor,
    notes,
    meetingType,
    unit,
    address,
    dateKey: selectedDay?.dateKey ?? null,
    surcharge: selectedDay ? slotSurcharge(selectedDay, slotStartMins()) : null,
    selectedTime,
    selectedMinute,
    duration,
    durations,
    slotStart: slotStartInstant(),
    promoCode,
    email,
    onEstimateId: setEstimateId,
  });

  /**
   * Removes a single inline field error.
   * @param key - Field-error key to clear.
   */
  function clearFieldError(key: string): void {
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  const [error, setError] = useState<string | null>(null);
  // Submit-time validation errors. Rendered both in a top summary and inline.
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const {
    attempted,
    requestAttention,
    resetAttention,
    errorSummaryRef,
    emailPromptRef,
    addressPromptRef,
  } = useSubmitAttention();
  // Server returned 409 slot_taken: the picked time closed since load. Holds the reason.
  const [slotStale, setSlotStale] = useState<string | null>(null);
  const [contactHint, setContactHint] = useState<string | null>(null);

  // `submittingRef` blocks Enter-key spam; `idempotencyKey` is minted once per mount.
  const submittingRef = useRef(false);
  const [idempotencyKey] = useState<string>(() =>
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  const lookupContact = useContactLookup();

  /**
   * On email or phone blur (new bookings): once both are in, pre-fill empty fields from
   * the one contact matching both.
   * @param emailValue - Email to look up.
   * @param phoneValue - Phone to look up, as typed.
   */
  async function prefillFromContact(emailValue: string, phoneValue: string): Promise<void> {
    if (isEditMode) return;
    const data = await lookupContact(emailValue, phoneValue);
    if (!data) return;
    const filled: string[] = [];
    if (data.name && !name.trim()) {
      setName(data.name);
      filled.push("name");
    }
    if (data.address && !address.trim() && !unit.trim()) {
      const split = splitUnitFromAddress(data.address);
      if (split.unit) setShowUnit(true);
      setUnit(split.unit);
      setAddress(split.rest);
      filled.push("address");
    }
    if (filled.length > 0) {
      setContactHint(`Pre-filled from your previous booking: ${filled.join(", ")}.`);
    }
  }

  // Drop an unavailable time during render; the `!== null` guard stops the setState loop.
  if (
    selectedTime !== null &&
    selectedDay &&
    !isSlotAvailable(selectedDay, selectedTime, selectedMinute, duration)
  ) {
    const unmasked = viewOfSelectedDay(availableDays);
    if (unmasked && isSlotAvailable(unmasked, selectedTime, selectedMinute, duration)) {
      setTravelDropped(true);
    }
    setSelectedTime(null);
    setSelectedMinute(0);
  }

  /**
   * Applies a validated saved draft to the form (new-booking mode, on mount).
   * @param d - The saved fields worth restoring.
   */
  function applyRestoredDraft(d: RestoredBookingDraft): void {
    if (d.duration) setDuration(d.duration);
    if (d.name) setName(d.name);
    if (d.email) setEmail(d.email);
    if (d.phone) setPhone(d.phone);
    if (d.meetingType) setMeetingType(d.meetingType);
    if (d.unit !== undefined) {
      setUnit(d.unit);
      if (d.unit) setShowUnit(true);
    }
    if (d.address) {
      setAddress(d.address);
      setAddressVerified(d.addressVerified === true);
    }
    if (d.notes) setNotes(d.notes);
    if (d.accessNotes) setAccessNotes(d.accessNotes);
    if (d.mailingList !== undefined) setMailingList(d.mailingList);
    if (d.slot) {
      if (isEveningPick(d.slot.dateKey, d.slot.timeOfDay, d.slot.startMinute)) {
        setShowEvenings(true);
      }
      setSelectedDateKey(d.slot.dateKey);
      setSelectedTime(d.slot.timeOfDay);
      setSelectedMinute(d.slot.startMinute);
    }
  }

  const { draftRestored, forgetDraft } = useBookingDraft({
    enabled: !isEditMode,
    availableDays,
    draft: {
      duration,
      name,
      email,
      phone,
      meetingType,
      unit,
      address,
      addressVerified,
      notes,
      accessNotes,
      mailingList,
      dateKey: selectedDay?.dateKey,
      timeOfDay: selectedTime ?? undefined,
      startMinute: selectedTime ? selectedMinute : undefined,
    },
    onRestore: applyRestoredDraft,
  });

  /** Clear the saved draft and the filled-in fields; the schedule pick stays. */
  function clearDraft(): void {
    forgetDraft();
    setName("");
    setEmail("");
    setPhone("");
    setMeetingType("");
    setUnit("");
    setShowUnit(false);
    setAddress("");
    setAddressVerified(false);
    setAddressOverrideAcked(false);
    setAddressCandidates(null);
    setNotes("");
    setAccessNotes("");
    setMailingList(true);
    clearQuote();
    setContactHint(null);
    setFieldErrors({});
    resetAttention();
    setError(null);
  }

  /**
   * Handle day selection and reset time if needed
   * @param day - Selected bookable day
   */
  function handleDaySelect(day: BookableDay): void {
    setSelectedDateKey(day.dateKey);
    clearFieldError("day");
    // Picking a different day clears the stale-slot warning if it was set.
    setSlotStale(null);
    // Time validity is re-checked during render.
  }

  /**
   * Handle duration change and reset time if needed
   * @param newDuration - Selected job duration
   */
  function handleDurationChange(newDuration: JobDuration): void {
    setDuration(newDuration);
    clearFieldError("duration");
    // Reset time if current selection + minute not available for new duration
    if (
      selectedTime &&
      selectedDay &&
      !isSlotAvailable(selectedDay, selectedTime, selectedMinute, newDuration)
    ) {
      setSelectedTime(null);
      setSelectedMinute(0);
    }
  }

  /**
   * Handle hour selection, landing on the hour's first free minute.
   * @param time - Selected time window
   * @param minute - First available minute in that window
   */
  function handleTimeSelect(time: TimeOfDay, minute: StartMinute): void {
    setSelectedTime(time);
    clearFieldError("time");
    setTravelDropped(false);
    setSelectedMinute(minute);
  }

  /**
   * Handle form submission; `submittingRef` blocks keyboard submits the disabled button misses.
   * @param e - Form event
   */
  async function handleSubmit(e: React.SyntheticEvent<HTMLFormElement>): Promise<void> {
    e.preventDefault();
    if (submittingRef.current) return;
    setError(null);

    const fe = validateBookingFields({
      duration,
      selectedDay,
      selectedTime,
      name,
      email,
      phone,
      meetingType,
      address,
      notes,
    });
    setFieldErrors(fe);
    if (Object.keys(fe).length > 0) {
      requestAttention("summary");
      return;
    }

    // Field-errors guard above guarantees these are set; narrow for TS.
    if (!selectedDay || !selectedTime || !duration || !meetingType) return;

    // Offer a likely email correction once, blocking this submit until answered.
    if (!emailSuggestionAcked) {
      const suggestion = suggestEmailCorrection(email);
      if (suggestion) {
        setEmailSuggestion(suggestion);
        requestAttention("email");
        return;
      }
    }

    submittingRef.current = true;
    setSubmitting(true);

    // Verify a typed (not picked) address; several matches ask which one. Skipped in
    // maps-fallback mode. Null means verification couldn't run - submit anyway.
    if (meetingType === "in-person" && !addressVerified && !addressOverrideAcked && !mapsFallback) {
      const typed = combineUnitAndAddress(unit, address);
      const candidates = await verifyBookingAddress(typed);
      if (candidates?.length === 0) {
        // Nothing precise found: warn, then a second click submits as typed.
        setError(
          "I couldn't find that address on the map. Please check the spelling, or click Submit again to use it as it is.",
        );
        setAddressOverrideAcked(true);
        requestAttention("summary");
        submittingRef.current = false;
        setSubmitting(false);
        return;
      }
      const typedKey = typed.trim().toLowerCase();
      if (candidates && !candidates.some((c) => c.trim().toLowerCase() === typedKey)) {
        // One candidate > "did you mean?"; several > "which did you mean?".
        setAddressCandidates(candidates);
        requestAttention("address");
        submittingRef.current = false;
        setSubmitting(false);
        return;
      }
    }

    // Edit uses the cancel token; create sends the honeypot and idempotency key.
    try {
      const endpoint = isEditMode ? "/api/booking/edit" : "/api/booking/request";
      const payload = isEditMode
        ? {
            cancelToken,
            dateKey: selectedDay.dateKey,
            timeOfDay: selectedTime,
            startMinute: selectedMinute,
            duration,
            name: name.trim(),
            phone: phone.trim() || undefined,
            meetingType,
            address: meetingType === "in-person" ? combineUnitAndAddress(unit, address) : undefined,
            notes: notes.trim(),
            accessNotes: accessNotes.trim() || undefined,
          }
        : {
            dateKey: selectedDay.dateKey,
            timeOfDay: selectedTime,
            startMinute: selectedMinute,
            duration,
            name: name.trim(),
            email: normaliseEmail(email),
            phone: phone.trim() || undefined,
            meetingType,
            address: meetingType === "in-person" ? combineUnitAndAddress(unit, address) : undefined,
            notes: notes.trim(),
            accessNotes: accessNotes.trim() || undefined,
            website,
            idempotencyKey,
            // A quote the inputs have moved on from isn't the one this booking is for.
            estimateId: quoteStale ? undefined : estimateId,
            promoCode: promoCode.trim() || undefined,
            mailingList,
          };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        code?: string;
        cancelToken?: string;
      };

      if (!res.ok) {
        // Only a closed time gets the refresh panel; other 409s (booking cancelled) say why.
        if (res.status === 409 && data.code === SLOT_TAKEN) {
          setSlotStale(data.error || "That time is no longer available.");
          setError(null);
        } else {
          setError(data.error || "Couldn't send your booking. Please try again.");
        }
        requestAttention("summary");
        submittingRef.current = false;
        setSubmitting(false);
        return;
      }

      // Clear the saved draft.
      if (!isEditMode) removeBookingDraft();

      // Edit mode flags itself so a reschedule isn't counted as a lead conversion.
      if (isEditMode) {
        router.push(`/booking/success?cancelToken=${encodeURIComponent(cancelToken!)}&edited=1`);
      } else {
        const successUrl = data.cancelToken
          ? `/booking/success?cancelToken=${encodeURIComponent(data.cancelToken)}`
          : "/booking/success";
        router.push(successUrl);
      }
    } catch {
      setError("Network error. Please try again.");
      requestAttention("summary");
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  // Read by the screen-reader status line and the summary card.
  const activeWindow =
    selectedDay && selectedTime
      ? (selectedDay.timeWindows.find((w) => w.value === selectedTime) ?? null)
      : null;
  const timeLabel = activeWindow ? subSlotLabel(activeWindow.startHour, selectedMinute) : null;
  const phoneLink =
    ownerPhone && ownerPhoneTel ? <PhoneLink phone={ownerPhone} phoneTel={ownerPhoneTel} /> : null;
  const cancelNote =
    cancelTerms && !timeLocked
      ? shortNoticeCancelNote(slotStartInstant(), openedAt, meetingType, cancelTerms, !isEditMode)
      : null;

  return (
    <form
      onSubmit={handleSubmit}
      // JS error summary replaces native tooltips; required attributes stay for AT.
      noValidate
      className="flex flex-col gap-8"
      autoComplete="off"
    >
      {/* Honeypot: hidden from users; a bot filling it gets a faked success. */}
      <div
        aria-hidden="true"
        style={{
          position: "absolute",
          left: "-9999px",
          width: 1,
          height: 1,
          overflow: "hidden",
        }}
      >
        <label htmlFor="booking-website">Website (leave blank)</label>
        <input
          id="booking-website"
          name="website"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={website}
          onChange={(e) => setWebsite(e.target.value)}
        />
      </div>
      {/* ── Section 1: Scheduling ── */}
      {timeLocked ? (
        // Only the time is locked: details, address and notes below still save.
        <section className="flex flex-col gap-2">
          <h2 className="text-xl font-bold text-rich-black sm:text-2xl">Your appointment</h2>
          <p className="text-base font-semibold text-rich-black sm:text-lg">
            {selectedDay?.fullLabel}
            {timeLabel ? `, ${timeLabel}` : ""}
          </p>
          <p className="border border-mustard-400 bg-mustard-50 px-4 py-3 text-base text-rich-black/80">
            {timeLockedReason ??
              "This booking has already been moved the most times allowed online, so the time can't be changed here."}{" "}
            You can still update your details below. To move it, call or text me
            {phoneLink ? <> on {phoneLink}</> : ""}.
          </p>
        </section>
      ) : (
        <BookingSchedulePicker
          availableDays={days}
          durations={durations}
          duration={duration}
          onDurationChange={handleDurationChange}
          selectedDay={selectedDay}
          showEvenings={showEvenings}
          onShowEveningsChange={setShowEvenings}
          selectedTime={selectedTime}
          selectedMinute={selectedMinute}
          activeWindow={activeWindow}
          timeLabel={timeLabel}
          phoneLink={phoneLink}
          onDaySelect={handleDaySelect}
          onTimeSelect={handleTimeSelect}
          onMinuteSelect={setSelectedMinute}
        />
      )}

      {cancelNote && (
        <details className="group border border-mustard-400 bg-mustard-50 text-base text-rich-black">
          <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 font-semibold [&::-webkit-details-marker]:hidden">
            <FaCircleInfo aria-hidden className="shrink-0 text-mustard-700" />
            <span className="flex-1">Cancelling this time has a fee</span>
            <FaChevronDown
              aria-hidden
              className="shrink-0 transition-[rotate] group-open:rotate-180"
            />
          </summary>
          <p className="px-4 pb-3">{cancelNote}</p>
        </details>
      )}

      {/* Divider */}
      <hr className="border-seasalt-200/80" />

      {/* ── Section 2: Your details ── */}
      <fieldset className="flex flex-col gap-6">
        <legend className="mb-1 text-xl font-bold text-rich-black sm:text-2xl">Your details</legend>

        <div className="grid gap-4 sm:grid-cols-2">
          <BookingNameField
            value={name}
            onChange={(next) => {
              setName(next);
              clearFieldError("name");
            }}
            onNormalise={setName}
            error={fieldErrors.name}
            onError={(message) => setFieldErrors((prev) => ({ ...prev, name: message }))}
          />

          <BookingEmailField
            value={email}
            onChange={(next) => {
              setEmail(next);
              clearFieldError("email");
              setContactHint(null);
              // A fresh edit invalidates any prior submit-time typo prompt.
              setEmailSuggestion(null);
              setEmailSuggestionAcked(false);
            }}
            onBlur={() => void prefillFromContact(email, phone)}
            error={fieldErrors.email}
            locked={isEditMode}
            contactHint={contactHint}
            suggestion={emailSuggestion}
            promptRef={emailPromptRef}
            onAcceptSuggestion={() => {
              if (emailSuggestion) setEmail(emailSuggestion);
              setEmailSuggestion(null);
            }}
            onDismissSuggestion={() => {
              setEmailSuggestion(null);
              setEmailSuggestionAcked(true);
            }}
          />
        </div>

        {/* New bookings only: an edit never changes who's on the list. */}
        {!isEditMode && <BookingMailingListField checked={mailingList} onChange={setMailingList} />}

        <BookingPhoneField
          value={phone}
          onChange={(next) => {
            setPhone(next);
            clearFieldError("phone");
          }}
          onBlur={(typed) => void prefillFromContact(email, typed)}
          required={meetingType === "in-person"}
          error={fieldErrors.phone}
        />

        <BookingMeetingTypeField
          value={meetingType}
          onChange={(next) => {
            setMeetingType(next);
            // Phone/address errors are re-judged at the next submit.
            clearFieldError("meetingType");
            clearFieldError("phone");
            clearFieldError("address");
          }}
        />

        <BookingAddressFields
          state={addressState}
          visible={meetingType === "in-person"}
          error={fieldErrors.address}
          onEdited={() => clearFieldError("address")}
          promptRef={addressPromptRef}
        />

        {travelDropped && meetingType === "in-person" && (
          <Notice tone="warn" role="status" className="px-4 py-3">
            <p className="text-rich-black">
              The time you picked doesn't leave me enough travel time to get to you, so I've cleared
              it. The times shown now all fit your address.
            </p>
            <button
              type="button"
              onClick={() => focusField("time")}
              className="mt-2 min-h-11 text-left font-semibold text-russian-violet underline underline-offset-2 hover:text-russian-violet/80"
            >
              Pick another time
            </button>
          </Notice>
        )}
      </fieldset>

      {/* Divider */}
      <hr className="border-seasalt-200/80" />

      {/* ── Section 3: Describe the issue ── */}
      <fieldset className="flex flex-col gap-6">
        <legend className="mb-1 text-xl font-bold text-rich-black sm:text-2xl">
          Describe the issue
        </legend>

        <BookingNotesField
          value={notes}
          onChange={(next) => {
            setNotes(next);
            clearFieldError("notes");
          }}
          error={fieldErrors.notes}
          onError={(message) => setFieldErrors((prev) => ({ ...prev, notes: message }))}
          onClear={() => {
            setNotes("");
            clearQuote();
          }}
        />

        {canInlineEstimate && (
          <BookingEstimatePanel
            estimating={estimating}
            descriptionReady={descriptionReady}
            estimateHelp={estimateHelp}
            quote={quote}
            quoteStale={quoteStale}
            quoteError={quoteError}
            duration={duration}
            durations={durations}
            onEstimate={() => void runInlineEstimate()}
            onBookLong={() => handleDurationChange("long")}
          />
        )}

        {/* Outside the estimate block: a code affects the invoice either way. Hidden when
            editing (promo already snapshotted) or no code promo is active. */}
        {!isEditMode && (showPromoCode || promoParam !== null) && (
          <PromoCodeField
            value={promoCode}
            onChange={setPromoCode}
            onApplied={() => {
              // Refresh only a quote already on screen; don't spend an unrequested AI estimate.
              if (quote) void runInlineEstimate();
            }}
            applyOnMount={promoParam !== null}
            // Judge against the picked slot and this customer, as the booking will.
            startAt={slotStartInstant()}
            email={email}
            className="max-w-sm"
          />
        )}

        <BookingAccessNotesField value={accessNotes} onChange={setAccessNotes} />
      </fieldset>

      <BookingSummaryCard
        durationLabel={
          buildDurationOptions(durations).find((d) => d.value === duration)?.label ?? null
        }
        dayLabel={selectedDay?.fullLabel ?? null}
        timeLabel={timeLabel}
        meetingType={meetingType}
        combinedAddress={meetingType === "in-person" ? combineUnitAndAddress(unit, address) : ""}
        name={name}
        email={email}
        phone={phone}
        draftRestored={draftRestored}
        onClearDraft={clearDraft}
      />

      {/* Cancellation / rescheduling policy. */}
      <p className="text-base text-rich-black/70">
        Need to change or cancel? Use the link in the confirmation email any time before your
        appointment, or call or text me{phoneLink ? <> on {phoneLink}</> : " directly"}.
      </p>

      {/* Submit */}
      <BookingErrorSummary
        ref={errorSummaryRef}
        slotStale={slotStale}
        onRefreshSlots={() => {
          setSlotStale(null);
          router.refresh();
        }}
        showFieldErrors={attempted}
        fieldErrors={fieldErrors}
        error={error}
        phoneLink={phoneLink}
      />

      <BookingSubmitBar
        submitting={submitting}
        isEditMode={isEditMode}
        noSlots={!days.some((d) => d.hasAnySlots)}
        showIssuesLink={attempted}
        fieldErrors={fieldErrors}
        cancelToken={cancelToken}
      />
    </form>
  );
}
