// [CUSTOM — Angkon's fork]
import { describe, expect, it } from "vitest";
import {
  filterByLabelsAssign,
  groupLinksByConversation,
  isLabelChannel,
  isMissingLabelsTable,
  matchesLabelAssignFilter,
  missingSeedLabels,
  validateLabelInput,
  type LabelLink,
} from "./logic";

const links: LabelLink[] = [
  { label_id: "l1", channel: "whatsapp", conversation_id: "c1" },
  { label_id: "l2", channel: "whatsapp", conversation_id: "c1" },
  { label_id: "l1", channel: "whatsapp", conversation_id: "c1" },
  { label_id: "l2", channel: "facebook", conversation_id: "c2" },
];

describe("validateLabelInput", () => {
  it("trims, collapses spaces and lowercases color", () => {
    expect(validateLabelInput({ name: "  Payment   pending ", color: "#F59E0B" }))
      .toEqual({ name: "Payment pending", color: "#f59e0b" });
  });
  it("rejects empty/long names and bad colors", () => {
    expect(validateLabelInput({ name: " ", color: "#fff000" })).toBeNull();
    expect(validateLabelInput({ name: "x".repeat(41), color: "#fff000" })).toBeNull();
    expect(validateLabelInput({ name: "VIP", color: "red" })).toBeNull();
    expect(validateLabelInput({ name: 3, color: "#fff000" })).toBeNull();
  });
});

describe("missingSeedLabels", () => {
  it("seeds all four examples on an empty account", () => {
    expect(missingSeedLabels([]).map((s) => s.name)).toEqual([
      "Urgent",
      "Payment pending",
      "Complaint",
      "VIP",
    ]);
  });
  it("is idempotent and case-insensitive", () => {
    expect(
      missingSeedLabels([{ name: "urgent" }, { name: "VIP" }]).map((s) => s.name),
    ).toEqual(["Payment pending", "Complaint"]);
  });
});

describe("groupLinksByConversation", () => {
  it("groups and dedupes", () => {
    const map = groupLinksByConversation(links);
    expect(map.get("c1")).toEqual(["l1", "l2"]);
    expect(map.get("c2")).toEqual(["l2"]);
    expect(map.get("nope")).toBeUndefined();
  });
});

describe("matchesLabelAssignFilter", () => {
  const map = groupLinksByConversation(links);
  const base = { labelIds: [], assignee: "all", currentUserId: "me" };
  it("no-op filter matches everything", () => {
    expect(matchesLabelAssignFilter("c9", null, map, base)).toBe(true);
  });
  it("label filter is OR logic", () => {
    expect(
      matchesLabelAssignFilter("c1", null, map, { ...base, labelIds: ["l9", "l2"] }),
    ).toBe(true);
    expect(
      matchesLabelAssignFilter("c2", null, map, { ...base, labelIds: ["l1"] }),
    ).toBe(false);
  });
  it("mine / unassigned / specific assignee", () => {
    expect(matchesLabelAssignFilter("c1", "me", map, { ...base, assignee: "mine" })).toBe(true);
    expect(matchesLabelAssignFilter("c1", "other", map, { ...base, assignee: "mine" })).toBe(false);
    expect(matchesLabelAssignFilter("c1", null, map, { ...base, assignee: "unassigned" })).toBe(true);
    expect(matchesLabelAssignFilter("c1", "me", map, { ...base, assignee: "unassigned" })).toBe(false);
    expect(matchesLabelAssignFilter("c1", "other", map, { ...base, assignee: "other" })).toBe(true);
  });
  it("label + assignee combine with AND", () => {
    expect(
      matchesLabelAssignFilter("c1", "other", map, {
        labelIds: ["l1"],
        assignee: "mine",
        currentUserId: "me",
      }),
    ).toBe(false);
  });
});

describe("filterByLabelsAssign", () => {
  it("filters a list by id + assignee accessors", () => {
    const items = [
      { id: "c1", assigned_agent_id: "me" },
      { id: "c2", assigned_agent_id: null },
      { id: "c3", assigned_agent_id: "me" },
    ];
    const map = groupLinksByConversation(links);
    const out = filterByLabelsAssign(
      items,
      (i) => i.id,
      (i) => i.assigned_agent_id,
      map,
      { labelIds: ["l2"], assignee: "all", currentUserId: "me" },
    );
    expect(out.map((i) => i.id)).toEqual(["c1", "c2"]);
  });
});

describe("channels + pre-migration detection", () => {
  it("accepts only the five channels", () => {
    expect(isLabelChannel("whatsapp")).toBe(true);
    expect(isLabelChannel("website")).toBe(true);
    expect(isLabelChannel("email")).toBe(false);
    expect(isLabelChannel(null)).toBe(false);
  });
  it("recognises missing-table errors", () => {
    expect(isMissingLabelsTable({ message: 'relation "labels" does not exist', code: "42P01" })).toBe(true);
    expect(isMissingLabelsTable(new Error("column assigned_agent_id does not exist"))).toBe(true);
    expect(isMissingLabelsTable(new Error("permission denied"))).toBe(false);
  });
});
