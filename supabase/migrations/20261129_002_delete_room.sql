create or replace function public.delete_room(p_room_code text)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if auth.uid() is null or not public.is_room_admin(p_room_code) then
    raise exception 'Hanya Admin Kamar yang dapat menghapus kamar.';
  end if;
  delete from storage.objects
  where bucket_id = 'receipts'
    and (storage.foldername(name))[1] = p_room_code;
  delete from public.rooms where code = p_room_code;
  return true;
end;
$$;
notify pgrst, 'reload schema';
