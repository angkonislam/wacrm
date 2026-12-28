// [CUSTOM — Angkon's fork]
import { describe, expect, it } from "vitest";
import {
  canUsePermission,
  canViewAs,
  DEFAULT_PERMISSIONS,
  navVisible,
  resolvePermissions,
  viewableRoles,
} from "./logic";

const off = { ...DEFAULT_PERMISSIONS, agentBroadcast: false, agentMoney: false };

describe("role permission switches", () => {
  it("defaults preserve current behaviour (all on)", () => {
    expect(Object.values(DEFAULT_PERMISSIONS).every(Boolean)).toBe(true);
    expect(resolvePermissions(null)).toEqual(DEFAULT_PERMISSIONS);
    expect(resolvePermissions({ agentExport: "yes" })).toEqual(DEFAULT_PERMISSIONS);
  });
  it("owner/admin always allowed, agent follows switch, viewer never", () => {
    expect(canUsePermission("owner", off, "agentBroadcast")).toBe(true);
    expect(canUsePermission("admin", off, "agentBroadcast")).toBe(true);
    expect(canUsePermission("agent", off, "agentBroadcast")).toBe(false);
    expect(canUsePermission("agent", DEFAULT_PERMISSIONS, "agentBroadcast")).toBe(true);
    expect(canUsePermission("viewer", DEFAULT_PERMISSIONS, "agentBroadcast")).toBe(false);
  });
  it("view-as only strictly lower roles", () => {
    expect(viewableRoles("owner")).toEqual(["admin", "agent", "viewer"]);
    expect(viewableRoles("admin")).toEqual(["agent", "viewer"]);
    expect(viewableRoles("agent")).toEqual([]);
    expect(canViewAs("admin", "owner")).toBe(false);
    expect(canViewAs("viewer", "agent")).toBe(false);
  });
  it("nav: connections admin+, money pages follow switch", () => {
    expect(navVisible("/connections", "agent", DEFAULT_PERMISSIONS)).toBe(false);
    expect(navVisible("/connections", "admin", DEFAULT_PERMISSIONS)).toBe(true);
    expect(navVisible("/reports", "agent", off)).toBe(false);
    expect(navVisible("/attribution", "viewer", DEFAULT_PERMISSIONS)).toBe(false);
    expect(navVisible("/orders", "viewer", off)).toBe(true);
  });
});
