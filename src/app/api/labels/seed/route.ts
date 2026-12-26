// [CUSTOM — Angkon's fork]
// POST /api/labels/seed — add the example labels (Urgent, Payment
// pending, Complaint, VIP) that are missing; idempotent (agent+).

import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import {
  isMissingLabelsTable,
  missingSeedLabels,
} from "@/features/labels-team-assign/logic";
import { labelsDb } from "@/features/labels-team-assign/server";

export const maxDuration = 30;

export async function POST() {
  try {
    const ctx = await requireRole("agent");
    const db = labelsDb();
    const { data: existing, error: readError } = await db
      .from("labels")
      .select("name")
      .eq("account_id", ctx.accountId);
    if (readError) {
      if (isMissingLabelsTable(readError)) {
        return NextResponse.json({ pendingMigration: true }, { status: 409 });
      }
      throw readError;
    }
    const rows = missingSeedLabels(existing ?? []).map((s) => ({
      account_id: ctx.accountId,
      name: s.name,
      color: s.color,
      created_by: ctx.userId,
    }));
    if (rows.length === 0) return NextResponse.json({ seeded: 0 });
    const { error } = await db.from("labels").insert(rows);
    if (error) throw error;
    return NextResponse.json({ seeded: rows.length });
  } catch (err) {
    return toErrorResponse(err);
  }
}
