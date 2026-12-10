"use client";
// src/features/admin/components/settings/EstimatorTab.tsx
// Editor for the price-estimator group: task-duration benchmarks, range widths, limits and
// stacking factors the public estimator uses.

import { BenchmarkListField } from "@/features/admin/components/settings/BenchmarkListField";
import { EstimatorPreview } from "@/features/admin/components/settings/EstimatorPreview";
import { NumberField, SettingsTabBody } from "@/features/admin/components/settings/SettingsFields";
import { SettingsFooter } from "@/features/admin/components/settings/SettingsFooter";
import { SettingsHistory } from "@/features/admin/components/settings/SettingsHistory";
import { SettingsWithPreview } from "@/features/admin/components/settings/SettingsWithPreview";
import { useSettingsForm } from "@/features/admin/components/settings/useSettingsForm";
import { ADMIN_EYEBROW_CLS } from "@/features/admin/components/ui/field-classes";
import { ESTIMATOR_FIELD_META } from "@/shared/lib/settings/field-meta";
import type { EstimatorSettings } from "@/shared/lib/settings/types";
import type React from "react";

interface Props {
  initial: EstimatorSettings;
  defaults: EstimatorSettings;
}

/**
 * Price-estimator settings tab.
 * @param props - Component props.
 * @param props.initial - Server-resolved current estimator settings.
 * @param props.defaults - Code default estimator settings (for reset).
 * @returns Estimator tab element.
 */
