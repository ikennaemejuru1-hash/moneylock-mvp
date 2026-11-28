-- Phase 5.1: private storage bucket for evidence.
--
-- The bucket is private, capped at 50 MB per object and restricted to the image and video types
-- of Requirement 13. No Storage RLS policies are created for anon or authenticated, so clients
-- cannot read or write objects directly: they only use signed URLs issued by the API.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'evidence', 'evidence', false, 52428800,
  array[
    'image/jpeg', 'image/png', 'image/webp', 'image/heic',
    'video/mp4', 'video/quicktime', 'video/webm'
  ]
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
