"use client";
// src/features/admin/components/settings/SettingsView.tsx
// Tabbed shell for the admin settings panel: one tab per settings group, plus a Rates tab
// for the RateConfig rows, which live in their own collection.

import { SettingsSearch } from "@/features/admin/components/settings/SettingsSearch";
import {
  SettingsAllContext,
  type SettingsStore,
} from "@/features/admin/components/settings/useSettingsForm";
import { type AdminTab, AdminTabs } from "@/features/admin/components/ui/AdminTabs";
import { Card } from "@/features/admin/components/ui/Card";
import { ConfirmDialog } from "@/features/admin/components/ui/ConfirmDialog";
import type { RateConfig } from "@/features/business/types/business";
import { GROUP_META } from "@/shared/lib/settings/field-meta";
import type {
  AvailabilitySettings,
  CommsSettings,
  EstimatorSettings,
  IdentitySettings,
  PricingSettings,
  ReviewsSettings,
  SchedulingSettings,
  Settings,
  SettingsGroup,
  SocialSettings,
  TaxSettings,
} from "@/shared/lib/settings/types";
import dynamic from "next/dynamic";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

/**
 * Placeholder shown while a tab editor chunk loads.
 * @returns Loading placeholder element.
 */
function TabLoading(): React.ReactElement {
  return <p className="py-8 text-center text-sm text-admin-faint">Loading…</p>;
}

// Tab editors load on demand so only the active tab's chunk ships.
const AvailabilityTab = dynamic(
  () =>
    import("@/features/admin/components/settings/AvailabilityTab").then((m) => m.AvailabilityTab),
  { loading: TabLoading },
);
const CommsTab = dynamic(
  () => import("@/features/admin/components/settings/CommsTab").then((m) => m.CommsTab),
  { loading: TabLoading },
);
const EstimatorTab = dynamic(
  () => import("@/features/admin/components/settings/EstimatorTab").then((m) => m.EstimatorTab),
  { loading: TabLoading },
);
const IdentityTab = dynamic(
  () => import("@/features/admin/components/settings/IdentityTab").then((m) => m.IdentityTab),
  { loading: TabLoading },
);
const PricingTab = dynamic(
  () => import("@/features/admin/components/settings/PricingTab").then((m) => m.PricingTab),
  { loading: TabLoading },
);
const ReviewsTab = dynamic(
  () => import("@/features/admin/components/settings/ReviewsTab").then((m) => m.ReviewsTab),
  { loading: TabLoading },
);
const SchedulingTab = dynamic(
  () => import("@/features/admin/components/settings/SchedulingTab").then((m) => m.SchedulingTab),
  { loading: TabLoading },
);
const SocialTab = dynamic(
  () => import("@/features/admin/components/settings/SocialTab").then((m) => m.SocialTab),
  { loading: TabLoading },
);
const TaxTab = dynamic(
  () => import("@/features/admin/components/settings/TaxTab").then((m) => m.TaxTab),
  { loading: TabLoading },
);
const RatesTab = dynamic(
  () => import("@/features/admin/components/settings/RatesTab").then((m) => m.RatesTab),
  { loading: TabLoading },
);

/** A settings group, or the Rates tab. */
export type SettingsTabKey = SettingsGroup | "rates";

/** Title and blurb for the Rates tab, which has no entry in {@link GROUP_META}. */
const RATES_META = {
  title: "Rates",
  blurb: "Your hourly rate and the adjustments the calculator and pricing page use.",
};

/** Tab order shown in the settings bar. */
const TAB_ORDER: SettingsTabKey[] = [
  "availability",
  "pricing",
  "rates",
  "estimator",
  "identity",
  "tax",
  "comms",
  "scheduling",
  "reviews",
  "social",
];

/** Tab strip entries, labelled from {@link GROUP_META} and {@link RATES_META}. */
const TABS: AdminTab<SettingsTabKey>[] = TAB_ORDER.map((key) => ({
  key,
  label: key === "rates" ? RATES_META.title : GROUP_META[key].title,
}));

