-- Explicit table privileges for online play.
--
-- Newer hosted Supabase projects no longer grant the API roles access to new
-- tables in `public` automatically (the local stack still does). Without
-- these grants browsers got "permission denied" (HTTP 401) reading profiles
-- and games. Row-level security policies still decide which rows each role
-- sees; these grants only open the tables to the API at all.

-- Browsers: read-only, plus renaming yourself (column-limited, see 20261215000000).
grant usage on schema public to anon, authenticated, service_role;
grant select on public.profiles, public.games to anon, authenticated;
grant update (username) on public.profiles to authenticated;

-- The game server function (service role) reads and writes games and calls the commit function.
grant select, insert, update on public.games to service_role;
grant select, update on public.profiles to service_role;
grant execute on function public.commit_game_update(uuid, integer, jsonb, smallint, jsonb) to service_role;
grant execute on function public.elo_expected(integer, integer) to service_role;
