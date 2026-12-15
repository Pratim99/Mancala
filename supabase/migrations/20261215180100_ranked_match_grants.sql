-- Privileges for ranked matches and game clocks (see 20261215180000_ranked_matches.sql).
-- Browsers read games column by column (the invite code stays hidden), so the
-- new columns need their own grants. Matches are readable in full. Only the
-- game server function (service role) may call the writing functions.
grant select (mode, clock_ms, increment_ms, match_id, match_game, next_game) on public.games to anon, authenticated;
grant select on public.matches to anon, authenticated;
grant select, insert, update on public.matches to service_role;
grant execute on function public.start_game(uuid, text, uuid) to service_role;
grant execute on function public.rate_pair(uuid, uuid, double precision) to service_role;
grant execute on function public.commit_game_change(uuid, integer, jsonb, smallint, jsonb, jsonb) to service_role;
grant execute on function public.commit_game_update(uuid, integer, jsonb, smallint, jsonb) to service_role;
