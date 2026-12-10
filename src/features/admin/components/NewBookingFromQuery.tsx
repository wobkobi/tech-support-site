"use client";
// src/features/admin/components/NewBookingFromQuery.tsx
// Opens the manual booking modal when the schedule loads with ?new=<stamp> (the quick actions
// "New booking"). Sits once on the page, so the mobile agenda and desktop grid don't both open it.

import { ManualBookingModal } from "@/features/admin/components/ManualBookingModal";
import { newBookingStartIso } from "@/features/admin/lib/new-booking-start";
import { nzTodayKey } from "@/shared/lib/timezone-utils";
import { useSearchParams } from "next/navigation";
import type React from "react";
import { useEffect, useState } from "react";

/**
 * Manual booking modal driven by the `?new` stamp; a fresh stamp reopens it on the same page.
 * @returns The modal while open, else nothing.
 */
export function NewBookingFromQuery(): React.ReactElement | null {
  const newStamp = useSearchParams().get("new");
  const [openedFor, setOpenedFor] = useState<string | null>(null);
  const [startAtIso, setStartAtIso] = useState<string | null>(null);
  if (newStamp && newStamp !== openedFor) {
    setOpenedFor(newStamp);
    const today = nzTodayKey();
    setStartAtIso(newBookingStartIso(today, today, new Date()));
  }
  // Drop the stamp once used, so a reload doesn't reopen the modal.
  useEffect(() => {
    if (!openedFor) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has("new")) return;
    url.searchParams.delete("new");
    window.history.replaceState(null, "", url.toString());
  }, [openedFor]);
  if (!startAtIso) return null;
  return <ManualBookingModal startAtIso={startAtIso} onClose={() => setStartAtIso(null)} />;
}
