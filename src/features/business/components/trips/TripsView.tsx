"use client";
// src/features/business/components/trips/TripsView.tsx
// Trips page body for one FY: km claim cards, jobs waiting for a trip, and the trip log.
// Totals recompute from the rows on screen with the same km-rate split as computeTaxYear.

import { ConfirmDialog } from "@/features/admin/components/ui/ConfirmDialog";
import { StatCard } from "@/features/admin/components/ui/StatCard";
import { StatStrip } from "@/features/admin/components/ui/StatStrip";
import { useToast } from "@/features/admin/components/ui/Toast";
import { FiledYearWarning } from "@/features/business/components/tax/FiledYearWarning";
import { TripFormModal } from "@/features/business/components/trips/TripFormModal";
import { TripLog, type UnclaimedReason } from "@/features/business/components/trips/TripLog";
import { TripSuggestions } from "@/features/business/components/trips/TripSuggestions";
import { formatNZD, todayISO } from "@/features/business/lib/business-format";
import type { FiledYearRef } from "@/features/business/lib/tax/snapshot";
import type { KmVehiclePeriod } from "@/features/business/lib/tax/types";
import {
  beforeKmVehicles,
  inKmVehiclePeriod,
  KM_TIER1_LIMIT,
  kmClaim,
  splitTripKm,
} from "@/features/business/lib/tax/vehicle";
import {
  defaultTripDate,
  formatKm,
  isInWindow,
  kmDraftsFor,
  MAX_TRIP_KM,
  parseKm,
  sortTrips,
  type SuggestApiResponse,
  type TripApiResponse,
  type TripContact,
  type TripDistanceApiResponse,
  type TripListApiResponse,
  type TripRow,
  type TripSuggestion,
} from "@/features/business/lib/trips";
import { Notice } from "@/shared/components/Notice";
import { formatDateShort } from "@/shared/lib/date-format";
import Link from "next/link";
import type React from "react";
import { useState } from "react";

/** What happened when one job's trip was posted. */
type AddOutcome = "added" | "linked" | "failed";

/** JSON request headers for the trips API. */
const JSON_HEADERS = { "content-type": "application/json" };

/** Props for {@link TripsView}. */
interface TripsViewProps {
  /** Selected FY key, e.g. "2026-27". */
  fyKey: string;
  /** FY display label, e.g. "FY 2026-27". */
  fyLabel: string;
  /** True when the selected FY is the one today falls in. */
  fyCurrent: boolean;
  /** FY start on the ledger scale (inclusive ISO). */
  startISO: string;
  /** FY end on the ledger scale (exclusive ISO). */
  endISO: string;
  /** Trips logged in the FY, newest first. */
  initialTrips: TripRow[];
  /** Jobs in the FY with no trip yet. */
  initialSuggestions: TripSuggestion[];
  /** Saved contacts the trip form's "Who" box searches. */
  contacts: TripContact[];
  /** The FY's IRD km rates for the configured fuel type. */
  rates: { tier1: number; tier2: number };
  /**
   * Every km the car travelled in the FY, or null when not entered. Over
   * {@link KM_TIER1_LIMIT} it scales Tier 1 down to the business share.
   */
  totalVehicleKm: number | null;
  /** Service periods of every km-rate vehicle on the asset register. */
  kmPeriods: KmVehiclePeriod[];
  /** Vehicle fuel type in sentence case, e.g. "petrol hybrid". */
  fuelLabel: string;
  /** Filed years the edit forms warn about, oldest first. */
  filedYears: readonly FiledYearRef[];
  /** The km claim saved when the FY was filed, or null when it isn't filed. */
  filedClaim: number | null;
}

/**
 * Trips page body.
 * @param props - Component props.
 * @param props.fyKey - Selected FY key.
 * @param props.fyLabel - FY display label.
 * @param props.fyCurrent - Whether the selected FY is the current one.
 * @param props.startISO - FY start (inclusive ISO).
 * @param props.endISO - FY end (exclusive ISO).
 * @param props.initialTrips - Trips logged in the FY.
 * @param props.initialSuggestions - Jobs with no trip yet.
 * @param props.contacts - Saved contacts for the trip form.
 * @param props.rates - Tier 1 and tier 2 rates per km.
 * @param props.totalVehicleKm - The car's total km for the FY, or null when not entered.
 * @param props.kmPeriods - km-rate vehicle service periods; trips outside them earn nothing.
 * @param props.fuelLabel - Vehicle fuel type for the rates note.
 * @param props.filedYears - Filed years the edit forms warn about.
 * @param props.filedClaim - Saved km claim of a filed FY, shown beside the live figures.
 * @returns The page body.
 */
