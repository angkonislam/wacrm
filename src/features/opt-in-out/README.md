<!-- [CUSTOM — Angkon's fork] Opt-in/Opt-out (roadmap #6) -->

# Opt-in / Opt-out (roadmap #6)

Protects the WhatsApp number: people who said "stop" never get
marketing broadcasts again, so they don't block/report the number and
drag down its quality rating.

## Why (Meta policy, simple version)

- **Marketing messages need permission (opt-in).** Sending offers to
  people who never agreed gets blocks and reports; Meta lowers the
  number's quality rating and can restrict or ban it.
- **STOP must be honoured.** If a customer replies STOP, marketing to
  them must stop. This feature records that and enforces it.
- **Order/service updates are different.** A Utility template (order
  confirmed, delivery update, OTP) and normal replies inside the
  24-hour service window are not marketing — opt-out does **not**
  block those.
- **Buying is not consent.** An order (manual or WooCommerce) does not
  make someone opted-in. New contacts start as **unknown**.

## How it works

- Migration `079_contact_opt_in.sql` adds to `contacts`:
  `marketing_opt_in` (`unknown` / `opted_in` / `opted_out`, default
  `unknown`), `opt_in_at`, `opt_out_at`, `opt_in_source`
  (`manual` / `import` / `keyword` / `order` / `website`),
  `opt_out_reason`. Existing contacts RLS applies (viewer reads,
  agent+ writes) — no new table.
- **Broadcast hard rule** (`src/lib/broadcast-audience.ts`): for a
  Marketing template — and for unknown/missing category, the safe
  default — opted-out contacts are always excluded, for **every**
  audience type: all contacts, tags, custom field, CSV, and the
  manual-select picker. The wizard (audience step + review step)
  shows "N opted-out contacts excluded from this marketing
  broadcast". Utility/Authentication templates are not blocked and
  the wizard says so. Broadcast resume/retry
  (`src/lib/whatsapp/broadcast-resume.ts`) re-checks at send time and
  stamps newly opted-out recipients failed instead of sending.
- **Keywords** (`keyword.ts`, hooked into the WhatsApp webhook): a
  whole incoming message of `STOP` / `UNSUBSCRIBE` / `OPT OUT` /
  `বন্ধ` / `বন্ধ করুন` opts the contact out (source `keyword`);
  `START` / `YES` / `OPT IN` / `হ্যাঁ` opts back in. Whole-message
  only — "please stop sending offers" does nothing. Case, extra
  spaces and trailing punctuation are ignored. No auto-reply is sent
  (that needs an approved template / 24h-window handling; add later
  once WhatsApp is connected — a keyword automation can also reply).
  WhatsApp is not connected yet, so this is logic + unit tests +
  the documented webhook hook until then.
- **Contacts UI**: Marketing badge column, opt-in status filter,
  stats line (opted in / out / unknown) for broadcast planning, row
  menu toggle, bulk "Opt in/out selected" (source `manual`), and in
  the contact detail sheet a Marketing messages panel with badge,
  source, dates, reason and agent toggle buttons. The manual-select
  broadcast picker badges opted-out contacts.
- **Creating contacts/orders**: optional "Customer agreed to
  marketing messages" checkbox (contact form: source `manual`;
  order form: source `order`). Only tick it if they really agreed.
  WooCommerce-synced customers stay `unknown`.
- **CSV import**: optional `marketing_opt_in` (or `opt_in`) column,
  `yes/no/true/false/1/0/opted_in/opted_out/হ্যাঁ/না` (source
  `import`). Applies to newly imported contacts only — import never
  overwrites an existing contact's consent. Unrecognised = unknown.
- **i18n**: `OptInOut` namespace in all five locales. en + bn are
  translated (bn = simple staff Bangla, English terms kept);
  ko/pt/es currently carry the English text as fallback.

## Pre-merge behaviour

PR previews share the live DB but migration 079 applies only on
merge. Until then: badges read "Unknown", stats hide, toggles/bulk/
filter show "Opt-in will activate after this update is merged",
import retries without the opt-in fields, the picker loads without
badges, and broadcasts behave exactly as before (nobody is recorded
opted-out yet). Nothing errors.

## Limitations

- Consent is per contact/account (one WhatsApp number per account),
  not per campaign or per topic.
- `unknown` contacts are still included in marketing broadcasts
  (only explicit opt-outs are excluded). For Meta-policy safety,
  prefer broadcasting to opted-in contacts (filter on Contacts);
  a future "opted-in only" audience toggle can tighten this.
- Keyword opt-in via `YES` is whole-message only, but a customer
  answering "yes" to an unrelated question will be marked opted-in.
  Remove `yes` from `OPT_IN_KEYWORDS` in `logic.ts` if that bites.
- No auto-reply confirmation message yet (see Keywords above).
- Contacts filter: with a tag filter also active, the opt-in filter
  applies to the returned page (the tag RPC has no opt-in parameter).
- A broadcast already sending in the browser tab excludes opt-outs
  at audience-resolve time; someone opting out mid-send is caught by
  resume/retry, not by the in-flight tab.

## How to test

Unit: `npx vitest run src/features/opt-in-out src/lib/broadcast-audience.test.ts src/lib/contacts/parse-contact-csv.test.ts`

After merge (migration applies automatically), with dummy contacts:

1. Contacts page shows the stats line; mark a dummy contact
   opted-out (row menu or detail panel) → badge turns red.
2. Broadcasts → New → Marketing template → audience All / Pick
   Contacts including that dummy → count excludes them and the
   "excluded" line shows. Utility template → not excluded.
3. Bulk-select two dummies → "Opt in selected" → badges/stats update.
4. Import a CSV with `marketing_opt_in` yes/no → badges match.
5. Create an order with the agreed checkbox ticked → contact becomes
   opted-in, source Order. Unticked → stays unknown.
6. Keyword path needs WhatsApp connected: send STOP from a test
   number → contact opted-out, source Keyword; send হ্যাঁ → opted-in.
