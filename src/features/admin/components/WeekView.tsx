"use client";
// src/features/admin/components/WeekView.tsx
// Admin week grid; clicking an empty slot opens the manual-booking modal.

import { BlockDayButton } from "@/features/admin/components/BlockDayButton";
import { ManualBookingModal } from "@/features/admin/components/ManualBookingModal";
import { AdminButton } from "@/features/admin/components/ui/AdminButton";
import { useToast } from "@/features/admin/components/ui/Toast";
import { useNowMinute } from "@/features/admin/hooks/use-now-minute";
import { useOptimisticDayBlocks } from "@/features/admin/hooks/use-optimistic-day-blocks";
import { newBookingStartIso } from "@/features/admin/lib/new-booking-start";
import {
  KIND_STYLES,
  LegendDot,
  OPTIMISTIC_BUSY_PREFIX,
  formatHour,
  formatTimeRange,
  mondayOf,
  optimisticBusyEvent,
  type WeekEvent,
  type WeekViewKind,
} from "@/features/admin/lib/schedule-types";
import { cn } from "@/shared/lib/cn";
import { isPastEditWindow, nzDayEndMs } from "@/shared/lib/edit-window";
import {
  NZ_TZ,
  addDaysToDateKey,
  dateKeyParts,
  nzDateKey,
  nzMidnightUtc,
  nzWallClockUtc,
} from "@/shared/lib/timezone-utils";
import { useRouter } from "next/navigation";
import type React from "react";
import { useMemo, useState, useTransition } from "react";
import { FaCalendarDay, FaChevronLeft, FaChevronRight } from "react-icons/fa6";

interface WeekViewProps {
  /** ISO of Monday-NZ-midnight for the initial week (state takes over after mount). */
  initialWeekStartIso: string;
  /** All day keys in the buffered 21-day window (prev + current + next week). */
  bufferedDayKeys: string[];
  events: WeekEvent[];
  /** Map of NZ-local YYYY-MM-DD > holiday name for days falling inside the buffer. */
  holidaysByDateKey: Record<string, string>;
  /** Live past-edit lock window (hours) - scheduling.pastEditLockHours. */
  lockHours: number;
}

// Default visible window; the week widens past it to fit any timed event (see visibleHourRange).
const DAY_START_HOUR = 6;
const DAY_END_HOUR = 22;
const PX_PER_MINUTE = 1.1;

/** Visible hour window shared by every column in the week. */
interface HourRange {
  startHour: number;
  endHour: number;
}

/**
 * Renders the week schedule grid and the manual-booking modal trigger.
 * @param props - Component props.
 * @param props.initialWeekStartIso - ISO of Monday-NZ-midnight for the initial week.
 * @param props.bufferedDayKeys - Day keys in the buffered 21-day window.
 * @param props.events - Events to render across the buffered window.
 * @param props.holidaysByDateKey - NZ-local YYYY-MM-DD > holiday name lookup.
 * @param props.lockHours - Live past-edit lock window (hours).
 * @returns Week view element.
 */
