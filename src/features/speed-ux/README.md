# Speed UX + select mode + theme tokens (2026-12-29)

- `loading.tsx` skeleton in every dashboard section: click changes the
  screen instantly and Next.js can prefetch the section before the click.
- Middleware verifies the session JWT locally (`getClaims`, JWKS-cached)
  instead of a Supabase network call on every request; expired/invalid
  tokens fall back to `getUser()` so refresh-token rotation still works.
  API routes + RLS still enforce role/data access — no security change.
- Router cache (`experimental.staleTimes`): revisiting a section within
  30s reuses it instead of reloading.
- Conversation lists: checkboxes hidden until **Select** is pressed
  (Messenger/Gmail style); Cancel/Done hides them and clears selection.
  In select mode tapping a row toggles it instead of opening the chat.

## Theme rule (mobile/desktop app parity)
New UI must use theme tokens only (`bg-primary`, `bg-muted`,
`text-muted-foreground`, `bg-destructive`, `border-border`, ui/
components) — never hardcoded palette classes (`bg-pink-500`,
`text-amber-600`, `bg-black/10`...). Exceptions, intentionally fixed:
brand colours (Facebook blue, Instagram pink, channel badges),
semantic status (amber=warning, emerald=success, red=danger where the
colour itself carries meaning), and the lightbox black overlay.
