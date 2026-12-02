-- ============================================================================
-- Sekamar Migration 001: Supabase Auth, Profiles, Room Membership,
-- Cryptographic Invitations, Legacy Member Claiming, and Row Level Security
--
-- ADDITIVE & NON-DESTRUCTIVE:
-- Preserves all existing rows and JSONB data in public.rooms.
-- Safe to run multiple times (idempotent).
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. PROFILES (linked 1:1 to auth.users; never stores trusted admin roles)
-- ----------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  avatar_color text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
begin
  v_name := nullif(trim(coalesce(new.raw_user_meta_data->>'display_name', new.raw_user_meta_data->>'full_name', '')), '');
  if v_name is null then
    v_name := split_part(coalesce(new.email, 'User'), '@', 1);
  end if;

  insert into public.profiles (id, display_name)
  values (new.id, left(v_name, 60))
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

-- ----------------------------------------------------------------------------
-- 2. ROOMS (preserve existing public.rooms(code, state, updated_at) table)
-- ----------------------------------------------------------------------------
create table if not exists public.rooms (
  code text primary key,
  state jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.rooms
  add column if not exists name text,
  add column if not exists description text not null default '',
  add column if not exists created_by uuid references auth.users(id) on delete set null,
  add column if not exists created_at timestamptz not null default now();

-- Backfill room name from existing JSONB state where null (non-destructive)
update public.rooms
set name = coalesce(nullif(trim(state->'room'->>'name'), ''), code)
where name is null;

-- ----------------------------------------------------------------------------
-- 3. ROOM MEMBERS (trusted source of truth for room membership & roles)
-- ----------------------------------------------------------------------------
create table if not exists public.room_members (
  id uuid primary key default gen_random_uuid(),
  room_code text not null references public.rooms(code) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  member_id text not null,
  role text not null default 'member' check (role in ('admin', 'member')),
  joined_at timestamptz not null default now(),
  unique (room_code, user_id),
  unique (room_code, member_id)
);

create index if not exists idx_room_members_user_id on public.room_members(user_id);
create index if not exists idx_room_members_room_code on public.room_members(room_code);

-- ----------------------------------------------------------------------------
-- 4. ROOM INVITES (private single-use default, SHA-256 hashed tokens)
-- ----------------------------------------------------------------------------
create table if not exists public.room_invites (
  id uuid primary key default gen_random_uuid(),
  room_code text not null references public.rooms(code) on delete cascade,
  token_hash text not null unique,
  label text not null default '',
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  max_uses integer not null default 1 check (max_uses >= 1 and max_uses <= 20),
  used_count integer not null default 0 check (used_count >= 0),
  revoked_at timestamptz,
  claim_member_id text
);

create index if not exists idx_room_invites_room_code on public.room_invites(room_code);

-- ----------------------------------------------------------------------------
-- 5. SECURITY DEFINER HELPER PREDICATES (avoid RLS recursion)
-- ----------------------------------------------------------------------------
create or replace function public.is_room_member(p_room_code text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.room_members rm
    where rm.room_code = p_room_code
      and rm.user_id = auth.uid()
  );
$$;

create or replace function public.is_room_admin(p_room_code text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.room_members rm
    where rm.room_code = p_room_code
      and rm.user_id = auth.uid()
      and rm.role = 'admin'
  );
$$;

create or replace function public.shares_room_with(p_other_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.room_members mine
    join public.room_members theirs on theirs.room_code = mine.room_code
    where mine.user_id = auth.uid()
      and theirs.user_id = p_other_user_id
  );
$$;

-- ----------------------------------------------------------------------------
-- 6. SERVER-SIDE UPDATE GUARD ON public.rooms
-- Prevents regular members from altering protected admin settings or escalating
-- adminMemberId even if they call the Supabase REST API directly.
-- ----------------------------------------------------------------------------
create or replace function public.guard_rooms_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Allow privileged RPCs running without user context or room admins
  if auth.uid() is null or public.is_room_admin(old.code) then
    -- Strip any plaintext roomPassword from synced state going forward
    if new.state ? 'roomPassword' and coalesce(new.state->>'roomPassword', '') <> '' then
      new.state := jsonb_set(new.state, '{roomPassword}', '""'::jsonb, true);
    end if;
    return new;
  end if;

  -- Non-admin must still be a verified member
  if not public.is_room_member(old.code) then
    raise exception 'Akses ditolak: kamu bukan anggota kamar ini.';
  end if;

  -- Protect immutable metadata & admin-only room configuration
  new.code := old.code;
  new.created_by := old.created_by;
  new.name := old.name;
  new.description := old.description;

  if new.state is not null and old.state is not null then
    new.state := jsonb_set(new.state, '{adminMemberId}', coalesce(old.state->'adminMemberId', '""'::jsonb), true);
    new.state := jsonb_set(new.state, '{room}', coalesce(old.state->'room', '{}'::jsonb), true);
    new.state := jsonb_set(new.state, '{roomPassword}', '""'::jsonb, true);
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_rooms_update on public.rooms;
create trigger trg_guard_rooms_update
  before update on public.rooms
  for each row execute function public.guard_rooms_update();

-- ----------------------------------------------------------------------------
-- 7. ROW LEVEL SECURITY POLICIES
-- ----------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.rooms enable row level security;
alter table public.room_members enable row level security;
alter table public.room_invites enable row level security;

-- Drop any legacy permissive public policy on public.rooms
drop policy if exists "Public rooms access" on public.rooms;
drop policy if exists "Allow public read/write" on public.rooms;
drop policy if exists "Enable read access for all users" on public.rooms;
drop policy if exists "Enable all access for all users" on public.rooms;

-- profiles policies
drop policy if exists "profiles_select_own_or_roommates" on public.profiles;
create policy "profiles_select_own_or_roommates"
  on public.profiles for select
  to authenticated
  using (auth.uid() = id or public.shares_room_with(id));

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own"
  on public.profiles for insert
  to authenticated
  with check (auth.uid() = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
  on public.profiles for update
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- rooms policies (ONLY authorized room members can read/update; create via RPC)
drop policy if exists "rooms_select_members" on public.rooms;
create policy "rooms_select_members"
  on public.rooms for select
  to authenticated
  using (public.is_room_member(code));

drop policy if exists "rooms_update_members" on public.rooms;
create policy "rooms_update_members"
  on public.rooms for update
  to authenticated
  using (public.is_room_member(code))
  with check (public.is_room_member(code));

drop policy if exists "rooms_delete_admin" on public.rooms;
create policy "rooms_delete_admin"
  on public.rooms for delete
  to authenticated
  using (public.is_room_admin(code));

-- room_members policies (members can read co-members; mutations ONLY via trusted RPCs)
drop policy if exists "room_members_select_same_room" on public.room_members;
create policy "room_members_select_same_room"
  on public.room_members for select
  to authenticated
  using (public.is_room_member(room_code));

-- room_invites policies (ONLY room admins can inspect invite metadata; mutations via RPCs)
drop policy if exists "room_invites_select_admin" on public.room_invites;
create policy "room_invites_select_admin"
  on public.room_invites for select
  to authenticated
  using (public.is_room_admin(room_code));

-- ----------------------------------------------------------------------------
-- 8. TRUSTED TRANSACTIONAL RPC FUNCTIONS
-- ----------------------------------------------------------------------------

-- Helper to slugify a room name into a unique room code
create or replace function public.slugify_room_code(p_name text)
returns text
language plpgsql
immutable
as $$
declare
  v_slug text;
begin
  v_slug := regexp_replace(lower(trim(coalesce(p_name, ''))), '[^a-z0-9]+', '-', 'g');
  v_slug := trim(both '-' from v_slug);
  if v_slug = '' then
    v_slug := 'kamar';
  end if;
  return left(v_slug, 40);
end;
$$;

-- A) Create Room + automatically register creator as ADMIN in one atomic transaction
create or replace function public.create_room_with_admin(
  p_name text,
  p_description text default '',
  p_room_type text default 'Kost'
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_clean_name text := trim(coalesce(p_name, ''));
  v_clean_desc text := left(trim(coalesce(p_description, '')), 240);
  v_room_type text := case when p_room_type in ('Asrama', 'Kost', 'Kontrakan', 'Apartemen') then p_room_type else 'Kost' end;
  v_display_name text;
  v_base_code text;
  v_code text;
  v_member_id text;
  v_state jsonb;
begin
  if v_uid is null then
    raise exception 'Autentikasi diperlukan untuk membuat kamar.';
  end if;
  if length(v_clean_name) < 2 then
    raise exception 'Nama kamar minimal 2 karakter.';
  end if;

  select nullif(trim(display_name), '')
  into v_display_name
  from public.profiles
  where id = v_uid;

  if v_display_name is null then
    select coalesce(
      nullif(trim(raw_user_meta_data->>'display_name'), ''),
      split_part(coalesce(email, 'Admin'), '@', 1)
    )
    into v_display_name
    from auth.users
    where id = v_uid;

    insert into public.profiles (id, display_name)
    values (v_uid, left(coalesce(v_display_name, 'Admin'), 60))
    on conflict (id) do update set display_name = excluded.display_name;
  end if;

  v_base_code := public.slugify_room_code(v_clean_name);
  v_code := v_base_code;
  if exists (select 1 from public.rooms where code = v_code) then
    v_code := v_base_code || '-' || encode(gen_random_bytes(3), 'hex');
  end if;

  v_member_id := 'm-' || replace(v_uid::text, '-', '');

  v_state := jsonb_build_object(
    'version', 5,
    'roomCode', v_code,
    'roomPassword', '',
    'stateVersion', 1,
    'adminMemberId', v_member_id,
    'room', jsonb_build_object(
      'name', v_clean_name,
      'description', v_clean_desc,
      'type', v_room_type,
      'budget', 500000,
      'reminderTime', '07:00',
      'requireProof', false,
      'requireTransactionProof', true,
      'budgetEnabled', true
    ),
    'members', jsonb_build_array(
      jsonb_build_object(
        'id', v_member_id,
        'userId', v_uid::text,
        'role', 'admin',
        'name', v_display_name,
        'away', false,
        'qris', null
      )
    ),
    'chores', '[]'::jsonb,
    'expenses', '[]'::jsonb,
    'chatMessages', '[]'::jsonb,
    'isDemo', false
  );

  insert into public.rooms (code, name, description, created_by, state, updated_at)
  values (v_code, v_clean_name, v_clean_desc, v_uid, v_state, now());

  insert into public.room_members (room_code, user_id, member_id, role)
  values (v_code, v_uid, v_member_id, 'admin');

  return jsonb_build_object(
    'room_code', v_code,
    'member_id', v_member_id,
    'role', 'admin',
    'state', v_state
  );
end;
$$;

-- B) Generate a private cryptographically random invitation (Admin ONLY; stores SHA-256 hash)
create or replace function public.create_room_invite(
  p_room_code text,
  p_expires_hours integer default 72,
  p_max_uses integer default 1,
  p_label text default '',
  p_claim_member_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_hours integer := greatest(1, least(720, coalesce(p_expires_hours, 72)));
  v_max_uses integer := greatest(1, least(20, coalesce(p_max_uses, 1)));
  v_raw_token text;
  v_hash text;
  v_expires timestamptz;
  v_id uuid;
  v_claim text := nullif(trim(coalesce(p_claim_member_id, '')), '');
begin
  if v_uid is null or not public.is_room_admin(p_room_code) then
    raise exception 'Hanya Admin Kamar yang dapat membuat undangan.';
  end if;

  if v_claim is not null then
    v_max_uses := 1;
    if exists (
      select 1 from public.room_members
      where room_code = p_room_code and member_id = v_claim
    ) then
      raise exception 'Profil penghuni ini sudah terhubung dengan akun lain.';
    end if;
  end if;

  v_raw_token := replace(replace(encode(gen_random_bytes(18), 'base64'), '+', '-'), '/', '_');
  v_raw_token := rtrim(v_raw_token, '=');
  v_hash := encode(digest(v_raw_token, 'sha256'), 'hex');
  v_expires := now() + make_interval(hours => v_hours);

  insert into public.room_invites (
    room_code,
    token_hash,
    label,
    created_by,
    expires_at,
    max_uses,
    claim_member_id
  )
  values (
    p_room_code,
    v_hash,
    left(trim(coalesce(p_label, '')), 60),
    v_uid,
    v_expires,
    v_max_uses,
    v_claim
  )
  returning id into v_id;

  return jsonb_build_object(
    'id', v_id,
    'room_code', p_room_code,
    'token', v_raw_token,
    'expires_at', v_expires,
    'max_uses', v_max_uses,
    'label', left(trim(coalesce(p_label, '')), 60),
    'claim_member_id', v_claim
  );
end;
$$;

-- C) Revoke an invitation (Admin ONLY)
create or replace function public.revoke_room_invite(p_invite_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_room_code text;
begin
  select room_code into v_room_code
  from public.room_invites
  where id = p_invite_id;

  if v_room_code is null then
    raise exception 'Undangan tidak ditemukan.';
  end if;

  if auth.uid() is null or not public.is_room_admin(v_room_code) then
    raise exception 'Hanya Admin Kamar yang dapat mencabut undangan.';
  end if;

  update public.room_invites
  set revoked_at = now()
  where id = p_invite_id and revoked_at is null;

  return true;
end;
$$;

-- D) Redeem a private invitation token (transactional, NEVER grants admin)
create or replace function public.redeem_room_invite(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_token text := trim(coalesce(p_token, ''));
  v_hash text;
  v_invite record;
  v_room record;
  v_display_name text;
  v_member_id text;
  v_members jsonb;
  v_updated_members jsonb;
  v_new_state jsonb;
  v_claimed boolean := false;
begin
  if v_uid is null then
    raise exception 'Masuk ke akun Sekamar terlebih dahulu untuk bergabung ke kamar.';
  end if;
  if length(v_token) < 8 then
    raise exception 'Kode undangan tidak valid.';
  end if;

  v_hash := encode(digest(v_token, 'sha256'), 'hex');

  select *
  into v_invite
  from public.room_invites
  where token_hash = v_hash
  for update;

  if not found then
    raise exception 'Undangan tidak ditemukan atau kode salah.';
  end if;
  if v_invite.revoked_at is not null then
    raise exception 'Undangan ini telah dicabut oleh Admin Kamar.';
  end if;
  if v_invite.expires_at <= now() then
    raise exception 'Undangan ini sudah kedaluwarsa. Minta undangan baru ke Admin Kamar.';
  end if;
  if v_invite.used_count >= v_invite.max_uses then
    raise exception 'Undangan ini sudah mencapai batas pemakaian.';
  end if;

  if exists (
    select 1 from public.room_members
    where room_code = v_invite.room_code and user_id = v_uid
  ) then
    raise exception 'Kamu sudah menjadi anggota kamar ini.';
  end if;

  select * into v_room
  from public.rooms
  where code = v_invite.room_code
  for update;

  if not found then
    raise exception 'Kamar tidak ditemukan.';
  end if;

  select nullif(trim(display_name), '')
  into v_display_name
  from public.profiles
  where id = v_uid;

  if v_display_name is null then
    select coalesce(
      nullif(trim(raw_user_meta_data->>'display_name'), ''),
      split_part(coalesce(email, 'Penghuni'), '@', 1)
    )
    into v_display_name
    from auth.users
    where id = v_uid;

    insert into public.profiles (id, display_name)
    values (v_uid, left(coalesce(v_display_name, 'Penghuni'), 60))
    on conflict (id) do nothing;
  end if;

  v_members := coalesce(v_room.state->'members', '[]'::jsonb);

  -- Optional legacy member claim (preserves existing member_id, chores, expenses & history)
  if v_invite.claim_member_id is not null then
    if exists (
      select 1 from jsonb_array_elements(v_members) elem
      where elem->>'id' = v_invite.claim_member_id
    ) and not exists (
      select 1 from public.room_members
      where room_code = v_invite.room_code and member_id = v_invite.claim_member_id
    ) then
      v_member_id := v_invite.claim_member_id;
      v_claimed := true;
      select jsonb_agg(
        case
          when elem->>'id' = v_member_id
          then elem || jsonb_build_object('userId', v_uid::text, 'role', 'member', 'name', coalesce(v_display_name, elem->>'name'))
          else elem
        end
      )
      into v_updated_members
      from jsonb_array_elements(v_members) elem;
    end if;
  end if;

  if not v_claimed then
    v_member_id := 'm-' || replace(v_uid::text, '-', '');
    v_updated_members := v_members || jsonb_build_array(
      jsonb_build_object(
        'id', v_member_id,
        'userId', v_uid::text,
        'role', 'member',
        'name', v_display_name,
        'away', false,
        'qris', null
      )
    );
  end if;

  -- Always assign 'member' role (invitations NEVER grant admin)
  insert into public.room_members (room_code, user_id, member_id, role)
  values (v_invite.room_code, v_uid, v_member_id, 'member');

  update public.room_invites
  set used_count = used_count + 1
  where id = v_invite.id;

  v_new_state := jsonb_set(
    jsonb_set(
      v_room.state,
      '{members}',
      v_updated_members,
      true
    ),
    '{stateVersion}',
    to_jsonb(coalesce((v_room.state->>'stateVersion')::integer, 1) + 1),
    true
  );

  update public.rooms
  set state = v_new_state, updated_at = now()
  where code = v_invite.room_code;

  return jsonb_build_object(
    'room_code', v_invite.room_code,
    'member_id', v_member_id,
    'role', 'member',
    'claimed_legacy', v_claimed,
    'state', v_new_state
  );
end;
$$;

-- E) Transfer Admin role cleanly inside trusted DB transaction (Admin ONLY)
create or replace function public.transfer_room_admin(
  p_room_code text,
  p_target_member_id text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_target_uid uuid;
  v_room record;
  v_new_state jsonb;
begin
  if v_uid is null or not public.is_room_admin(p_room_code) then
    raise exception 'Hanya Admin Kamar yang dapat memindahkan peran Admin.';
  end if;

  select user_id into v_target_uid
  from public.room_members
  where room_code = p_room_code and member_id = p_target_member_id;

  if v_target_uid is null then
    raise exception 'Penghuni tujuan belum terhubung ke akun Sekamar.';
  end if;

  -- Update rooms.state.adminMemberId FIRST while caller is still admin
  -- so trg_guard_rooms_update allows updating adminMemberId.
  select * into v_room from public.rooms where code = p_room_code for update;
  if found then
    v_new_state := jsonb_set(
      jsonb_set(v_room.state, '{adminMemberId}', to_jsonb(p_target_member_id), true),
      '{stateVersion}',
      to_jsonb(coalesce((v_room.state->>'stateVersion')::integer, 1) + 1),
      true
    );

    if jsonb_typeof(v_new_state->'members') = 'array' then
      v_new_state := jsonb_set(
        v_new_state,
        '{members}',
        coalesce(
          (
            select jsonb_agg(
              case
                when elem->>'id' = p_target_member_id then jsonb_set(elem, '{role}', '"admin"'::jsonb, true)
                when elem->>'role' = 'admin' then jsonb_set(elem, '{role}', '"member"'::jsonb, true)
                else elem
              end
            )
            from jsonb_array_elements(v_new_state->'members') as elem
          ),
          v_new_state->'members'
        ),
        true
      );
    end if;

    update public.rooms
    set state = v_new_state,
        updated_at = now()
    where code = p_room_code;
  end if;

  update public.room_members
  set role = 'member'
  where room_code = p_room_code and user_id = v_uid;

  update public.room_members
  set role = 'admin'
  where room_code = p_room_code and user_id = v_target_uid;

  return true;
end;
$$;

-- F) Remove member from room_members (Admin ONLY; cannot remove Admin)
create or replace function public.remove_room_member_auth(
  p_room_code text,
  p_target_member_id text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_target_role text;
begin
  if auth.uid() is null or not public.is_room_admin(p_room_code) then
    raise exception 'Hanya Admin Kamar yang dapat menghapus anggota.';
  end if;

  select role into v_target_role
  from public.room_members
  where room_code = p_room_code and member_id = p_target_member_id;

  if v_target_role = 'admin' then
    raise exception 'Tidak dapat menghapus Admin Kamar.';
  end if;

  delete from public.room_members
  where room_code = p_room_code and member_id = p_target_member_id;

  return true;
end;
$$;

-- G) List all rooms the authenticated user belongs to (with trusted role & member_id)
create or replace function public.list_my_rooms()
returns table (
  room_code text,
  room_name text,
  description text,
  role text,
  member_id text,
  member_count integer,
  updated_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    r.code as room_code,
    coalesce(nullif(trim(r.name), ''), nullif(trim(r.state->'room'->>'name'), ''), r.code) as room_name,
    coalesce(r.description, r.state->'room'->>'description', '') as description,
    rm.role,
    rm.member_id,
    (
      select count(*)::integer
      from public.room_members rm2
      where rm2.room_code = r.code
    ) as member_count,
    r.updated_at
  from public.room_members rm
  join public.rooms r on r.code = rm.room_code
  where rm.user_id = auth.uid()
  order by r.updated_at desc;
$$;

-- ----------------------------------------------------------------------------
-- 9. RECEIPT STORAGE BUCKET RLS (if 'receipts' storage bucket is used)
-- Enforces that only verified members of room `<room_code>/...` can access files
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('receipts', 'receipts', false)
on conflict (id) do update set public = false;

drop policy if exists "receipts_select_room_member" on storage.objects;
create policy "receipts_select_room_member"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'receipts'
    and public.is_room_member((storage.foldername(name))[1])
  );

drop policy if exists "receipts_insert_room_member" on storage.objects;
create policy "receipts_insert_room_member"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'receipts'
    and public.is_room_member((storage.foldername(name))[1])
  );

drop policy if exists "receipts_delete_room_admin" on storage.objects;
create policy "receipts_delete_room_admin"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'receipts'
    and public.is_room_admin((storage.foldername(name))[1])
  );

-- ----------------------------------------------------------------------------
-- 10. REALTIME PUBLICATION
-- ----------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'rooms'
  ) then
    alter publication supabase_realtime add table public.rooms;
  end if;
end $$;
