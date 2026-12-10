"use client";
// src/features/admin/components/settings/SettingsFields.tsx
// Settings inputs shared by every tab: title, description, unit, off-note and inline error
// from `field-meta`, around the admin kit's controls.

import { AdminButton } from "@/features/admin/components/ui/AdminButton";
import { AdminInput } from "@/features/admin/components/ui/AdminInput";
import { AdminSelect } from "@/features/admin/components/ui/AdminSelect";
import { AdminTextarea } from "@/features/admin/components/ui/AdminTextarea";
import { hourLabel } from "@/features/booking/lib/booking";
import { cn } from "@/shared/lib/cn";
import type { FieldMeta } from "@/shared/lib/settings/field-meta";
import type React from "react";
import { createContext, useContext, useState } from "react";

/**
 * Dotted paths edited since the last save, supplied by {@link SettingsTabBody}. Null
 * without a provider, so rows show no unsaved marker.
 */
const ChangedPathsContext = createContext<Set<string> | null>(null);

/**
 * Root element for a settings tab, publishing which fields are unsaved so each row can
 * mark itself by its field id.
 * @param props - Component props.
 * @param props.changed - Dotted paths edited since the last save.
 * @param props.children - Tab contents.
 * @returns The tab's root element.
 */
export function SettingsTabBody({
  changed,
  children,
}: {
  changed: Set<string>;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <ChangedPathsContext.Provider value={changed}>
      <div>{children}</div>
    </ChangedPathsContext.Provider>
  );
}

interface FieldShellProps {
  id: string;
  meta: FieldMeta;
  /** Inline validation error for this field, if any. */
  error?: string;
  /** True when the value differs from its default (shows a subtle marker). */
  customised?: boolean;
  children: React.ReactNode;
}

/**
 * Wraps a control with its label, description, off-note, and error message. From lg up
 * the label and notes sit in a left column beside the control.
 * @param props - Component props.
 * @param props.id - Input id the label points at.
 * @param props.meta - Field metadata (title/description/unit/off).
 * @param props.error - Inline validation error to show, if any.
 * @param props.customised - Whether the value differs from default.
 * @param props.children - The input control.
 * @returns Field row element.
 */
export function FieldShell({
  id,
  meta,
  error,
  customised,
  children,
}: FieldShellProps): React.ReactElement {
  const changed = useContext(ChangedPathsContext);
  // A map field (categoryBusinessUse) reports its edits as `<id>.<key>` paths.
  const unsaved =
    (changed?.has(id) ?? false) || [...(changed ?? [])].some((path) => path.startsWith(`${id}.`));
  return (
    <div className="py-3 lg:grid lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-x-6">
      <div>
        <label htmlFor={id} className="flex items-baseline justify-between gap-3">
          <span className="text-sm font-semibold text-russian-violet">
            {meta.title}
            {/* One slot: "unsaved" outranks "edited", so only the louder one shows. */}
            {unsaved ? (
              <span
                className="ml-2 align-middle text-sm font-normal text-amber-700"
                title="Changed since the last save"
              >
                unsaved
              </span>
            ) : (
              customised && (
                <span
                  className="ml-2 align-middle text-sm font-normal text-admin-faint"
                  title="Differs from the shipped default"
                >
                  edited
                </span>
              )
            )}
          </span>
        </label>
        <p className="mt-0.5 text-sm text-admin-muted">{meta.description}</p>
        {meta.off && <p className="mt-0.5 text-sm text-admin-faint italic">{meta.off}</p>}
      </div>
      <div className="mt-2 lg:mt-0">
        {children}
        {error && <p className="mt-1 text-sm font-medium text-coquelicot-500">{error}</p>}
      </div>
    </div>
  );
}

interface NumberFieldProps {
  id: string;
  meta: FieldMeta;
  value: number | null;
  onChange: (value: number | null) => void;
  /**
   * When true an empty input means `null` (disabled). Otherwise the box may sit empty while
   * typing and sends `null` on blur, so the caller's `v ?? fallback` applies.
   */
  nullable?: boolean;
  min?: number;
  max?: number;
  step?: number;
  error?: string;
  customised?: boolean;
  /** When the field is minutes, show a live "= 1h 30m" hint for values over an hour. */
  minutesHint?: boolean;
}

/**
 * Formats minutes as a friendly duration, e.g. 90 > "1h 30m", 120 > "2h".
 * @param mins - Whole minutes.
 * @returns Human-readable duration string.
 */
