<!-- [CUSTOM — Angkon's fork] -->
# Phone input — auto country code

People type only their local number; the country selector (or the
visitor's detected country) supplies the dial code. Everything is
stored E.164-style: `012-345 6789` (Malaysia) → `+60123456789`,
`01712345678` (Bangladesh) → `+8801712345678`. Typing the code
yourself (`+880…`, `880…`, `+60…`) never doubles it, and a trunk
`0` after a typed code is dropped.

## Where it is used

- **Website chat widget** (`public/chat-widget.js`) — selector
  preselected from the visitor's country: the widget API returns
  `countryCode` from Cloudflare's `cf-ipcountry` header (fallback
  Malaysia +60). The server re-normalizes on session capture, so
  the stored contact is E.164 even if the widget is bypassed.
- **Contacts** — create/edit form and contact detail edit.
- **Orders** — new-customer phone on order create.
- **Templates** — call-button phone number.
- **CSV contact import** — "Local numbers are from" selector
  (default Malaysia); local rows get that dial code, `+880…`
  rows stay untouched.

Broadcasts, manual-select and call centre pick existing contacts
(no number typing), so they need no input. WooCommerce checkout
on the shop site is WordPress, not CRM — unchanged here.

## Files

- `logic.ts` — pure normalization/split/country choices (reuses
  upstream `PHONE_COUNTRIES`; Malaysia +60 and Bangladesh +880
  pinned first, flag emoji from region code, no new dependency).
- `phone-input.tsx` — selector + local-number field; parent
  receives the E.164 value.
- `logic.test.ts` — MY/BD local, typed-code, trunk-zero, split.

## Test

`npx vitest run src/features/phone-input/logic.test.ts`
Live: website chat with `012-345 6789` → CRM contact
`+60123456789`; Contacts → Add with `01712345678` + Bangladesh
selected → `+8801712345678`.

Selector is Google-style (2026-12-29): flag image + country name + dial code with search; Malaysia/Bangladesh pinned. Same picker in the website chat widget.
