"use client";
// src/features/admin/components/settings/PricingPreview.tsx
// Live worked example for the pricing tab: the draft policy, rounding, surcharges and GST
// as plain-English lines.

import { Card } from "@/features/admin/components/ui/Card";
import { ADMIN_EYEBROW_CLS } from "@/features/admin/components/ui/field-classes";
import { hourLabel } from "@/features/booking/lib/booking";
import { formatMoneyCompact } from "@/features/business/lib/business-format";
import type { PricingSettings } from "@/shared/lib/settings/types";
import type React from "react";

interface Props {
  config: PricingSettings;
}

/**
 * Live pricing preview (worked example from the draft values).
 * @param props - Component props.
 * @param props.config - The draft pricing settings.
 * @returns Preview element.
 */
export function PricingPreview({ config }: Props): React.ReactElement {
  const { cancellation: c, reschedule: r } = config;
  const lines: string[] = [];

  // In person and remote are priced separately, so show both.
  lines.push(
    c.travelChargeHours > 0
      ? `In person: free more than ${c.freeNoticeHours}h out. Inside that, a ${formatMoneyCompact(c.callOutFee)} fee. Within ${c.travelChargeHours}h, or a no-show, a ${formatMoneyCompact(c.fullCallOutFee)} late-cancellation fee plus round-trip travel.`
      : `In person: free more than ${c.freeNoticeHours}h out. Inside that, a ${formatMoneyCompact(c.callOutFee)} fee.`,
  );
  lines.push(
    `Remote: free more than ${c.remoteFreeNoticeHours}h out. Inside that, or a no-show, a ${formatMoneyCompact(c.remoteFee)} fee - no travel.`,
  );

  lines.push(
    config.minBillableMins > 0
      ? `Work is billed in ${config.billingIncrementMins}-min steps, with a ${config.minBillableMins} min minimum per job.`
      : `Work is billed in ${config.billingIncrementMins}-min steps, no minimum.`,
  );
  lines.push(
    `A quick one-off job bills ${config.shortTaskMins} min, so it can't take an even share of a long visit.`,
  );

  if (config.publicHolidayPerHour > 0) {
    lines.push(
      `Public-holiday, Christmas Eve and New Year's Eve labour costs ${formatMoneyCompact(config.publicHolidayPerHour)}/hr more on every rate; a public holiday on a weekend carries it on the weekday it's observed.`,
    );
  }
  if (config.weekendPerHour > 0) {
    const afterHours =
      config.afterHoursFromHour === null
        ? "after-hours work when you tick it on a weekday"
        : `a weekday job starting from ${hourLabel(config.afterHoursFromHour)}, or one you tick`;
    lines.push(
      `Weekend labour costs ${formatMoneyCompact(config.weekendPerHour)}/hr more on every rate (Christmas Eve and New Year's Eve take the holiday one instead), and so does ${afterHours}.`,
    );
  }
  if (config.minTravelCharge > 0) {
    lines.push(`Any travel bills at least ${formatMoneyCompact(config.minTravelCharge)}.`);
  }

  if (r.cutoffHours > 0 || r.maxReschedules !== null) {
    const parts: string[] = [];
    if (r.cutoffHours > 0)
      parts.push(`no rescheduling within ${r.cutoffHours}h of the appointment`);
    if (r.maxReschedules !== null)
      parts.push(`up to ${r.maxReschedules} reschedule(s) per booking`);
    lines.push(`Rescheduling: ${parts.join(", ")}.`);
  }

  lines.push(
    config.gstRegistered
      ? "GST registered - invoices show a GST breakdown."
      : "Not GST registered - invoices show no GST.",
  );

  return (
    <Card className="mt-6 bg-admin-bg">
      <h3 className={ADMIN_EYEBROW_CLS}>Live preview</h3>
      <ul className="mt-2 space-y-1 text-sm text-admin-text-secondary">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </Card>
  );
}
