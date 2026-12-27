<!-- [CUSTOM — Angkon's fork] -->

# Reports + CSAT (Chatwoot-gap #4)

Sidebar → **Reports**: how the team and the shop are doing, plus
customer star ratings. Prepared on Angkon's 2026-12-27 instruction
(build all remaining features, PRs only — merge on his approval).

**Migration numbers were pre-allocated across parallel PRs:**
087 = Labels + Team Assign (PR #20), 088 = Automation Rules
(PR #21), **089 = this feature**. Registry rows follow the same
order: 23 = Labels, 24 = Automation, **25 = Reports + CSAT**
(AGENTS.md summary item 23). If the PRs merge in a different
order, expect small conflicts in `AGENTS.md`, `CUSTOM-FEATURES.md`,
`src/features/README.md`, `messages/*.json`, the four channel
pages (Labels also edits them) and the channel sync files +
WhatsApp webhook (Automation also edits them) — resolve by
keeping both features' marked blocks.

## What the Reports page shows

Date-range filter: **Today / Last 7 days / Last 30 days /
Custom** (inclusive local days). Everything is computed live
from existing tables (`GET /api/reports`, viewer read-only) —
no report tables, nothing to backfill:

- **Staff performance** — per-staff reply counts (human agent
  messages in range, all five channels) and **first-response
  time** median + average, per staff and overall. Definition: a
  customer message that _starts a turn_ (previous message was
  not from the customer) paired with the next human reply; bot
  replies and failed sends don't count. The API reads messages
  from 30 days before the range (turn-start context) to 7 days
  after (late replies) — counts only include turns starting in
  range. Channel replies sent before migration 089 have no
  `sender_id` and bucket as "Unknown staff"; 089 stamps it from
  then on (reply API routes).
- **Conversations by channel** (WhatsApp/Facebook/Instagram/
  TikTok/Website) — started in range, customer/our message
  counts, **resolved in range** (`closed_at`, stamped by a
  trigger in 089 when status → closed; conversations closed
  before 089 have no date and are not counted here), plus the
  current open/pending/closed snapshot.
- **Orders & sales per currency** — orders, sales total
  (cancelled/returned excluded), delivered, cancelled/returned,
  net collected (payment ledger: payments − refunds by
  `paid_at`). **MYR and BDT are always separate rows, never
  mixed** (any other currency gets its own row too).
- **Broadcast performance** — broadcasts created in range:
  recipients/sent/delivered/read/replied/failed + delivery,
  read and reply rates (from the counters upstream already
  maintains on `broadcasts`).
- **Customer ratings (CSAT)** — average, responses, requests
  sent, response rate, 1–5 distribution, recent ratings with
  comments/channel/source.

Row scans are paginated with a 50,000-row safety cap per table;
if hit, the page shows a "shorter range" notice (`truncated`).

## CSAT: asking for a rating

**Never auto-sent by default.** Two ways a request is created:

1. **Manual "Ask rating" button** in every inbox (WhatsApp
   thread header; Facebook/Instagram/TikTok/Website reply row).
   It creates a one-time link and gives staff the message text —
   inserted into the channel reply box for review, copied to the
   clipboard in the WhatsApp thread (its composer owns its
   text). Staff sends it; the button itself sends nothing.
2. **Optional auto-send toggle** (Reports page, admin only,
   **OFF by default**): when ON, closing a WhatsApp conversation
   automatically sends the rating message (needs the 24h window;
   failure never blocks closing). Channel inboxes have no close
   action yet, so auto-send is WhatsApp-only for now.

The customer answers either way:

- **Rating link** `/rate/<token>` — public, no login, 1–5 stars
  - optional comment. Token is 32 random bytes, stored only as
    a SHA-256 hash, **one-time** (conditional status flip +
    UNIQUE rating row) and **expires after 7 days**.
- **Keyword reply** — while a request is pending, replying with
  a lone `1`–`5` (or `5/5`) in WhatsApp/Facebook/Instagram/
  TikTok/Website chat records that rating. Capture hooks are
  fail-safe (never throw, send nothing) in the WhatsApp webhook
  and the four channel syncs; a digit with no pending request
  is just a normal message.

## Schema (migration 089 only)

`csat_settings` (toggle), `csat_requests` (token hash, channel,
conversation/contact links, status, expiry), `csat_ratings`
(1–5, comment, link/keyword source) + `channel_messages.sender_id`

- `closed_at` on both conversation tables with a stamp trigger.
  Account-scoped RLS: viewer reads; writes are service-role API
  only (agent+ asks, admin+ toggle). `token_hash` is never granted
  to authenticated.

**Pre-089 preview** (shares the live DB): reports from existing
data work fully; the CSAT section shows a pending notice, Ask
rating returns "activates after merge", channel replies still
send (sender stamp retries without the column), keyword capture
no-ops.

## Go-live checklist (after merge)

1. Migration 089 applies automatically on merge.
2. **Cloudflare Access bypass** for `/rate/*` and
   `/api/reports/csat/rate/*` — customers have no Access login,
   so without the bypass the rating link will not open for them.
   (Same pattern as the webhook/widget bypasses.)
3. Test with a dummy conversation: Ask rating → open the link
   in a private window → rate 5 + comment → Reports shows it;
   open the link again → "already rated". Ask again → reply
   `4` in chat → keyword rating appears.
4. Only then consider the auto-send toggle.

## Limitations

- No channel is connected yet, so sends/keyword capture are
  code-complete but unproven against live accounts; the website
  widget path works once the snippet is installed + 089 applied
  - Access bypass set.
- First-response uses message timestamps as stored; WhatsApp
  `sender_id` exists upstream, channel attribution starts at 089.
- Resolved-in-range starts counting from 089 (no historical
  close dates exist).
- Broadcast rates use upstream counters on the broadcast row
  (created-in-range), not per-recipient timestamps.
- Response rate = ratings in range ÷ requests created in range
  (a rating can answer an older request, so it can exceed 100%
  in edge cases).

## Tests

`npx vitest run src/features/reports/` — first-response pairing
(turn starts, bot/failed skipped, pre-range context), staff
aggregation, channel/sales (MYR≠BDT)/broadcast/CSAT summaries,
keyword parsing, token one-time/expiry + capture with a fake DB.
