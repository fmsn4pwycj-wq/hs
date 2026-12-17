-- H♥S — Migration 2: helper functions, RPCs, Row Level Security, grants

-- ---------------------------------------------------------------------------
-- Helpers (SECURITY DEFINER so RLS policies can call them without recursion)
-- ---------------------------------------------------------------------------
create or replace function public.current_session_id()
returns uuid language sql stable set search_path = '' as $$
  select nullif(auth.jwt() ->> 'session_id', '')::uuid
$$;

-- True only for one of the two authorized accounts, on a session that has not been revoked.
create or replace function public.is_authorized()
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null
    and exists (select 1 from public.authorized_users a where a.user_id = auth.uid())
    and not exists (
      select 1 from public.device_sessions d
      where d.user_id = auth.uid()
        and d.revoked_at is not null
        and d.auth_session_id = public.current_session_id()
    )
$$;

create or replace function public.is_member(p_conversation_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_authorized() and exists (
    select 1 from public.conversation_members m
    where m.conversation_id = p_conversation_id and m.user_id = auth.uid()
  )
$$;

-- "Delete for me" lookup (definer avoids RLS recursion between messages and message_user_state)
create or replace function public.hidden_for_me(p_message_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.message_user_state s where s.message_id = p_message_id and s.user_id = auth.uid() and s.hidden)
$$;

-- ---------------------------------------------------------------------------
-- Rate limiting (server-side, per account)
-- ---------------------------------------------------------------------------
create or replace function public.rate_limit_messages()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.messages
      where sender_id = new.sender_id and created_at > now() - interval '1 minute') >= 60 then
    raise exception 'Rate limit exceeded: too many messages, slow down' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger messages_rate_limit before insert on public.messages
  for each row execute function public.rate_limit_messages();

create or replace function public.rate_limit_attachments()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.message_attachments
      where uploader_id = new.uploader_id and created_at > now() - interval '1 minute') >= 20 then
    raise exception 'Rate limit exceeded: too many uploads' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger attachments_rate_limit before insert on public.message_attachments
  for each row execute function public.rate_limit_attachments();

create or replace function public.rate_limit_memory_items()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.memory_items
      where created_by = new.created_by and created_at > now() - interval '1 minute') >= 30 then
    raise exception 'Rate limit exceeded: too many uploads' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger memory_items_rate_limit before insert on public.memory_items
  for each row execute function public.rate_limit_memory_items();

-- ---------------------------------------------------------------------------
-- Secure deletion: whenever a row that owns a storage object disappears,
-- queue the object for removal by the `cleanup` Edge Function.
-- ---------------------------------------------------------------------------
create or replace function public.queue_storage_delete()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.storage_deletion_queue(bucket, storage_path) values ('vault', old.storage_path);
  return old;
end $$;
create trigger message_attachments_queue_delete after delete on public.message_attachments
  for each row execute function public.queue_storage_delete();
create trigger memory_items_queue_delete after delete on public.memory_items
  for each row execute function public.queue_storage_delete();

