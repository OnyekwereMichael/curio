-- Fact or Fiction: raise the room size from 8 to 100 players. Only the join check changes.
create or replace function public.fof_join_room(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); r public.fof_rooms;
begin
  if uid is null then raise exception 'Not signed in'; end if;
  select * into r from public.fof_rooms
    where code = upper(btrim(p_code)) and status in ('lobby','playing','finished') and expires_at > now() for update;
  if not found then raise exception 'No game found with that code'; end if;
  if exists (select 1 from public.fof_players where room_id = r.id and user_id = uid) then   -- refresh / rejoin: restore the seat
    update public.fof_players set left_at = null where room_id = r.id and user_id = uid;
    return jsonb_build_object('room_id', r.id, 'code', r.code);
  end if;
  if r.status <> 'lobby' then raise exception 'That game has already started'; end if;
  if (select count(*) from public.fof_players where room_id = r.id and left_at is null) >= 100 then
    raise exception 'That room is full (100 players max)';
  end if;
  perform public._fof_add_player(r.id, uid);
  return jsonb_build_object('room_id', r.id, 'code', r.code);
end $$;
