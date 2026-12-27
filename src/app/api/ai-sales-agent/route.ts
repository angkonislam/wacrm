// [CUSTOM — Angkon's fork] AI Sales Agent settings API
// (feature 6 of 8, 2026-12-27; registry row 28).
// GET: viewer+ reads settings (keyConfigured boolean only — the
// provider key itself is env-only and never leaves the server);
// usage summary is admin-only. PUT: owner/admin only.

import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import {
  loadAiAgentSettings,
  saveAiAgentSettings,
  usageSummary,
} from "@/features/ai-sales-agent/server";
import { providerKeyConfigured } from "@/features/ai-sales-agent/provider";

export const maxDuration = 30;

export async function GET() {
  try {
    const ctx = await requireRole("viewer");
    const db = supabaseAdmin();
    const { settings, pendingMigration } = await loadAiAgentSettings(
      db,
      ctx.accountId,
    );
    const isAdmin = ctx.role === "owner" || ctx.role === "admin";
    return NextResponse.json({
      settings,
      pendingMigration,
      keyConfigured: providerKeyConfigured(),
      usage: isAdmin ? await usageSummary(db, ctx.accountId) : null,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PUT(request: Request) {
  try {
    const ctx = await requireRole("admin");
    const body = (await request.json().catch(() => ({}))) as {
      settings?: unknown;
    };
    const result = await saveAiAgentSettings(
      supabaseAdmin(),
      ctx.accountId,
      ctx.userId,
      body.settings ?? body,
    );
    if ("error" in result) {
      return NextResponse.json(
        { error: result.error },
        { status: result.error === "pending_migration" ? 503 : 400 },
      );
    }
    return NextResponse.json({
      settings: result.settings,
      keyConfigured: providerKeyConfigured(),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
