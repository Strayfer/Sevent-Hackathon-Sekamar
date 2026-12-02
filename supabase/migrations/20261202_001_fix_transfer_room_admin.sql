-- Fix transfer_room_admin ordering: update rooms.state.adminMemberId BEFORE
-- demoting the caller in room_members so trg_guard_rooms_update allows the change.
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

notify pgrst, 'reload schema';
