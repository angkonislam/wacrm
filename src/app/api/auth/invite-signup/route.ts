// [CUSTOM — Angkon's fork] POST /api/auth/invite-signup
//
// Creates an account ONLY for a visitor carrying a valid team
// invitation token. This is what lets the operator turn OFF public
// signups in Supabase ("Allow new users to sign up") without
// breaking staff onboarding: the browser never calls
// supabase.auth.signUp for invitees — this route validates the
// invite first, then creates the user server-side with the service
// role (email pre-confirmed; possession of the 256-bit invite link
// is the proof, same trust model as the existing redeem flow).
//
// The client then signs in with the chosen password and continues
// to /join/<token> to redeem the invitation into the account.
//
// Guards: per-IP rate limit, invite peek validation (not_found /
// used / expired all refused), password floor, generic errors (no
// account-existence oracle beyond "sign in instead").

import { NextResponse } from "next/server";
import { createClient as createAdminClient } from "@supabase/supabase-js";

import { hashInviteToken } from "@/lib/auth/invitations";
import {
  checkRateLimit,
  getClientIp,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import { createClient } from "@/lib/supabase/server";
import { validateInviteSignup } from "@/features/security-hardening/logic";

export async function POST(request: Request) {
  const ip = getClientIp(request);
  const limit = checkRateLimit(
    `invite-signup:${ip}`,
    RATE_LIMITS.invitationRedeem,
  );
  if (!limit.success) return rateLimitResponse(limit);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }

  const validation = validateInviteSignup(body);
  if (!validation.ok) {
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }
  const { token, email, password, fullName } = validation.value;

  // Validate the invitation before creating anything.
  const supabase = await createClient();
  const { data: peek, error: peekError } = await supabase.rpc(
    "peek_invitation",
    { p_token_hash: hashInviteToken(token) },
  );
  if (peekError) {
    console.error("[invite-signup] peek rpc error:", peekError);
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
  if (!peek || peek.ok !== true) {
    return NextResponse.json(
      { error: "invalid_invitation", reason: peek?.reason ?? "not_found" },
      { status: 400 },
    );
  }

  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey) {
    console.error("[invite-signup] SUPABASE_SERVICE_ROLE_KEY is not set");
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
  const admin = createAdminClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    serviceRoleKey,
    { auth: { autoRefreshToken: false, persistSession: false } },
  );

  const { error: createError } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: fullName ? { full_name: fullName } : undefined,
  });
  if (createError) {
    const alreadyExists =
      createError.code === "email_exists" ||
      /already.*registered|already exists/i.test(createError.message);
    if (alreadyExists) {
      return NextResponse.json({ error: "email_exists" }, { status: 409 });
    }
    console.error("[invite-signup] createUser error:", createError);
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
