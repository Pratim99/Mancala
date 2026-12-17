-- Privileges for the rating overhaul (see 20261217000000_rating_overhaul.sql).
-- Rating history is readable by everyone; only the game server function
-- (service role) may rate a match, through commit_game_change.
grant select on public.rating_history to anon, authenticated;
grant select, insert on public.rating_history to service_role;
grant execute on function public.rate_match(uuid, double precision) to service_role;