export function WeekView({
  initialWeekStartIso,
  bufferedDayKeys,
  events,
  holidaysByDateKey,
  lockHours,
}: WeekViewProps): React.ReactElement {
  const router = useRouter();
  const { toast } = useToast();
  const [weekStartIso, setWeekStartIso] = useState(initialWeekStartIso);
  const [modalStartAt, setModalStartAt] = useState<string | null>(null);
  const { pendingDays, optimisticBlock, setPending, applyOptimisticBlock, debouncedRefresh } =
    useOptimisticDayBlocks(events);

  // Keeps the grid visible while the server rebuilds the buffer.
  const [isPending, startTransition] = useTransition();

  const todayNzKey = useMemo(() => nzDateKey(new Date()), []);
  // Stable "now" for the past-event lock (hides block buttons on old days).
  const [renderedAt] = useState(() => Date.now());

  // Ticking "now" for the time line, browser only; renderedAt stays stable so block buttons
  // don't flicker.
  const nowMs = useNowMinute();
  const nowKey = nowMs === null ? null : nzDateKey(new Date(nowMs));
  const nowMinute = nowMs === null ? null : nzMinuteOfDay(new Date(nowMs).toISOString());

  // Monday keys for the prev/next/Today buttons. Step date keys, not 168h, so a DST change
  // inside the week doesn't land on a Sunday.
  const { prevWeekKey, nextWeekKey, todayWeekKey } = useMemo(() => {
    const wsKey = nzDateKey(new Date(weekStartIso));
    return {
      prevWeekKey: addDaysToDateKey(wsKey, -7),
      nextWeekKey: addDaysToDateKey(wsKey, 7),
      todayWeekKey: mondayOf(nzDateKey(new Date())),
    };
  }, [weekStartIso]);

  /**
   * Navigates to a week: client-side inside the buffer, else router.push.
   * @param weekStartKey - NZ Monday-YYYY-MM-DD to navigate to.
   */
  function goToWeek(weekStartKey: string): void {
    if (!bufferedDayKeys.includes(weekStartKey)) {
      const params = new URLSearchParams({ weekStart: weekStartKey });
      startTransition(() => {
        router.push(`/admin/schedule?${params.toString()}`);
      });
      return;
    }
    // NZ midnight as UTC ISO, the same shape as initialWeekStartIso.
    const [y, m, d] = dateKeyParts(weekStartKey);
    const iso = nzMidnightUtc(y, m, d).toISOString();
    setWeekStartIso(iso);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("weekStart", weekStartKey);
      url.searchParams.delete("day");
      window.history.replaceState(null, "", url.toString());
    }
  }

  const days = useMemo(() => {
    const weekStart = new Date(weekStartIso);
    const arr: {
      key: string;
      date: Date;
      label: string;
      subLabel: string;
      timedEvents: WeekEvent[];
      allDayEvents: WeekEvent[];
    }[] = [];
    for (let i = 0; i < 7; i++) {
      const date = new Date(weekStart.getTime() + i * 86_400_000);
      arr.push({
        key: nzDateKey(date),
        date,
        label: new Intl.DateTimeFormat("en-NZ", { timeZone: NZ_TZ, weekday: "short" }).format(date),
        subLabel: new Intl.DateTimeFormat("en-NZ", {
          timeZone: NZ_TZ,
          day: "numeric",
          month: "short",
        }).format(date),
        timedEvents: [],
        allDayEvents: [],
      });
    }
    for (const ev of events) {
      if (ev.isAllDay) {
        // Google's all-day end is exclusive, so a multi-day event fills [start, end).
        const startKey = nzDateKey(new Date(ev.startAt));
        const endKey = nzDateKey(new Date(ev.endAt));
        for (const day of arr) {
          if (day.key < startKey || day.key >= endKey) continue;
          // Drop a Busy block from a day the operator just unblocked (optimistic).
          if (ev.kind === "booking" && optimisticBlock.get(day.key) === false) continue;
          day.allDayEvents.push(ev);
        }
      } else {
        const key = nzDateKey(new Date(ev.startAt));
        const bucket = arr.find((d) => d.key === key);
        if (bucket) bucket.timedEvents.push(ev);
      }
    }
    // Placeholder Busy for days blocked optimistically with no real event yet.
    for (const day of arr) {
      if (
        optimisticBlock.get(day.key) === true &&
        !day.allDayEvents.some((e) => e.kind === "booking")
      ) {
        day.allDayEvents.push(optimisticBusyEvent(day.key));
      }
    }
    return arr;
  }, [weekStartIso, events, optimisticBlock]);

  const range = useMemo(() => visibleHourRange(days.flatMap((d) => d.timedEvents)), [days]);
  const dayHours = range.endHour - range.startHour;
  const dayHeightPx = dayHours * 60 * PX_PER_MINUTE;
  const nowOffsetMin = nowMinute === null ? null : nowMinute - range.startHour * 60;

  const hours = useMemo(
    () => Array.from({ length: dayHours + 1 }, (_, i) => range.startHour + i),
    [range.startHour, dayHours],
  );

  // Merge consecutive-day all-day events into spanning bars. Column 1 is the gutter,
  // so day index i sits at grid column i + 2.
  const allDayBars = useMemo(() => {
    interface RawBar {
      key: string;
      title: string;
      kind: WeekViewKind;
      startCol: number;
      endCol: number;
    }
    const raw: RawBar[] = [];

    // Any contiguous run of blocked days (placeholders included) is ONE "Busy" span,
    // so the bar doesn't flicker while the server merges rapid blocks.
    const blocked = days.map((d) => d.allDayEvents.some((e) => e.kind === "booking"));
    for (let i = 0; i < days.length;) {
      if (!blocked[i]) {
        i++;
        continue;
      }
      let j = i;
      while (j + 1 < days.length && blocked[j + 1]) j++;
      raw.push({
        key: `busy-${days[i]!.key}`,
        title: "Busy",
        kind: "booking",
        startCol: i + 2,
        endCol: j + 3,
      });
      i = j + 1;
    }

    // Other all-day events (e.g. car): one bar per event's contiguous run.
    const idxByEvent = new Map<string, { event: WeekEvent; indices: number[] }>();
    for (let i = 0; i < days.length; i++) {
      for (const ev of days[i]!.allDayEvents) {
        if (ev.kind === "booking") continue;
        const entry = idxByEvent.get(ev.id);
        if (entry) entry.indices.push(i);
        else idxByEvent.set(ev.id, { event: ev, indices: [i] });
      }
    }
    for (const { event, indices } of idxByEvent.values()) {
      let runStart = indices[0]!;
      let prev = indices[0]!;
      /** Pushes the current contiguous run [runStart..prev] as one bar. */
      const flush = (): void => {
        raw.push({
          key: `${event.id}-${runStart}`,
          title: event.title,
          kind: event.kind,
          startCol: runStart + 2,
          endCol: prev + 3,
        });
      };
      for (let k = 1; k < indices.length; k++) {
        if (indices[k] === prev + 1) {
          prev = indices[k]!;
        } else {
          flush();
          runStart = indices[k]!;
          prev = indices[k]!;
        }
      }
      flush();
    }

    // Pack bars into the first lane whose last bar ends before this one starts.
    raw.sort((a, b) => a.startCol - b.startCol);
    const laneEnds: number[] = [];
    return raw.map((bar) => {
      let lane = laneEnds.findIndex((end) => bar.startCol >= end);
      if (lane === -1) lane = laneEnds.length;
      laneEnds[lane] = bar.endCol;
      return { ...bar, lane };
    });
  }, [days]);

  /**
   * Opens the booking modal at the click position, rounded to 15 minutes.
   * @param event - Mouse event for the click.
   * @param dayKey - YYYY-MM-DD key for the day column that was clicked.
   */
  function handleColumnClick(event: React.MouseEvent<HTMLDivElement>, dayKey: string): void {
    const rect = event.currentTarget.getBoundingClientRect();
    const y = event.clientY - rect.top;
    const minuteOfDay = Math.max(0, Math.min(dayHours * 60 - 60, y / PX_PER_MINUTE));
    const rounded = Math.round(minuteOfDay / 15) * 15;
    const hour = range.startHour + Math.floor(rounded / 60);
    const minute = rounded % 60;
    const [y2, m, d] = dateKeyParts(dayKey);
    openModalAt(nzWallClockUtc(y2, m, d, hour, minute));
  }

  /**
   * Keyboard add on a day column: opens the modal at the day's default start, as the agenda's
   * Add booking does.
   * @param dayKey - YYYY-MM-DD key for the focused day column.
   */
  function handleColumnKeyAdd(dayKey: string): void {
    openModalAt(new Date(newBookingStartIso(dayKey, nzDateKey(new Date()), new Date())));
  }

  /**
   * Opens the booking modal at a start, or toasts when it's more than an hour gone, since the
   * server rejects that start.
   * @param startAt - Proposed start.
   */
  function openModalAt(startAt: Date): void {
    // nowMs is null only before hydration, when no slot can be clicked yet.
    if (nowMs !== null && startAt.getTime() < nowMs - 60 * 60_000) {
      toast("That time has passed. Pick a slot from now on.", { tone: "error" });
      return;
    }
    setModalStartAt(startAt.toISOString());
  }

  return (
    <div className={cn("transition-opacity", isPending && "opacity-60")}>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <p className="text-lg font-bold text-admin-text">
          {days[0]?.subLabel} - {days[6]?.subLabel} (
          {days[0]?.date
            ? new Intl.DateTimeFormat("en-NZ", { timeZone: NZ_TZ, year: "numeric" }).format(
                days[0].date,
              )
            : ""}
          )
        </p>
        <div className="flex items-center gap-2">
          <AdminButton
            variant="secondary"
            onClick={() => goToWeek(prevWeekKey)}
            aria-label="Previous week"
            className="w-10 px-0"
          >
            <FaChevronLeft />
          </AdminButton>
          <AdminButton variant="secondary" onClick={() => goToWeek(todayWeekKey)}>
            <FaCalendarDay />
            Today
          </AdminButton>
          <AdminButton
            variant="secondary"
            onClick={() => goToWeek(nextWeekKey)}
            aria-label="Next week"
            className="w-10 px-0"
          >
            <FaChevronRight />
          </AdminButton>
        </div>
      </div>

      {/* Carries the right-edge fade: the grid scrolls horizontally until ~xl. */}
      <div className="relative">
        <div className="overflow-x-auto overflow-y-hidden rounded-lg border border-admin-border bg-admin-surface">
          <div className="min-w-225">
            {/* Day headers */}
            <div className="grid grid-cols-[64px_repeat(7,1fr)] border-b border-admin-border">
              <div className="border-r border-admin-border" />
              {days.map((day) => {
                const isToday = day.key === todayNzKey;
                // Real block (unblock id) excludes the placeholder; `blocked` is effective state.
                const realBusy = day.allDayEvents.find(
                  (e) => e.kind === "booking" && !e.id.startsWith(OPTIMISTIC_BUSY_PREFIX),
                );
                const anyBusy = day.allDayEvents.some((e) => e.kind === "booking");
                const hasBookings = day.timedEvents.some((e) => e.kind === "booking");
                const holidayName = holidaysByDateKey[day.key];
                return (
                  <div
                    key={day.key}
                    className={cn(
                      "relative border-r border-admin-border px-2 pt-5 pb-3 text-center last:border-r-0",
                      isToday && "bg-russian-violet/5",
                    )}
                  >
                    {/* Overlaid so a holiday never changes the header height. */}
                    {holidayName && (
                      <div
                        className="absolute inset-x-0 top-1 truncate px-1 text-sm leading-none font-semibold text-amber-700 uppercase"
                        title={holidayName}
                      >
                        {holidayName}
                      </div>
                    )}
                    <div className="text-sm font-semibold tracking-wide text-admin-muted uppercase">
                      {day.label}
                    </div>
                    <div className="mt-0.5 flex items-center justify-center gap-1.5">
                      <div
                        className={cn(
                          "text-sm font-bold",
                          isToday ? "text-russian-violet" : "text-admin-text",
                        )}
                      >
                        {day.subLabel}
                      </div>
                      <BlockDayButton
                        dateKey={day.key}
                        busyEventId={realBusy?.id ?? null}
                        blocked={anyBusy}
                        hasBookings={hasBookings}
                        locked={isPastEditWindow(nzDayEndMs(day.key), renderedAt, lockHours)}
                        pending={pendingDays.has(day.key)}
                        onPending={setPending}
                        onChanged={debouncedRefresh}
                        onOptimisticChange={applyOptimisticBlock}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            {/* All-day events bar, multi-day blocks as one span. */}
            {allDayBars.length > 0 && (
              <div className="grid grid-cols-[64px_repeat(7,1fr)] gap-y-0.5 border-b border-admin-border px-0 py-1">
                {allDayBars.map((bar) => (
                  <div
                    key={bar.key}
                    className={cn(
                      "mx-1 truncate rounded border px-2 py-0.5 text-center text-sm font-semibold",
                      KIND_STYLES[bar.kind],
                    )}
                    style={{
                      gridColumnStart: bar.startCol,
                      gridColumnEnd: bar.endCol,
                      gridRowStart: bar.lane + 1,
                    }}
                    title={bar.title}
                  >
                    {bar.title}
                  </div>
                ))}
              </div>
            )}

            {/* Grid body */}
            <div
              className="relative grid grid-cols-[64px_repeat(7,1fr)]"
              style={{ height: `${dayHeightPx}px` }}
            >
              {/* Time gutter. 11px stays: the -6px label offset below centres each label on its hour line at this size. */}
              <div className="relative border-r border-admin-border">
                {hours.map((h, i) => (
                  <div
                    key={h}
                    className={cn(
                      "absolute right-1 text-[11px] font-medium text-admin-faint",
                      i === 0 && "top-0",
                    )}
                    style={{ top: i === 0 ? 0 : `${i * 60 * PX_PER_MINUTE - 6}px` }}
                  >
                    {formatHour(h)}
                  </div>
                ))}
              </div>

              {/* Day columns */}
              {days.map((day) => (
                <DayColumn
                  key={day.key}
                  day={day}
                  range={range}
                  onClick={(e) => handleColumnClick(e, day.key)}
                  onKeyAdd={() => handleColumnKeyAdd(day.key)}
                  onOpenBooking={(id) => router.push(`/admin/bookings/${id}`)}
                  nowLineTop={
                    nowOffsetMin !== null &&
                    day.key === nowKey &&
                    nowOffsetMin >= 0 &&
                    nowOffsetMin <= dayHours * 60
                      ? nowOffsetMin * PX_PER_MINUTE
                      : null
                  }
                />
              ))}
            </div>

            {/* Legend */}
            <div className="flex flex-wrap items-center gap-3 border-t border-admin-border px-4 py-3 text-sm text-admin-muted">
              <LegendDot kind="booking" label="Booking" />
              <LegendDot kind="work" label="Work" />
              <LegendDot kind="personal" label="Personal" />
              <LegendDot kind="travel" label="Travel" />
              <span className="ml-auto text-admin-faint">
                Click an empty upcoming slot to add · click a booking to edit
              </span>
            </div>
          </div>
        </div>
        <div
          aria-hidden
          className="pointer-events-none absolute inset-y-0 right-0 w-8 rounded-r-lg bg-linear-to-l from-admin-surface to-transparent"
        />
      </div>

      {modalStartAt && (
        <ManualBookingModal startAtIso={modalStartAt} onClose={() => setModalStartAt(null)} />
      )}
    </div>
  );
}

interface DayColumnProps {
  day: { key: string; subLabel: string; timedEvents: WeekEvent[] };
  range: HourRange;
  onClick: (event: React.MouseEvent<HTMLDivElement>) => void;
  /** Enter or Space on the focused column: adds a booking at the day's default start. */
  onKeyAdd: () => void;
  onOpenBooking: (bookingId: string) => void;
  /** Pixel offset of the current-time line, or null when today isn't this column. */
  nowLineTop: number | null;
}

/**
 * Renders one day column. Background click opens the booking modal; a card opens its booking.
 * @param props - Component props.
 * @param props.day - Day bucket with the day key and its events.
 * @param props.range - Visible hour window shared across the week.
 * @param props.onClick - Click handler forwarded from the parent week view.
 * @param props.onKeyAdd - Keyboard add handler forwarded from the parent week view.
 * @param props.onOpenBooking - Opens a booking's detail page by id (on click).
 * @param props.nowLineTop - Current-time line offset in px, or null if not today.
 * @returns Day column element.
 */
function DayColumn({
  day,
  range,
  onClick,
  onKeyAdd,
  onOpenBooking,
  nowLineTop,
}: DayColumnProps): React.ReactElement {
  const dayHours = range.endHour - range.startHour;
  const rangeStartMin = range.startHour * 60;
  const rangeEndMin = range.endHour * 60;
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`Add booking on ${day.subLabel}`}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        onKeyAdd();
      }}
      className={cn(
        "relative cursor-pointer border-r border-admin-border last:border-r-0 hover:bg-admin-bg/40",
      )}
      style={{ height: `${dayHours * 60 * PX_PER_MINUTE}px` }}
    >
      {/* Hour grid lines */}
      {Array.from({ length: dayHours }).map((_, i) => (
        <div
          key={i}
          className="pointer-events-none absolute right-0 left-0 border-t border-admin-border"
          style={{ top: `${i * 60 * PX_PER_MINUTE}px` }}
        />
      ))}

      {day.timedEvents.map((ev) => {
        // Clamp to the grid so a cross-midnight event stops at the column's bottom edge.
        const startMin = nzMinuteOfDay(ev.startAt);
        const endMin = Math.min(rangeEndMin, startMin + eventMinutes(ev));
        const top = (startMin - rangeStartMin) * PX_PER_MINUTE;
        const height = Math.max(18, (endMin - startMin) * PX_PER_MINUTE);
        // Single click (double-clicks fail on pixel drift). With a DB row > detail page,
        // else > Google Calendar. Always stopPropagation so the add modal never fires.
        const bookingId = ev.kind === "booking" ? ev.booking?.id : undefined;
        const calendarLink =
          ev.kind === "booking" && !bookingId ? (ev.htmlLink ?? undefined) : undefined;
        const canOpen = Boolean(bookingId || calendarLink);
        return (
          <div
            key={ev.id}
            onClick={(e) => {
              e.stopPropagation();
              if (bookingId) onOpenBooking(bookingId);
              else if (calendarLink) window.open(calendarLink, "_blank", "noopener,noreferrer");
            }}
            // 11px stays: the height > 32 and > 50 thresholds below are tuned to fit two and three lines at this size.
            className={cn(
              "absolute right-1 left-1 overflow-hidden rounded-md border px-1.5 py-1 text-[11px] leading-tight shadow-sm select-none",
              KIND_STYLES[ev.kind],
              canOpen && "cursor-pointer",
            )}
            style={{ top: `${top}px`, height: `${height}px` }}
            title={`${ev.title}${ev.location ? `\n${ev.location}` : ""}${bookingId ? "\nClick to open" : calendarLink ? "\nClick to open in Google Calendar" : ""}`}
          >
            <div className="truncate font-semibold">{ev.title}</div>
            {height > 32 && (
              <div className="truncate opacity-80">{formatTimeRange(ev.startAt, ev.endAt)}</div>
            )}
            {ev.location && height > 50 && <div className="truncate opacity-70">{ev.location}</div>}
          </div>
        );
      })}

      {/* Live current-time line: only today's column passes a non-null offset. */}
      {nowLineTop != null && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 z-20 border-t-2 border-red-500"
          style={{ top: `${nowLineTop}px` }}
        >
          <span className="absolute -top-1.25 left-0 h-2.5 w-2.5 rounded-full bg-red-500" />
        </div>
      )}
    </div>
  );
}

