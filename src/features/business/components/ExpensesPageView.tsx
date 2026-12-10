"use client";
// src/features/business/components/ExpensesPageView.tsx
// Pairs ExpensesView with SubscriptionsView. A migrate bumps the subscriptions' `reloadKey` and
// a recorded payment bumps the expenses', so each change shows in the other list at once.

import { ExpensesView } from "@/features/business/components/ExpensesView";
import { SubscriptionsView } from "@/features/business/components/SubscriptionsView";
import type { FiledYearRef } from "@/features/business/lib/tax/snapshot";
import type { GstStatus } from "@/features/business/lib/tax/types";
import type React from "react";
import { useState } from "react";

/** Props for {@link ExpensesPageView}. */
interface ExpensesPageViewProps {
  /** GST registration from the pricing settings, for the expenses ledger. */
  gst: GstStatus;
  /** Expenses costing more than this (on the GST basis) offer "Turn into an asset"; settings.tax.lowValueThreshold. */
  assetThreshold: number;
  /** Ids of expenses already linked to an asset. */
  linkedExpenseIds: readonly string[];
  /** Filed years the expense form and delete confirm warn about. */
  filedYears: readonly FiledYearRef[];
}

/**
 * Expenses + subscriptions with migrate-triggered reload wiring.
 * @param props - Component props.
 * @param props.gst - GST registration status for the expenses ledger and subscription defaults.
 * @param props.assetThreshold - Cost (on the GST basis) above which an expense offers "Turn into an asset".
 * @param props.linkedExpenseIds - Expenses already linked to an asset.
 * @param props.filedYears - Filed years the expense form and delete confirm warn about.
 * @returns The wrapper element.
 */
export function ExpensesPageView({
  gst,
  assetThreshold,
  linkedExpenseIds,
  filedYears,
}: ExpensesPageViewProps): React.ReactElement {
  const [subsReloadKey, setSubsReloadKey] = useState(0);
  const [expensesReloadKey, setExpensesReloadKey] = useState(0);
  return (
    <>
      <ExpensesView
        reloadKey={expensesReloadKey}
        onMigrated={() => setSubsReloadKey((k) => k + 1)}
        gst={gst}
        assetThreshold={assetThreshold}
        linkedExpenseIds={linkedExpenseIds}
        filedYears={filedYears}
      />
      <div className="mt-6">
        <SubscriptionsView
          reloadKey={subsReloadKey}
          gst={gst}
          onRecorded={() => setExpensesReloadKey((k) => k + 1)}
        />
      </div>
    </>
  );
}