function formatMinutesHint(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

/**
 * Numeric settings input with unit suffix and blank-means-off handling.
 * @param props - Component props.
 * @param props.id - Input id.
 * @param props.meta - Field metadata.
 * @param props.value - Current numeric value (or null when disabled).
 * @param props.onChange - Called with the parsed value (or null when blank + nullable).
 * @param props.nullable - Whether blank means off (null) straight away, not only on blur.
 * @param props.min - Minimum accepted value.
 * @param props.max - Maximum accepted value.
 * @param props.step - Input step.
 * @param props.error - Inline validation error.
 * @param props.customised - Whether the value differs from default.
 * @param props.minutesHint - Whether to show a "= 1h 30m" hint for minute values over an hour.
 * @returns Number field element.
 */
export function NumberField({
  id,
  meta,
  value,
  onChange,
  nullable,
  min,
  max,
  step,
  error,
  customised,
  minutesHint,
}: NumberFieldProps): React.ReactElement {
  // Text being typed, so a cleared box stays empty (rather than jumping to 0) until blur.
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <FieldShell id={id} meta={meta} error={error} customised={customised}>
      <div className="flex items-center gap-2">
        <AdminInput
          id={id}
          type="number"
          inputMode="decimal"
          value={typed ?? value ?? ""}
          min={min}
          max={max}
          step={step ?? "any"}
          onChange={(e) => {
            const raw = e.target.value;
            setTyped(raw);
            if (raw === "") {
              if (nullable) onChange(null);
              return;
            }
            const n = Number(raw);
            if (Number.isFinite(n)) onChange(n);
          }}
          onBlur={() => {
            if (typed === "" && !nullable) onChange(null);
            setTyped(null);
          }}
          aria-invalid={error ? true : undefined}
          className={cn("w-32", error && "border-coquelicot-600 focus:border-coquelicot-600")}
        />
        {meta.unit && <span className="text-sm text-admin-muted">{meta.unit}</span>}
        {minutesHint && value != null && value >= 60 && (
          <span className="text-sm text-admin-faint">= {formatMinutesHint(value)}</span>
        )}
      </div>
    </FieldShell>
  );
}

interface TextFieldProps {
  id: string;
  meta: FieldMeta;
  value: string;
  onChange: (value: string) => void;
  /** Mask the value with a reveal toggle (bank account, GST number). */
  secret?: boolean;
  /** Render a multi-line textarea instead of a single-line input. */
  multiline?: boolean;
  /** HTML input type for single-line fields. */
  type?: "text" | "email" | "tel" | "url" | "date";
  placeholder?: string;
  error?: string;
  customised?: boolean;
}

/**
 * Text settings input, with masked-secret and multi-line variants.
 * @param props - Component props.
 * @param props.id - Input id.
 * @param props.meta - Field metadata.
 * @param props.value - Current text value.
 * @param props.onChange - Called with the new text.
 * @param props.secret - Whether to mask the value behind a reveal toggle.
 * @param props.multiline - Whether to render a textarea.
 * @param props.type - HTML input type for single-line fields.
 * @param props.placeholder - Input placeholder.
 * @param props.error - Inline validation error.
 * @param props.customised - Whether the value differs from default.
 * @returns Text field element.
 */
export function TextField({
  id,
  meta,
  value,
  onChange,
  secret,
  multiline,
  type,
  placeholder,
  error,
  customised,
}: TextFieldProps): React.ReactElement {
  const [revealed, setRevealed] = useState(false);
  const errorCls = error ? "border-coquelicot-600 focus:border-coquelicot-600" : undefined;
  return (
    <FieldShell id={id} meta={meta} error={error} customised={customised}>
      {multiline ? (
        <AdminTextarea
          id={id}
          value={value}
          rows={2}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={error ? true : undefined}
          className={errorCls}
        />
      ) : (
        <div className="flex items-center gap-2">
          <AdminInput
            id={id}
            type={secret && !revealed ? "password" : (type ?? "text")}
            value={value}
            placeholder={placeholder}
            onChange={(e) => onChange(e.target.value)}
            aria-invalid={error ? true : undefined}
            className={errorCls}
          />
          {secret && (
            <AdminButton
              variant="secondary"
              className="shrink-0"
              onClick={() => setRevealed((r) => !r)}
            >
              {revealed ? "Hide" : "Show"}
            </AdminButton>
          )}
        </div>
      )}
    </FieldShell>
  );
}

interface ToggleFieldProps {
  id: string;
  meta: FieldMeta;
  value: boolean;
  onChange: (value: boolean) => void;
  customised?: boolean;
}

/**
 * Boolean settings toggle rendered as a labelled switch.
 * @param props - Component props.
 * @param props.id - Input id.
 * @param props.meta - Field metadata.
 * @param props.value - Current on/off state.
 * @param props.onChange - Called with the new state.
 * @param props.customised - Whether the value differs from default.
 * @returns Toggle field element.
 */
