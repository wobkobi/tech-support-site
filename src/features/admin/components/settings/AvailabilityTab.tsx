"use client";
// src/features/admin/components/settings/AvailabilityTab.tsx
// Editor for the availability group: booking switch, weekly hours, booking rules, durations,
// daily caps and morning guards. API guardrails surface inline.

import { AvailabilityPreview } from "@/features/admin/components/settings/AvailabilityPreview";
import {
  FieldShell,
  HourField,
  HourSelect,
  NumberField,
  SettingsTabBody,
  ToggleField,
} from "@/features/admin/components/settings/SettingsFields";
import { SettingsFooter } from "@/features/admin/components/settings/SettingsFooter";
import { SettingsHistory } from "@/features/admin/components/settings/SettingsHistory";
import { SettingsWithPreview } from "@/features/admin/components/settings/SettingsWithPreview";
import { useSettingsForm } from "@/features/admin/components/settings/useSettingsForm";
import { AdminButton } from "@/features/admin/components/ui/AdminButton";
import { AdminCheckbox } from "@/features/admin/components/ui/AdminCheckbox";
import { AdminInput } from "@/features/admin/components/ui/AdminInput";
import { AdminSelect } from "@/features/admin/components/ui/AdminSelect";
import { AdminTextarea } from "@/features/admin/components/ui/AdminTextarea";
import { adminChipClass } from "@/features/admin/components/ui/chip-classes";
import { ADMIN_EYEBROW_CLS } from "@/features/admin/components/ui/field-classes";
import { cn } from "@/shared/lib/cn";
import { AVAILABILITY_FIELD_META } from "@/shared/lib/settings/field-meta";
import type { AvailabilitySettings, DayWindow, MorningGuard } from "@/shared/lib/settings/types";
import type { Weekday } from "@/shared/lib/timezone-utils";
import type React from "react";
import { useId } from "react";

interface Props {
  initial: AvailabilitySettings;
  defaults: AvailabilitySettings;
}

/** Weekday order shown in the editor (Mon-Sun) with their `getUTCDay()` index. */
const DAY_ORDER: { index: Weekday; name: string }[] = [
  { index: 1, name: "Monday" },
  { index: 2, name: "Tuesday" },
  { index: 3, name: "Wednesday" },
  { index: 4, name: "Thursday" },
  { index: 5, name: "Friday" },
  { index: 6, name: "Saturday" },
  { index: 0, name: "Sunday" },
];

/**
 * Availability settings tab.
 * @param props - Component props.
 * @param props.initial - Server-resolved current availability settings.
 * @param props.defaults - Code default availability settings.
 * @returns Availability tab element.
 */