export function EstimatorTab({ initial, defaults }: Props): React.ReactElement {
  const form = useSettingsForm("estimator", initial, defaults);
  const { draft, setDraft, fieldErrors } = form;
  const m = ESTIMATOR_FIELD_META;

  /**
   * Updates one confidence band's low/high multiplier (stored as a fraction).
   * @param level - Confidence level being edited.
   * @param key - Which end of the band to set.
   * @param value - New multiplier as a fraction (e.g. 0.85).
   * @returns void
   */
  const setBand = (
    level: "high" | "medium" | "low",
    key: "lowFactor" | "highFactor",
    value: number,
  ): void =>
    setDraft((p) => ({
      ...p,
      range: { ...p.range, [level]: { ...p.range[level], [key]: value } },
    }));

  return (
    <SettingsTabBody changed={form.changedPaths}>
      <SettingsWithPreview preview={<EstimatorPreview estimator={draft} />}>
        {/* id matches the `benchmarks` field-meta key so search can scroll here;
          the list has no single input to carry it. */}
        <div id="benchmarks" tabIndex={-1}>
          <BenchmarkListField
            benchmarks={draft.benchmarks}
            fieldErrors={fieldErrors}
            onChange={(benchmarks) => setDraft((p) => ({ ...p, benchmarks }))}
          />
        </div>

        {/* Price range width - the confidence-scaled band the public estimator shows. */}
        <div className="mt-8">
          <h3 className={ADMIN_EYEBROW_CLS}>Estimate range width</h3>
          <p className="mt-1 text-sm text-admin-muted">
            How wide the customer-facing price range is, set by how clearly the job was described.
            Percentages are of the estimate; vaguer jobs get a wider, lower range so they read
            &ldquo;from $X&rdquo; without a scary top number.
          </p>
          <div className="divide-y divide-admin-border">
            <NumberField
              id="range.high.lowFactor"
              meta={m["range.high.lowFactor"]}
              value={Math.round(draft.range.high.lowFactor * 100)}
              min={0}
              step={1}
              customised={draft.range.high.lowFactor !== defaults.range.high.lowFactor}
              onChange={(v) => setBand("high", "lowFactor", (v ?? 0) / 100)}
            />
            <NumberField
              id="range.high.highFactor"
              meta={m["range.high.highFactor"]}
              value={Math.round(draft.range.high.highFactor * 100)}
              min={0}
              step={1}
              error={fieldErrors["range.high"]}
              customised={draft.range.high.highFactor !== defaults.range.high.highFactor}
              onChange={(v) => setBand("high", "highFactor", (v ?? 0) / 100)}
            />
            <NumberField
              id="range.medium.lowFactor"
              meta={m["range.medium.lowFactor"]}
              value={Math.round(draft.range.medium.lowFactor * 100)}
              min={0}
              step={1}
              customised={draft.range.medium.lowFactor !== defaults.range.medium.lowFactor}
              onChange={(v) => setBand("medium", "lowFactor", (v ?? 0) / 100)}
            />
            <NumberField
              id="range.medium.highFactor"
              meta={m["range.medium.highFactor"]}
              value={Math.round(draft.range.medium.highFactor * 100)}
              min={0}
              step={1}
              error={fieldErrors["range.medium"]}
              customised={draft.range.medium.highFactor !== defaults.range.medium.highFactor}
              onChange={(v) => setBand("medium", "highFactor", (v ?? 0) / 100)}
            />
            <NumberField
              id="range.low.lowFactor"
              meta={m["range.low.lowFactor"]}
              value={Math.round(draft.range.low.lowFactor * 100)}
              min={0}
              step={1}
              customised={draft.range.low.lowFactor !== defaults.range.low.lowFactor}
              onChange={(v) => setBand("low", "lowFactor", (v ?? 0) / 100)}
            />
            <NumberField
              id="range.low.highFactor"
              meta={m["range.low.highFactor"]}
              value={Math.round(draft.range.low.highFactor * 100)}
              min={0}
              step={1}
              error={fieldErrors["range.low"]}
              customised={draft.range.low.highFactor !== defaults.range.low.highFactor}
              onChange={(v) => setBand("low", "highFactor", (v ?? 0) / 100)}
            />
            <NumberField
              id="range.minSpread"
              meta={m["range.minSpread"]}
              value={draft.range.minSpread}
              min={0}
              error={fieldErrors["range.minSpread"]}
              customised={draft.range.minSpread !== defaults.range.minSpread}
              onChange={(v) =>
                setDraft((p) => ({ ...p, range: { ...p.range, minSpread: v ?? 0 } }))
              }
            />
          </div>
        </div>

        {/* Estimate limits + multi-task stacking + the advertised low-end floor. */}
        <div className="mt-8">
          <h3 className={ADMIN_EYEBROW_CLS}>Limits &amp; stacking</h3>
          <p className="mt-1 text-sm text-admin-muted">
            The ceiling on any single estimate, how much extra tasks add to a multi-task visit, and
            the floor under the advertised low price.
          </p>
          <div className="divide-y divide-admin-border">
            <NumberField
              id="maxJobHours"
              meta={m.maxJobHours}
              value={draft.maxJobHours}
              min={1}
              max={24}
              error={fieldErrors.maxJobHours}
              customised={draft.maxJobHours !== defaults.maxJobHours}
              onChange={(v) => setDraft((p) => ({ ...p, maxJobHours: v ?? 1 }))}
            />
            <NumberField
              id="stackHandsOnFactor"
              meta={m.stackHandsOnFactor}
              value={Math.round(draft.stackHandsOnFactor * 100)}
              min={0}
              max={100}
              step={1}
              error={fieldErrors.stackHandsOnFactor}
              customised={draft.stackHandsOnFactor !== defaults.stackHandsOnFactor}
              onChange={(v) => setDraft((p) => ({ ...p, stackHandsOnFactor: (v ?? 0) / 100 }))}
            />
            <NumberField
              id="stackBackgroundFactor"
              meta={m.stackBackgroundFactor}
              value={Math.round(draft.stackBackgroundFactor * 100)}
              min={0}
              max={100}
              step={1}
              error={fieldErrors.stackBackgroundFactor}
              customised={draft.stackBackgroundFactor !== defaults.stackBackgroundFactor}
              onChange={(v) => setDraft((p) => ({ ...p, stackBackgroundFactor: (v ?? 0) / 100 }))}
            />
            <NumberField
              id="lowEndFloorFactor"
              meta={m.lowEndFloorFactor}
              value={Math.round(draft.lowEndFloorFactor * 100)}
              min={0}
              max={100}
              step={1}
              error={fieldErrors.lowEndFloorFactor}
              customised={draft.lowEndFloorFactor !== defaults.lowEndFloorFactor}
              onChange={(v) => setDraft((p) => ({ ...p, lowEndFloorFactor: (v ?? 0) / 100 }))}
            />
          </div>
        </div>
      </SettingsWithPreview>

      <SettingsFooter form={form} />

      <SettingsHistory
        key={form.savedAt ?? 0}
        group="estimator"
        defaults={defaults}
        onRestore={(v: EstimatorSettings) => setDraft(v)}
      />
    </SettingsTabBody>
  );
}
