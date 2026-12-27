// [CUSTOM — Angkon's fork] Call Centre Lite logic tests.
import { describe, expect, it } from "vitest";
import {
  agentStats,
  callbacksDue,
  callbacksUpcoming,
  confirmationRate,
  defaultCallbackDue,
  filterLogs,
  formatDuration,
  isCallbackOverdue,
  isMissingCallLogsTable,
  isValidRecordingUrl,
  logsLastDays,
  logsToday,
  normalizeDialPhone,
  outcomeCounts,
  outcomeWantsCallback,
  telHref,
  validateCallLogInput,
  whatsappHref,
  type CallLog,
} from "./logic";

let seq = 0;
function log(partial: Partial<CallLog>): CallLog {
  seq += 1;
  return {
    id: `log-${seq}`,
    account_id: "acc",
    contact_id: "contact-1",
    order_id: null,
    agent_id: "agent-1",
    agent_name: "Agent One",
    direction: "out",
    outcome: "confirmed",
    note: null,
    duration_seconds: null,
    recording_url: null,
    callback_due_at: null,
    callback_done_at: null,
    created_at: "2026-12-27T10:00:00",
    ...partial,
  };
}

const NOW = new Date("2026-12-27T15:00:00");

describe("phone links", () => {
  it("normalizes international numbers with spaces/dashes", () => {
    expect(normalizeDialPhone("+880 1712-345678")).toBe("+8801712345678");
    expect(normalizeDialPhone("+60 (12) 345.6789")).toBe("+60123456789");
  });

  it("turns 00 prefix into +", () => {
    expect(normalizeDialPhone("008801712345678")).toBe("+8801712345678");
  });

  it("keeps local numbers as-is for tel dialling", () => {
    expect(normalizeDialPhone("01712-345678")).toBe("01712345678");
    expect(telHref("01712 345678")).toBe("tel:01712345678");
  });

  it("builds tel: and wa.me hrefs", () => {
    expect(telHref("+8801712345678")).toBe("tel:+8801712345678");
    expect(whatsappHref("+880 1712-345678")).toBe(
      "https://wa.me/8801712345678",
    );
    expect(whatsappHref("008801712345678")).toBe(
      "https://wa.me/8801712345678",
    );
  });

  it("returns null/empty when there is no number (IG/TikTok contacts)", () => {
    expect(normalizeDialPhone("")).toBe("");
    expect(normalizeDialPhone(null)).toBe("");
    expect(normalizeDialPhone(undefined)).toBe("");
    expect(telHref("")).toBeNull();
    expect(whatsappHref(null)).toBeNull();
  });
});

describe("confirmation rate", () => {
  it("is confirmed / total", () => {
    const logs = [
      log({ outcome: "confirmed" }),
      log({ outcome: "confirmed" }),
      log({ outcome: "no-answer" }),
      log({ outcome: "busy" }),
    ];
    expect(confirmationRate(logs)).toBe(0.5);
  });

  it("is null (not 0) with no calls", () => {
    expect(confirmationRate([])).toBeNull();
  });

  it("counts every outcome zero-filled", () => {
    const counts = outcomeCounts([
      log({ outcome: "confirmed" }),
      log({ outcome: "wrong-number" }),
    ]);
    expect(counts.confirmed).toBe(1);
    expect(counts["wrong-number"]).toBe(1);
    expect(counts.busy).toBe(0);
    expect(counts["cancelled-by-customer"]).toBe(0);
  });
});

describe("today / 7-day windows", () => {
  const logs = [
    log({ created_at: "2026-12-27T00:30:00" }), // today
    log({ created_at: "2026-12-27T23:59:00" }), // today
    log({ created_at: "2026-12-26T23:59:00" }), // yesterday
    log({ created_at: "2026-12-21T09:00:00" }), // 7th day incl. today
    log({ created_at: "2026-12-20T09:00:00" }), // outside 7 days
  ];

  it("logsToday keeps only the local calendar day", () => {
    expect(logsToday(logs, NOW)).toHaveLength(2);
  });

  it("logsLastDays(7) includes today + previous 6 days", () => {
    expect(logsLastDays(logs, NOW, 7)).toHaveLength(4);
  });
});

describe("per-agent stats", () => {
  it("computes today/7d counts and rates per agent", () => {
    const logs = [
      log({ agent_id: "a", agent_name: "A", outcome: "confirmed" }),
      log({ agent_id: "a", agent_name: "A", outcome: "no-answer" }),
      log({
        agent_id: "a",
        agent_name: "A",
        outcome: "confirmed",
        created_at: "2026-12-25T10:00:00",
      }),
      log({ agent_id: "b", agent_name: "B", outcome: "confirmed" }),
      log({
        agent_id: "b",
        agent_name: "B",
        outcome: "busy",
        created_at: "2026-12-10T10:00:00", // outside 7d
      }),
    ];
    const stats = agentStats(logs, NOW);
    expect(stats).toHaveLength(2);
    const a = stats.find((s) => s.agentId === "a")!;
    expect(a.todayTotal).toBe(2);
    expect(a.todayConfirmed).toBe(1);
    expect(a.todayRate).toBe(0.5);
    expect(a.weekTotal).toBe(3);
    expect(a.weekRate).toBeCloseTo(2 / 3);
    const b = stats.find((s) => s.agentId === "b")!;
    expect(b.todayRate).toBe(1);
    expect(b.weekTotal).toBe(1); // old call excluded
  });

  it("groups removed-agent rows by snapshot name", () => {
    const stats = agentStats(
      [log({ agent_id: null, agent_name: "Former Staff" })],
      NOW,
    );
    expect(stats[0].agentName).toBe("Former Staff");
    expect(stats[0].todayTotal).toBe(1);
  });
});

