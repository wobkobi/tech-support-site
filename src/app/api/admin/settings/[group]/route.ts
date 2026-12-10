// src/app/api/admin/settings/[group]/route.ts
// Admin read/write for one settings group. PUT validates and runs guardrails: BLOCKs reject,
// WARNs reject unless confirmed. A Business or Availability save also updates the Google
// Business Profile's phone, website and hours.

import { syncProfileDetails } from "@/features/social/lib/google-business.server";
import { errorResponse } from "@/shared/lib/api-response";
import { isAdminRequest } from "@/shared/lib/auth";
import { asSettingsGroup } from "@/shared/lib/settings/defaults";
import { getSettings } from "@/shared/lib/settings/get-settings";
import { saveSettingsGroup } from "@/shared/lib/settings/set-settings";
import type { Settings, SettingsGroup } from "@/shared/lib/settings/types";
import { checkGuardrails, validateGroup } from "@/shared/lib/settings/validate";
import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/settings/[group] - returns the resolved value for one group.
 * @param request - Incoming request (admin-gated).
 * @param ctx - Route context carrying the `[group]` param.
 * @param ctx.params - Promised route params.
 * @returns JSON `{ ok, value }` or an error.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ group: string }> },
): Promise<NextResponse> {
  if (!(await isAdminRequest(request))) {
    return errorResponse("Unauthorized", 401);
  }
  const group = asSettingsGroup((await params).group);
  if (!group) return errorResponse("Unknown settings group", 404);

  const settings = await getSettings();
  return NextResponse.json({ ok: true, value: settings[group] });
}

/**
 * PUT /api/admin/settings/[group] - validates + saves one group.
 * Body: `{ value: Settings[group], confirmWarnings?: boolean }`.
 * Responses: 400 field errors, 409 guardrail warnings (resend with
 * `confirmWarnings`), 422 guardrail blocks, 200 on success with `google` saying what the
 * save did to the Google Business Profile (null for groups it doesn't read).
 * @param request - Incoming request (admin-gated).
 * @param ctx - Route context carrying the `[group]` param.
 * @param ctx.params - Promised route params.
 * @returns JSON describing the outcome.
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ group: string }> },
): Promise<NextResponse> {
  if (!(await isAdminRequest(request))) {
    return errorResponse("Unauthorized", 401);
  }
  const group = asSettingsGroup((await params).group);
  if (!group) return errorResponse("Unknown settings group", 404);

  const body = (await request.json().catch(() => null)) as {
    value?: unknown;
    confirmWarnings?: boolean;
  } | null;
  if (!body || typeof body.value !== "object" || body.value === null) {
    return errorResponse("Missing value", 400);
  }

  const value = body.value as Settings[typeof group];

  // 1. Per-field shape + bounds.
  const fieldErrors = validateGroup(group, value);
  if (fieldErrors.length > 0) {
    return NextResponse.json({ ok: false, error: "Invalid", fieldErrors }, { status: 400 });
  }

  // 2. Cross-setting guardrails; a widening cast avoids the union-key rule.
  const proposed: Settings = { ...(await getSettings()) };
  (proposed as Record<SettingsGroup, unknown>)[group] = value;
  const issues = checkGuardrails(proposed);
  const blocks = issues.filter((i) => i.level === "block").map((i) => i.message);
  const warns = issues.filter((i) => i.level === "warn").map((i) => i.message);
  if (blocks.length > 0) {
    return NextResponse.json({ ok: false, error: "Blocked", blocks }, { status: 422 });
  }
  if (warns.length > 0 && !body.confirmWarnings) {
    return NextResponse.json({ ok: false, error: "Confirm", warns }, { status: 409 });
  }

  await saveSettingsGroup(group, value);
  const google =
    group === "identity" || group === "availability" ? await syncProfileDetails(proposed) : null;
  return NextResponse.json({ ok: true, value, google });
}
