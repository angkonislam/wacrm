# AI Sales Agent — [CUSTOM — Angkon's fork]

Feature 6 of 8 (2026-12-27), registry row 28, migration **092**
(pre-allocated in the batch: 087 labels PR #20, 088 automation
rules PR #21, 089 reports, 090 email, 091 PWA, 092 this).

Catalog-grounded AI sales replies for WhatsApp + Facebook +
Instagram + TikTok + Website chat, with order-taking in chat and
human handover.

## ⚠️ Safety first: OFF by default, costs money when on

- **Off at every level**: account toggle off, every per-channel
  toggle off, mode defaults to **draft** (AI writes, staff
  reviews and sends). No settings row = off. Merging this PR
  changes nothing until an admin turns it on.
- **Auto-send** needs ALL of: account on + that channel on +
  mode = auto + provider key configured + conversation not
  paused + inside the reply window (WhatsApp/FB/IG 24h, TikTok
  48h) + customer not opted out.
- **💸 Cost warning**: every AI turn (auto reply, draft, test
  box) calls the provider and costs tokens on **your** key.
  Per-conversation daily turn cap + cooldown are in Settings;
  usage (calls/tokens, cost estimate if priced) is logged in
  Settings → AI agent → Usage.

## Key setup (env only — never in the CRM)

Set in Hostinger → Environment Variables (names only here):

| Env var | Required | Default |
| --- | --- | --- |
| `AI_AGENT_API_KEY` | ✅ for any AI call | — |
| `AI_AGENT_BASE_URL` | no | `https://generativelanguage.googleapis.com/v1beta/openai` (Gemini OpenAI-compatible) |
| `AI_AGENT_MODEL` | no | `gemini-2.5-flash` |
| `AI_AGENT_PRICE_PER_1K_TOKENS_USD` | no | unset = no cost estimate shown |

Any OpenAI-compatible chat-completions provider works. Admin can
override **model + base URL** in Settings → AI agent; the key
stays env-only and is never stored or shown. This is separate
from the upstream AI assistant (`/agents`, BYO key in DB) — when
the sales agent is enabled for WhatsApp it owns the turn and the
upstream auto-reply stands down, so customers never get two AI
replies. Recommendation: keep upstream auto-reply off.

## How it works

1. **Precedence**: deterministic responders first — WhatsApp
   flows/automations (keyword/away), FB/IG comment keyword
   rules, TikTok DM keyword rules, website FAQ rules. (When
   automation-rules PR #21 merges, its keyword/away rules keep
   this precedence; an active keyword/new-message automation
   also makes the sales agent stand down on WhatsApp.)
2. **Grounding**: the system prompt is built ONLY from this
   account's active product catalog (name/SKU/price/stock/
   category/description, max 100), the shop rules the admin
   wrote (delivery charge, COD, hours, language), and this one
   conversation's last 12 messages. Hard guardrails: never
   invent price/stock/discount, unknown → "will check" +
   handover, never other customers' data, no payment link
   unless configured in Settings. Deterministic post-checks
   reject replies quoting non-catalog amounts or unconfigured
   links — prompt alone is not trusted.
3. **Language**: mirror the customer (Bangla / English /
   Banglish) or force one in Settings.
4. **Draft mode**: inbound AI reply is stored as a pending draft;
   staff see "Insert AI draft" in the inbox composer, edit, send
   themselves. Staff can also generate a draft on demand on any
   channel (account toggle on) even when auto-send is off.
5. **Order taking**: AI collects name/phone/address/items
   (catalog items only, stock-checked, phone validated). It
   sends a server-computed summary and only after the customer
   explicitly confirms in a later message creates a **pending**
   order (`source=ai-agent`, channel in the note, COD, discount
   always 0) and alerts staff. Unsure/invalid → handover, no
   order. Same order fingerprint never duplicates. In draft
   mode the pending order is still created on customer
   confirmation (staff verify it in Orders); only the
   acknowledgement reply waits as a staff draft.
6. **Handover**: complaint/refund/angry/human keywords (EN/
   Bangla/Banglish, editable), model handover, low confidence
   (<0.5), guardrail violation, or order-validation failure →
   AI pauses for that conversation (`ai_paused` + reason),
   staff get a notification, one-tap **Resume AI** in the
   inbox. Optional takeover timer auto-resumes after N minutes.
7. **Limits**: per-conversation cooldown + max AI turns/day,
   provider timeout 15s, any provider/DB error = no reply,
   human flow unaffected, webhook ack never breaks. Echo/own
   messages never trigger it; opted-out contacts never get AI
   replies; a human-assigned WhatsApp thread gets no auto-send.
8. **Settings → AI agent** (owner/admin): toggles per channel,
   draft/auto, shop rules, handover keywords, test box
   (simulate a customer message → draft + grounding, sends
   nothing, works while OFF for testing), usage log.

## Schema (migration 092)

- `ai_agent_settings` — one row/account, admin write / viewer read.
- `ai_conversation_state` — pause/draft/collected-order per
  conversation (channel + conversation id), agent+ write.
- `ai_usage_log` — **already existed upstream (033)**; 092
  extends it (channel/source/outcome/estimated cost, wider mode
  check) instead of duplicating.
- `orders.source` gains `ai-agent`; `notifications.type` gains
  `ai_handover`/`ai_order` (+ channel conversation link).

Pre-migration / no-key: everything degrades to OFF gracefully.

## Files

- `logic.ts` — pure gates/prompt/parse/guardrails/order validation
- `provider.ts` — OpenAI-compatible call, env config, SSRF guard, timeout
- `server.ts` — dispatch, draft/test, handover, order creation, usage
- `settings-panel.tsx`, `draft-button.tsx` — Settings + inbox UI
- `src/app/api/ai-sales-agent/` — settings / draft / test / state APIs
- Hooks (`[CUSTOM EDIT]`): WhatsApp webhook, FB/IG/TikTok/website
  sync, all five inbox composers, settings sections/page.

## How to test

```bash
npx vitest run src/features/ai-sales-agent/   # mocked provider, fake DB
npm run lint && npm run typecheck && npm run build
```

Manual (after merge + migration, dummy data only): set
`AI_AGENT_API_KEY` in Hostinger env → Settings → AI agent →
test box with a price question (check grounding) → enable
account + one channel in **draft** mode → message from a dummy
customer → insert draft in inbox, send yourself → only then
consider auto mode on one channel. Test handover with
"refund" and resume from the inbox. Never test auto-send on
real customers first.

## Limitations

- Catalog prompt capped at 100 active products (token cost);
  larger catalogs need retrieval — not built.
- Price guardrail checks currency-marked amounts; a bare number
  without currency/RM/৳ can slip past the deterministic check
  (prompt + draft review are the backstop — another reason to
  start in draft mode).
- Order summary/confirmation texts are English; the model's own
  replies mirror the customer.
- FB/IG/TikTok webhook acks wait for the AI turn (15s timeout
  cap; replays dedupe on message id, so no double reply).
- Usage cost estimate needs `AI_AGENT_PRICE_PER_1K_TOKENS_USD`;
  provider prices are never guessed.