interface Props {
  /** Tab to open on, e.g. from the calculator's Manage rates link. */
  initialTab?: SettingsTabKey;
  rates: RateConfig[];
  availability: AvailabilitySettings;
  availabilityDefaults: AvailabilitySettings;
  pricing: PricingSettings;
  pricingDefaults: PricingSettings;
  estimator: EstimatorSettings;
  estimatorDefaults: EstimatorSettings;
  comms: CommsSettings;
  commsDefaults: CommsSettings;
  reviews: ReviewsSettings;
  reviewsDefaults: ReviewsSettings;
  identity: IdentitySettings;
  identityDefaults: IdentitySettings;
  tax: TaxSettings;
  taxDefaults: TaxSettings;
  scheduling: SchedulingSettings;
  schedulingDefaults: SchedulingSettings;
  social: SocialSettings;
  socialDefaults: SocialSettings;
}

/**
 * Settings tab bar + active editor.
 * @param props - Component props.
 * @param props.initialTab - Tab to open on; defaults to availability.
 * @param props.rates - Rate rows for the Rates tab.
 * @param props.availability - Resolved current availability settings.
 * @param props.availabilityDefaults - Code default availability settings.
 * @param props.pricing - Resolved current pricing settings.
 * @param props.pricingDefaults - Code default pricing settings.
 * @param props.estimator - Resolved current estimator settings.
 * @param props.estimatorDefaults - Code default estimator settings.
 * @param props.comms - Resolved current comms settings.
 * @param props.commsDefaults - Code default comms settings.
 * @param props.reviews - Resolved current reviews settings.
 * @param props.reviewsDefaults - Code default reviews settings.
 * @param props.identity - Resolved current identity settings.
 * @param props.identityDefaults - Code default identity settings.
 * @param props.tax - Resolved current tax settings.
 * @param props.taxDefaults - Code default tax settings.
 * @param props.scheduling - Resolved current scheduling settings.
 * @param props.schedulingDefaults - Code default scheduling settings.
 * @param props.social - Resolved current social settings.
 * @param props.socialDefaults - Code default social settings.
 * @returns Settings view element.
 */
