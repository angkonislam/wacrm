# PWA + Push Notifications (Chatwoot-gap #6)

<!-- [CUSTOM — Angkon's fork] -->

Install Miya'R Dokan CRM on the phone home screen like a real app,
and get push notifications for **new messages** (WhatsApp /
Facebook / Instagram / TikTok / website chat), **new orders**
(WooCommerce + manual) and **conversations assigned to you** —
even when the CRM tab/app is closed. No Play Store, no native app.

## How it works

- **Installable PWA** — `public/manifest.webmanifest`
  (name “Miya'R Dokan CRM”, `display: standalone`,
  `start_url: /dashboard`, theme/background `#020617` matching the
  upstream theme) + `public/sw.js` service worker +
  `public/offline.html` fallback. Icons are the existing logo
  (`public/logo-icon.svg`, declared `any` + `maskable`).
  - ⚠️ Icon note: the logo SVG embeds a 256×256 PNG. Chrome's
    install prompt prefers PNG icons at 192/512. SVG icons are
    declared because this repo is pushed as a UTF-8 snapshot
    (binary PNGs cannot ride along). If Chrome on Android does
    not offer “Install app” (only “Add to Home screen”
    shortcut), generate `icon-192.png` / `icon-512.png` from the
    logo, drop them in `public/`, and add them to the manifest
    `icons` list — that is the only change needed.
- **Service worker caches the shell only** — `/_next/static/*`,
  offline page, manifest, logo. API/auth/customer data is **never**
  cached (network-only), so a shared phone cannot leak inbox or
  orders from Cache Storage after logout. Page navigations are
  network-first with the offline page as fallback.
- **Install UI** — dismissible banner when the browser offers
  `beforeinstallprompt` (Android/Chrome/Edge), plus
  **Settings → Mobile app** with install status and iOS manual
  steps (Share → Add to Home Screen; iOS has no install prompt,
  and iOS push only works from the installed app, iOS 16.4+).
- **Web push** — VAPID (RFC 8292) + `aes128gcm` payload
  encryption (RFC 8291/8188) implemented in `webpush.ts` with
  `node:crypto` only. The `web-push` npm package is **not** in
  this repo's dependencies, so no new dependency was added.
  Encryption is round-trip tested against a browser-style
  decryptor (`webpush.test.ts`).
- **Storage** — migration `091_push_notifications.sql`:
  `push_subscriptions` (per user + account, endpoint unique,
  own-rows RLS) and `push_notification_prefs` (per-user toggles).
  Dead subscriptions (push service 404/410) are pruned on send.
- **Triggers** (all fail-safe — a push failure never breaks the
  flow that triggered it; per-user toggles respected):
  - WhatsApp webhook inbound (after the idempotent insert),
  - Facebook/Instagram/TikTok `recordMessage` inbound customer
    messages (comments included), website-chat visitor messages,
  - WooCommerce order created (server) and manual order created
    (browser → `POST /api/push/notify`, server re-verifies the
    order belongs to the account; creator excluded),
  - conversation assigned (browser → `POST /api/push/notify`,
    server re-verifies assignee + membership; self-assign silent).
- **Graceful setup states** — missing VAPID env or unapplied
  migration 091: Settings → Mobile app shows “setup needed”,
  triggers no-op, nothing crashes. PR previews share the live DB
  and have no VAPID env, so push stays off there by design.

## ⚠️ Cloudflare Access — read this honestly

`crm.miyardokan.com` sits behind Cloudflare Access (only
`admin@miyardokan.com`, email PIN). Consequences:

- **Install + subscribe only work after Access login.** The
  browser must hold a valid Access session to load
  `/manifest.webmanifest`, `/sw.js`, `/offline.html` and to call
  `/api/push/subscribe`, `/api/push/notify`, `/api/push/test`.
  No Access bypass is needed for these paths (they are for the
  signed-in user) — do **not** add a public bypass for `/api/push/*`.
- **Push delivery itself does not pass through Cloudflare.** The
  server sends to the browser vendor's push service (FCM/APNs/
  Mozilla) with VAPID auth; the phone receives it even if the
  Access session later expires.
- **Tapping a notification** opens the app URL — if the Access
  session (1 month) has expired, Cloudflare shows its login
  first, then the CRM. That is expected, not a bug.
- If the Access session is expired when the service worker tries
  to update (`/sw.js`), the update simply waits until the next
  logged-in visit. The old worker keeps showing notifications.

## Setup for Angkon (one time, ~5 minutes)

Push stays OFF until VAPID keys exist. Generate a key pair on any
computer with Node (nothing is sent anywhere):

```bash
node -e "
const {generateKeyPairSync}=require('crypto');
const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const pub=publicKey.export({format:'jwk'}), priv=privateKey.export({format:'jwk'});
const b64=s=>Buffer.from(s,'base64url');
console.log('NEXT_PUBLIC_VAPID_PUBLIC_KEY='+Buffer.concat([Buffer.from([4]),b64(pub.x),b64(pub.y)]).toString('base64url'));
console.log('VAPID_PRIVATE_KEY='+b64(priv.d).toString('base64url'));
console.log('VAPID_SUBJECT=mailto:admin@miyardokan.com');
"
```

Then in **Hostinger → Environment Variables** for the CRM app add
exactly those three names with the generated values
(`VAPID_SUBJECT` is a contact `mailto:`/URL for push services),
and redeploy. Names only in docs/code — never commit the values;
this repo is public. Rotating keys later invalidates existing
subscriptions (every device must re-enable).

Migration 091 applies automatically on merge to `main`
(deploy-migrations workflow). Note the parallel-batch numbering:
087 labels, 088 automation, 089 reports, 090 email, **091 push**.

## Test after merge

1. Merge → migration 091 applies; add the 3 VAPID env vars in
   Hostinger → redeploy.
2. Phone Chrome (Android): open `crm.miyardokan.com`, pass
   Cloudflare Access + CRM login → install banner or
   Settings → Mobile app → **Install app**.
3. Open the installed app → Settings → Mobile app →
   **Turn on notifications on this device** → allow permission →
   **Send test notification** → notification arrives; tap opens
   Settings → Mobile app.
4. Dummy tests: manual order from desktop (teammate's phone gets
   “New order”), assign a conversation to the phone user,
   toggle “New orders” off → repeat order → no push.
5. iPhone: Safari → Share → Add to Home Screen → open app →
   turn notifications on (needs iOS 16.4+).
6. Offline: airplane mode → open app → offline page (no stale
   customer data).

## Limitations

- No PNG icons yet (see icon note above) — install may show as
  home-screen shortcut on some Chrome versions until added.
- Notification text is English (server-built) regardless of UI
  locale; preview truncated to 120 chars on purpose.
- Email-inbox messages (parallel feature, migration 090) do not
  push yet — add the same one-line hook in its ingest when merged.
- Automation/flow assignment (server-side) does not push yet;
  manual assignment in the inbox does.
- One subscription per browser/device; clearing browser data or
  rotating VAPID keys requires re-enabling on that device.
