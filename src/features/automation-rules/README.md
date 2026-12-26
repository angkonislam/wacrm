# Automation Rules (Chatwoot-gap #3, 2026-12-27)

Business-hours **away reply** + cross-channel **keyword auto-replies**
for WhatsApp, Facebook, Instagram, TikTok and Website chat.
Settings → **Automation rules** (owner/admin edit; agent/viewer
read-only + simulate).

> Built on Angkon's 2026-12-27 instruction to prepare all remaining
> features as PRs for his morning approval — **not merged** until he
> says so. Migration **088** is pre-allocated: **087 belongs to the
> unmerged Labels + Team Assign PR (#20)**, so this feature takes
> 088 regardless of merge order (088 does not depend on 087).

## How it works

- **Business hours** (`automation_settings`, one row per account):
  timezone (default `Asia/Kuala_Lumpur` — change to `Asia/Dhaka` if
  hours should follow Bangladesh time), per-weekday open/close,
  editable away message, on/off toggle, away cooldown (default
  12h). Overnight spans work (20:00–02:00 covers after midnight,
  even if the next day is disabled); open = close means open 24h;
  a disabled day is closed. Hours are evaluated in the account
  timezone via `Intl`, so DST zones behave too.
- **Keyword rules** (`automation_keyword_rules`): name, keyword(s)
  (comma-separated, e.g. `দাম, price, কত`), match type
  **contains** or **exact** whole message (case/punctuation
  tolerant, Bangla included), channel scope **all** or one of
  WhatsApp/Facebook/Instagram/TikTok/Website, reply text, enabled,
  per-rule cooldown (default 12h, 0 = every message).
- **Precedence** (one bot reply per inbound message, never two):
  1. Gates: own/echo messages, STOP/START opt keywords, opted-out
     contacts (roadmap #6), and the channel reply window
     (WhatsApp/Facebook/Instagram 24h, TikTok 48h, Website none)
     all block any auto-reply.
  2. A matching **keyword rule** wins (specific answer).
  3. Otherwise, outside business hours, the **away reply**.
- **Cooldown** (`automation_reply_state`): at most one away reply
  per conversation per cooldown, and one reply per conversation
  per keyword rule per cooldown. The engine claims the slot
  atomically (insert, else conditional update) *before* sending,
  so concurrent webhook retries cannot double-send; a failed send
  releases the claim so the next message can retry.
- **Channel hooks** (minimal `[CUSTOM EDIT]` spots, all fail-safe —
  automation errors never break webhook acknowledgement/ingest):
  - WhatsApp webhook: after opt-keyword handling, only when no
    Flow/waiting automation consumed the message; a sent auto-reply
    suppresses the content-level upstream automation triggers + AI
    reply for that message (relationship triggers still fire).
    Sends via upstream `engineSendText` (bot message, no flow pause).
  - Facebook/Instagram sync: on inbound DMs (comments keep the
    existing comment-to-DM automation untouched).
  - TikTok sync / Website widget: the existing per-channel
    DM/FAQ rule runs first (specific wins); automation rules run
    only when it did not match.
- **Simulate box** in Settings: type a customer message + channel
  (+ optional time) and see what *would* be replied, using the
  hours on screen and the saved rules. Nothing is sent; cooldown
  and opt-out are live-only checks.
- **API**: `GET /api/automation-rules` (viewer+),
  `POST` actions `save-settings` / `save-rule` and `DELETE ?id=`
  (owner/admin). Pre-088 the GET returns defaults +
  `pendingMigration: true` and writes return 503, so PR previews
  (which share the live DB) degrade gracefully.

## Why new tables (not `comment_automation_rules`)?

Migration 082's table is comment-to-DM shaped: one keyword, a
single non-WhatsApp channel, optional `post_id` + public reply.
These rules are DM-shaped: many keywords, exact/contains, scope
all-or-one of five channels including WhatsApp, cooldowns.
Reusing it would mix two semantics in every per-channel rules
list and risk double-firing. The old table keeps doing
comment-to-DM (FB/IG) and per-channel FAQ (TikTok/Website);
precedence above prevents double replies where both could fire.

## Limitations

- No channel is connected yet (WhatsApp/Meta/TikTok backend
  connects are deferred), so sends are code-complete but unproven
  against a live account. Website chat works as soon as the
  widget snippet is installed + migration 088 is applied.
- Opt-out can only be checked when the conversation is linked to
  a CRM contact (always true on WhatsApp; IG/TikTok create
  contacts; Facebook usually has none, Website only after
  name/phone capture).
- `contains` is a plain substring match (`price` also matches
  inside a longer word) — use **exact** when that matters.
- Away/keyword replies are free-form text, so they only send
  inside the channel reply window (a just-arrived message is
  inside it; a delayed/replayed old one is not). No template
  fallback outside the WhatsApp 24h window.
- Simulate does not check cooldown/opt-out (needs live state).

## Test

```bash
npx vitest run src/features/automation-rules/
```

Covers hours/timezone/overnight/24h-day, keyword exact/contains/
scope, reply windows (24h/48h/none), cooldown, precedence + gates
(echo/opt-out/STOP/stale window), validation, and the engine's
atomic claim / release-on-failure / pre-migration no-op with a
fake DB.

After merge (migration 088 auto-applies): Settings → Automation
rules → set hours + away message → add a `দাম, price` rule →
Simulate `দাম কত?` → then test on the Website widget (or a dummy
contact once a channel is connected) outside hours: first message
gets the away/keyword reply, a second one inside the cooldown
gets nothing.
