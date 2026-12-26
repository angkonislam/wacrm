# Manual-select broadcast (custom feature)

**What:** Broadcast to individually hand-picked customers. Upstream
wacrm audiences were only: all contacts, tags, custom-field filter, or
CSV import. This feature adds a fifth audience type — **manual** — so
Angkon can tick individual customers from the list and message exactly
them, together or separately.

Added 2026-12-25. Registered in `CUSTOM-FEATURES.md` (feature #2).
Everything in this folder is custom; the small wiring edits inside
upstream files are marked `// [CUSTOM EDIT]`.

## The two entry points

1. **Broadcast wizard — "Pick Contacts"**
   Broadcasts → New → choose template → audience step → "Pick
   Contacts". Shows `manual-contact-picker.tsx`: a searchable list
   (name + phone) with a checkbox per contact, select-all-visible,
   clear, and a selected count. At most 200 rows render at once;
   searching narrows the list.
2. **Contacts page — "Message selected (n)"**
   Tick contacts in the Contacts list; the bulk-action bar shows
   "Message selected (n)", which deep-links to
   `/broadcasts/new?contacts=<id,id,...>` and opens the wizard with
   the manual audience preselected.

## How it works end-to-end

- **State:** the wizard's `AudienceConfig` gains
  `type: 'manual'` + `contactIds: string[]`
  (`src/lib/broadcast-audience.ts`). The picker component only edits
  that id list; it holds no selection state of its own.
- **Deep link:** `src/app/(dashboard)/broadcasts/new/page.tsx` reads
  `?contacts=`, dedupes/trims ids (capped at 1000), and seeds the
  wizard state. A `Suspense` wrapper was added because
  `useSearchParams` requires one in production builds.
- **Validation (important):** ids arriving from the client (picker
  state or a hand-typed URL) are **never trusted**. At recipient-count
  and send time, `src/lib/broadcast-audience.ts` re-checks every id
  against contacts visible to the caller's account (RLS-scoped
  query); unknown/foreign ids are dropped. Exclude-tag and country
  filters still apply on top of the manual selection.
- **Persistence:** `src/hooks/use-broadcast-sending.ts` stores
  `contactIds` inside the existing `broadcasts.audience_filter` JSONB
  column. **No database migration** was needed, and drafts/scheduled
  broadcasts keep the selection.
- **Review step:** `step4-schedule-send.tsx` labels the audience
  "Manually picked contacts".
- **i18n:** keys added to all four locale files
  (`messages/en.json`, `ko.json`, `pt.json`, `es.json`) — a parity
  test requires all locales to have the same keys.

## Files

Custom (this folder):

- `manual-contact-picker.tsx` — the checkbox picker UI
- `README.md` — this file

Upstream files edited (each marked `// [CUSTOM EDIT]`):

- `src/lib/broadcast-audience.ts` (+ `.test.ts`) — `'manual'` audience
  type, resolution/count with account-visibility validation
- `src/components/broadcasts/step2-select-audience.tsx` — "Pick
  Contacts" option + picker wiring + validity check
- `src/components/broadcasts/step4-schedule-send.tsx` — review label
- `src/app/(dashboard)/broadcasts/new/page.tsx` — `?contacts=` deep
  link, Suspense wrapper, contactIds through send/draft
- `src/hooks/use-broadcast-sending.ts` — persist contactIds in
  `audience_filter` JSONB
- `src/app/(dashboard)/contacts/page.tsx` — "Message selected (n)"
  bulk-bar button
- `messages/{en,ko,pt,es}.json` — UI strings (all locales)

## How to test

Unit tests (audience resolution/validation):

```bash
npx vitest run src/lib/broadcast-audience.test.ts
```

Manual test **without WhatsApp connected** (current state — no Meta
number, no approved templates, so the wizard's template step gates a
full send):

1. Add 3–4 dummy contacts (fake names/numbers) on the Contacts page.
   ⚠️ PR previews share the live database — dummy data only, never
   real sends from a preview.
2. Tick 2 of them → the bulk bar should show "Message selected (2)".
3. Click it → the broadcast wizard opens; at the audience step,
   "Pick Contacts" is selected with those 2 ticked and the count
   showing 2.
4. Alternatively: Broadcasts → New → audience step → "Pick Contacts"
   → search, tick/untick, select-all-visible, clear; watch the count.
5. The flow stops at needing an approved template — that is expected
   until WhatsApp/Meta is connected. A real end-to-end send is still
   untested.

## Upstream-sync notes

If upstream changes the broadcast wizard or audience code, re-apply
the `[CUSTOM EDIT]` spots listed above and re-run the unit test +
manual steps. If upstream ever ships its own manual picker, prefer
upstream and retire this feature (log it in CUSTOM-FEATURES.md).

## Limitations

- Full send still needs WhatsApp connected + a Meta-approved template.
- Picker shows up to 200 contacts at a time — search to narrow.
