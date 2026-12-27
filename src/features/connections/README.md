# [CUSTOM — Angkon's fork] Connections hub

One page — **Connections** (`/connections`, sidebar above Settings) —
listing every external connection in one place, so setup no longer
means hunting through the long Settings list. Angkon's request
2026-12-27: name it just "Connections", real brand icons, click a
card to open that connection's setup page.

## Cards (9)

WhatsApp, Facebook, Instagram, TikTok, Website chat, Email,
WooCommerce, AI Agent, Notifications. (Facebook and Instagram are
separate cards because they have separate setup sections — the
approved 8-item list counted them together.)

Each card shows:

- the real brand icon in brand colours (inline SVG in `icons.tsx`:
  WhatsApp green, Facebook blue, Instagram gradient, TikTok black,
  WooCommerce purple "Woo"; website globe, email envelope, AI Agent
  keeps the existing Bot icon, notifications a bell),
- status: **Connected** (green) / **Turned off** (amber, configured
  but disabled) / **Not connected** (grey),
- last activity date when known (last webhook event, WhatsApp
  connected date, push device last used), else "No activity yet",
- a non-secret detail when available (Page/account name, store URL,
  from-address, push device count).

Clicking a card opens that setup panel **inside Connections**
(`/connections?setup=…`; Notifications → `setup=mobile`, back link
to all cards) — see Dedupe below. Nothing about the setup flows
themselves changed. Mobile layout is a 2-column grid
(3 columns on large screens).

## How status is derived

`GET /api/connections` (viewer+, read-only) aggregates the existing
tables — no new migration, no secrets returned (tokens/secrets are
read only as has* booleans):

| Card | Configured when | Turned off when |
| --- | --- | --- |
| WhatsApp | `whatsapp_config` has phone_number_id + token | status = disconnected |
| Facebook / Instagram / TikTok | `channel_integrations` row has token + external id | enabled = false |
| Website chat | site key generated (external_id) | enabled = false |
| Email | from-address + (Resend secret/key or SMTP host+password) | enabled = false |
| WooCommerce | webhook secret generated | enabled = false |
| AI Agent | `AI_AGENT_API_KEY` env present | agent toggle off |
| Notifications | VAPID env present | this user has no subscribed device |

Missing tables (pre-migration) degrade to "Not connected" instead of
erroring. Pure catalogue/state logic lives in `logic.ts` and is
unit-tested (`logic.test.ts`).

## Test

```bash
npx vitest run src/features/connections/logic.test.ts
```

After merge: sidebar → Connections → 9 cards with brand icons;
everything not yet connected shows grey "Not connected"; tap any
card → its setup opens inside Connections; check on phone (2 columns).


## Dedupe (2026-12-27)

Angkon flagged setup appearing in both Connections and Settings.
Now setup panels render **inside Connections** (`/connections?setup=whatsapp`
etc., back link to all cards), the Settings rail no longer lists
WhatsApp/Facebook/Instagram/TikTok/Website/Email/WooCommerce/AI
Agent/Mobile, and old `/settings?tab=<connection>` deep links
redirect to the Connections setup view. Non-connection settings
(profile, templates, labels, automation rules, backup, …) stay in
Settings.
