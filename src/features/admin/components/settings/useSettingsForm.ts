"use client";
// src/features/admin/components/settings/useSettingsForm.ts
// Shared client state for one settings tab: draft, dirty state, and saves to
// `/api/admin/settings/[group]` (400 field errors, 409 warnings, 422 blocks).

import { useUnsavedChangesWarning } from "@/features/admin/hooks/use-unsaved-changes-warning";
import type { ProfileSyncResult } from "@/features/social/lib/google-profile";
import type { Settings, SettingsGroup } from "@/shared/lib/settings/types";
import { checkGuardrails, type FieldError } from "@/shared/lib/settings/validate";
import type React from "react";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

/** SettingsView's saved settings, shared with every tab. */
export interface SettingsStore {
  /** Every group as last saved, for the live cross-setting guardrails. */
  all: Settings;
  /**
   * Records a successful save, so a tab reopened later starts from it rather than the
   * page-load value (whose stale fields a second save would write back).
   */
  markSaved: <G extends SettingsGroup>(group: G, value: Settings[G]) => void;
  /** Reports whether the open tab has unsaved edits, so a tab switch can ask first. */
  setDirty: (dirty: boolean) => void;
}

/** The settings store from SettingsView. Null without a provider: no live banner, no sharing. */
export const SettingsAllContext = createContext<SettingsStore | null>(null);

/**
 * Collects the dotted paths at which two settings values differ. Recurses only into plain
 * objects, so a changed array reads as one changed field.
 * @param next - The draft value.
 * @param prev - The value to compare against.
 * @param prefix - Path accumulated so far (empty at the root).
 * @returns Dotted paths that differ.
 */
function diffPaths(next: unknown, prev: unknown, prefix = ""): string[] {
  if (Object.is(next, prev)) return [];
  const walkable =
    !!next &&
    !!prev &&
    typeof next === "object" &&
    typeof prev === "object" &&
    !Array.isArray(next) &&
    !Array.isArray(prev);
  if (!walkable) return prefix ? [prefix] : [];

  const a = next as Record<string, unknown>;
  const b = prev as Record<string, unknown>;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((key) =>
    diffPaths(a[key], b[key], prefix ? `${prefix}.${key}` : key),
  );
}

export interface SettingsFormApi<G extends SettingsGroup> {
  draft: Settings[G];
  setDraft: React.Dispatch<React.SetStateAction<Settings[G]>>;
  /** Last-saved value (advances on each successful save). The revert target. */
  baseline: Settings[G];
  dirty: boolean;
  /** Dotted paths edited since the last save, keyed to match field ids. */
  changedPaths: Set<string>;
  saving: boolean;
  /** Field path > message for inline errors. */
  fieldErrors: Record<string, string>;
  /** Guardrail BLOCK messages (save refused). */
  blocks: string[];
  /** Guardrail WARN messages (save needs confirming). */
  warns: string[];
  /** Epoch ms of the last successful save, or null. */
  savedAt: number | null;
  /** What the last save did to the Google Business Profile; null for groups it doesn't read. */
  google: ProfileSyncResult | null;
  /** Saves the draft. Pass true to confirm past WARN-level guardrails. */
  save: (confirmWarnings?: boolean) => Promise<boolean>;
  /** Resets the draft (or, in sparse mode, the shown fields) to the defaults. Does not save. */
  resetToDefault: () => void;
}

/**
 * Manages draft + save lifecycle for one settings group.
 * @param group - Which settings group this tab edits.
 * @param initial - The server-resolved current value for the group.
 * @param defaults - The code default for the group (used by resetToDefault).
 * @param options - Save behaviour.
 * @param options.sparse - The top-level fields a page shows when it edits only part of a group
 * (Travel alerts edits a few comms fields). Saves write only those that changed, laid over the
 * group as saved now, and resetToDefault resets only those, so neither touches hidden fields.
 * @returns Form state + actions for the tab.
 */