describe("callback queue", () => {
  const logs = [
    log({
      outcome: "callback-later",
      callback_due_at: "2026-12-27T18:00:00", // later today
    }),
    log({
      outcome: "no-answer",
      callback_due_at: "2026-12-26T10:00:00", // overdue
    }),
    log({
      outcome: "callback-later",
      callback_due_at: "2026-12-28T10:00:00", // tomorrow
    }),
    log({
      outcome: "callback-later",
      callback_due_at: "2026-12-27T09:00:00",
      callback_done_at: "2026-12-27T09:30:00", // done — excluded
    }),
    log({ outcome: "confirmed" }), // no callback
  ];

  it("due = overdue + due today, oldest first, done excluded", () => {
    const due = callbacksDue(logs, NOW);
    expect(due).toHaveLength(2);
    expect(due[0].callback_due_at).toBe("2026-12-26T10:00:00");
    expect(due[1].callback_due_at).toBe("2026-12-27T18:00:00");
  });

  it("upcoming = open callbacks after today", () => {
    const upcoming = callbacksUpcoming(logs, NOW);
    expect(upcoming).toHaveLength(1);
    expect(upcoming[0].callback_due_at).toBe("2026-12-28T10:00:00");
  });

  it("overdue only when due time passed and still open", () => {
    expect(isCallbackOverdue(logs[1], NOW)).toBe(true);
    expect(isCallbackOverdue(logs[0], NOW)).toBe(false);
    expect(isCallbackOverdue(logs[3], NOW)).toBe(false);
  });

  it("default callback is +2 hours", () => {
    expect(defaultCallbackDue(NOW).getTime() - NOW.getTime()).toBe(
      2 * 60 * 60 * 1000,
    );
  });

  it("callback-ish outcomes want a callback", () => {
    expect(outcomeWantsCallback("callback-later")).toBe(true);
    expect(outcomeWantsCallback("no-answer")).toBe(true);
    expect(outcomeWantsCallback("busy")).toBe(true);
    expect(outcomeWantsCallback("confirmed")).toBe(false);
    expect(outcomeWantsCallback("wrong-number")).toBe(false);
  });
});

describe("filter + validation + display", () => {
  it("filters by outcome and agent", () => {
    const logs = [
      log({ outcome: "confirmed", agent_id: "a" }),
      log({ outcome: "busy", agent_id: "a" }),
      log({ outcome: "confirmed", agent_id: "b" }),
    ];
    expect(filterLogs(logs, { outcome: "confirmed" })).toHaveLength(2);
    expect(filterLogs(logs, { agentId: "a" })).toHaveLength(2);
    expect(
      filterLogs(logs, { outcome: "confirmed", agentId: "b" }),
    ).toHaveLength(1);
    expect(filterLogs(logs, { outcome: "all", agentId: "all" })).toHaveLength(3);
  });

  it("validates input", () => {
    const base = { outcome: "confirmed" as const, direction: "out" as const };
    expect(validateCallLogInput(base)).toBeNull();
    expect(
      validateCallLogInput({ ...base, recordingUrl: "not a url" }),
    ).toBe("recordingUrl");
    expect(
      validateCallLogInput({ ...base, recordingUrl: "javascript:alert(1)" }),
    ).toBe("recordingUrl");
    expect(
      validateCallLogInput({
        ...base,
        recordingUrl: "https://drive.example/rec.mp3",
      }),
    ).toBeNull();
    expect(validateCallLogInput({ ...base, durationSeconds: -5 })).toBe(
      "duration",
    );
    // callback-later must carry a due time or the follow-up is lost
    expect(
      validateCallLogInput({ outcome: "callback-later", direction: "out" }),
    ).toBe("callbackDue");
    expect(
      validateCallLogInput({
        outcome: "callback-later",
        direction: "out",
        callbackDueAt: "2026-12-27T18:00:00",
      }),
    ).toBeNull();
  });

  it("recording URL must be http(s) when present", () => {
    expect(isValidRecordingUrl("")).toBe(true);
    expect(isValidRecordingUrl(null)).toBe(true);
    expect(isValidRecordingUrl("https://x.example/a.mp3")).toBe(true);
    expect(isValidRecordingUrl("ftp://x.example/a.mp3")).toBe(false);
  });

  it("formats durations", () => {
    expect(formatDuration(null)).toBe("");
    expect(formatDuration(45)).toBe("45s");
    expect(formatDuration(125)).toBe("2m 05s");
    expect(formatDuration(3720)).toBe("1h 02m");
  });

  it("detects the pre-migration missing table", () => {
    expect(isMissingCallLogsTable({ code: "42P01" })).toBe(true);
    expect(isMissingCallLogsTable({ code: "PGRST205" })).toBe(true);
    expect(
      isMissingCallLogsTable({
        message: "Could not find the table 'public.call_logs' in the schema cache",
      }),
    ).toBe(true);
    expect(isMissingCallLogsTable({ message: "permission denied" })).toBe(false);
    expect(isMissingCallLogsTable(null)).toBe(false);
  });
});
