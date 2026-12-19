// src/features/business/components/invoice/InvoiceTimeline.tsx
// Invoice timeline: lifecycle milestones plus every recorded change. Server component.

import { TimelineList } from "@/features/admin/components/ui/TimelineList";
import {
  invoiceTimelineSteps,
  type InvoiceTimelineSource,
} from "@/features/business/lib/invoice-timeline-steps";
import { formatDateShort } from "@/shared/lib/date-format";
import type React from "react";

/**
 * Renders the invoice timeline.
 * @param props - Component props.
 * @param props.invoice - The invoice.
 * @param props.reviewAskDueAt - Due date of an undecided review ask; null when none is coming.
 * @returns The timeline element.
 */
export function InvoiceTimeline({
  invoice,
  reviewAskDueAt,
}: {
  invoice: InvoiceTimelineSource;
  reviewAskDueAt: Date | null;
}): React.ReactElement {
  return (
    <TimelineList
      steps={invoiceTimelineSteps(invoice, reviewAskDueAt)}
      formatDate={formatDateShort}
    />
  );
}
