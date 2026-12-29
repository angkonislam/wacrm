# Inbox (all platforms) + WhatsApp rename + customer details (2026-12-29)

- Sidebar **Inbox → WhatsApp** (that panel was always WhatsApp-only;
  route `/inbox` unchanged, unread dot unchanged).
- **Omni Inbox** (`/omni`, sidebar under Dashboard): every platform
  chat in one latest-first list — WhatsApp, Facebook, Instagram,
  TikTok, Website, Email — with platform icon/badge, unread count,
  channel filter chips and search (name/phone/message). Clicking a
  row opens that channel's own panel deep-linked (`?c=<id>`; WhatsApp
  already supported it, channel pages auto-open once via
  `useDeepLinkConversation`). Separate panels unchanged.
- **Customer details** in channel conversation headers: phone
  (tap-to-call), email, and for Website the page chatted from.
  Website list rows also show the phone. Data comes from the linked
  CRM contact (`contact:contacts(name, phone, email)` join added to
  each channel conversations API).

No migration. API: `GET /api/omni/conversations` (viewer+, account
scoped; WhatsApp from `conversations`, others from
`channel_conversations`; missing channel tables degrade to
WhatsApp-only instead of erroring).

Test: `npx vitest run src/features/omni-inbox/logic.test.ts`, then
live: Omni list shows website chat with phone, click opens Website
panel with that conversation + phone/page in header; sidebar reads
WhatsApp; check desktop + mobile widths.

- **Resizable panels** (`resizable-panels.tsx`, 2026-12-29): drag the
  divider beside the list/details panel in WhatsApp, every channel
  and Inbox to widen/narrow; widths clamp (left 220–560, right
  220–520), persist in localStorage `wacrm:panel-widths`, double-click
  a divider resets. Desktop only; mobile stacking unchanged.
