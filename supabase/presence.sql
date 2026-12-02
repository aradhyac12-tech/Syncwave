-- SyncWave presence storage. Run once: Supabase dashboard -> SQL Editor -> paste -> Run. Safe to run again.
-- One short-lived row per network. The table is closed to API keys; only the two functions below can be called.
create table if not exists public.sw_presence (
  room text primary key,
  data text not null,
  expires_at timestamptz not null
);
alter table public.sw_presence enable row level security;
revoke all on table public.sw_presence from public, anon, authenticated;

create or replace function public.sw_presence_get(p_room text)
returns text language sql stable security definer set search_path = '' as
$$ select data from public.sw_presence where room = p_room and expires_at > now() $$;

create or replace function public.sw_presence_set(p_room text, p_data text, p_ttl integer)
returns void language plpgsql security definer set search_path = '' as
$$
begin
  if p_room is null or p_room !~ '^sw:rdv:[0-9a-f]{32}$' or p_data is null or length(p_data) > 32768 or p_ttl is null or p_ttl < 1 or p_ttl > 120 then
    raise exception 'invalid presence row';
  end if;
  delete from public.sw_presence where expires_at <= now();
  insert into public.sw_presence (room, data, expires_at) values (p_room, p_data, now() + make_interval(secs => p_ttl))
  on conflict (room) do update set data = excluded.data, expires_at = excluded.expires_at;
end
$$;

revoke all on function public.sw_presence_get(text) from public;
revoke all on function public.sw_presence_set(text, text, integer) from public;
grant execute on function public.sw_presence_get(text) to anon;
grant execute on function public.sw_presence_set(text, text, integer) to anon;

-- Make the API see the new functions at once.
notify pgrst, 'reload schema';
