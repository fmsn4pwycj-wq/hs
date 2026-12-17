\set ON_ERROR_STOP 1
-- ---------- setup (as postgres / admin script equivalent)
insert into auth.users(id,email) values ('aaaaaaaa-0000-0000-0000-000000000001','a@x'),('bbbbbbbb-0000-0000-0000-000000000002','b@x'),('cccccccc-0000-0000-0000-000000000003','c@x');
insert into auth.sessions(id,user_id) values ('a0000000-0000-0000-0000-00000000000a','aaaaaaaa-0000-0000-0000-000000000001'),('a0000000-0000-0000-0000-00000000000b','aaaaaaaa-0000-0000-0000-000000000001');
insert into public.authorized_users values ('aaaaaaaa-0000-0000-0000-000000000001','alice'),('bbbbbbbb-0000-0000-0000-000000000002','bob');
do $$ begin
  begin insert into public.authorized_users values ('cccccccc-0000-0000-0000-000000000003','carol'); raise exception 'FAIL third user allowed';
  exception when others then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'PASS: third authorized user rejected'; end;
end $$;
insert into public.profiles(user_id, display_name) values ('aaaaaaaa-0000-0000-0000-000000000001','Alice'),('bbbbbbbb-0000-0000-0000-000000000002','Bob');
insert into public.conversations(id) values ('11111111-1111-1111-1111-111111111111');
insert into public.conversation_members values ('11111111-1111-1111-1111-111111111111','aaaaaaaa-0000-0000-0000-000000000001'),('11111111-1111-1111-1111-111111111111','bbbbbbbb-0000-0000-0000-000000000002');
insert into public.message_receipts(conversation_id,user_id) values ('11111111-1111-1111-1111-111111111111','aaaaaaaa-0000-0000-0000-000000000001'),('11111111-1111-1111-1111-111111111111','bbbbbbbb-0000-0000-0000-000000000002');

create or replace function pg_temp.as_user(uid text, sid text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'session_id', sid, 'role','authenticated')::text, false) $$;
\set A '''aaaaaaaa-0000-0000-0000-000000000001'''
\set Bu '''bbbbbbbb-0000-0000-0000-000000000002'''
\set C '''cccccccc-0000-0000-0000-000000000003'''
\set CONV '''11111111-1111-1111-1111-111111111111'''
\set WK '''{"aaaaaaaa-0000-0000-0000-000000000001":"k1","bbbbbbbb-0000-0000-0000-000000000002":"k2"}'''

-- ---------- Alice sends
select pg_temp.as_user(:A, 'a0000000-0000-0000-0000-00000000000a');
set role authenticated;
select (public.register_device('test','ua')).label as alice_device;
insert into public.user_keys(user_id, public_key, encrypted_secret_key, kdf_salt, kdf_nonce, kdf_opslimit, kdf_memlimit)
  values (:A, repeat('A',44), 'enc', 's', 'n', 3, 268435456);
