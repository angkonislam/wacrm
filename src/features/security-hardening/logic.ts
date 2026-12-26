// [CUSTOM — Angkon's fork] Security hardening: invite-only signup logic.
//
// Public self-registration is OFF by default. A visitor can only
// create an account when they carry a valid team invitation token
// (checked server-side in /api/auth/invite-signup), unless the
// operator explicitly re-opens public signup with
// NEXT_PUBLIC_ALLOW_SIGNUP=true (e.g. first-owner bootstrap on a
// fresh deployment, then turn it back off).
//
// This flag only controls the app UI/routes. The hard lock is in
// Supabase: Authentication → Sign In / Providers → Email →
// "Allow new users to sign up" OFF. Invite signup still works with
// that off because the server creates the user with the service
// role after validating the invite token. See docs/SECURITY.md.

/** Minimum password length for new accounts created via invite. */
export const MIN_PASSWORD_LENGTH = 10;

/** True only when the operator explicitly opted in to public signup. */
export function isPublicSignupAllowed(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.NEXT_PUBLIC_ALLOW_SIGNUP === "true";
}

/**
 * Whether the signup form may be shown/used for this visitor:
 * public signup explicitly enabled, OR they arrived with an
 * invitation token (validity is verified server-side before any
 * account is created — a made-up token only reveals the form).
 */
export function canAccessSignup(input: {
  publicSignupAllowed: boolean;
  inviteToken: string | null | undefined;
}): boolean {
  if (input.publicSignupAllowed) return true;
  return Boolean(input.inviteToken && input.inviteToken.trim().length > 0);
}

export interface InviteSignupInput {
  token: string;
  email: string;
  password: string;
  fullName: string;
}

export type InviteSignupValidation =
  | { ok: true; value: InviteSignupInput }
  | { ok: false; error: string };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Validate + normalize an invite-signup request body. Pure. */
export function validateInviteSignup(body: unknown): InviteSignupValidation {
  if (!body || typeof body !== "object") {
    return { ok: false, error: "invalid_body" };
  }
  const raw = body as Record<string, unknown>;
  const token = typeof raw.token === "string" ? raw.token.trim() : "";
  const email =
    typeof raw.email === "string" ? raw.email.trim().toLowerCase() : "";
  const password = typeof raw.password === "string" ? raw.password : "";
  const fullName =
    typeof raw.fullName === "string" ? raw.fullName.trim().slice(0, 120) : "";

  if (!token) return { ok: false, error: "missing_token" };
  if (!EMAIL_RE.test(email)) return { ok: false, error: "invalid_email" };
  if (password.length < MIN_PASSWORD_LENGTH) {
    return { ok: false, error: "password_too_short" };
  }
  return { ok: true, value: { token, email, password, fullName } };
}