export function TripsView({
  fyKey,
  fyLabel,
  fyCurrent,
  startISO,
  endISO,
  initialTrips,
  initialSuggestions,
  contacts,
  rates,
  totalVehicleKm,
  kmPeriods,
  fuelLabel,
  filedYears,
  filedClaim,
}: TripsViewProps): React.ReactElement {
  const { toast } = useToast();
  const [trips, setTrips] = useState<TripRow[]>(initialTrips);
  const [suggestions, setSuggestions] = useState<TripSuggestion[]>(initialSuggestions);
  const [kmDrafts, setKmDrafts] = useState<Record<string, string>>(() =>
    kmDraftsFor(initialSuggestions, {}),
  );
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<TripRow | null>(null);
  const [deleting, setDeleting] = useState<TripRow | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [addingAll, setAddingAll] = useState(false);
  const [lookingUpId, setLookingUpId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  // Same rule as computeTaxYear: only trips on a day a km-rate vehicle was in service count.
  const split = splitTripKm(trips, kmPeriods);
  const claim = kmClaim(split.claimableKm, rates, totalVehicleKm);
  // Without the car's total km, the first KM_TIER1_LIMIT business km stand in for Tier 1.
  const needsTotalKm = totalVehicleKm === null && claim.businessKm > 0;
  // Unclaimed before the first km-rate car is expected; a gap after it needs the vehicle added.
  const unclaimed = new Map<string, UnclaimedReason>();
  let beforeVehicleKm = 0;
  let noVehicleKm = 0;
  for (const t of trips) {
    if (inKmVehiclePeriod(t.date, kmPeriods)) continue;
    if (beforeKmVehicles(t.date, kmPeriods)) {
      unclaimed.set(t.id, "beforeVehicle");
      beforeVehicleKm += t.km;
    } else {
      unclaimed.set(t.id, "noVehicle");
      noVehicleKm += t.km;
    }
  }
  const firstKmDay = kmPeriods.map((p) => p.from).sort()[0];
  const activeSuggestions = suggestions.filter((s) => !s.dismissed);
  const dismissedSuggestions = suggestions.filter((s) => s.dismissed);
  const claimedTrips = trips.length - unclaimed.size;
  // The key, not the label: the first year's label carries "(partial)".
  const yearPhrase = fyCurrent ? "this year" : `in FY ${fyKey}`;

  /** Opens the dialog for a new trip. */
  function openAdd(): void {
    setEditing(null);
    setFormOpen(true);
  }

  /**
   * Opens the dialog on an existing trip.
   * @param trip - Trip to edit.
   */
  function openEdit(trip: TripRow): void {
    setEditing(trip);
    setFormOpen(true);
  }

  /** Closes the dialog. */
  function closeForm(): void {
    setFormOpen(false);
    setEditing(null);
  }

  /**
   * Puts a saved trip into the log; one re-dated outside this FY leaves it with a toast.
   * @param saved - The stored trip.
   */
  function handleSaved(saved: TripRow): void {
    const wasEdit = editing !== null;
    closeForm();
    const inYear = isInWindow(saved.date, startISO, endISO);
    setTrips((prev) =>
      sortTrips([...prev.filter((t) => t.id !== saved.id), ...(inYear ? [saved] : [])]),
    );
    if (inYear) {
      toast(wasEdit ? "Trip updated." : "Trip logged.", { tone: "success" });
    } else {
      toast(`Saved. It's dated outside ${fyLabel}, so it's under that year's tab now.`, {
        tone: "success",
      });
    }
  }

  /**
   * Records km typed for one job.
   * @param bookingId - The job's booking id.
   * @param value - Input value as typed.
   */
  function handleDraftChange(bookingId: string, value: string): void {
    setKmDrafts((prev) => ({ ...prev, [bookingId]: value }));
  }

  /**
   * Fills one job's round-trip km from Google Maps.
   * @param s - The job.
   */
  async function handleLookUp(s: TripSuggestion): Promise<void> {
    if (!s.address || lookingUpId) return;
    setLookingUpId(s.bookingId);
    try {
      const res = await fetch("/api/business/trips/distance", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ address: s.address }),
      });
      const d = (await res.json()) as TripDistanceApiResponse;
      if (d.ok && d.km !== undefined) {
        handleDraftChange(s.bookingId, String(d.km));
      } else {
        toast(d.error ?? `Couldn't get the km for ${s.name} from Google.`, { tone: "warning" });
      }
    } catch {
      toast("Couldn't reach Google. Check your connection, or type the km.", { tone: "error" });
    } finally {
      setLookingUpId(null);
    }
  }

  /**
   * Reloads the suggestions, keeping km already typed.
   * @returns True when the list was reloaded.
   */
  async function refreshSuggestions(): Promise<boolean> {
    try {
      const res = await fetch(`/api/business/trips/suggest?fy=${encodeURIComponent(fyKey)}`);
      const d = (await res.json()) as SuggestApiResponse;
      if (!d.ok || !d.suggestions) return false;
      const fresh = d.suggestions;
      setSuggestions(fresh);
      setKmDrafts((prev) => kmDraftsFor(fresh, prev));
      return true;
    } catch {
      // The list stays as it was; a page reload brings the job back.
      return false;
    }
  }

  /**
   * Reloads the trip log and jobs list after a 409 (trip logged in another tab), keeping
   * typed km.
   * @returns True when both lists were reloaded.
   */
  async function refreshAfterConflict(): Promise<boolean> {
    let tripsOk = false;
    try {
      const res = await fetch(`/api/business/trips?fy=${encodeURIComponent(fyKey)}`);
      const d = (await res.json()) as TripListApiResponse;
      if (d.ok && d.trips) {
        setTrips(sortTrips(d.trips));
        tripsOk = true;
      }
    } catch {
      // The log stays as it was; a page reload shows the other tab's trip.
    }
    const suggestionsOk = await refreshSuggestions();
    return tripsOk && suggestionsOk;
  }

  /**
   * Toast text for a km input that didn't parse.
   * @param s - The job.
   * @returns The warning text.
   */
  function kmProblem(s: TripSuggestion): string {
    const draft = (kmDrafts[s.bookingId] ?? "").trim();
    return draft === ""
      ? `Enter the round-trip km for ${s.name} first.`
      : `Enter the round-trip km for ${s.name} between 0.1 and ${MAX_TRIP_KM.toLocaleString("en-NZ")}.`;
  }

  /**
   * Posts one job's trip and updates both lists. A 409 (trip already logged elsewhere)
   * drops the job and the caller refreshes.
   * @param s - The job.
   * @param km - Validated round-trip km.
   * @returns What happened.
   */
  async function postSuggestion(s: TripSuggestion, km: number): Promise<AddOutcome> {
    try {
      const res = await fetch("/api/business/trips", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({
          date: s.date,
          km,
          purpose: s.purpose,
          destination: s.address,
          contactId: s.contactId,
          bookingId: s.bookingId,
        }),
      });
      if (res.status === 409) {
        setSuggestions((prev) => prev.filter((x) => x.bookingId !== s.bookingId));
        return "linked";
      }
      const d = (await res.json()) as TripApiResponse;
      if (d.ok && d.trip) {
        const saved = d.trip;
        setTrips((prev) => sortTrips([...prev, saved]));
        setSuggestions((prev) => prev.filter((x) => x.bookingId !== s.bookingId));
        return "added";
      }
      return "failed";
    } catch {
      return "failed";
    }
  }

  /**
   * Adds one job's trip from its km input; Add stays disabled until any 409 refresh ends.
   * @param s - The job.
   */
  async function handleAdd(s: TripSuggestion): Promise<void> {
    const km = parseKm(kmDrafts[s.bookingId] ?? "");
    if (km === null) {
      toast(kmProblem(s), { tone: "warning" });
      return;
    }
    setAddingId(s.bookingId);
    const outcome = await postSuggestion(s, km);
    const refreshed = outcome === "linked" ? await refreshAfterConflict() : false;
    setAddingId(null);
    if (outcome === "added") toast(`Trip logged for ${s.name}.`, { tone: "success" });
    else if (outcome === "linked") {
      toast(
        refreshed
          ? `${s.name} already had a trip logged, so the lists have been refreshed.`
          : `${s.name} already had a trip logged. Reload the page to see it.`,
        { tone: "info" },
      );
    } else toast(`Couldn't add the trip for ${s.name}. Try again.`, { tone: "error" });
  }

  /**
   * Adds a trip for every job with km filled in, one request at a time. Every Add stays
   * disabled until the run and any 409 refresh finish.
   */
  async function handleAddAll(): Promise<void> {
    const ready = activeSuggestions.flatMap((s) => {
      const km = parseKm(kmDrafts[s.bookingId] ?? "");
      return km === null ? [] : [{ s, km }];
    });
    // Typed but unusable km (0, or over the cap) is reported apart from blank rows.
    const outOfRange = activeSuggestions.filter(
      (s) => (kmDrafts[s.bookingId] ?? "").trim() !== "" && parseKm(kmDrafts[s.bookingId]) === null,
    ).length;
    const rangeNote = `${outOfRange} ${outOfRange === 1 ? "job needs" : "jobs need"} km between 0.1 and ${MAX_TRIP_KM.toLocaleString("en-NZ")}.`;
    if (ready.length === 0) {
      toast(outOfRange > 0 ? rangeNote : "Enter the round-trip km for at least one job first.", {
        tone: "warning",
      });
      return;
    }
    setAddingAll(true);
    let added = 0;
    let linked = 0;
    let failed = 0;
    for (const { s, km } of ready) {
      const outcome = await postSuggestion(s, km);
      if (outcome === "added") added++;
      else if (outcome === "linked") linked++;
      else failed++;
    }
    const refreshed = linked > 0 ? await refreshAfterConflict() : false;
    setAddingAll(false);
    const waiting = activeSuggestions.length - ready.length - outOfRange;
    const parts = [`Added ${added} ${added === 1 ? "trip" : "trips"}.`];
    if (linked > 0) {
      const had = `${linked} already had ${linked === 1 ? "a trip" : "trips"}`;
      parts.push(
        refreshed
          ? `${had}, so the lists have been refreshed.`
          : `${had}. Reload the page to see them.`,
      );
    }
    if (failed > 0) parts.push(`${failed} didn't save. Try those again.`);
    if (outOfRange > 0) parts.push(rangeNote);
    if (waiting > 0) {
      parts.push(`${waiting} ${waiting === 1 ? "job still needs" : "jobs still need"} km.`);
    }
    toast(parts.join(" "), { tone: failed > 0 || outOfRange > 0 ? "warning" : "success" });
  }

  /**
   * Marks a job "Not a trip" (walked there) or puts it back; saved server-side so it stays
   * put across reloads.
   * @param s - The job.
   * @param notATrip - True to take it off the list, false to put it back.
   */
  async function handleNotATrip(s: TripSuggestion, notATrip: boolean): Promise<void> {
    setTogglingId(s.bookingId);
    try {
      const res = await fetch("/api/business/trips/not-a-trip", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ bookingId: s.bookingId, notATrip }),
      });
      const d = (await res.json()) as { ok?: boolean; error?: string };
      if (!d.ok) {
        toast(d.error ?? `Couldn't update ${s.name}. Try again.`, { tone: "error" });
        return;
      }
      setSuggestions((prev) =>
        prev.map((x) => (x.bookingId === s.bookingId ? { ...x, dismissed: notATrip } : x)),
      );
      toast(notATrip ? `${s.name} marked not a trip.` : `${s.name} is back on the list.`, {
        tone: "success",
      });
    } catch {
      toast(`Couldn't update ${s.name}. Check your connection.`, { tone: "error" });
    } finally {
      setTogglingId(null);
    }
  }

  /** Deletes the trip the confirm dialog is asking about. */
  async function handleDelete(): Promise<void> {
    if (!deleting) return;
    const target = deleting;
    setDeleteBusy(true);
    try {
      const res = await fetch(`/api/business/trips/${target.id}`, { method: "DELETE" });
      const d = (await res.json()) as TripApiResponse;
      if (d.ok) {
        setTrips((prev) => prev.filter((t) => t.id !== target.id));
        toast("Trip deleted.", { tone: "success" });
        // The job is free again, so it rejoins the suggestions.
        if (target.bookingId) await refreshSuggestions();
      } else {
        toast(d.error ?? "Couldn't delete the trip.", { tone: "error" });
      }
    } catch {
      toast("Couldn't delete the trip. Check your connection.", { tone: "error" });
    } finally {
      setDeleteBusy(false);
      setDeleting(null);
    }
  }

  return (
    <>
      <div className="mb-6">
        <StatStrip label="Kilometre claim" className="grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Business km"
            value={formatKm(claim.businessKm)}
            sub={
              split.outsideKm > 0
                ? `${formatKm(split.outsideKm)} not claimed`
                : `${claimedTrips} ${claimedTrips === 1 ? "trip" : "trips"}`
            }
          />
          <StatCard
            label="Tier 1 km"
            value={formatKm(claim.tier1Km)}
            sub={`At ${formatNZD(rates.tier1)}/km`}
          />
          <StatCard
            label="Tier 2 km"
            value={formatKm(claim.tier2Km)}
            sub={`At ${formatNZD(rates.tier2)}/km`}
          />
          <StatCard label="Km claim" value={formatNZD(claim.amount)} tone="success" sub={fyLabel} />
        </StatStrip>
        {needsTotalKm && (
          <p className="mt-2 text-sm text-admin-text-secondary">
            Enter the car's total km for the year on the Tax page so the Tier 1 split is right.
          </p>
        )}
      </div>

      {/* Side by side on desktop; a lone last notice (odd count) takes the full row. */}
      <div className="mb-6 grid gap-6 lg:grid-cols-2 lg:[&>:last-child:nth-child(odd)]:col-span-2">
        {beforeVehicleKm > 0 && firstKmDay && (
          <Notice onGrey>
            {formatKm(beforeVehicleKm)} logged before your kilometre-rate car went into service on{" "}
            {formatDateShort(firstKmDay)}. Those trips were in a car that isn't on the asset
            register, so they aren't claimed at km rates. Fuel you paid for then counts as an
            expense instead.
          </Notice>
        )}

        {noVehicleKm > 0 && (
          <Notice tone="warn" onGrey>
            {formatKm(noVehicleKm)} logged on days with no kilometre-rate vehicle on the asset
            register. Add the vehicle on the{" "}
            <Link
              href="/admin/business/assets"
              className="font-bold text-russian-violet underline underline-offset-2"
            >
              Assets page
            </Link>{" "}
            to claim them.
          </Notice>
        )}

        <Notice onGrey>
          IRD {fuelLabel} rates for {fyLabel}: {formatNZD(rates.tier1)}/km for the business share of
          the car's first {KM_TIER1_LIMIT.toLocaleString("en-NZ")} km in the year, then{" "}
          {formatNZD(rates.tier2)}
          /km. The rate covers fuel, wear and depreciation, so Fuel expenses come out of the tax
          figures for the days the car is on km rates, and only trips on those days earn the rate.
        </Notice>
      </div>

      {/* Jobs-list adds have no dialog, so warn here. A one-day span on the FY's first day
          keys it to this year alone. */}
      <FiledYearWarning
        filedYears={filedYears}
        spans={[{ from: startISO, to: startISO }]}
        variant="page"
        className={filedClaim === null ? "mb-6" : "mb-2"}
      />
      {/* Figures above stay live; the Tax page and CSV carry the filed claim. */}
      {filedClaim !== null && (
        <p className="mb-6 text-sm text-admin-text-secondary">
          Filed: the Tax page shows the saved claim of {formatNZD(filedClaim)}.
        </p>
      )}
      <TripSuggestions
        suggestions={activeSuggestions}
        dismissed={dismissedSuggestions}
        togglingId={togglingId}
        onNotATrip={(s, notATrip) => void handleNotATrip(s, notATrip)}
        // Only worth saying in the FY the car arrived (or an earlier one).
        listedFrom={firstKmDay && firstKmDay > startISO ? firstKmDay : null}
        kmDrafts={kmDrafts}
        addingId={addingId}
        addingAll={addingAll}
        lookingUpId={lookingUpId}
        onDraftChange={handleDraftChange}
        onLookUp={(s) => void handleLookUp(s)}
        onAdd={(s) => void handleAdd(s)}
        onAddAll={() => void handleAddAll()}
        yearPhrase={yearPhrase}
        className="mb-6"
      />

      <TripLog
        trips={trips}
        unclaimed={unclaimed}
        fyLabel={fyLabel}
        yearPhrase={yearPhrase}
        onAdd={openAdd}
        onEdit={openEdit}
        onDelete={setDeleting}
      />

      {formOpen && (
        <TripFormModal
          key={editing?.id ?? "new"}
          trip={editing}
          defaultDate={defaultTripDate(startISO, endISO, todayISO())}
          contacts={contacts}
          onSaved={handleSaved}
          onClose={closeForm}
          filedYears={filedYears}
        />
      )}

      <ConfirmDialog
        open={deleting !== null}
        title="Delete this trip?"
        body={
          deleting ? (
            <>
              {`${formatDateShort(deleting.date)}, ${formatKm(deleting.km)}: ${deleting.purpose}${
                deleting.destination ? ` at ${deleting.destination}` : ""
              }.${deleting.bookingId ? " The job goes back on the jobs without a trip list." : ""}`}
              <FiledYearWarning
                filedYears={filedYears}
                spans={[{ from: deleting.date, to: deleting.date }]}
                className="mt-3"
              />
            </>
          ) : undefined
        }
        confirmLabel="Delete"
        tone="danger"
        busy={deleteBusy}
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleting(null)}
      />
    </>
  );
}
