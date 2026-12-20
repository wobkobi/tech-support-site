// src/features/admin/components/ui/timeline-steps.ts
// Step shape and ordering shared by the booking and invoice timelines.

import type { StepTone } from "@/features/admin/components/ui/timeline-tone";

/** One rendered timeline step. */
export interface TimelineStep {
  label: string;
  /** When it happened; null reads "date not recorded". */
  date: Date | string | null;
  /** Sorts as this moment instead, when the date shown is only good to the day. */
  sortAt?: Date;
  /** Extra muted context. */
  detail?: string | null;
  /** The step has no timestamp to show, so a null date prints nothing. */
  dateless?: boolean;
  tone: StepTone;
}

/**
 * Sorts the dated steps oldest first. Undated steps keep their position, and ties keep the
 * order they were built in.
 * @param steps - Steps in lifecycle order.
 * @returns The ordered steps.
 */
export function orderSteps(steps: TimelineStep[]): TimelineStep[] {
  const dated = steps
    .flatMap((step) =>
      step.date ? [{ step, at: new Date(step.sortAt ?? step.date).getTime() }] : [],
    )
    .sort((a, b) => a.at - b.at);
  let next = 0;
  return steps.map((step) => (step.date ? dated[next++]!.step : step));
}

/**
 * Whether two stamps are the same moment.
 * @param a - One stamp.
 * @param b - The other.
 * @returns True when both are set and equal.
 */
export function sameMoment(
  a: Date | string | null | undefined,
  b: Date | string | null | undefined,
): boolean {
  return !!a && !!b && new Date(a).getTime() === new Date(b).getTime();
}
