-- H♥S — Just You & Me
-- Migration 1: core schema (tables, constraints, indexes)
-- Everything private is end-to-end encrypted client-side (libsodium). The server stores
-- ciphertext + minimal routing metadata (who, when, kind, sizes).

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Authorized users: exactly two rows, inserted only by the admin setup script
-- (service role). No public sign-up exists in the app.
-- ---------------------------------------------------------------------------
create table public.authorized_users (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  username   text not null unique check (username ~ '^[a-z0-9_.]{3,32}$'),
  created_at timestamptz not null default now()
);

create or replace function public.enforce_two_users()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (select count(*) from public.authorized_users) >= 2 then
    raise exception 'H♥S supports exactly two authorized accounts';
  end if;
  return new;
end $$;

create trigger authorized_users_max_two
  before insert on public.authorized_users
  for each row execute function public.enforce_two_users();

-- ---------------------------------------------------------------------------
-- Profiles & presence
-- ---------------------------------------------------------------------------
create table public.profiles (
  user_id      uuid primary key references public.authorized_users(user_id) on delete cascade,
  display_name text not null default '' check (char_length(display_name) <= 60),
  updated_at   timestamptz not null default now()
);

create table public.user_presence (
  user_id      uuid primary key references public.authorized_users(user_id) on delete cascade,
  last_seen_at timestamptz,
  share_last_seen boolean not null default true
);

-- ---------------------------------------------------------------------------
-- Conversation (exactly one) and membership
-- ---------------------------------------------------------------------------
create table public.conversations (
  id                       uuid primary key default gen_random_uuid(),
  singleton                boolean not null default true unique check (singleton),
  disappear_after_seconds  integer check (disappear_after_seconds is null or disappear_after_seconds between 30 and 7776000),
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);

create table public.conversation_members (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id         uuid not null references public.authorized_users(user_id) on delete cascade,
  joined_at       timestamptz not null default now(),
  primary key (conversation_id, user_id)
);
create index conversation_members_user_idx on public.conversation_members(user_id);

