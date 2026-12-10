// src/app/review/error.tsx
// Review-segment error boundary. Catches load and render failures only; submit errors stay
// inside the form.

"use client";

import { ErrorPageShell } from "@/shared/components/ErrorPageShell";
import type React from "react";
import { FaHouse } from "react-icons/fa6";

/**
 * Error boundary UI for the review segment.
 * @param props - Component props.
 * @param props.error - Thrown error instance.
 * @param props.reset - Callback to re-render the segment.
 * @returns The error page element.
 */
export default function ReviewError({
  error,
  reset,
}: {
  error: Error;
  reset: () => void;
}): React.ReactElement {
  return (
    <ErrorPageShell
      title="The review page couldn't load"
      body={<>Please try again in a minute. Thank you for taking the time to leave a review.</>}
      error={error}
      onReset={reset}
      secondary={{
        href: "/",
        label: "Go home",
        icon: <FaHouse className="h-5 w-5" aria-hidden />,
      }}
    />
  );
}