export function SettingsView({
  initialTab,
  rates,
  availability,
  availabilityDefaults,
  pricing,
  pricingDefaults,
  estimator,
  estimatorDefaults,
  comms,
  commsDefaults,
  reviews,
  reviewsDefaults,
  identity,
  identityDefaults,
  tax,
  taxDefaults,
  scheduling,
  schedulingDefaults,
  social,
  socialDefaults,
}: Props): React.ReactElement {
  const [active, setActive] = useState<SettingsTabKey>(initialTab ?? "availability");
  // Saved values live here, not in the tabs: switching tabs unmounts the editor, and one
  // reopened from the page-load props would show (and re-save) values already changed.
  const [saved, setSaved] = useState<Settings>(() => ({
    availability,
    pricing,
    estimator,
    comms,
    reviews,
    identity,
    tax,
    scheduling,
    social,
  }));
  const [savedRates, setSavedRates] = useState<RateConfig[]>(rates);
  const [focusTarget, setFocusTarget] = useState<{ id: string; nonce: number } | null>(null);
  // The open tab's unsaved-edits flag, and a tab switch held until the operator confirms it.
  const dirtyRef = useRef(false);
  const [pending, setPending] = useState<{ tab: SettingsTabKey; focusId?: string } | null>(null);
  const meta = active === "rates" ? RATES_META : GROUP_META[active];

  /**
   * Opens a tab, focusing a field after it renders when one is given.
   * @param tab - Tab to open.
   * @param focusId - Field id to focus once the tab has rendered.
   */
  const go = (tab: SettingsTabKey, focusId?: string): void => {
    setActive(tab);
    if (focusId) setFocusTarget({ id: focusId, nonce: Date.now() });
  };

  /**
   * Opens a tab, first asking when leaving the open tab would drop unsaved edits.
   * @param tab - Tab to open.
   * @param focusId - Field id to focus once the tab has rendered.
   */
  const requestTab = (tab: SettingsTabKey, focusId?: string): void => {
    if (tab !== active && dirtyRef.current) setPending({ tab, focusId });
    else go(tab, focusId);
  };

  /**
   * Jumps to a field from search: switches to its tab and queues a focus.
   * @param group - Target settings group.
   * @param fieldKey - Field id to focus once the tab has rendered.
   */
  const handleJump = (group: SettingsGroup, fieldKey: string): void => {
    requestTab(group, fieldKey);
  };

  // After a search jump, scroll + focus the target once the tab has rendered. Nested
  // fields render under their last segment, so "cancellation.callOutFee" also tries "callOutFee".
  useEffect(() => {
    if (!focusTarget) return;
    const t = setTimeout(() => {
      const short = focusTarget.id.split(".").pop() ?? focusTarget.id;
      const el = document.getElementById(focusTarget.id) ?? document.getElementById(short) ?? null;
      if (el) {
        const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        el.scrollIntoView({ block: "center", behavior: prefersReduced ? "auto" : "smooth" });
        el.focus({ preventScroll: true });
      }
    }, 60);
    return () => clearTimeout(t);
  }, [focusTarget]);

  const markSaved = useCallback<SettingsStore["markSaved"]>((group, value) => {
    setSaved((prev) => ({ ...prev, [group]: value }));
  }, []);
  const setDirty = useCallback((dirty: boolean) => {
    dirtyRef.current = dirty;
  }, []);
  const store = useMemo<SettingsStore>(
    () => ({ all: saved, markSaved, setDirty }),
    [saved, markSaved, setDirty],
  );

  return (
    <SettingsAllContext.Provider value={store}>
      <div>
        <SettingsSearch onJump={handleJump} />

        {/* Button tabs: the tab is local state, opened from `?tab=` once on load. */}
        <AdminTabs
          aria-label="Settings sections"
          tabs={TABS}
          active={active}
          onSelect={(tab) => requestTab(tab)}
          className="mb-3"
        />

        {/* The md padding (16px, 20px from sm) is what the save bar's negative margins undo. */}
        <Card>
          <p className="text-sm text-admin-muted">{meta.blurb}</p>
          <div className="mt-1">
            {active === "rates" ? (
              <div className="mt-3">
                <RatesTab rates={savedRates} setRates={setSavedRates} />
              </div>
            ) : active === "availability" ? (
              <AvailabilityTab initial={saved.availability} defaults={availabilityDefaults} />
            ) : active === "pricing" ? (
              <PricingTab initial={saved.pricing} defaults={pricingDefaults} />
            ) : active === "estimator" ? (
              <EstimatorTab initial={saved.estimator} defaults={estimatorDefaults} />
            ) : active === "identity" ? (
              <IdentityTab
                initial={saved.identity}
                defaults={identityDefaults}
                bookableSchedule={saved.availability.schedule}
              />
            ) : active === "comms" ? (
              <CommsTab initial={saved.comms} defaults={commsDefaults} />
            ) : active === "reviews" ? (
              <ReviewsTab initial={saved.reviews} defaults={reviewsDefaults} />
            ) : active === "tax" ? (
              <TaxTab initial={saved.tax} defaults={taxDefaults} />
            ) : active === "scheduling" ? (
              <SchedulingTab initial={saved.scheduling} defaults={schedulingDefaults} />
            ) : active === "social" ? (
              <SocialTab initial={saved.social} defaults={socialDefaults} />
            ) : null}
          </div>
        </Card>
      </div>

      <ConfirmDialog
        open={pending !== null}
        title="Discard unsaved changes?"
        body="This tab has changes you haven't saved. Leaving it throws them away."
        confirmLabel="Discard changes"
        cancelLabel="Keep editing"
        tone="danger"
        onConfirm={() => {
          if (pending) go(pending.tab, pending.focusId);
          setPending(null);
        }}
        onCancel={() => setPending(null)}
      />
    </SettingsAllContext.Provider>
  );
}
