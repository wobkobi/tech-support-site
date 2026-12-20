// src/features/booking/components/admin/BookingTimeline.tsx
// Booking timeline: lifecycle milestones plus every recorded change. Server component.

import { TimelineList } from "@/features/admin/components/ui/TimelineList";
import {
  bookingTimelineSteps,
  type BookingTimelineSource,
} from "@/features/booking/lib/booking-timeline-steps";
import { formatDateTimeShort } from "@/shared/lib/date-format";
import type React from "react";

/**
 * Renders the booking timeline.
 * @param props - Component props.
 * @param props.booking - The booking.
 * @returns The timeline element.
 */
export function BookingTimeline({
  booking,
}: {
  booking: BookingTimelineSource;
}): React.ReactElement {
  return <TimelineList steps={bookingTimelineSteps(booking)} formatDate={formatDateTimeShort} />;
}
