<!-- [CUSTOM — Angkon's fork] -->
# Website live chat (Phase 2 #3)

Self-built chat widget for the shop website (miyardokan.com) —
**no Meta/TikTok approval, free**. Visitor messages from the
site, staff reply from the CRM Website inbox, name+phone
capture creates a CRM contact for WhatsApp follow-up.

**Status: code setup only.** The snippet is NOT installed on
miyardokan.com yet — that is a separate go-live step Angkon
approves later (steps below).

## How it works

- `public/chat-widget.js` — vanilla JS widget, one-line install:
  `<script src="https://crm.miyardokan.com/chat-widget.js" data-site-key="wsk_..." async></script>`
  Brandable color/title/greeting come from Connections → Website chat; visitor id
  in localStorage; polls every 4s while open; sends the page/
  product URL as context.
- `POST/GET /api/website/widget/<siteKey>` — PUBLIC API (no
  login). Locks: site key must exist + be enabled, Origin must
  pass the per-site **domain allowlist** (CORS), per-IP+key rate
  limits (session 20/min, message 30/min, poll 120/min), spam
  guard (honeypot field, 2000-char cap, >3 links rejected).
  The site key is public by design (it sits in page HTML).
- Migration `085_website_chat.sql`: `channel_integrations.config`
  JSONB (title/greeting/color/allowedDomains/requireContact;
  `external_id` = site key) + `channel_conversations.page_url`.
  Conversations/messages reuse the 082 channel tables
  (`channel='website'`); FAQ rules reuse
  `comment_automation_rules` (`channel='website'`).
- Greeting shows as a LOCAL widget bubble. **No CRM thread is
  created by page load, polling, opening the chat, submitting
  name+phone, or staging an attachment** (2026-12-29 fix:
  greeting-only threads used to clutter the inbox). Name+phone
  are held in widget localStorage (`wacrm_chat_pending_contact`)
  and sent with the **first real message** — only then are the
  contact upserted, the conversation created, and the greeting
  stored ahead of the visitor's message. Returning visitors
  with a real thread keep their history and skip the form.
  Migration 102 deleted the old greeting-only threads (website,
  no contact, no inbound, greeting messages only).
- FAQ keyword rules answer instantly (e.g. "delivery" →
  delivery time + COD).
- Name+phone capture (toggleable, default on): contact upsert
  by normalized phone, linked to the conversation. Without it
  messages are blocked when `requireContact` is on.
- CRM: sidebar **Website** inbox (conversations, page URL
  context, reply — no window limit, visitor reads on next
  poll) + FAQ rule CRUD; Connections → **Website chat** (admin):
  title/greeting/color, allowed domains, capture toggle, site
  key + snippet, regenerate key (old snippet dies instantly),
  enable/disable, last event.

## Go-live steps (later, Angkon's call)

1. Connections → Website chat: save settings (generates site key
   + snippet), set Allowed domains to the shop domain.
2. **Cloudflare Access bypass** for `/chat-widget.js` and
   `/api/website/widget/*` (like the webhook bypasses) —
   otherwise visitors get the Access login instead of the widget.
3. Paste the snippet into the shop site before `</body>`
   (WordPress footer/theme customizer).
4. Test: open shop → chat → name+phone → message → appears in
   Website inbox → reply → visitor sees it; FAQ keyword test;
   contact created with the phone.

## Limitations

- Visitor must return to the site to read replies (no push) —
  phone capture + WhatsApp follow-up covers this.
- Polling (4s), not realtime websockets — fine for shared
  hosting scale; in-memory rate limit is per-instance.
- Text only (no images/files) in v1.
- Empty allowed-domains = widget works on any site; set the
  shop domain before go-live.

## Tests

`npx vitest run src/features/website-chat/logic.test.ts`
(site key/visitor validation, domain allowlist incl.
subdomains, config parsing, phone, spam guard, page URL).


## 2026-12-29 live fix (contact_required)

First live test: widget rendered but sending reset to the
name/phone form. Cause: `captureContact` used exact `phone =`
lookup (missed `+6012…` vs `6012…`), insert hit the UNIQUE
(account_id, phone_normalized) index and silently returned
null; owner fallback also used `profiles.id` instead of
`profiles.user_id` (auth id) for `contacts.user_id`. Fix:
shared `findExistingContact` dedupe + unique-violation retry,
`profiles.user_id` fallback, conversation-link error check,
session returns `contact_save_failed` instead of ok, widget
only enters chat mode when server confirms `hasContact`.
Regression tests: `sync.test.ts`.
