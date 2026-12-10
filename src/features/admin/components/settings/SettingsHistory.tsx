"use client";
// src/features/admin/components/settings/SettingsHistory.tsx
// Collapsible per-group change-history panel. Lazily fetches SettingAudit rows and loads a
// prior version into the draft; re-saving it records its own audit row. Tabs key it on their
// last save, since a save adds a row and moves "current": the remount drops the stale list.

import { AdminButton } from "@/features/admin/components/ui/AdminButton";
import { TEXT_ACTION_CLS } from "@/features/business/components/calculator/calculator-classes";
import { formatDateTimeLong } from "@/shared/lib/date-format";
import type { SettingsGroup } from "@/shared/lib/settings/types";
import { deepMerge } from "@/shared/lib/settings/validate";
import type React from "react";
import { useState } from "react";

/** One history row as returned by the history route. */
interface HistoryEntry {
  id: string;
  changedAt: string;
  isInitial: boolean;
  changedKeys: string[];
  /** Raw JSON of the group value after this change (for restore). */
  value: string;
}

interface Props<T> {
  /** Which settings group's history to show. */
  group: SettingsGroup;
  /** The group's defaults, filling fields an older version was saved without. */
  defaults: T;
  /** Loads a restored value into the tab's editor draft. */
  onRestore: (value: T) => void;
}

/**
 * Per-group change-history + restore panel.
 * @param props - Component props.
 * @param props.group - Settings group whose history to load.
 * @param props.defaults - The group's defaults, merged under a restored version.
 * @param props.onRestore - Called with a prior value to load into the draft.
 * @returns History panel element.
 */
export function SettingsHistory<T>({ group, defaults, onRestore }: Props<T>): React.ReactElement {
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [restoredId, setRestoredId] = useState<string | null>(null);

  /**
   * Fetches the group's history rows from the API.
   * @returns Resolves once the rows are loaded (or an error is set).
   */
  const load = async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/settings/${group}/history`);
      const data = (await res.json()) as { ok?: boolean; error?: string; entries?: HistoryEntry[] };
      if (!res.ok || !data.ok || !data.entries) throw new Error(data.error ?? "Failed to load");
      setEntries(data.entries);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load history");
    } finally {
      setLoading(false);
    }
  };

  /**
   * Toggles the panel, lazily loading rows the first time it opens.
   */
  const toggle = (): void => {
    const next = !open;
    setOpen(next);
    if (next && entries === null) void load();
  };

  /**
   * Loads a history row's value into the editor draft for review.
   * @param entry - The history row to restore.
   */
  const restore = (entry: HistoryEntry): void => {
    try {
      // Merge like the server read does, so a version saved before a field existed still
      // gives every input a value.
      onRestore(deepMerge(structuredClone(defaults), JSON.parse(entry.value)));
      setRestoredId(entry.id);
    } catch {
      setError("Couldn't read that version.");
    }
  };

  return (
    <div className="mt-6 border-t border-admin-border pt-4">
      <button type="button" onClick={toggle} className={TEXT_ACTION_CLS}>
        {open ? "Hide change history" : "Change history"}
      </button>

      {open && (
        <div className="mt-3">
          {loading && <p className="text-sm text-admin-faint">Loading...</p>}
          {error && <p className="text-sm text-coquelicot-500">{error}</p>}
          {entries && entries.length === 0 && (
            <p className="text-sm text-admin-faint">No changes recorded yet.</p>
          )}
          {entries && entries.length > 0 && (
            <ul className="divide-y divide-admin-border">
              {entries.map((e, i) => (
                <li key={e.id} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <p className="text-sm text-admin-text">
                      {formatDateTimeLong(new Date(e.changedAt))}
                      {i === 0 && <span className="text-admin-faint"> - current</span>}
                    </p>
                    <p className="truncate text-sm text-admin-muted">
                      {e.isInitial
                        ? "First saved"
                        : e.changedKeys.length > 0
                          ? `Changed: ${e.changedKeys.join(", ")}`
                          : "No field changes"}
                    </p>
                  </div>
                  {i !== 0 && (
                    <AdminButton
                      variant="secondary"
                      size="xs"
                      className="shrink-0"
                      onClick={() => restore(e)}
                    >
                      {restoredId === e.id ? "Loaded" : "Restore"}
                    </AdminButton>
                  )}
                </li>
              ))}
            </ul>
          )}
          {restoredId && (
            <p className="mt-2 text-sm text-green-700">
              Loaded into the form above - review the values and Save to apply.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
