# Canned Responses (Chatwoot-gap #1, 2026-12-26)

Saved replies with a `/shortcut`, usable in every inbox. First of the
six Chatwoot-gap features Angkon approved one by one (canned →
labels/assign → automation rules → reports → email → mobile PWA).

## How it works

- **No new table.** Upstream already had `quick_replies` (text +
  interactive snippets, Settings → Quick replies, WhatsApp composer
  picker). Migration **086** adds `shortcut` (unique per account,
  case-insensitive) + `usage_count` to it. Text rows = canned
  responses; interactive rows keep `shortcut NULL`.
- **Settings → Quick replies**: shortcut field on text snippets,
  usage count shown, **Add examples** button seeds Bangla+English
  examples (দাম/price, ডেলিভারি/delivery, cod, order) — only missing
  shortcuts are added, safe to click twice.
- **`/` picker** (`picker.tsx`): in WhatsApp, Facebook, Instagram,
  TikTok and Website reply composers, typing `/` at the start opens
  a searchable list (shortcut/title/body, most-used first). Click
  inserts the body as **editable text — never auto-sends** — and
  bumps `usage_count`. A space after the query closes the picker.
- API: `GET /api/canned-responses` (text rows, most-used first;
  empty list pre-086 so previews don't crash),
  `POST /api/canned-responses` (seed examples, agent+),
  `POST /api/canned-responses/[id]/use` (usage bump, account-scoped).
  Shortcut create/edit goes through upstream
  `/api/quick-replies` (marked `[CUSTOM EDIT]`).

## Limitations

- Picker triggers only when the composer starts with `/query`
  (not mid-sentence).
- Usage bump is read-then-write (tiny race, count is approximate).

## Test

`npx vitest run src/features/canned-responses/logic.test.ts`

After merge: Settings → Quick replies → Add examples → open any
inbox, type `/দাম`, click → text inserted, edit, send manually.
