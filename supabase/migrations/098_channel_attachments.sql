-- [CUSTOM — Angkon's fork] Attachments (all channels).
-- channel_messages.attachments: JSONB array of
-- {name, mime, size, url, kind}. Files live in the private
-- chat-media bucket (023, made private in 069); url is the
-- /api/media proxy path, a provider URL (inbound mirror
-- failed), or NULL (metadata only, file stays in Gmail).
-- Also widen chat-media mime allowlist for gif/zip/csv so
-- normal chat files upload. Idempotent.

ALTER TABLE channel_messages
  ADD COLUMN IF NOT EXISTS attachments JSONB NOT NULL DEFAULT '[]'::jsonb;

COMMENT ON COLUMN channel_messages.attachments IS
  'Attachment metadata array [{name,mime,size,url,kind}] (098)';

UPDATE storage.buckets
SET allowed_mime_types = ARRAY[
  'image/png', 'image/jpeg', 'image/webp', 'image/gif',
  'video/mp4', 'video/3gpp',
  'application/pdf',
  'application/vnd.ms-powerpoint',
  'application/msword',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/zip',
  'text/plain', 'text/csv',
  'audio/ogg', 'audio/mpeg', 'audio/aac', 'audio/mp4', 'audio/amr'
]
WHERE id = 'chat-media';
