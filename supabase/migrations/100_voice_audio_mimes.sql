-- [CUSTOM] Widen chat-media audio mimes for voice messages
-- (FB/IG AAC/M4A inbound, browser mic WebM/Opus + Safari MP4).
UPDATE storage.buckets SET allowed_mime_types = ARRAY[
 'image/png','image/jpeg','image/webp','image/gif','image/heic','image/heif','image/avif','image/bmp','image/tiff',
 'video/mp4','video/3gpp','application/pdf','application/vnd.ms-powerpoint','application/msword','application/vnd.ms-excel',
 'application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.presentationml.presentation',
 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/zip','text/plain','text/csv',
 'audio/ogg','audio/mpeg','audio/aac','audio/mp4','audio/x-m4a','audio/webm','audio/amr','audio/wav'] WHERE id='chat-media';