export function ToggleField({
  id,
  meta,
  value,
  onChange,
  customised,
}: ToggleFieldProps): React.ReactElement {
  return (
    <FieldShell id={id} meta={meta} customised={customised}>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={value}
        onClick={() => onChange(!value)}
        className={cn(
          "relative inline-flex h-7 w-12 items-center rounded-full transition-colors after:absolute after:-inset-2 after:content-['']",
          value ? "bg-russian-violet" : "bg-admin-border-strong",
        )}
      >
        <span
          className={cn(
            "inline-block h-5 w-5 rounded-full bg-admin-surface shadow transition-[translate]",
            value ? "translate-x-6" : "translate-x-1",
          )}
        />
      </button>
      <span className="ml-3 align-middle text-sm text-admin-text-secondary">
        {value ? "On" : "Off"}
      </span>
    </FieldShell>
  );
}

/**
 * Labels an hour for a closing-time dropdown, where 24 means midnight.
 * @param h - Hour 1-24.
 * @returns Display label.
 */
export function closeLabel(h: number): string {
  return h === 24 ? "12am" : hourLabel(h);
}

/**
 * The `<option>` list shared by every hour dropdown, labelled "6pm" style.
 * @param props - Component props.
 * @param props.from - First hour offered.
 * @param props.to - Last hour offered (inclusive).
 * @param props.close - Whether to label 24 as midnight.
 * @returns The options fragment.
 */
function HourOptions({
  from,
  to,
  close,
}: {
  from: number;
  to: number;
  close?: boolean;
}): React.ReactElement {
  const opts: number[] = [];
  for (let h = from; h <= to; h++) opts.push(h);
  return (
    <>
      {opts.map((h) => (
        <option key={h} value={h}>
          {close ? closeLabel(h) : hourLabel(h)}
        </option>
      ))}
    </>
  );
}

/** Width for every time-of-day dropdown in settings, so they all match. */
export const TIME_SELECT_CLS = "w-auto px-2";

interface HourSelectProps {
  value: number;
  onChange: (h: number) => void;
  /** Inclusive hour range for the options. */
  from: number;
  to: number;
  /** Use the close-style label (24 = midnight). */
  close?: boolean;
  /** Input id, when a label points at the select. */
  id?: string;
  /** Accessible name, for selects rendered without an adjacent label. */
  ariaLabel?: string;
}

/**
 * Small inline hour dropdown, for times inside a sentence-style row (open/close/break, guards).
 * @param props - Component props.
 * @param props.value - Selected hour.
 * @param props.onChange - Called with the new hour.
 * @param props.from - First selectable hour.
 * @param props.to - Last selectable hour.
 * @param props.close - Whether to label 24 as midnight.
 * @param props.id - Input id for an external label.
 * @param props.ariaLabel - Accessible name for the select.
 * @returns Hour select element.
 */
export function HourSelect({
  value,
  onChange,
  from,
  to,
  close,
  id,
  ariaLabel,
}: HourSelectProps): React.ReactElement {
  return (
    <AdminSelect
      id={id}
      value={value}
      aria-label={ariaLabel}
      onChange={(e) => onChange(Number(e.target.value))}
      className={TIME_SELECT_CLS}
    >
      <HourOptions from={from} to={to} close={close} />
    </AdminSelect>
  );
}

interface HourFieldProps {
  id: string;
  meta: FieldMeta;
  value: number | null;
  onChange: (h: number | null) => void;
  /** Inclusive hour range for the options. */
  from: number;
  to: number;
  /** Use the close-style label (24 = midnight). */
  close?: boolean;
  /** Label for an extra "off" choice that maps to null; omit when an hour is required. */
  noneLabel?: string;
  error?: string;
  customised?: boolean;
}

/**
 * Hour-of-day settings row: the same dropdown as {@link HourSelect}, inside a labelled field.
 * @param props - Component props.
 * @param props.id - Input id.
 * @param props.meta - Field metadata.
 * @param props.value - Selected hour, or null for the "off" choice.
 * @param props.onChange - Called with the new hour, or null for the "off" choice.
 * @param props.from - First selectable hour.
 * @param props.to - Last selectable hour.
 * @param props.close - Whether to label 24 as midnight.
 * @param props.noneLabel - Label for the "off" choice, when the field allows one.
 * @param props.error - Inline validation error.
 * @param props.customised - Whether the value differs from default.
 * @returns Hour field element.
 */
export function HourField({
  id,
  meta,
  value,
  onChange,
  from,
  to,
  close,
  noneLabel,
  error,
  customised,
}: HourFieldProps): React.ReactElement {
  return (
    <FieldShell id={id} meta={meta} error={error} customised={customised}>
      <AdminSelect
        id={id}
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}
        aria-invalid={error ? true : undefined}
        className={cn(
          TIME_SELECT_CLS,
          error && "border-coquelicot-600 focus:border-coquelicot-600",
        )}
      >
        {noneLabel && <option value="">{noneLabel}</option>}
        <HourOptions from={from} to={to} close={close} />
      </AdminSelect>
    </FieldShell>
  );
}
