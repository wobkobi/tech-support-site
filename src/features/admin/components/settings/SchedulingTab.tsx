"use client";
// src/features/admin/components/settings/SchedulingTab.tsx
// Editor for the advanced scheduling group: the calendar travel engine's travel-block
// heuristics. Marked advanced - the defaults rarely need changing.

import {
  HourField,
  NumberField,
  SettingsTabBody,
} from "@/features/admin/components/settings/SettingsFields";
import { SettingsFooter } from "@/features/admin/components/settings/SettingsFooter";
import { SettingsHistory } from "@/features/admin/components/settings/SettingsHistory";
import { useSettingsForm } from "@/features/admin/components/settings/useSettingsForm";
import { SCHEDULING_FIELD_META } from "@/shared/lib/settings/field-meta";
import type { SchedulingSettings } from "@/shared/lib/settings/types";
import type React from "react";

interface Props {
  initial: SchedulingSettings;
  defaults: SchedulingSettings;
}

/**
 * Advanced scheduling settings tab.
 * @param props - Component props.
 * @param props.initial - Server-resolved current scheduling settings.
 * @param props.defaults - Code default scheduling settings.
 * @returns Scheduling tab element.
 */
export function SchedulingTab({ initial, defaults }: Props): React.ReactElement {
  const form = useSettingsForm("scheduling", initial, defaults);
  const { draft, setDraft, fieldErrors } = form;
  const m = SCHEDULING_FIELD_META;

  /**
   * Merges a scheduling patch into the draft.
   * @param patch - Partial scheduling fields.
   * @returns void
   */
  const set = (patch: Partial<SchedulingSettings>): void => setDraft((p) => ({ ...p, ...patch }));

  return (
    <SettingsTabBody changed={form.changedPaths}>
      <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3">
        <p className="text-sm text-amber-800">
          Advanced. These tune the calendar travel-block engine and the schedule's suggested times.
          The defaults work well - only change them if you know you need to, and use &quot;Reset to
          defaults&quot; if unsure.
        </p>
      </div>
      <div className="divide-y divide-admin-border">
        <NumberField
          id="travelRoundBufferMin"
          meta={m.travelRoundBufferMin}
          value={draft.travelRoundBufferMin}
          min={0}
          error={fieldErrors.travelRoundBufferMin}
          customised={draft.travelRoundBufferMin !== defaults.travelRoundBufferMin}
          onChange={(v) => set({ travelRoundBufferMin: v ?? 0 })}
        />
        <NumberField
          id="minHomeDwellMin"
          meta={m.minHomeDwellMin}
          value={draft.minHomeDwellMin}
          min={0}
          minutesHint
          error={fieldErrors.minHomeDwellMin}
          customised={draft.minHomeDwellMin !== defaults.minHomeDwellMin}
          onChange={(v) => set({ minHomeDwellMin: v ?? 0 })}
        />
        <NumberField
          id="travelBackDepartureBufferMin"
          meta={m.travelBackDepartureBufferMin}
          value={draft.travelBackDepartureBufferMin}
          min={0}
          error={fieldErrors.travelBackDepartureBufferMin}
          customised={draft.travelBackDepartureBufferMin !== defaults.travelBackDepartureBufferMin}
          onChange={(v) => set({ travelBackDepartureBufferMin: v ?? 0 })}
        />
        <NumberField
          id="smartOriginLookaheadHours"
          meta={m.smartOriginLookaheadHours}
          value={draft.smartOriginLookaheadHours}
          min={0}
          max={24}
          error={fieldErrors.smartOriginLookaheadHours}
          customised={draft.smartOriginLookaheadHours !== defaults.smartOriginLookaheadHours}
          onChange={(v) => set({ smartOriginLookaheadHours: v ?? 0 })}
        />
        <HourField
          id="travelQuoteHour"
          meta={m.travelQuoteHour}
          value={draft.travelQuoteHour}
          from={0}
          to={23}
          error={fieldErrors.travelQuoteHour}
          customised={draft.travelQuoteHour !== defaults.travelQuoteHour}
          onChange={(h) => set({ travelQuoteHour: h ?? defaults.travelQuoteHour })}
        />
        <HourField
          id="suggestEndHour"
          meta={m.suggestEndHour}
          value={draft.suggestEndHour}
          from={1}
          to={24}
          close
          error={fieldErrors.suggestEndHour}
          customised={draft.suggestEndHour !== defaults.suggestEndHour}
          onChange={(h) => set({ suggestEndHour: h ?? defaults.suggestEndHour })}
        />
        <HourField
          id="suggestWeekendEndHour"
          meta={m.suggestWeekendEndHour}
          value={draft.suggestWeekendEndHour}
          from={1}
          to={24}
          close
          error={fieldErrors.suggestWeekendEndHour}
          customised={draft.suggestWeekendEndHour !== defaults.suggestWeekendEndHour}
          onChange={(h) => set({ suggestWeekendEndHour: h ?? defaults.suggestWeekendEndHour })}
        />
        <NumberField
          id="pastEditLockHours"
          meta={m.pastEditLockHours}
          value={draft.pastEditLockHours}
          min={0}
          max={720}
          error={fieldErrors.pastEditLockHours}
          customised={draft.pastEditLockHours !== defaults.pastEditLockHours}
          onChange={(v) => set({ pastEditLockHours: v ?? 0 })}
        />
      </div>

      <SettingsFooter form={form} />

      <SettingsHistory
        key={form.savedAt ?? 0}
        group="scheduling"
        defaults={defaults}
        onRestore={(v: SchedulingSettings) => setDraft(v)}
      />
    </SettingsTabBody>
  );
}
