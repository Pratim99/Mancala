-- Privileges for the turn clock (see 20261215170000_turn_clock.sql).
-- Browsers read games column by column (the invite code stays hidden), so the
-- new column needs its own grant.
grant select (turn_started_at) on public.games to anon, authenticated;
grant execute on function public.commit_game_update(uuid, integer, jsonb, smallint, jsonb) to service_role;