-- ---------------------------------------------------------------------------
-- Encryption public-key metadata.
-- public_key: X25519 public key (base64). encrypted_secret_key: the user's secret key,
-- encrypted on the client with a key derived from the user's private encryption
-- passphrase (Argon2id). The server never sees the passphrase or the plaintext key.
-- ---------------------------------------------------------------------------
create table public.user_keys (
  user_id              uuid primary key references public.authorized_users(user_id) on delete cascade,
  public_key           text not null check (char_length(public_key) between 40 and 64),
  encrypted_secret_key text not null check (char_length(encrypted_secret_key) < 512),
  kdf_salt             text not null,
  kdf_nonce            text not null,
  kdf_opslimit         integer not null,
  kdf_memlimit         bigint not null,
  key_version          integer not null default 1,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Messages. `seq` gives a strict server-side total order; (sender_id, client_id)
-- makes sends idempotent so retries never duplicate.
-- ---------------------------------------------------------------------------
create table public.messages (
  id              uuid primary key default gen_random_uuid(),
  seq             bigint generated always as identity unique,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id       uuid not null default auth.uid() references public.authorized_users(user_id) on delete cascade,
  client_id       uuid not null,
  kind            text not null check (kind in ('text','image','video','file','audio','call')),
  media_mode      text not null default 'normal' check (media_mode in ('normal','view_once','timed')),
  ciphertext      text check (ciphertext is null or char_length(ciphertext) <= 40000),
  nonce           text check (nonce is null or char_length(nonce) <= 64),
  wrapped_keys    jsonb,
  reply_to_id     uuid references public.messages(id) on delete set null,
  created_at      timestamptz not null default now(),
  edited_at       timestamptz,
  deleted_at      timestamptz,
  pinned_at       timestamptz,
  pinned_by       uuid references public.authorized_users(user_id) on delete set null,
  expires_at      timestamptz,
  unique (sender_id, client_id),
  check (deleted_at is not null or (ciphertext is not null and nonce is not null and wrapped_keys is not null))
);
create index messages_conv_seq_idx on public.messages(conversation_id, seq desc);
create index messages_expires_idx on public.messages(expires_at) where expires_at is not null;
create index messages_pinned_idx on public.messages(conversation_id) where pinned_at is not null;

-- Attachments: encrypted blobs in the private `vault` bucket.
create table public.message_attachments (
  id              uuid primary key default gen_random_uuid(),
  message_id      uuid not null references public.messages(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  uploader_id     uuid not null default auth.uid() references public.authorized_users(user_id) on delete cascade,
  storage_path    text not null unique,
  category        text not null check (category in ('image','video','file','audio')),
  size_bytes      bigint not null check (size_bytes > 0 and size_bytes <= 52428800),
  view_once       boolean not null default false,
  viewed_at       timestamptz,
  expires_at      timestamptz,
  created_at      timestamptz not null default now()
);
create index message_attachments_msg_idx on public.message_attachments(message_id);
create index message_attachments_expires_idx on public.message_attachments(expires_at) where expires_at is not null;

create table public.message_reactions (
  message_id uuid not null references public.messages(id) on delete cascade,
  user_id    uuid not null default auth.uid() references public.authorized_users(user_id) on delete cascade,
  emoji      text not null check (char_length(emoji) between 1 and 16),
  created_at timestamptz not null default now(),
  primary key (message_id, user_id)
);

-- Read/delivery receipts as per-user watermarks (efficient for a two-person chat):
-- every message with seq <= delivered_seq is delivered, <= read_seq is read.
create table public.message_receipts (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id         uuid not null references public.authorized_users(user_id) on delete cascade,
  delivered_seq   bigint not null default 0,
  read_seq        bigint not null default 0,
  updated_at      timestamptz not null default now(),
  primary key (conversation_id, user_id),
  check (read_seq <= delivered_seq)
);

-- Per-user message state: "delete for me" and favorites.
create table public.message_user_state (
  message_id uuid not null references public.messages(id) on delete cascade,
  user_id    uuid not null default auth.uid() references public.authorized_users(user_id) on delete cascade,
  hidden     boolean not null default false,
  favorite   boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (message_id, user_id)
);
create index message_user_state_fav_idx on public.message_user_state(user_id) where favorite;

-- ---------------------------------------------------------------------------
-- Preferences (per user, never shared)
-- ---------------------------------------------------------------------------
create table public.user_preferences (
  user_id    uuid primary key default auth.uid() references public.authorized_users(user_id) on delete cascade,
  prefs      jsonb not null default '{}'::jsonb check (pg_column_size(prefs) < 16384),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Calls (signalling itself travels over private Realtime broadcast; this is the log)
-- ---------------------------------------------------------------------------
create table public.call_sessions (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  caller_id       uuid not null default auth.uid() references public.authorized_users(user_id) on delete cascade,
  callee_id       uuid not null references public.authorized_users(user_id) on delete cascade,
  media           text not null check (media in ('voice','video')),
  status          text not null default 'ringing' check (status in ('ringing','accepted','declined','missed','ended','failed','cancelled')),
  created_at      timestamptz not null default now(),
  answered_at     timestamptz,
  ended_at        timestamptz
);
create index call_sessions_conv_idx on public.call_sessions(conversation_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Memories (all titles/captions/file keys are E2E encrypted)
-- ---------------------------------------------------------------------------
create table public.memory_albums (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  kind            text not null default 'photo' check (kind in ('photo','video')),
  ciphertext      text not null check (char_length(ciphertext) <= 8000),
  nonce           text not null,
  wrapped_keys    jsonb not null,
  encrypted_by    uuid not null default auth.uid() references public.authorized_users(user_id) on delete cascade,
  cover_item_id   uuid,
  created_by      uuid not null default auth.uid() references public.authorized_users(user_id) on delete cascade,
  created_at      timestamptz not null default now()
);

create table public.memory_items (
  id              uuid primary key default gen_random_uuid(),
  album_id        uuid not null references public.memory_albums(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  storage_path    text not null unique,
  category        text not null check (category in ('image','video')),
  size_bytes      bigint not null check (size_bytes > 0 and size_bytes <= 52428800),
  ciphertext      text not null check (char_length(ciphertext) <= 8000),
  nonce           text not null,
  wrapped_keys    jsonb not null,
  encrypted_by    uuid not null default auth.uid() references public.authorized_users(user_id) on delete cascade,
  created_by      uuid not null default auth.uid() references public.authorized_users(user_id) on delete cascade,
  created_at      timestamptz not null default now()
);
create index memory_items_album_idx on public.memory_items(album_id, created_at desc);
alter table public.memory_albums
  add constraint memory_albums_cover_fk foreign key (cover_item_id) references public.memory_items(id) on delete set null;

create table public.important_dates (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  occasion_date   date not null,
  kind            text not null default 'special' check (kind in ('anniversary','birthday','special','other')),
  recurring       boolean not null default true,
  ciphertext      text not null check (char_length(ciphertext) <= 8000),
  nonce           text not null,
  wrapped_keys    jsonb not null,
  encrypted_by    uuid not null default auth.uid() references public.authorized_users(user_id) on delete cascade,
  created_by      uuid not null default auth.uid() references public.authorized_users(user_id) on delete cascade,
  created_at      timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Devices, sessions and push
-- ---------------------------------------------------------------------------
create table public.device_sessions (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references public.authorized_users(user_id) on delete cascade,
  auth_session_id uuid not null unique,
  label           text not null default '' check (char_length(label) <= 80),
  user_agent      text not null default '' check (char_length(user_agent) <= 400),
  created_at      timestamptz not null default now(),
  last_active_at  timestamptz not null default now(),
  revoked_at      timestamptz
);
create index device_sessions_user_idx on public.device_sessions(user_id);

create table public.push_subscriptions (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null default auth.uid() references public.authorized_users(user_id) on delete cascade,
  device_session_id uuid references public.device_sessions(id) on delete cascade,
  endpoint          text not null unique check (endpoint ~ '^https://' and char_length(endpoint) <= 1000),
  p256dh            text not null check (char_length(p256dh) <= 200),
  auth              text not null check (char_length(auth) <= 100),
  created_at        timestamptz not null default now()
);
create index push_subscriptions_user_idx on public.push_subscriptions(user_id);

-- ---------------------------------------------------------------------------
-- Secure deletion queue: storage objects to remove (filled by triggers, drained by
-- the `cleanup` Edge Function with the service role).
-- ---------------------------------------------------------------------------
create table public.storage_deletion_queue (
  id           bigint generated always as identity primary key,
  bucket       text not null,
  storage_path text not null,
  queued_at    timestamptz not null default now()
);
