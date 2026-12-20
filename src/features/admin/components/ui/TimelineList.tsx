// src/features/admin/components/ui/TimelineList.tsx
// Vertical dot-and-line list behind the booking and invoice timelines. Server component.

import type { TimelineStep } from "@/features/admin/components/ui/timeline-steps";
import { dotClass } from "@/features/admin/components/ui/timeline-tone";
import { cn } from "@/shared/lib/cn";
import type React from "react";

/**
 * Renders timeline steps in the order given.
 * @param props - Component props.
 * @param props.steps - Ordered steps.
 * @param props.formatDate - Formats a step's date.
 * @returns The list element.
 */
export function TimelineList({
  steps,
  formatDate,
}: {
  steps: TimelineStep[];
  formatDate: (date: Date | string) => string;
}): React.ReactElement {
  return (
    <ol className="space-y-0.5">
      {steps.map((step, i) => {
        const when = step.date ? formatDate(step.date) : step.dateless ? null : "date not recorded";
        const line = [when, step.detail].filter(Boolean).join(" · ");
        return (
          <li key={`${i}:${step.label}`} className="flex gap-3">
            <div className="flex flex-col items-center">
              <span
                className={cn("mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full", dotClass(step.tone))}
              />
              {i < steps.length - 1 && <span className="w-px flex-1 bg-admin-border" />}
            </div>
            <div className="min-w-0 pb-3">
              <p className="text-sm font-medium text-admin-text">{step.label}</p>
              {line && <p className="text-sm wrap-break-word text-admin-muted">{line}</p>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