export function useSettingsForm<G extends SettingsGroup>(
  group: G,
  initial: Settings[G],
  defaults: Settings[G],
  { sparse }: { sparse?: readonly (keyof Settings[G] & string)[] } = {},
): SettingsFormApi<G> {
  const [draft, setDraft] = useState<Settings[G]>(initial);
  // Dirty baseline: advances to the saved draft after each save so the bar clears.
  const [baseline, setBaseline] = useState<Settings[G]>(initial);
  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [serverBlocks, setServerBlocks] = useState<string[]>([]);
  const [serverWarns, setServerWarns] = useState<string[]>([]);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [google, setGoogle] = useState<ProfileSyncResult | null>(null);

  // Live cross-setting guardrails: the save route's own check, run as the operator types.
  const store = useContext(SettingsAllContext);
  const all = store?.all ?? null;
  const live = useMemo(() => {
    if (!all) return { blocks: [] as string[], warns: [] as string[] };
    const proposed = { ...all, [group]: draft };
    const issues = checkGuardrails(proposed);
    return {
      blocks: issues.filter((i) => i.level === "block").map((i) => i.message),
      warns: issues.filter((i) => i.level === "warn").map((i) => i.message),
    };
  }, [all, group, draft]);

  // Merge live findings with anything the server returned (deduped).
  const blocks = useMemo(
    () => [...new Set([...live.blocks, ...serverBlocks])],
    [live.blocks, serverBlocks],
  );
  const warns = useMemo(
    () => [...new Set([...live.warns, ...serverWarns])],
    [live.warns, serverWarns],
  );

  const dirty = JSON.stringify(draft) !== JSON.stringify(baseline);

  // Dotted paths edited since the last save, keyed like field ids. Arrays report as one
  // path (`morningGuards`), matching the single anchor composite editors render.
  const changedPaths = useMemo(() => new Set(diffPaths(draft, baseline)), [draft, baseline]);

  // Warn before a full-page unload with unsaved edits. In-app tab switches unmount the
  // draft, so SettingsView asks first using the flag reported here.
  useUnsavedChangesWarning(dirty);
  const setStoreDirty = store?.setDirty;
  useEffect(() => {
    setStoreDirty?.(dirty);
    return () => setStoreDirty?.(false);
  }, [setStoreDirty, dirty]);

  const save = useCallback(
    async (confirmWarnings = false): Promise<boolean> => {
      setSaving(true);
      setFieldErrors({});
      setServerBlocks([]);
      setGoogle(null);
      if (!confirmWarnings) setServerWarns([]);
      try {
        let value = draft;
        if (sparse) {
          const latest = await fetch(`/api/admin/settings/${group}`, {
            credentials: "same-origin",
          });
          const data = (await latest.json().catch(() => ({}))) as { value?: Settings[G] };
          if (!latest.ok || !data.value) {
            setServerBlocks(["Couldn't read the saved settings - please try again."]);
            return false;
          }
          // Top-level fields only: each one this page edits is saved whole.
          const changed = Object.fromEntries(
            Object.entries(draft).filter(
              ([k, v]) =>
                (sparse as readonly string[]).includes(k) &&
                JSON.stringify(v) !==
                  JSON.stringify((baseline as unknown as Record<string, unknown>)[k]),
            ),
          );
          value = { ...data.value, ...changed };
        }
        const res = await fetch(`/api/admin/settings/${group}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ value, confirmWarnings }),
        });
        if (res.ok) {
          const saved = (await res.json().catch(() => ({}))) as {
            google?: ProfileSyncResult | null;
          };
          setGoogle(saved.google ?? null);
          setSavedAt(Date.now());
          setServerWarns([]);
          if (value !== draft) setDraft(value);
          setBaseline(value);
          store?.markSaved(group, value);
          return true;
        }
        const data = (await res.json().catch(() => ({}))) as {
          fieldErrors?: FieldError[];
          blocks?: string[];
          warns?: string[];
          error?: string;
        };
        if (res.status === 400 && data.fieldErrors) {
          const map: Record<string, string> = {};
          for (const fe of data.fieldErrors) map[fe.field] = fe.message;
          setFieldErrors(map);
        } else if (res.status === 422) {
          setServerBlocks(data.blocks ?? [data.error ?? "Save blocked."]);
        } else if (res.status === 409) {
          setServerWarns(data.warns ?? []);
        } else {
          setServerBlocks([data.error ?? "Save failed."]);
        }
        return false;
      } catch {
        setServerBlocks(["Network error - please try again."]);
        return false;
      } finally {
        setSaving(false);
      }
    },
    [group, draft, baseline, sparse, store],
  );

  const resetToDefault = useCallback(() => {
    if (!sparse) {
      setDraft(defaults);
      return;
    }
    setDraft((prev) => {
      const next = { ...prev };
      for (const key of sparse) next[key] = defaults[key];
      return next;
    });
  }, [defaults, sparse]);

  return {
    draft,
    setDraft,
    baseline,
    dirty,
    changedPaths,
    saving,
    fieldErrors,
    blocks,
    warns,
    savedAt,
    google,
    save,
    resetToDefault,
  };
}