/**
 * Widens the default 6am-10pm window to the whole hours that fit every timed event,
 * so a late gig or the travel home after it stays inside the grid. Ends cap at midnight.
 * @param timedEvents - Timed events across the visible week.
 * @returns Start and end hour (0-24) for every column.
 */
function visibleHourRange(timedEvents: WeekEvent[]): HourRange {
  let startHour = DAY_START_HOUR;
  let endHour = DAY_END_HOUR;
  for (const ev of timedEvents) {
    const startMin = nzMinuteOfDay(ev.startAt);
    const endMin = Math.min(24 * 60, startMin + eventMinutes(ev));
    startHour = Math.min(startHour, Math.floor(startMin / 60));
    endHour = Math.max(endHour, Math.ceil(endMin / 60));
  }
  return { startHour, endHour };
}

/**
 * Returns an event's length in minutes.
 * @param ev - Timed event.
 * @returns Minutes between start and end.
 */
function eventMinutes(ev: WeekEvent): number {
  return (new Date(ev.endAt).getTime() - new Date(ev.startAt).getTime()) / 60_000;
}

/**
 * Returns the NZ wall-clock minute-of-day for an ISO timestamp.
 * @param iso - ISO 8601 timestamp.
 * @returns Minutes since NZ midnight.
 */
function nzMinuteOfDay(iso: string): number {
  const parts = new Intl.DateTimeFormat("en-NZ", {
    timeZone: NZ_TZ,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(iso));
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  // hour12:false can render midnight as "24" in some engines.
  return (hour % 24) * 60 + minute;
}
