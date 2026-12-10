// src/features/mailing/lib/recipients.ts
// Who a mailing-list email goes to: live, subscribed contacts with an email, less anyone
// unticked. "Site reviewers" also skips anyone who stopped review asks. Pure selection, so client
// components can import the types; the database loaders live in recipients.server.ts.

import { normaliseEmail } from "@/shared/lib/normalise-email";

/** The contact fields recipient selection reads. */
export interface PoolContact {
  id: string;
  name: string;
  email: string | null;
  altEmails: string[];
}

/** One recipient, with the address the email goes to. */
export interface Recipient {
  contactId: string;
  name: string;
  email: string;
  /** Set on an opted-out contact when Resend took them off: a bounce or a spam report. */
  optOutReason?: DeliveryOptOut;
}

/** Opt-out sources that came from Resend rather than the reader. */
export type DeliveryOptOut = "bounce" | "complaint";

/** An opt-out row as the selection reads it. */
export interface OptOutEntry {
  email: string;
  contactId: string | null;
  source?: string;
}

/**
 * The opt-out source when it came from Resend.
 * @param source - The row's source.
 * @returns The delivery reason, or undefined for the reader's own unsubscribe.
 */
function deliveryReason(source: string | undefined): DeliveryOptOut | undefined {
  return source === "bounce" || source === "complaint" ? source : undefined;
}

/** Result of {@link selectRecipients}. */
export interface RecipientSelection {
  /** Who gets the email. */
  recipients: Recipient[];
  /** Subscribed contacts the operator unticked. */
  excluded: Recipient[];
  /** Contacts who have unsubscribed. */
  optedOut: Recipient[];
}

/**
 * Splits the pool into recipients, unticked and unsubscribed. An opted-out address OR
 * contact id counts (the id survives an email change); a shared address gets one copy.
 * @param pool - Live contacts.
 * @param optOuts - Opt-out rows.
 * @param excludedIds - Contact ids unticked in the send dialog.
 * @param onlyIds - When given, contacts outside it are left out of every group.
 * @returns The three groups.
 */
export function selectRecipients(
  pool: PoolContact[],
  optOuts: OptOutEntry[],
  excludedIds: ReadonlySet<string>,
  onlyIds?: ReadonlySet<string>,
): RecipientSelection {
  const optedOutEmails = new Set(optOuts.map((o) => normaliseEmail(o.email)));
  const optedOutIds = new Set(optOuts.flatMap((o) => (o.contactId ? [o.contactId] : [])));
  // Why Resend took an address or contact off, for the Subscribers list.
  const reasons = new Map<string, DeliveryOptOut>();
  for (const o of optOuts) {
    const reason = deliveryReason(o.source);
    if (!reason) continue;
    reasons.set(normaliseEmail(o.email), reason);
    if (o.contactId) reasons.set(o.contactId, reason);
  }
  const seen = new Set<string>();
  const result: RecipientSelection = { recipients: [], excluded: [], optedOut: [] };

  for (const contact of pool) {
    if (onlyIds && !onlyIds.has(contact.id)) continue;
    const email = normaliseEmail(contact.email);
    if (!email || seen.has(email)) continue;
    seen.add(email);
    const entry: Recipient = { contactId: contact.id, name: contact.name, email };
    if (optedOutEmails.has(email) || optedOutIds.has(contact.id)) {
      const optOutReason = reasons.get(email) ?? reasons.get(contact.id);
      result.optedOut.push(optOutReason ? { ...entry, optOutReason } : entry);
    } else if (excludedIds.has(contact.id)) result.excluded.push(entry);
    else result.recipients.push(entry);
  }
  return result;
}

/** A campaign row still to send, as {@link planPendingRefresh} reads it. */
export interface PendingSend {
  id: string;
  contactId: string;
  email: string;
}

/**
 * What to do with a run's pending rows given the list as it stands: drop anyone no longer on
 * it or whose address another row already covers, and move a changed address to the new one.
 * Once the list is in Resend a changed address is dropped too, as the upload can't change.
 * @param pending - The pending rows.
 * @param current - Each current recipient's contact id and address.
 * @param taken - Addresses the campaign's other rows hold.
 * @param listLoaded - The broadcast's list is already uploaded.
 * @returns Rows to drop, and rows to move with their new address.
 */
export function planPendingRefresh(
  pending: PendingSend[],
  current: ReadonlyMap<string, string>,
  taken: ReadonlySet<string>,
  listLoaded: boolean,
): { drop: PendingSend[]; move: { row: PendingSend; email: string }[] } {
  const held = new Set(taken);
  const drop: PendingSend[] = [];
  const move: { row: PendingSend; email: string }[] = [];
  for (const row of pending) {
    const email = current.get(row.contactId);
    if (!email || held.has(email) || (listLoaded && email !== row.email)) {
      drop.push(row);
      continue;
    }
    held.add(email);
    if (email !== row.email) move.push({ row, email });
  }
  return { drop, move };
}
