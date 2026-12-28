# Role permission switches + View as role [CUSTOM]

Four simple roles stay: **owner / admin / agent / viewer**.
Settings → Team members → Roles & permissions card (owner/admin
edit; no separate Settings section, old ?tab=roles redirects to
Team members) adds switches for
sensitive agent abilities. Defaults = all ON (preserves old behaviour).

| Switch | Enforcement |
| --- | --- |
| agentBroadcast | Server: broadcast send + resume API reject agent when off |
| agentExport | UI: export buttons hidden for agent; full backup already admin-only API |
| agentDelete | Database RLS (migration 097): contacts/orders/broadcasts delete = admin, or agent only when on |
| agentMoney | UI: Reports + Attribution nav/pages hidden for agent/viewer |

Viewer is always read-only (RLS agent+ writes, API requireRole).
Owner/admin always keep full access regardless of switches.

## View as role
Sidebar footer / Settings picker (owner: admin/agent/viewer; admin:
agent/viewer). Amber banner "Viewing as … — Exit". Effective role only
lowers UI (sidebar nav filtered); non-GET API calls are blocked in the
browser while previewing, so preview can never change real data or
grant extra access. Real server role never changes.

## Reverse-check audit (2026-12-28)
Checked every sidebar page + API route guards + RLS:
- Connections/settings setup, branding, members, API keys, backup,
  templates write, automation rules write, channel rules/settings:
  admin+ API (viewer/agent blocked) ✅ — sidebar Connections now also
  hidden for agent/viewer (was visible, setup itself was admin-gated).
- Inbox/channel replies, orders/products/contacts write, labels,
  calls: agent+ (viewer read-only via RLS + API) ✅
- Broadcast send was agent+ with no off-switch → switch added ✅
- Delete was agent+ in RLS with no off-switch → switch in RLS ✅
- Reports/attribution visible to viewer/agent → money switch + nav ✅
- Export: backup admin-only ✅; product CSV was ungated → gated ✅
- Webhooks/public widget/rate links: signature/token gated, no role ✅
- v1 API: API-key scoped (admin creates keys) ✅

Limitations: agentMoney/agentExport are UI-level for data an agent can
already read (prices on orders/products, contacts list) — hiding every
price column would break daily work; the switches remove the report/
export surfaces. Direct DB access is still bounded by RLS.

Test: `npx vitest run src/features/role-permissions/logic.test.ts`
After merge: Settings → Team members, scroll to Roles &
permissions card, turn a switch off, use
View as Agent, confirm banner + hidden nav + blocked changes, Exit.
