// [CUSTOM — Angkon's fork] Security hardening logic tests.
import { describe, expect, it } from "vitest";
import {
  canAccessSignup,
  isPublicSignupAllowed,
  validateInviteSignup,
} from "./logic";

describe("isPublicSignupAllowed", () => {
  it("defaults to off", () => {
    expect(isPublicSignupAllowed({})).toBe(false);
    expect(isPublicSignupAllowed({ NEXT_PUBLIC_ALLOW_SIGNUP: "false" })).toBe(
      false,
    );
    expect(isPublicSignupAllowed({ NEXT_PUBLIC_ALLOW_SIGNUP: "1" })).toBe(
      false,
    );
  });

  it("only the exact string 'true' opens public signup", () => {
    expect(isPublicSignupAllowed({ NEXT_PUBLIC_ALLOW_SIGNUP: "true" })).toBe(
      true,
    );
  });
});

describe("canAccessSignup", () => {
  it("blocks anonymous visitors when public signup is off", () => {
    expect(
      canAccessSignup({ publicSignupAllowed: false, inviteToken: null }),
    ).toBe(false);
    expect(
      canAccessSignup({ publicSignupAllowed: false, inviteToken: "  " }),
    ).toBe(false);
  });

  it("allows invited visitors when public signup is off", () => {
    expect(
      canAccessSignup({ publicSignupAllowed: false, inviteToken: "abc" }),
    ).toBe(true);
  });

  it("allows everyone when public signup is explicitly on", () => {
    expect(
      canAccessSignup({ publicSignupAllowed: true, inviteToken: null }),
    ).toBe(true);
  });
});

describe("validateInviteSignup", () => {
  const good = {
    token: "tok",
    email: " Staff@Example.com ",
    password: "long-enough-1",
    fullName: " Staff Name ",
  };

  it("accepts and normalizes a valid body", () => {
    const result = validateInviteSignup(good);
    expect(result).toEqual({
      ok: true,
      value: {
        token: "tok",
        email: "staff@example.com",
        password: "long-enough-1",
        fullName: "Staff Name",
      },
    });
  });

  it("rejects missing token, bad email, short password", () => {
    expect(validateInviteSignup({ ...good, token: "" })).toEqual({
      ok: false,
      error: "missing_token",
    });
    expect(validateInviteSignup({ ...good, email: "nope" })).toEqual({
      ok: false,
      error: "invalid_email",
    });
    expect(validateInviteSignup({ ...good, password: "short" })).toEqual({
      ok: false,
      error: "password_too_short",
    });
    expect(validateInviteSignup(null)).toEqual({
      ok: false,
      error: "invalid_body",
    });
  });
});
