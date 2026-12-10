// src/app/api/cron/send-invoice-reminders/route.ts
// Daily cron chasing overdue SENT invoices, idempotent via reminderCount. Invoices whose
// payment is already in the income ledger are held back and the owner gets a push to mark
// them paid. See docs/CRON.md.

import { balanceDue } from "@/features/business/lib/invoice-maths";
import {
  findRecordedPayment,
  heldReminderPush,
} from "@/features/business/lib/invoice-payment-match";
import { sendOverdueReminder } from "@/features/business/lib/invoice-reminders";
import { NOT_A_QUOTE_FILTER } from "@/features/business/lib/invoice-status";
import { sendOwnerPush } from "@/features/notifications/lib/push";
import { errorResponse } from "@/shared/lib/api-response";
import { isCronAuthorised } from "@/shared/lib/auth";
import { prisma } from "@/shared/lib/prisma";
import { getSettings } from "@/shared/lib/settings/get-settings";
import { NextRequest, NextResponse } from "next/server";

/**
 * GET /api/cron/send-invoice-reminders
 * @param request - Incoming cron request.
 * @returns JSON `{ ok, sent, skipped, paid, failed, errors }`.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  if (!isCronAuthorised(request)) {
    return errorResponse("Unauthorized", 401);
  }

  try {
    const { comms } = await getSettings();
    if (!comms.invoiceRemindersEnabled) {
      return NextResponse.json({ ok: true, skipped: "invoice reminders disabled", sent: 0 });
    }

    const now = new Date();
    // Coarse filter; the per-invoice tier check decides (null reminderCount reads as 0).
    const firstThreshold = new Date(
      now.getTime() - comms.invoiceReminderFirstDays * 24 * 60 * 60 * 1000,
    );
    const candidates = await prisma.invoice.findMany({
      // A quote's dueDate is a placeholder; never remind on quotes.
      where: { status: "SENT", dueDate: { lte: firstThreshold }, ...NOT_A_QUOTE_FILTER },
      orderBy: { dueDate: "asc" },
    });

    const results = { sent: 0, skipped: 0, paid: 0, failed: 0, errors: [] as string[] };

    for (const inv of candidates) {
      const count = inv.reminderCount ?? 0;
      // Past the configured max, it's the operator's call.
      if (count >= comms.invoiceReminderMaxCount) {
        results.skipped++;
        continue;
      }
      // The second nudge waits for its own (later) offset.
      if (count === 1) {
        const secondThreshold = new Date(
          now.getTime() - comms.invoiceReminderSecondDays * 24 * 60 * 60 * 1000,
        );
        if (inv.dueDate > secondThreshold) {
          results.skipped++;
          continue;
        }
      }

      // Already paid covers the total; the invoice just hasn't been marked paid yet.
      if (balanceDue(inv) <= 0) {
        results.paid++;
        console.warn(
          "[cron/send-invoice-reminders] %s not chased: nothing left owing - mark it paid",
          inv.number,
        );
        await sendOwnerPush(heldReminderPush(inv, null));
        continue;
      }

      // Payment may be in the Cashbook but not against the invoice; chasing a payer is
      // worse than a late nudge. Even a name-only ("possible") match holds the reminder,
      // and nothing is marked paid here: the push asks the owner to check.
      const payment = await findRecordedPayment(inv);
      if (payment) {
        results.paid++;
        console.warn(
          "[cron/send-invoice-reminders] %s not chased: %s payment of %s from %s on %s - mark it paid",
          inv.number,
          payment.strength,
          payment.amount,
          JSON.stringify(payment.customer),
          payment.date.toISOString(),
        );
        await sendOwnerPush(heldReminderPush(inv, payment));
        continue;
      }

      const res = await sendOverdueReminder(inv);
      if (res.ok) {
        results.sent++;
        console.log(
          "[cron/send-invoice-reminders] sent reminder %s for %s",
          res.reminderNumber,
          inv.number,
        );
      } else if (res.alreadyClaimed) {
        results.skipped++;
      } else {
        results.failed++;
        results.errors.push(`${inv.number}: ${res.error ?? "unknown"}`);
      }
    }

    console.log(
      "[cron/send-invoice-reminders] done: %s sent, %s skipped, %s already paid, %s failed",
      results.sent,
      results.skipped,
      results.paid,
      results.failed,
    );
    // A failed reminder is retried next run; the 500 makes cron-job.org flag this one.
    return NextResponse.json(
      { ok: results.failed === 0, ...results },
      { status: results.failed > 0 ? 500 : 200 },
    );
  } catch (error) {
    console.error("[cron/send-invoice-reminders] Error:", error);
    return errorResponse("Internal error", 500);
  }
}
