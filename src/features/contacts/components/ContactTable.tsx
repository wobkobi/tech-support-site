"use client";
// src/features/contacts/components/ContactTable.tsx
// Desktop (lg+) table for one contacts section; rows take ContactCard props and open
// editors and panels in an expanding row. The actions cell is pinned right, and from xl
// the column names pin under the list's toolbar. Column names sort the whole list.

import { SortableTh } from "@/features/admin/components/ui/SortableTh";
import {
  PINNED_CELL_CLS,
  ROW_CLS,
  STICKY_THEAD_CLS,
  TABLE_CLS,
  TABLE_SCROLL_CLS,
  TBODY_CLS,
  TD_CLS,
  TH_CLS,
  THEAD_CLS,
} from "@/features/admin/components/ui/admin-table";
import { ADMIN_LINK_CLS } from "@/features/admin/components/ui/field-classes";
import {
  ContactCard,
  type ContactCardProps,
  type ContactRow,
} from "@/features/contacts/components/ContactCard";
import {
  ContactDeleteConfirm,
  ContactReviewsList,
  ContactReviewsToggle,
  ContactRowActions,
  ContactSyncConfirm,
  ContactSyncStatus,
} from "@/features/contacts/components/ContactRowParts";
import type { ContactSortKey, SortDir } from "@/features/contacts/lib/contact-sort";
import { cn } from "@/shared/lib/cn";
import { formatDateShort } from "@/shared/lib/date-format";
import { displayNZPhone } from "@/shared/lib/normalise-phone";
import Link from "next/link";
import type React from "react";

/** Column count, for the full-width editor and expanding rows. */
const COLUMNS = 7;

/** Cell padding for the table: the kit cell, a touch tighter so seven columns fit. */
const CELL_CLS = cn(TD_CLS, "px-3 align-top");

/** Header cell to match {@link CELL_CLS}. */
const HEAD_CLS = cn(TH_CLS, "px-3");

/** The narrow Sync and Reviewed cells: tighter padding so the pill and toggle fit 6rem. */
const NARROW_CELL_CLS = cn(TD_CLS, "px-2 align-top");

/**
 * Full-width row content, stuck left and sized to the visible width (100cqw less the
 * cell's 0.75rem padding each side) so buttons stay on screen when the table scrolls.
 */
const FULL_ROW_CONTENT_CLS = "sticky left-3 w-[calc(100cqw-1.5rem)]";

/**
 * One table row plus, when a panel is open, its expanding row.
 * @param props - Component props.
 * @param props.c - Contact row.
 * @param props.cardProps - The ContactCard props for this contact (state and handlers).
 * @returns The row fragment.
 */
