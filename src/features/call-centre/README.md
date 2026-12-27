# Call Centre Lite — [CUSTOM — Angkon's fork]

Click-to-call + call logging + callback queue for order
confirmation. **No PBX / no telephony provider is connected** —
staff dial from their own phone and log the outcome in the CRM.
Registry: `CUSTOM-FEATURES.md` row 29. Migration:
`supabase/migrations/093_call_logs.sql` (093 was pre-allocated
while sibling features 087–092 were built in parallel; apply
migrations in numeric order — this one has no dependency on them).

## How staff use it (example)

1. A WooCommerce/manual order arrives as **pending**. Staff open
   the order → **Call to confirm** section → tap **Call**
   (`tel:` link opens the phone dialler), or **WhatsApp**
   (`wa.me` opens the chat — WhatsApp has no public "start call"
   deep link, so tap the call icon inside the chat), or
   **Copy number**.
2. After the call, tap **Call to confirm** → tap one outcome chip:
   Confirmed / No answer / Busy / Wrong number / Callback later /
   Cancelled by customer / Other. Add a note, duration, or a
   recording link if wanted → **Save call log**.
3. **Confirmed + order still pending:** the dialog shows a ticked
   "Move this order to Confirmed" checkbox. Saving with it ticked
   moves the order pending → confirmed (same status flow as the
   status buttons, incl. stock decrement). Untick it to log the
   call without changing the order. Nothing ever confirms
   automatically without that staff click.
4. **No answer / Busy / Callback later:** the dialog offers a
   callback time (default +2 hours; required for Callback later).
   The order stays pending and the customer lands in the callback
   queue.
5. **Calls page** (sidebar): callbacks due today + overdue first
   (with Call/WhatsApp/copy + log + Done), upcoming callbacks,
   today's counts, confirmation rate today / 7 days
   (confirmed ÷ total calls), per-agent table (calls + confirmed +
   rate, today and 7 days), recent calls filtered by outcome/agent.
6. **Dashboard** shows a callbacks-due widget only when something
   is due (nothing pre-migration or when the queue is clear).
7. Call history timeline lives on the contact (Contacts → contact
   → Calls tab), the inbox contact panel, and each order's detail.

## Data model

`call_logs`: account_id, contact_id (nullable), order_id
(nullable), agent_id + agent_name snapshot, direction in/out,
outcome (7 values above), note, duration_seconds (optional),
recording_url (optional pasted link), callback_due_at +
callback_done_at (open callback = due set, done empty),
created_at/updated_at. Composite same-account FKs to contacts and
orders; deleting a contact/order keeps the log (SET NULL) so agent
stats stay true. RLS: viewer read, agent+ write (like orders).

Phone links: stored numbers are normalized (spaces/dashes removed,
`00` → `+`). `tel:` also dials local numbers (017…) fine.
`wa.me` needs the country code in the stored number — a local-only
number will not resolve on WhatsApp. Contacts with no phone
(IG/TikTok-only) show a "no number" note instead of dead buttons.

## Recording links

Paste-only: if staff record on their phone (recorder app, Drive,
etc.), paste the https link into the log; history shows a
"Recording" open/play link. No upload, no provider storage.

## Future: real PBX/provider integration (NOT built)

When call volume justifies it, a provider can plug into the same
`call_logs` table — no schema change needed for the basics:

- **Twilio / Exotel-style cloud telephony:** browser softphone or
  click-to-call API, webhooks auto-create call_logs rows with
  duration + recording_url filled by the provider; staff only pick
  the outcome. Needs: provider account + credentials in Hostinger
  env vars (never in code), a webhook route with signature
  verification, per-minute call costs, and (for BD/MY numbers)
  local number rental + KYC.
- **Local SIP / PBX (e.g. Asterisk/FreePBX on a VPS):** cheapest
  per-minute via a SIP trunk, but you run/maintain the PBX,
  recordings storage, and trunk compliance yourself.
- **WhatsApp Business Calling API** (Meta): if/when available for
  the connected number, calls could happen inside the CRM; until
  then wa.me + manual log is the honest route.

Deliberately none of that is in this feature: no provider code, no
credentials, no extra monthly cost.

## Pre-migration behaviour

PR previews share the live DB, so before merge the `call_logs`
table does not exist: Calls page / history show a friendly
"activates after merge (migration 093)" note, the dashboard widget
renders nothing, saving a log shows the same note, and
click-to-call buttons work regardless.

## How to test

Unit: `npx vitest run src/features/call-centre/logic.test.ts`
(outcome/rate math, callback due logic, phone link formats).

After merge (dummy data): create a pending dummy order with a
phone → order detail → Call buttons dial/copy → Call to confirm →
No answer + callback in 5 minutes → order stays pending, callback
appears on Calls page + dashboard → log Confirmed with the
checkbox ticked → order becomes Confirmed, stock decrements →
Calls page stats/rate update → filter by outcome/agent → mark a
callback Done → it leaves the queue. Viewer login: history
visible, no log buttons.
