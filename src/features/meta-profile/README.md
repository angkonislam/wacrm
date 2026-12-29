# Meta sender profile (Facebook + Instagram) — [CUSTOM]

Live-test fixes, 2026-12-30 (migration 103).

## What was wrong

- Sender name/photo was never fetched: DM ingest stored
  `display_name = null`, so the inbox showed the raw
  PSID/IGSID as the "name" and the contact was "Unnamed".
  Facebook customers never became CRM contacts at all.
- Reply failures were silent: Meta's rejection reason was
  discarded, bubbles only said "failed".
- Comment threads and DM threads share the table but not the
  ID namespace; replying in a comment thread with
  `recipient.id` is rejected by Meta.
- Browser voice notes (WebM/Opus) were sent as Meta `audio`
  attachments, which Meta rejects.
- Unread count used read-modify-write (race).

## What this does

- `logic.ts` — pure helpers: profile parsing, reply routing
  (DM vs comment private-reply vs blocked), 7-day private
  reply window, Graph error formatting. Unit-tested.
- `server.ts` — Graph profile fetch with the Page token
  (FB `first_name,last_name,profile_pic`; IG
  `name,username,profile_pic`), store name/avatar/username on
  the conversation, find-or-create the CRM contact
  (`contacts.facebook_id` / `instagram_id`, phone `''`),
  lazy backfill of name-less threads on inbox load (cap 5),
  atomic conversation touch via RPC. All fail-soft + logged.
- Reply routes surface Meta's error (`detail`) in the toast,
  store it on the failed bubble (`error_detail`), and log it.
- Comment threads: text reply goes via private reply
  (`recipient.comment_id`, 7-day window); attachments/voice
  are blocked with a clear reason (Meta limit).
- WebM voice sends as `file` attachment so it still arrives.

## Meta limits that remain

App is unpublished (development): profile reads and sends
work for app-role/test users under Standard access. Real
customers need Advanced access + App Review + Live mode;
until then Meta's rejection reason is shown in the UI
instead of failing silently.