function ContactTableRow({
  c,
  cardProps,
}: {
  c: ContactRow;
  cardProps: Omit<ContactCardProps, "c">;
}): React.ReactElement {
  const p = cardProps;

  // Editing: the row opens into the card's editor, as the phone card does.
  if (p.edit) {
    return (
      <tr>
        <td colSpan={COLUMNS} className="bg-admin-bg p-3">
          <div className={FULL_ROW_CONTENT_CLS}>
            <ContactCard c={c} {...p} fieldIdPrefix="edit-row" />
          </div>
        </td>
      </tr>
    );
  }

  const showSyncConfirm = !c.googleContactId && p.isConfirmingSync;
  const showReviews = p.isReviewsExpanded && c.reviews.length > 0;
  const expanded = showSyncConfirm || p.isConfirmingDelete || showReviews;

  return (
    <>
      <tr className={cn("group", ROW_CLS, expanded && "bg-admin-bg")}>
        <td className={CELL_CLS}>
          <Link
            href={`/admin/contacts/${c.id}`}
            className="font-semibold wrap-break-word text-russian-violet hover:underline"
          >
            {c.name}
          </Link>
          {c.company && <p className="text-sm text-admin-muted">{c.company}</p>}
          <p className="text-sm whitespace-nowrap text-admin-muted">
            {formatDateShort(c.createdAt)}
          </p>
        </td>
        <td className={CELL_CLS}>
          {c.email ? (
            // wrap-anywhere only breaks a word that can't fit, and the <wbr> offers the
            // @ first, so a long address splits into its two halves instead of mid-word.
            <a href={`mailto:${c.email}`} className={cn("text-sm wrap-anywhere", ADMIN_LINK_CLS)}>
              {c.email.split("@")[0]}@<wbr />
              {c.email.split("@").slice(1).join("@")}
            </a>
          ) : (
            <span className="text-sm text-admin-muted italic">No email</span>
          )}
          {c.altEmails.length > 0 && (
            <p className="text-sm wrap-anywhere text-admin-muted">also: {c.altEmails.join(", ")}</p>
          )}
        </td>
        <td className={CELL_CLS}>
          {c.phone && (
            <a
              href={`tel:${c.phone}`}
              className="text-sm whitespace-nowrap text-admin-text-secondary hover:text-admin-text"
            >
              {displayNZPhone(c.phone)}
            </a>
          )}
          {c.altPhones.length > 0 && (
            <p className="text-sm text-admin-muted">
              also: {c.altPhones.map((ph) => displayNZPhone(ph)).join(", ")}
            </p>
          )}
        </td>
        <td className={cn(CELL_CLS, "text-sm wrap-break-word text-admin-text-secondary")}>
          {c.address}
        </td>
        <td className={NARROW_CELL_CLS}>
          <ContactSyncStatus c={c} isSyncing={p.isSyncing} onRequestSync={p.onRequestSync} />
        </td>
        <td className={NARROW_CELL_CLS}>
          {c.reviews.length > 0 && (
            <ContactReviewsToggle
              count={c.reviews.length}
              expanded={p.isReviewsExpanded}
              onToggle={p.onToggleReviews}
            />
          )}
        </td>
        <td
          className={cn(
            CELL_CLS,
            PINNED_CELL_CLS,
            "px-2",
            expanded ? "bg-admin-bg" : "bg-admin-surface group-hover:bg-admin-bg",
          )}
        >
          <div className="flex flex-wrap justify-end gap-0.5">
            <ContactRowActions
              compact
              mergeRole={p.mergeRole}
              onStartEdit={p.onStartEdit}
              onStartMerge={p.onStartMerge}
              onRequestDelete={p.onRequestDelete}
              onMergeHere={p.onMergeHere}
              onCancelMerge={p.onCancelMerge}
            />
          </div>
        </td>
      </tr>
      {expanded && (
        <tr className="bg-admin-bg">
          <td colSpan={COLUMNS} className="px-3 pt-0 pb-3">
            <div className={cn(FULL_ROW_CONTENT_CLS, "flex flex-col gap-2")}>
              {showSyncConfirm && (
                <ContactSyncConfirm c={c} onConfirm={p.onConfirmSync} onCancel={p.onCancelSync} />
              )}
              {p.isConfirmingDelete && (
                <ContactDeleteConfirm
                  c={c}
                  deleteGoogle={p.deleteGoogle}
                  onDeleteGoogleChange={p.onDeleteGoogleChange}
                  isDeleting={p.isDeleting}
                  onConfirm={p.onConfirmDelete}
                  onCancel={p.onCancelDelete}
                />
              )}
              {showReviews && <ContactReviewsList reviews={c.reviews} />}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

/**
 * Desktop table for a list of contacts.
 * @param props - Component props.
 * @param props.contacts - Contacts to show, already filtered, sorted and paged.
 * @param props.cardProps - Builds the ContactCard props for one contact.
 * @param props.sortKey - What the list is sorted on.
 * @param props.sortDir - Current sort direction.
 * @param props.onSort - Sorts on a column; the list decides what a repeat click does.
 * @returns The table element.
 */
export function ContactTable({
  contacts,
  cardProps,
  sortKey,
  sortDir,
  onSort,
}: {
  contacts: ContactRow[];
  cardProps: (c: ContactRow) => Omit<ContactCardProps, "c">;
  sortKey: ContactSortKey;
  sortDir: SortDir;
  onSort: (key: ContactSortKey) => void;
}): React.ReactElement {
  /**
   * A sortable column name for `key`.
   * @param key - The sort key this column sorts on.
   * @param label - Column name.
   * @param className - Padding to match the column's cells.
   * @returns The header cell.
   */
  function sortableHead(key: ContactSortKey, label: string, className: string): React.ReactElement {
    return (
      <SortableTh
        label={label}
        active={sortKey === key}
        dir={sortDir}
        onSort={() => onSort(key)}
        className={className}
      />
    );
  }

  return (
    // @container: the full-width rows size themselves to this box with cqw units.
    <div
      className={cn(
        "@container hidden rounded-lg border border-admin-border lg:block",
        TABLE_SCROLL_CLS,
      )}
    >
      {/* Fixed layout lines sections up; Address takes the spare width. Name and Email widen
          on 2xl, where Address still has room for a full street address. */}
      <table className={cn(TABLE_CLS, "min-w-232 table-fixed")}>
        <colgroup>
          <col className="w-36 2xl:w-48" />
          <col className="w-44 2xl:w-64" />
          <col className="w-34" />
          <col />
          <col className="w-24" />
          <col className="w-24" />
          <col className="w-44" />
        </colgroup>
        <thead className={cn(THEAD_CLS, STICKY_THEAD_CLS)}>
          <tr>
            {sortableHead("name", "Name", "px-3")}
            {sortableHead("email", "Email", "px-3")}
            {sortableHead("phone", "Phone", "px-3")}
            {sortableHead("address", "Address", "px-3")}
            <th className={cn(HEAD_CLS, "px-2")}>Sync</th>
            {sortableHead("reviewed", "Reviewed", "px-2")}
            <th className={cn(HEAD_CLS, PINNED_CELL_CLS, "bg-admin-bg px-2 text-right")}>
              Actions
            </th>
          </tr>
        </thead>
        <tbody className={TBODY_CLS}>
          {contacts.map((c) => (
            <ContactTableRow key={c.id} c={c} cardProps={cardProps(c)} />
          ))}
        </tbody>
      </table>
    </div>
  );
}
