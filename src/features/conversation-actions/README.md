# [CUSTOM] Conversation Actions

Archive / unarchive / delete / mark read / mark unread for conversations in
every channel (WhatsApp, Facebook, Instagram, TikTok, Website, Email) and
the unified Inbox. Bulk select with row checkboxes.

- API: `POST /api/omni/conversations/actions`
  body `{ action, items: [{ id, channel }] }` (max 200 items).
  Actions: `archive | unarchive | delete | mark_read | mark_unread`.
  Delete requires owner/admin; others agent+. Account-scoped.
- Data: migration 101 adds `archived_at` to `conversations` (WhatsApp)
  and `channel_conversations` (other channels). NULL = active.
  List APIs accept `?archived=1` for the archived view; default hides archived.
  Mark unread sets `unread_count = 1`; mark read sets 0.
- Mobile/desktop app: same API + `archived_at` field; no other shape change.
