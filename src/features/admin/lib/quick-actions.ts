// src/features/admin/lib/quick-actions.ts
// Admin shortcut list shared by the phone + button (MobileQuickActions), the desktop top
// bar's Quick actions menu and the installed app's shortcuts (src/app/admin.webmanifest),
// so all three always offer the same destinations.

import type { IconType } from "react-icons";
import {
  FaCalculator,
  FaCalendarPlus,
  FaHandHoldingDollar,
  FaStar,
  FaStopwatch,
  FaUserPlus,
} from "react-icons/fa6";

/** One shortcut in the quick actions menus. */
export interface QuickAction {
  label: string;
  /** Icon component, rendered by each menu at its own size. */
  icon: IconType;
  path: string;
  /** Opens a form: add new=<stamp> so each tap reopens it, even on the same page. */
  opensForm?: boolean;
}

/**
 * The shortcuts, most used first: the + button lists them bottom-up, so the first sits
 * nearest the thumb, and the installed app's long-press menu shows only the first 3 on Android.
 */
export const QUICK_ACTIONS: readonly QuickAction[] = [
  // The dashboard's Running now card: a later end time for the job you're at.
  { label: "Add time to job", icon: FaStopwatch, path: "/admin?extend=1" },
  // The schedule's manual booking modal, at the next half-hour today.
  { label: "New booking", icon: FaCalendarPlus, path: "/admin/schedule", opensForm: true },
  { label: "Quick price", icon: FaHandHoldingDollar, path: "/admin/business/quick" },
  { label: "New invoice", icon: FaCalculator, path: "/admin/business/calculator" },
  // The dashboard's Send review link card, which has the contact picker.
  { label: "Send review link", icon: FaStar, path: "/admin?review=1", opensForm: true },
  { label: "New contact", icon: FaUserPlus, path: "/admin/contacts", opensForm: true },
];

/**
 * Link target for a shortcut. Form-opening actions carry the stamp minted when the
 * menu opened, so a repeat tap on the same page still reopens the form.
 * @param action - The shortcut.
 * @param stamp - Value minted when the menu opened (Date.now() as a string).
 * @returns The path with `new={stamp}` added for form-opening actions, otherwise the bare path.
 */
export function quickActionHref(action: QuickAction, stamp: string): string {
  if (!action.opensForm) return action.path;
  return `${action.path}${action.path.includes("?") ? "&" : "?"}new=${stamp}`;
}