-- ---------------------------------------------------------------------------
-- Validation helper for E2E envelopes: wrapped_keys must hold exactly one sealed
-- key per conversation member.
-- ---------------------------------------------------------------------------
create or replace function public.valid_envelope(p_conversation_id uuid, p_wrapped jsonb)
returns boolean language sql stable security definer set search_path = '' as $$
  select jsonb_typeof(p_wrapped) = 'object'
    and (select count(*) from jsonb_object_keys(p_wrapped)) = (select count(*) from public.conversation_members where conversation_id = p_conversation_id)
    and not exists (
      select 1 from jsonb_object_keys(p_wrapped) k
      where not exists (select 1 from public.conversation_members m
                        where m.conversation_id = p_conversation_id and m.user_id::text = k)
    )
    and not exists (select 1 from jsonb_each(p_wrapped) e where jsonb_typeof(e.value) <> 'string' or char_length(e.value #>> '{}') > 200)
$$;

-- ---------------------------------------------------------------------------
-- RPC: send a message (+ attachments) atomically and idempotently.
-- SECURITY INVOKER: all inserts still go through RLS.
-- ---------------------------------------------------------------------------
create or replace function public.send_message(
  p_conversation_id uuid,
  p_client_id       uuid,
  p_kind            text,
  p_ciphertext      text,
  p_nonce           text,
  p_wrapped_keys    jsonb,
  p_reply_to        uuid default null,
  p_media_mode      text default 'normal',
  p_timed_seconds   integer default null,
  p_attachments     jsonb default '[]'::jsonb
) returns public.messages
language plpgsql security invoker set search_path = '' as $$
declare
  m public.messages;
  d integer;
  v_msg_exp timestamptz;
  v_att_exp timestamptz;
  a jsonb;
  v_prefix text;
begin
  if not public.is_member(p_conversation_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not public.valid_envelope(p_conversation_id, p_wrapped_keys) then
    raise exception 'invalid encryption envelope';
  end if;
  if jsonb_typeof(p_attachments) <> 'array' or jsonb_array_length(p_attachments) > 10 then
    raise exception 'invalid attachments';
  end if;

  -- Idempotency: a retried send returns the original row.
  select * into m from public.messages where sender_id = auth.uid() and client_id = p_client_id;
  if found then return m; end if;

  select disappear_after_seconds into d from public.conversations where id = p_conversation_id;
  if d is not null then v_msg_exp := now() + make_interval(secs => d); end if;

  insert into public.messages(conversation_id, client_id, kind, media_mode, ciphertext, nonce, wrapped_keys, reply_to_id, expires_at)
  values (p_conversation_id, p_client_id, p_kind, coalesce(p_media_mode, 'normal'), p_ciphertext, p_nonce, p_wrapped_keys, p_reply_to, v_msg_exp)
  returning * into m;

  v_att_exp := case
    when p_media_mode = 'timed' then now() + make_interval(secs => greatest(10, least(coalesce(p_timed_seconds, 86400), 604800)))
    else v_msg_exp end;
  v_prefix := 'chat/' || p_conversation_id::text || '/' || auth.uid()::text || '/';

  for a in select * from jsonb_array_elements(p_attachments) loop
    if left(a ->> 'storage_path', length(v_prefix)) <> v_prefix then
      raise exception 'invalid storage path';
    end if;
    insert into public.message_attachments(message_id, conversation_id, storage_path, category, size_bytes, view_once, expires_at)
    values (m.id, p_conversation_id, a ->> 'storage_path', a ->> 'category', (a ->> 'size_bytes')::bigint,
            p_media_mode = 'view_once', v_att_exp);
  end loop;

  return m;
end $$;

-- Edit (sender only, text messages, not deleted)
create or replace function public.edit_message(p_id uuid, p_ciphertext text, p_nonce text, p_wrapped_keys jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_conv uuid;
begin
  select conversation_id into v_conv from public.messages
   where id = p_id and sender_id = auth.uid() and deleted_at is null and kind = 'text'
     and (expires_at is null or expires_at > now());
  if v_conv is null or not public.is_member(v_conv) then raise exception 'forbidden' using errcode = '42501'; end if;
  if not public.valid_envelope(v_conv, p_wrapped_keys) then raise exception 'invalid encryption envelope'; end if;
  update public.messages set ciphertext = p_ciphertext, nonce = p_nonce, wrapped_keys = p_wrapped_keys, edited_at = now()
   where id = p_id;
end $$;

-- Delete for everyone (sender only): wipes ciphertext and attachments (objects are queued for deletion).
create or replace function public.delete_for_everyone(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_conv uuid;
begin
  select conversation_id into v_conv from public.messages where id = p_id and sender_id = auth.uid() and deleted_at is null;
  if v_conv is null or not public.is_member(v_conv) then raise exception 'forbidden' using errcode = '42501'; end if;
  delete from public.message_attachments where message_id = p_id;
  delete from public.message_reactions where message_id = p_id;
  update public.messages set ciphertext = null, nonce = null, wrapped_keys = null, deleted_at = now(),
         pinned_at = null, pinned_by = null, edited_at = null
   where id = p_id;
end $$;

create or replace function public.set_pinned(p_id uuid, p_pinned boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_conv uuid;
begin
  select conversation_id into v_conv from public.messages where id = p_id and deleted_at is null;
  if v_conv is null or not public.is_member(v_conv) then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.messages
     set pinned_at = case when p_pinned then now() else null end,
         pinned_by = case when p_pinned then auth.uid() else null end
   where id = p_id;
end $$;

create or replace function public.set_disappearing(p_conversation_id uuid, p_seconds integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_member(p_conversation_id) then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.conversations set disappear_after_seconds = p_seconds, updated_at = now() where id = p_conversation_id;
end $$;

-- Receipts watermark (only moves forward, never beyond the latest message)
create or replace function public.mark_receipts(p_conversation_id uuid, p_delivered_seq bigint, p_read_seq bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare v_max bigint;
begin
  if not public.is_member(p_conversation_id) then raise exception 'forbidden' using errcode = '42501'; end if;
  select coalesce(max(seq), 0) into v_max from public.messages where conversation_id = p_conversation_id;
  insert into public.message_receipts(conversation_id, user_id, delivered_seq, read_seq)
  values (p_conversation_id, auth.uid(), least(greatest(p_delivered_seq, p_read_seq), v_max), least(p_read_seq, v_max))
  on conflict (conversation_id, user_id) do update
    set delivered_seq = greatest(public.message_receipts.delivered_seq, excluded.delivered_seq, excluded.read_seq),
        read_seq      = greatest(public.message_receipts.read_seq, excluded.read_seq),
        updated_at    = now();
end $$;

create or replace function public.touch_presence()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_authorized() then raise exception 'forbidden' using errcode = '42501'; end if;
  insert into public.user_presence(user_id, last_seen_at) values (auth.uid(), now())
  on conflict (user_id) do update
    set last_seen_at = case when public.user_presence.share_last_seen then now() else null end;
  update public.device_sessions set last_active_at = now()
   where user_id = auth.uid() and auth_session_id = public.current_session_id();
end $$;

-- Device registration for the current Supabase Auth session
create or replace function public.register_device(p_label text, p_user_agent text)
returns public.device_sessions language plpgsql security definer set search_path = '' as $$
declare r public.device_sessions;
begin
  if not public.is_authorized() then raise exception 'forbidden' using errcode = '42501'; end if;
  insert into public.device_sessions(user_id, auth_session_id, label, user_agent)
  values (auth.uid(), public.current_session_id(), left(coalesce(p_label, ''), 80), left(coalesce(p_user_agent, ''), 400))
  on conflict (auth_session_id) do update set last_active_at = now(), label = excluded.label
  returning * into r;
  if r.user_id <> auth.uid() then raise exception 'forbidden'; end if;
  return r;
end $$;

-- Remote revocation: marks the device revoked (blocks it immediately via is_authorized())
-- and deletes its Supabase Auth session so its refresh token stops working.
create or replace function public.revoke_device(p_device_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_sid uuid;
begin
  if not public.is_authorized() then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.device_sessions set revoked_at = now()
   where id = p_device_id and user_id = auth.uid() and revoked_at is null
   returning auth_session_id into v_sid;
  if v_sid is null then return; end if;
  delete from public.push_subscriptions where device_session_id = p_device_id;
  delete from auth.sessions where id = v_sid and user_id = auth.uid();
end $$;

-- Storage usage of the shared vault (for the storage-management screen)
create or replace function public.storage_usage()
returns table(category text, bytes bigint, files bigint)
language sql stable security definer set search_path = '' as $$
  select a.category, sum(a.size_bytes)::bigint, count(*)::bigint
    from public.message_attachments a
   where public.is_member(a.conversation_id)
   group by a.category
  union all
  select 'memories', coalesce(sum(i.size_bytes), 0)::bigint, count(*)::bigint
    from public.memory_items i
   where public.is_member(i.conversation_id)
$$;

-- Expiry purge (scheduled with pg_cron in migration 4). Deleting rows queues storage objects.
create or replace function public.purge_expired()
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.messages where expires_at is not null and expires_at <= now();
  delete from public.message_attachments where expires_at is not null and expires_at <= now();
  delete from public.message_attachments where view_once and viewed_at is not null and viewed_at < now() - interval '1 minute';
  delete from public.device_sessions where revoked_at is not null and revoked_at < now() - interval '30 days';
  update public.call_sessions set status = 'missed', ended_at = now()
   where status = 'ringing' and created_at < now() - interval '2 minutes';
end $$;

-- Used by the `open-view-once` Edge Function (service role only): atomically claims a
-- view-once attachment for the recipient. Returns the path only the first time.
create or replace function public.claim_view_once(p_attachment_id uuid, p_user_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare v_path text;
begin
  update public.message_attachments a
     set viewed_at = now()
   where a.id = p_attachment_id
     and a.view_once
     and a.viewed_at is null
     and a.uploader_id <> p_user_id
     and (a.expires_at is null or a.expires_at > now())
     and exists (select 1 from public.conversation_members m where m.conversation_id = a.conversation_id and m.user_id = p_user_id)
  returning a.storage_path into v_path;
  return v_path;
end $$;

-- ---------------------------------------------------------------------------
-- Grants: anon gets nothing. Authenticated access is further restricted by RLS.
-- ---------------------------------------------------------------------------
revoke all on all tables in schema public from anon;
revoke all on all functions in schema public from anon, public;
revoke all on all sequences in schema public from anon;

grant execute on function public.is_authorized(), public.is_member(uuid), public.current_session_id(), public.hidden_for_me(uuid),
  public.send_message(uuid, uuid, text, text, text, jsonb, uuid, text, integer, jsonb),
  public.edit_message(uuid, text, text, jsonb), public.delete_for_everyone(uuid), public.set_pinned(uuid, boolean),
  public.set_disappearing(uuid, integer), public.mark_receipts(uuid, bigint, bigint), public.touch_presence(),
  public.register_device(text, text), public.revoke_device(uuid), public.storage_usage(),
  public.valid_envelope(uuid, jsonb)
  to authenticated;
revoke execute on function public.claim_view_once(uuid, uuid), public.purge_expired() from authenticated;
grant execute on function public.claim_view_once(uuid, uuid), public.purge_expired() to service_role;

-- Message rows are only changed through the RPCs above.
revoke update, delete on public.messages from authenticated;
revoke update, delete on public.message_attachments from authenticated;
revoke insert, update, delete on public.message_receipts from authenticated;
revoke insert, update, delete on public.device_sessions from authenticated;
revoke insert, update, delete on public.authorized_users, public.conversations, public.conversation_members from authenticated;
revoke all on public.storage_deletion_queue from authenticated;
revoke update on public.call_sessions from authenticated;
grant update (status, answered_at, ended_at) on public.call_sessions to authenticated;
revoke update on public.user_presence from authenticated;
grant update (share_last_seen) on public.user_presence to authenticated;

-- ---------------------------------------------------------------------------
-- Row Level Security on every table
-- ---------------------------------------------------------------------------
alter table public.authorized_users        enable row level security;
alter table public.profiles                enable row level security;
alter table public.user_presence           enable row level security;
alter table public.conversations           enable row level security;
alter table public.conversation_members    enable row level security;
alter table public.user_keys               enable row level security;
alter table public.messages                enable row level security;
alter table public.message_attachments     enable row level security;
alter table public.message_reactions       enable row level security;
alter table public.message_receipts        enable row level security;
alter table public.message_user_state      enable row level security;
alter table public.user_preferences        enable row level security;
alter table public.call_sessions           enable row level security;
alter table public.memory_albums           enable row level security;
alter table public.memory_items            enable row level security;
alter table public.important_dates         enable row level security;
alter table public.device_sessions         enable row level security;
alter table public.push_subscriptions      enable row level security;
alter table public.storage_deletion_queue  enable row level security;  -- no policies: service role only

create policy au_select on public.authorized_users for select to authenticated using (public.is_authorized());

create policy profiles_select on public.profiles for select to authenticated using (public.is_authorized());
create policy profiles_insert on public.profiles for insert to authenticated with check (user_id = auth.uid() and public.is_authorized());
create policy profiles_update on public.profiles for update to authenticated
  using (user_id = auth.uid() and public.is_authorized()) with check (user_id = auth.uid());

create policy presence_select on public.user_presence for select to authenticated using (public.is_authorized());
create policy presence_update on public.user_presence for update to authenticated
  using (user_id = auth.uid() and public.is_authorized()) with check (user_id = auth.uid());

create policy conv_select on public.conversations for select to authenticated using (public.is_member(id));
create policy members_select on public.conversation_members for select to authenticated using (public.is_member(conversation_id));

create policy keys_select on public.user_keys for select to authenticated using (public.is_authorized());
create policy keys_insert on public.user_keys for insert to authenticated with check (user_id = auth.uid() and public.is_authorized());
create policy keys_update on public.user_keys for update to authenticated
  using (user_id = auth.uid() and public.is_authorized()) with check (user_id = auth.uid());

create policy messages_select on public.messages for select to authenticated using (
  public.is_member(conversation_id)
  and (expires_at is null or expires_at > now())
  and not public.hidden_for_me(id)
);
create policy messages_insert on public.messages for insert to authenticated with check (
  sender_id = auth.uid() and public.is_member(conversation_id)
  and edited_at is null and deleted_at is null and pinned_at is null and pinned_by is null
);

create policy att_select on public.message_attachments for select to authenticated using (public.is_member(conversation_id));
create policy att_insert on public.message_attachments for insert to authenticated with check (
  uploader_id = auth.uid() and public.is_member(conversation_id) and viewed_at is null
  and exists (select 1 from public.messages m where m.id = message_id and m.sender_id = auth.uid() and m.conversation_id = message_attachments.conversation_id)
);

create policy reactions_select on public.message_reactions for select to authenticated using (
  exists (select 1 from public.messages m where m.id = message_id and public.is_member(m.conversation_id))
);
create policy reactions_insert on public.message_reactions for insert to authenticated with check (
  user_id = auth.uid() and exists (select 1 from public.messages m where m.id = message_id and m.deleted_at is null and public.is_member(m.conversation_id))
);
create policy reactions_update on public.message_reactions for update to authenticated
  using (user_id = auth.uid() and public.is_authorized()) with check (user_id = auth.uid());
create policy reactions_delete on public.message_reactions for delete to authenticated using (user_id = auth.uid() and public.is_authorized());

create policy receipts_select on public.message_receipts for select to authenticated using (public.is_member(conversation_id));

create policy mus_all on public.message_user_state for all to authenticated
  using (user_id = auth.uid() and public.is_authorized())
  with check (user_id = auth.uid() and exists (select 1 from public.messages m where m.id = message_id and public.is_member(m.conversation_id)));

create policy prefs_all on public.user_preferences for all to authenticated
  using (user_id = auth.uid() and public.is_authorized()) with check (user_id = auth.uid() and public.is_authorized());

create policy calls_select on public.call_sessions for select to authenticated using (public.is_member(conversation_id));
create policy calls_insert on public.call_sessions for insert to authenticated with check (
  caller_id = auth.uid() and callee_id <> auth.uid() and status = 'ringing' and public.is_member(conversation_id)
  and exists (select 1 from public.conversation_members m where m.conversation_id = call_sessions.conversation_id and m.user_id = callee_id)
);
create policy calls_update on public.call_sessions for update to authenticated
  using (public.is_member(conversation_id) and auth.uid() in (caller_id, callee_id))
  with check (public.is_member(conversation_id));

create policy albums_select on public.memory_albums for select to authenticated using (public.is_member(conversation_id));
create policy albums_insert on public.memory_albums for insert to authenticated with check (created_by = auth.uid() and encrypted_by = auth.uid() and public.is_member(conversation_id) and public.valid_envelope(conversation_id, wrapped_keys));
create policy albums_update on public.memory_albums for update to authenticated using (public.is_member(conversation_id)) with check (public.is_member(conversation_id) and encrypted_by = auth.uid() and public.valid_envelope(conversation_id, wrapped_keys));
create policy albums_delete on public.memory_albums for delete to authenticated using (public.is_member(conversation_id));

create policy items_select on public.memory_items for select to authenticated using (public.is_member(conversation_id));
create policy items_insert on public.memory_items for insert to authenticated with check (
  created_by = auth.uid() and encrypted_by = auth.uid() and public.is_member(conversation_id) and public.valid_envelope(conversation_id, wrapped_keys)
  and storage_path like ('memories/' || conversation_id::text || '/' || auth.uid()::text || '/%')
  and exists (select 1 from public.memory_albums a where a.id = album_id and a.conversation_id = memory_items.conversation_id)
);
create policy items_update on public.memory_items for update to authenticated using (public.is_member(conversation_id)) with check (public.is_member(conversation_id) and encrypted_by = auth.uid() and public.valid_envelope(conversation_id, wrapped_keys));
create policy items_delete on public.memory_items for delete to authenticated using (public.is_member(conversation_id));

create policy dates_select on public.important_dates for select to authenticated using (public.is_member(conversation_id));
create policy dates_insert on public.important_dates for insert to authenticated with check (created_by = auth.uid() and encrypted_by = auth.uid() and public.is_member(conversation_id) and public.valid_envelope(conversation_id, wrapped_keys));
create policy dates_update on public.important_dates for update to authenticated using (public.is_member(conversation_id)) with check (public.is_member(conversation_id) and encrypted_by = auth.uid() and public.valid_envelope(conversation_id, wrapped_keys));
create policy dates_delete on public.important_dates for delete to authenticated using (public.is_member(conversation_id));

-- Device list: own devices only. A revoked device can still read its own row (so it can
-- detect revocation and sign out), but nothing else.
create policy devices_select on public.device_sessions for select to authenticated using (user_id = auth.uid());

create policy push_all on public.push_subscriptions for all to authenticated
  using (user_id = auth.uid() and public.is_authorized()) with check (user_id = auth.uid() and public.is_authorized());

-- ---------------------------------------------------------------------------
-- Realtime: publish changes (RLS is applied to postgres_changes per subscriber)
-- ---------------------------------------------------------------------------
alter publication supabase_realtime add table
  public.messages, public.message_attachments, public.message_reactions, public.message_receipts,
  public.conversations, public.call_sessions, public.device_sessions, public.user_keys,
  public.memory_albums, public.memory_items, public.important_dates, public.user_presence;