select (public.send_message(:CONV, '22222222-0000-0000-0000-000000000001', 'text', 'ct', 'nonce', :WK)).seq as sent_seq;
-- idempotent retry
select count(*) as after_retry from (select public.send_message(:CONV, '22222222-0000-0000-0000-000000000001', 'text', 'ct', 'nonce', :WK)) x;
do $$ begin if (select count(*) from public.messages) <> 1 then raise exception 'FAIL duplicate on retry'; end if; raise notice 'PASS: idempotent send'; end $$;
-- invalid envelope (missing Bob's key)
do $$ begin
  begin perform public.send_message('11111111-1111-1111-1111-111111111111', gen_random_uuid(), 'text', 'ct', 'n', '{"aaaaaaaa-0000-0000-0000-000000000001":"k"}'); raise exception 'FAIL bad envelope accepted';
  exception when others then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'PASS: envelope validation'; end;
end $$;
-- forged sender column
do $$ begin
  begin insert into public.messages(conversation_id, client_id, kind, ciphertext, nonce, wrapped_keys, sender_id) values ('11111111-1111-1111-1111-111111111111', gen_random_uuid(), 'text','c','n','{}','bbbbbbbb-0000-0000-0000-000000000002'); raise exception 'FAIL spoofed sender';
  exception when others then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'PASS: cannot spoof sender'; end;
end $$;
-- direct update blocked
do $$ begin
  begin update public.messages set ciphertext='x'; raise exception 'FAIL direct update';
  exception when insufficient_privilege then raise notice 'PASS: direct UPDATE denied'; end;
end $$;
reset role;

-- ---------- outsider (authenticated but not authorized)
select pg_temp.as_user(:C, 'c0000000-0000-0000-0000-00000000000c');
set role authenticated;
do $$ begin
  if (select count(*) from public.messages) <> 0 then raise exception 'FAIL outsider sees messages'; end if;
  if (select count(*) from public.profiles) <> 0 then raise exception 'FAIL outsider sees profiles'; end if;
  if (select count(*) from public.authorized_users) <> 0 then raise exception 'FAIL outsider sees users'; end if;
  if (select count(*) from public.user_keys) <> 0 then raise exception 'FAIL outsider sees keys'; end if;
  begin perform public.send_message('11111111-1111-1111-1111-111111111111', gen_random_uuid(), 'text','c','n','{}'); raise exception 'FAIL outsider sent';
  exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;
  raise notice 'PASS: outsider has no access';
end $$;
reset role;

-- ---------- anon
set role anon;
do $$ begin
  begin perform count(*) from public.messages; raise exception 'FAIL anon read';
  exception when insufficient_privilege then raise notice 'PASS: anon denied'; end;
end $$;
reset role;

-- ---------- Bob
select pg_temp.as_user(:Bu, 'b0000000-0000-0000-0000-00000000000b');
set role authenticated;
do $$ declare mid uuid; begin
  select id into mid from public.messages limit 1;
  if mid is null then raise exception 'FAIL bob cannot see message'; end if;
  begin perform public.edit_message(mid, 'x','n','{"aaaaaaaa-0000-0000-0000-000000000001":"k1","bbbbbbbb-0000-0000-0000-000000000002":"k2"}'); raise exception 'FAIL bob edited alice msg';
  exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;
  begin perform public.delete_for_everyone(mid); raise exception 'FAIL bob deleted alice msg';
  exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;
  perform public.mark_receipts('11111111-1111-1111-1111-111111111111', 1, 1);
  insert into public.message_reactions(message_id, emoji) values (mid, '❤️');
  -- delete for me
  insert into public.message_user_state(message_id, hidden) values (mid, true);
  if (select count(*) from public.messages) <> 0 then raise exception 'FAIL hidden still visible to bob'; end if;
  raise notice 'PASS: bob permissions, receipts, reactions, delete-for-me';
end $$;
reset role;
select pg_temp.as_user(:A, 'a0000000-0000-0000-0000-00000000000a');
set role authenticated;
do $$ declare mid uuid; begin
  select id into mid from public.messages limit 1;
  if mid is null then raise exception 'FAIL delete-for-me leaked to alice'; end if;
  if (select read_seq from public.message_receipts where user_id='bbbbbbbb-0000-0000-0000-000000000002') <> 1 then raise exception 'FAIL receipt'; end if;
  perform public.edit_message(mid, 'ct2','n2','{"aaaaaaaa-0000-0000-0000-000000000001":"k1","bbbbbbbb-0000-0000-0000-000000000002":"k2"}');
  perform public.set_pinned(mid, true);
  perform public.delete_for_everyone(mid);
  if (select ciphertext from public.messages where id = mid) is not null then raise exception 'FAIL ciphertext kept'; end if;
  raise notice 'PASS: alice edit/pin/delete-for-everyone';
end $$;

-- ---------- media: normal vs view-once
select (public.send_message(:CONV, gen_random_uuid(), 'image', 'ct', 'n', :WK, null, 'normal', null,
  '[{"storage_path":"chat/11111111-1111-1111-1111-111111111111/aaaaaaaa-0000-0000-0000-000000000001/n1","category":"image","size_bytes":100}]')).id is not null as normal_sent;
select (public.send_message(:CONV, gen_random_uuid(), 'image', 'ct', 'n', :WK, null, 'view_once', null,
  '[{"storage_path":"chat/11111111-1111-1111-1111-111111111111/aaaaaaaa-0000-0000-0000-000000000001/v1","category":"image","size_bytes":100}]')).id is not null as vo_sent;
do $$ begin
  begin perform public.send_message('11111111-1111-1111-1111-111111111111', gen_random_uuid(), 'image','c','n','{"aaaaaaaa-0000-0000-0000-000000000001":"k1","bbbbbbbb-0000-0000-0000-000000000002":"k2"}', null, 'normal', null,
    '[{"storage_path":"chat/11111111-1111-1111-1111-111111111111/bbbbbbbb-0000-0000-0000-000000000002/evil","category":"image","size_bytes":1}]'); raise exception 'FAIL foreign path';
  exception when others then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'PASS: attachment path must be own folder'; end;
end $$;
-- storage uploads into own folder ok, into other folder denied
insert into storage.objects(bucket_id, name) values ('vault','chat/11111111-1111-1111-1111-111111111111/aaaaaaaa-0000-0000-0000-000000000001/n1'),('vault','chat/11111111-1111-1111-1111-111111111111/aaaaaaaa-0000-0000-0000-000000000001/v1');
do $$ begin
  begin insert into storage.objects(bucket_id, name) values ('vault','chat/11111111-1111-1111-1111-111111111111/bbbbbbbb-0000-0000-0000-000000000002/x'); raise exception 'FAIL upload to other folder';
  exception when others then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'PASS: storage insert restricted'; end;
end $$;
reset role;
select pg_temp.as_user(:Bu, 'b0000000-0000-0000-0000-00000000000b');
set role authenticated;
do $$ begin
  if (select count(*) from storage.objects where name like '%/n1') <> 1 then raise exception 'FAIL bob cannot read normal media'; end if;
  if (select count(*) from storage.objects where name like '%/v1') <> 0 then raise exception 'FAIL bob can read view-once directly'; end if;
  raise notice 'PASS: view-once not directly readable';
end $$;
reset role;
set role service_role;
do $$ declare aid uuid; p1 text; p2 text; begin
  select id into aid from public.message_attachments where view_once;
  p1 := public.claim_view_once(aid, 'bbbbbbbb-0000-0000-0000-000000000002');
  p2 := public.claim_view_once(aid, 'bbbbbbbb-0000-0000-0000-000000000002');
  if p1 is null or p2 is not null then raise exception 'FAIL view once claim % %', p1, p2; end if;
  if public.claim_view_once(aid, 'aaaaaaaa-0000-0000-0000-000000000001') is not null then raise exception 'FAIL sender claim'; end if;
  raise notice 'PASS: view-once claimed exactly once';
end $$;
reset role;

-- outsider cannot read any storage
select pg_temp.as_user(:C, 'c0000000-0000-0000-0000-00000000000c');
set role authenticated;
do $$ begin if (select count(*) from storage.objects) <> 0 then raise exception 'FAIL outsider storage'; end if; raise notice 'PASS: outsider storage denied'; end $$;
reset role;

-- ---------- realtime channel authorization
insert into realtime.messages(topic, extension) values ('conv:11111111-1111-1111-1111-111111111111','broadcast');
select set_config('realtime.topic','conv:11111111-1111-1111-1111-111111111111', false);
select pg_temp.as_user(:Bu, 'b0000000-0000-0000-0000-00000000000b');
set role authenticated;
do $$ begin if (select count(*) from realtime.messages) <> 1 then raise exception 'FAIL member realtime'; end if; end $$;
reset role;
select pg_temp.as_user(:C, 'c0000000-0000-0000-0000-00000000000c');
set role authenticated;
do $$ begin if (select count(*) from realtime.messages) <> 0 then raise exception 'FAIL outsider realtime'; end if; raise notice 'PASS: realtime channel restricted'; end $$;
reset role;

-- ---------- disappearing + purge
select pg_temp.as_user(:A, 'a0000000-0000-0000-0000-00000000000a');
set role authenticated;
select public.set_disappearing(:CONV, 60);
select (public.send_message(:CONV, gen_random_uuid(), 'text', 'ct', 'n', :WK)).expires_at is not null as has_expiry;
reset role;
update public.messages set expires_at = now() - interval '1 second' where expires_at is not null;
select pg_temp.as_user(:A, 'a0000000-0000-0000-0000-00000000000a');
set role authenticated;
do $$ begin if exists (select 1 from public.messages where expires_at is not null) then raise exception 'FAIL expired visible'; end if; raise notice 'PASS: expired hidden by RLS'; end $$;
reset role;
update public.message_attachments set expires_at = now() - interval '1 second' where not view_once;
select public.purge_expired();
do $$ begin
  if exists (select 1 from public.messages where expires_at < now()) then raise exception 'FAIL purge'; end if;
  if (select count(*) from public.storage_deletion_queue) < 1 then raise exception 'FAIL deletion queue'; end if;
  raise notice 'PASS: purge + storage deletion queue (% queued)', (select count(*) from public.storage_deletion_queue);
end $$;

-- ---------- memories: partner can edit only by re-encrypting as themselves
select pg_temp.as_user(:A, 'a0000000-0000-0000-0000-00000000000a');
set role authenticated;
insert into public.memory_albums(conversation_id, ciphertext, nonce, wrapped_keys) values (:CONV, 'c','n', :WK);
reset role;
select pg_temp.as_user(:Bu, 'b0000000-0000-0000-0000-00000000000b');
set role authenticated;
do $$ begin
  begin update public.memory_albums set ciphertext='z'; raise exception 'FAIL edit without re-encrypt';
  exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;
  update public.memory_albums set ciphertext='z', encrypted_by='bbbbbbbb-0000-0000-0000-000000000002';
  raise notice 'PASS: memories re-encryption rule';
end $$;
reset role;

-- ---------- device revocation (alice revokes her 2nd session)
select pg_temp.as_user(:A, 'a0000000-0000-0000-0000-00000000000b');
set role authenticated;
select (public.register_device('phone2','ua')).id is not null as second_device;
reset role;
select pg_temp.as_user(:A, 'a0000000-0000-0000-0000-00000000000a');
set role authenticated;
select public.revoke_device((select id from public.device_sessions where auth_session_id='a0000000-0000-0000-0000-00000000000b'));
reset role;
do $$ begin if exists (select 1 from auth.sessions where id='a0000000-0000-0000-0000-00000000000b') then raise exception 'FAIL auth session not deleted'; end if; end $$;
select pg_temp.as_user(:A, 'a0000000-0000-0000-0000-00000000000b');
set role authenticated;
do $$ begin
  if public.is_authorized() then raise exception 'FAIL revoked session still authorized'; end if;
  if (select count(*) from public.messages) <> 0 then raise exception 'FAIL revoked session reads'; end if;
  if (select count(*) from public.device_sessions where revoked_at is not null) <> 1 then raise exception 'FAIL revoked device cannot see its revocation'; end if;
  raise notice 'PASS: remote revocation';
end $$;
reset role;

-- ---------- rate limit
select pg_temp.as_user(:Bu, 'b0000000-0000-0000-0000-00000000000b');
set role authenticated;
do $$ declare i int; begin
  for i in 1..61 loop
    begin perform public.send_message('11111111-1111-1111-1111-111111111111', gen_random_uuid(), 'text','c','n','{"aaaaaaaa-0000-0000-0000-000000000001":"k1","bbbbbbbb-0000-0000-0000-000000000002":"k2"}');
    exception when others then if sqlerrm like 'Rate limit%' then raise notice 'PASS: rate limit hit at message %', i; return; end if; raise; end;
  end loop;
  raise exception 'FAIL no rate limit';
end $$;
reset role;
select 'ALL RLS TESTS PASSED' as result;