export function AvailabilityTab({ initial, defaults }: Props): React.ReactElement {
  const form = useSettingsForm("availability", initial, defaults);
  const { draft, setDraft, fieldErrors } = form;
  // Prefix for the day-name and guard-name ids the switches point their aria-labelledby at.
  const uid = useId();
  const m = AVAILABILITY_FIELD_META;

  /**
   * Patches one weekday's window in the draft.
   * @param index - The weekday's `getUTCDay()` index.
   * @param patch - Partial day-window fields to merge.
   * @returns void
   */
  const setDay = (index: Weekday, patch: Partial<DayWindow>): void =>
    setDraft((p) => ({
      ...p,
      schedule: { ...p.schedule, [index]: { ...p.schedule[index], ...patch } },
    }));

  /**
   * Merges a top-level availability patch into the draft.
   * @param patch - Partial availability fields.
   * @returns void
   */
  const setTop = (patch: Partial<AvailabilitySettings>): void =>
    setDraft((p) => ({ ...p, ...patch }));

  /**
   * Patches one morning-guard rule in the draft.
   * @param index - The rule's position in the list.
   * @param patch - Partial rule fields to merge.
   * @returns void
   */
  const setGuard = (index: number, patch: Partial<MorningGuard>): void =>
    setDraft((p) => ({
      ...p,
      morningGuards: p.morningGuards.map((g, i) => (i === index ? { ...g, ...patch } : g)),
    }));

  /**
   * Appends a new guard, defaulting to the weekend lie-in shape.
   * @returns void
   */
  const addGuard = (): void =>
    setDraft((p) => ({
      ...p,
      morningGuards: [
        ...p.morningGuards,
        {
          enabled: true,
          label: "New guard",
          triggerDay: 5,
          triggerHour: 18,
          protectedDays: [6],
          earliestHour: 12,
        },
      ],
    }));

  /**
   * Removes the guard at the given index.
   * @param index - The rule's position in the list.
   * @returns void
   */
  const removeGuard = (index: number): void =>
    setDraft((p) => ({ ...p, morningGuards: p.morningGuards.filter((_, i) => i !== index) }));

  /**
   * Toggles a protected day on/off for one guard.
   * @param index - The rule's position in the list.
   * @param dayIndex - The weekday's `getUTCDay()` index.
   * @returns void
   */
  const toggleProtectedDay = (index: number, dayIndex: number): void =>
    setGuard(index, {
      protectedDays: draft.morningGuards[index]!.protectedDays.includes(dayIndex)
        ? draft.morningGuards[index]!.protectedDays.filter((d) => d !== dayIndex)
        : [...draft.morningGuards[index]!.protectedDays, dayIndex].sort((a, b) => a - b),
    });

  return (
    <SettingsTabBody changed={form.changedPaths}>
      <SettingsWithPreview preview={<AvailabilityPreview config={draft} />}>
        {/* Master switch + paused message */}
        <div className="divide-y divide-admin-border">
          <ToggleField
            id="acceptingBookings"
            meta={m.acceptingBookings}
            value={draft.acceptingBookings}
            customised={draft.acceptingBookings !== defaults.acceptingBookings}
            onChange={(v) => setTop({ acceptingBookings: v })}
          />
          <FieldShell
            id="closedMessage"
            meta={m.closedMessage}
            customised={draft.closedMessage !== defaults.closedMessage}
          >
            <AdminTextarea
              id="closedMessage"
              value={draft.closedMessage}
              rows={2}
              onChange={(e) => setTop({ closedMessage: e.target.value })}
            />
          </FieldShell>
        </div>

        {/* Weekly hours */}
        <h3 className={cn("mt-5", ADMIN_EYEBROW_CLS)}>Weekly hours</h3>
        <p className="mt-1 text-sm text-admin-muted">
          Set the hours you take bookings each day. Turn a day off, or add a midday break that
          splits it into two windows.
        </p>
        {/* Two columns once the fields column is wide enough to keep a day on one line,
            weekdays down the left (column-major), so a full-width row isn't mostly empty. */}
        <div className="@container mt-3">
          <div className="grid gap-2 @min-[68rem]:grid-flow-col @min-[68rem]:grid-cols-2 @min-[68rem]:grid-rows-4">
            {DAY_ORDER.map(({ index, name }) => {
              const d = draft.schedule[index];
              return (
                <div key={index} className="rounded-lg border border-admin-border px-3 py-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <span
                      id={`${uid}-day-${index}`}
                      className="w-24 text-sm font-semibold text-admin-text"
                    >
                      {name}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={d.enabled}
                      aria-labelledby={`${uid}-day-${index}`}
                      onClick={() => setDay(index, { enabled: !d.enabled })}
                      className={cn(
                        "relative inline-flex h-6 w-11 items-center rounded-full transition-colors after:absolute after:-inset-2.5 after:content-['']",
                        d.enabled ? "bg-russian-violet" : "bg-admin-border-strong",
                      )}
                    >
                      <span
                        className={cn(
                          "inline-block h-4 w-4 rounded-full bg-admin-surface shadow transition-[translate]",
                          d.enabled ? "translate-x-6" : "translate-x-1",
                        )}
                      />
                    </button>
                    {d.enabled ? (
                      <div className="flex flex-wrap items-center gap-2 text-sm text-admin-text-secondary">
                        <HourSelect
                          value={d.open}
                          from={0}
                          to={23}
                          onChange={(h) => setDay(index, { open: h })}
                        />
                        <span>to</span>
                        <HourSelect
                          value={d.close}
                          from={1}
                          to={24}
                          close
                          onChange={(h) => setDay(index, { close: h })}
                        />
                        <span className="ml-2">
                          <AdminCheckbox
                            label="Break"
                            checked={d.break !== null}
                            onChange={(checked) =>
                              setDay(index, {
                                break: checked ? { start: 13, end: 14 } : null,
                              })
                            }
                          />
                        </span>
                        {d.break && (
                          <span className="flex items-center gap-2">
                            <HourSelect
                              value={d.break.start}
                              from={d.open}
                              to={d.close}
                              onChange={(h) =>
                                setDay(index, { break: { start: h, end: d.break!.end } })
                              }
                            />
                            <span>to</span>
                            <HourSelect
                              value={d.break.end}
                              from={d.open}
                              to={d.close}
                              close
                              onChange={(h) =>
                                setDay(index, { break: { start: d.break!.start, end: h } })
                              }
                            />
                          </span>
                        )}
                      </div>
                    ) : (
                      <span className="text-sm text-admin-faint italic">Day off</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Booking rules */}
        <h3 className={cn("mt-5", ADMIN_EYEBROW_CLS)}>Booking rules</h3>
        <div className="divide-y divide-admin-border">
          <NumberField
            id="maxAdvanceDays"
            meta={m.maxAdvanceDays}
            value={draft.maxAdvanceDays}
            min={1}
            max={365}
            error={fieldErrors.maxAdvanceDays}
            customised={draft.maxAdvanceDays !== defaults.maxAdvanceDays}
            onChange={(v) => setTop({ maxAdvanceDays: v ?? 1 })}
          />
          <NumberField
            id="minHoursNotice"
            meta={m.minHoursNotice}
            value={draft.minHoursNotice}
            min={0}
            error={fieldErrors.minHoursNotice}
            customised={draft.minHoursNotice !== defaults.minHoursNotice}
            onChange={(v) => setTop({ minHoursNotice: v ?? 0 })}
          />
          <NumberField
            id="gapAfterJobMin"
            meta={m.gapAfterJobMin}
            value={draft.gapAfterJobMin}
            min={0}
            max={240}
            minutesHint
            error={fieldErrors.gapAfterJobMin}
            customised={draft.gapAfterJobMin !== defaults.gapAfterJobMin}
            onChange={(v) => setTop({ gapAfterJobMin: v ?? 0 })}
          />
          <NumberField
            id="noticeWhileOutHours"
            meta={m.noticeWhileOutHours}
            value={draft.noticeWhileOutHours}
            min={0}
            max={24}
            error={fieldErrors.noticeWhileOutHours}
            customised={draft.noticeWhileOutHours !== defaults.noticeWhileOutHours}
            onChange={(v) => setTop({ noticeWhileOutHours: v ?? 0 })}
          />
          <HourField
            id="sameDayCutoffHour"
            meta={m.sameDayCutoffHour}
            value={draft.sameDayCutoffHour}
            from={0}
            to={23}
            noneLabel="No cutoff"
            error={fieldErrors.sameDayCutoffHour}
            customised={draft.sameDayCutoffHour !== defaults.sameDayCutoffHour}
            onChange={(h) => setTop({ sameDayCutoffHour: h })}
          />
          <NumberField
            id="bufferMin"
            meta={m.bufferMin}
            value={draft.bufferMin}
            min={0}
            minutesHint
            error={fieldErrors.bufferMin}
            customised={draft.bufferMin !== defaults.bufferMin}
            onChange={(v) => setTop({ bufferMin: v ?? 0 })}
          />
          <NumberField
            id="bookingBufferAfterMin"
            meta={m.bookingBufferAfterMin}
            value={draft.bookingBufferAfterMin}
            min={0}
            minutesHint
            error={fieldErrors.bookingBufferAfterMin}
            customised={draft.bookingBufferAfterMin !== defaults.bookingBufferAfterMin}
            onChange={(v) => setTop({ bookingBufferAfterMin: v ?? 0 })}
          />
        </div>

        {/* Durations + daily caps */}
        <h3 className={cn("mt-5", ADMIN_EYEBROW_CLS)}>Job lengths &amp; daily limits</h3>
        <div className="divide-y divide-admin-border">
          <NumberField
            id="durations.short"
            meta={m["durations.short"]}
            value={draft.durations.short}
            min={5}
            minutesHint
            error={fieldErrors["durations.short"]}
            customised={draft.durations.short !== defaults.durations.short}
            onChange={(v) =>
              setDraft((p) => ({ ...p, durations: { ...p.durations, short: v ?? 5 } }))
            }
          />
          <NumberField
            id="durations.long"
            meta={m["durations.long"]}
            value={draft.durations.long}
            min={5}
            minutesHint
            error={fieldErrors["durations.long"]}
            customised={draft.durations.long !== defaults.durations.long}
            onChange={(v) =>
              setDraft((p) => ({ ...p, durations: { ...p.durations, long: v ?? 5 } }))
            }
          />
          <NumberField
            id="maxJobsPerDay"
            meta={m.maxJobsPerDay}
            value={draft.maxJobsPerDay}
            nullable
            min={0}
            error={fieldErrors.maxJobsPerDay}
            customised={draft.maxJobsPerDay !== defaults.maxJobsPerDay}
            onChange={(v) => setTop({ maxJobsPerDay: v })}
          />
          <NumberField
            id="maxBillableHoursPerDay"
            meta={m.maxBillableHoursPerDay}
            value={draft.maxBillableHoursPerDay}
            nullable
            min={0}
            error={fieldErrors.maxBillableHoursPerDay}
            customised={draft.maxBillableHoursPerDay !== defaults.maxBillableHoursPerDay}
            onChange={(v) => setTop({ maxBillableHoursPerDay: v })}
          />
        </div>

        {/* Morning guards. The id matches the `morningGuards` field-meta key so search can
          scroll here; the repeating rows have no single input to carry it. */}
        <h3 id="morningGuards" tabIndex={-1} className={cn("mt-5", ADMIN_EYEBROW_CLS)}>
          Morning guards
        </h3>
        <p className="mt-1 text-sm text-admin-muted">
          Protect early slots once the night before arrives - e.g. from Friday evening, block
          Saturday and Sunday before noon. Slots stay bookable if reserved earlier in the week.
        </p>
        <div className="mt-3 space-y-2">
          {draft.morningGuards.map((g, gi) => (
            <div key={gi} className="rounded-lg border border-admin-border px-3 py-2">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  role="switch"
                  aria-checked={g.enabled}
                  aria-labelledby={`morningGuards ${uid}-guard-${gi}`}
                  onClick={() => setGuard(gi, { enabled: !g.enabled })}
                  className={cn(
                    "relative inline-flex h-6 w-11 items-center rounded-full transition-colors after:absolute after:-inset-2.5 after:content-['']",
                    g.enabled ? "bg-russian-violet" : "bg-admin-border-strong",
                  )}
                >
                  <span
                    className={cn(
                      "inline-block h-4 w-4 rounded-full bg-admin-surface shadow transition-[translate]",
                      g.enabled ? "translate-x-6" : "translate-x-1",
                    )}
                  />
                </button>
                <AdminInput
                  id={`${uid}-guard-${gi}`}
                  type="text"
                  value={g.label}
                  aria-label="Guard name"
                  onChange={(e) => setGuard(gi, { label: e.target.value })}
                  className="w-auto min-w-0 flex-1"
                />
                <AdminButton variant="danger" size="xs" onClick={() => removeGuard(gi)}>
                  Remove
                </AdminButton>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-admin-text-secondary">
                <span>From</span>
                <AdminSelect
                  value={g.triggerDay}
                  aria-label="Trigger day"
                  onChange={(e) => setGuard(gi, { triggerDay: Number(e.target.value) })}
                  className="w-auto px-2"
                >
                  {DAY_ORDER.map((d) => (
                    <option key={d.index} value={d.index}>
                      {d.name}
                    </option>
                  ))}
                </AdminSelect>
                <span>at</span>
                <HourSelect
                  value={g.triggerHour}
                  from={0}
                  to={23}
                  onChange={(h) => setGuard(gi, { triggerHour: h })}
                />
                <span>, block</span>
                {DAY_ORDER.map((d) => (
                  <button
                    key={d.index}
                    type="button"
                    aria-pressed={g.protectedDays.includes(d.index)}
                    onClick={() => toggleProtectedDay(gi, d.index)}
                    className={adminChipClass(g.protectedDays.includes(d.index))}
                  >
                    {d.name.slice(0, 3)}
                  </button>
                ))}
                <span>before</span>
                <HourSelect
                  value={g.earliestHour}
                  from={1}
                  to={23}
                  onChange={(h) => setGuard(gi, { earliestHour: h })}
                />
              </div>
              {fieldErrors[`morningGuards.${gi}.protectedDays`] && (
                <p className="mt-2 text-sm font-medium text-red-600">
                  {fieldErrors[`morningGuards.${gi}.protectedDays`]}
                </p>
              )}
            </div>
          ))}
          <AdminButton variant="secondary" onClick={addGuard}>
            + Add guard
          </AdminButton>
        </div>
      </SettingsWithPreview>

      <SettingsFooter form={form} />

      <SettingsHistory
        key={form.savedAt ?? 0}
        group="availability"
        defaults={defaults}
        onRestore={(v: AvailabilitySettings) => setDraft(v)}
      />
    </SettingsTabBody>
  );
}
