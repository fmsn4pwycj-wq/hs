-- H♥S — Migration 3: private storage buckets, storage policies, Realtime channel authorization

-- vault: end-to-end encrypted blobs (chat media + memories). The server only ever sees
-- ciphertext, so the only allowed MIME type is application/octet-stream.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('vault', 'vault', false, 52428800, array['application/octet-stream'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- personal: each user's own wallpaper / conversation picture (visible only to that user).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('personal', 'personal', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Path layout in vault:  chat/<conversation_id>/<uploader_id>/<uuid>
--                        memories/<conversation_id>/<uploader_id>/<uuid>

create policy vault_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'vault'
  and (storage.foldername(name))[1] in ('chat', 'memories')
  and (storage.foldername(name))[3] = auth.uid()::text
  and public.is_member(((storage.foldername(name))[2])::uuid)
);

-- Reading requires a live database row that references the object. View-once media can
-- never be read directly: it is released exactly once by the `open-view-once` function.
create policy vault_select on storage.objects for select to authenticated using (
  bucket_id = 'vault'
  and public.is_member(((storage.foldername(objects.name))[2])::uuid)
  and (
    (
      (storage.foldername(objects.name))[1] = 'chat'
      and exists (
        select 1 from public.message_attachments a
        where a.storage_path = objects.name
          and not a.view_once
          and (a.expires_at is null or a.expires_at > now())
      )
    )
    or (
      (storage.foldername(objects.name))[1] = 'memories'
      and exists (select 1 from public.memory_items i where i.storage_path = objects.name)
    )
  )
);

-- Uploaders may delete their own objects (e.g. abandoned uploads).
create policy vault_delete on storage.objects for delete to authenticated using (
  bucket_id = 'vault'
  and (storage.foldername(objects.name))[3] = auth.uid()::text
  and public.is_authorized()
);

create policy personal_select on storage.objects for select to authenticated using (
  bucket_id = 'personal' and (storage.foldername(objects.name))[1] = auth.uid()::text and public.is_authorized()
);
create policy personal_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'personal' and (storage.foldername(name))[1] = auth.uid()::text and public.is_authorized()
);
create policy personal_update on storage.objects for update to authenticated using (
  bucket_id = 'personal' and (storage.foldername(objects.name))[1] = auth.uid()::text and public.is_authorized()
);
create policy personal_delete on storage.objects for delete to authenticated using (
  bucket_id = 'personal' and (storage.foldername(objects.name))[1] = auth.uid()::text and public.is_authorized()
);

-- ---------------------------------------------------------------------------
-- Realtime Authorization for private channels (typing, presence, call signalling).
-- Topic format: conv:<conversation_id>. Clients must subscribe with { private: true }.
-- Also turn OFF "Allow public access" in Dashboard > Realtime > Settings.
-- ---------------------------------------------------------------------------
create policy hs_realtime_receive on realtime.messages for select to authenticated using (
  realtime.messages.extension in ('broadcast', 'presence')
  and realtime.topic() like 'conv:%'
  and public.is_member((split_part(realtime.topic(), ':', 2))::uuid)
);

create policy hs_realtime_send on realtime.messages for insert to authenticated with check (
  realtime.messages.extension in ('broadcast', 'presence')
  and realtime.topic() like 'conv:%'
  and public.is_member((split_part(realtime.topic(), ':', 2))::uuid)
);
