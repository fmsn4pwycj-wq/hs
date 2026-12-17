-- H♥S — Migration 4: scheduled jobs (pg_cron) and push dispatch trigger (pg_net)
-- Requires the pg_cron and pg_net extensions (both available on the Supabase free tier).
-- Before running, store two secrets in Supabase Vault (see docs/SUPABASE_SETUP.md, step 6):
--   hs_functions_url  e.g. https://YOUR-REF.supabase.co/functions/v1
--   hs_internal_secret  a long random string, also set as INTERNAL_SECRET for the Edge Functions

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

create or replace function public.hs_secret(p_name text)
returns text language sql stable security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = p_name limit 1
$$;
revoke all on function public.hs_secret(text) from public, anon, authenticated;

-- Calls an Edge Function asynchronously. Never blocks or fails the original transaction.
create or replace function public.hs_call_function(p_fn text, p_body jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_url text; v_secret text;
begin
  v_url := public.hs_secret('hs_functions_url');
  v_secret := public.hs_secret('hs_internal_secret');
  if v_url is null or v_secret is null then return; end if;
  perform net.http_post(
    url := v_url || '/' || p_fn,
    body := p_body,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-hs-internal', v_secret),
    timeout_milliseconds := 5000
  );
exception when others then
  raise warning 'hs_call_function(%) failed: %', p_fn, sqlerrm;
end $$;
revoke all on function public.hs_call_function(text, jsonb) from public, anon, authenticated;

-- Push on new message: only IDs and kind are sent; never message content.
create or replace function public.notify_new_message()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.kind <> 'call' then
    perform public.hs_call_function('push-dispatch', jsonb_build_object(
      'type', 'message', 'conversation_id', new.conversation_id, 'sender_id', new.sender_id,
      'message_id', new.id, 'kind', new.kind));
  end if;
  return new;
end $$;
create trigger messages_push after insert on public.messages
  for each row execute function public.notify_new_message();

create or replace function public.notify_call()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' and new.status = 'ringing' then
    perform public.hs_call_function('push-dispatch', jsonb_build_object(
      'type', 'call', 'conversation_id', new.conversation_id, 'sender_id', new.caller_id,
      'call_id', new.id, 'media', new.media));
  elsif tg_op = 'UPDATE' and new.status = 'missed' and old.status = 'ringing' then
    perform public.hs_call_function('push-dispatch', jsonb_build_object(
      'type', 'missed_call', 'conversation_id', new.conversation_id, 'sender_id', new.caller_id,
      'call_id', new.id, 'media', new.media));
  end if;
  return new;
end $$;
create trigger call_sessions_push after insert or update on public.call_sessions
  for each row execute function public.notify_call();

-- Every 5 minutes: purge expired messages/media rows, then drain the storage deletion queue.
select cron.schedule('hs-purge-expired', '*/5 * * * *', $$ select public.purge_expired(); $$);
select cron.schedule('hs-storage-cleanup', '1-59/5 * * * *', $$ select public.hs_call_function('cleanup', '{}'::jsonb); $$);
