# Labels + Team Assign (Chatwoot-gap #2, 2026-12-27)

Colored conversation labels + team assignment in **every** inbox:
WhatsApp, Facebook, Instagram, TikTok and Website. Second of the
Chatwoot-gap features (canned → labels/assign → automation rules →
reports → email → mobile PWA), one by one.

## How it works

- **Migration 087** adds:
  - `labels` — label definitions (name + `#rrggbb` color, unique name
    per account case-insensitive).
  - `conversation_labels` — polymorphic link (`channel` +
    `conversation_id`), so one label system covers WhatsApp
    (upstream `conversations`) and the Phase 2 channels
    (`channel_conversations`). No FK on `conversation_id` (two parent
    tables); the API verifies the conversation belongs to the account
    before attaching. Deleting a label cascades its links.
  - `channel_conversations.assigned_agent_id` — team assignment for
    channel threads. WhatsApp already had
    `conversations.assigned_agent_id` (001) with its own assign
    dropdown + notification trigger, so it is **reused, not
    duplicated**; the new bar writes the same column.
- **RLS:** account-scoped everywhere; viewer read-only, agent+ edit
  (075/082 pattern). Mutations go through role-checked API routes
  (service role + explicit `account_id` scoping on every query).
- **Settings → Labels**: create/edit/delete labels with a color
  palette (+ custom color picker) and **Add examples** seeds
  Urgent / Payment pending / Complaint / VIP (missing only,
  idempotent). Agent+ can edit; viewers see read-only.
- **In each inbox**: label chips on list items; filter bar (by label,
  multi-select OR; assignee: all / mine / unassigned / a specific
  member); open conversation shows a labels + assignee bar to
  attach/detach labels and assign/unassign a team member.
- **API**: `GET /api/labels?channel=…` (labels + links + members +
  assignment map + caller info, viewer+), `POST/PATCH/DELETE
  /api/labels` (CRUD, agent+), `POST /api/labels/seed`,
  `POST /api/labels/attach`, `POST /api/labels/assign` (validates the
  assignee is an account member).
- **Pre-migration (PR preview shares the live DB)**: GET returns
  `pendingMigration: true` with empty lists; bars show a notice or
  hide, inboxes keep working. WhatsApp assign via the existing
  dropdown is unaffected.

## Limitations

- Assignment map / links fetch is capped (1000 conversations, 5000
  links per channel) — fine at current scale, revisit if an account
  grows past that.
- No realtime push for label/assign changes; sibling panels on the
  same page sync via a window event, other users see changes on
  reload. (WhatsApp assignment still realtime-syncs via the existing
  conversation subscription.)
- Channel assignment sends no notification (WhatsApp does, via the
  upstream trigger).

## Test

`npx vitest run src/features/labels-team-assign/logic.test.ts`

After merge: Settings → Labels → Add examples → open any inbox →
attach "Urgent" to a conversation, assign it to yourself → filter
the list by label and by "Assigned to me".
