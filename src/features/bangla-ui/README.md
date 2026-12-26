<!-- [CUSTOM — Angkon's fork] -->

# Bangla UI (roadmap #5)

Full Bangla (`bn`) locale for the whole CRM: `messages/bn.json`
mirrors `messages/en.json` key-for-key (2,762 strings, every
namespace incl. Orders/Courier/Payment/WooCommerce/manual-select/
currency). Language is everyday shop-staff Bangla; words staff
actually say in English stay English (Order, COD, WhatsApp,
Dashboard, Broadcast, Template, Tracking, Delivery, …). Numbers
stay Latin digits.

## How language selection works (upstream design)

Upstream wacrm has **no in-app language switcher** — the locale is
fixed at build time by `NEXT_PUBLIC_APP_LOCALE` (en/pt/es/ko,
now + bn). Default stays `en`; merging this feature changes
nothing on the live site by itself.

**To switch the live site to Bangla:** Hostinger → the wacrm app →
Environment Variables → set `NEXT_PUBLIC_APP_LOCALE=bn` → redeploy.
Set it back to `en` (or delete it) + redeploy to return to English.
One deployment = one language for everyone; per-user language
would need an upstream-level change (cookie-based locale) — future
work if staff need mixed languages.

## Wiring (all `[CUSTOM EDIT]` marked)

- `messages/bn.json` — the catalogue (new file).
- `src/i18n/request.ts` — `bn` in SUPPORTED_LOCALES.
- `next.config.ts` — `bn` accepted for the `@app-messages` alias
  (server-side translator catalogue).
- `src/lib/i18n/translate.ts` — `bn` accepted outside React.
- `src/lib/i18n/format-locale.ts` — `bn` → `bn-BD` number/money/date
  formatting.
- `src/i18n/messages.test.ts` — parity test now covers `bn`
  (every en key, no extras, same ICU placeholders/tags).
- Font: Inter has no Bengali glyphs. `src/app/layout.tsx` loads
  Hind Siliguri (bengali subset only) as `--font-bengali`;
  `src/app/globals.css` `--font-sans` stack is Inter → Hind
  Siliguri → system, so Latin stays Inter and Bangla renders in
  Hind Siliguri. Loads on every locale (small subset, cached).

## Adding strings later

Golden rule updated: any new UI string goes into **all five**
files `messages/{en,ko,pt,es,bn}.json` — the parity test fails
otherwise. Translate bn properly; ko/pt/es may carry English
fallback text temporarily if needed (note it in the PR).

## Test

- `npx vitest run src/i18n/messages.test.ts` (parity + placeholders).
- After merge + env switch + redeploy: login page, sidebar, Orders,
  Settings read in Bangla; dates/money in bn-BD format; switch back
  to en to confirm nothing broke.

## Limitations

- One language per deployment (build-time env), no per-user switcher.
- ko/pt/es strings for newer custom features are English fallback until translated.
