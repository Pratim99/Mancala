-- Privileges for game activity (see 20261217040000_game_activity.sql).
-- Browsers get nothing. The game server function (service role) reads the
-- table and records activity through touch_game_activity. (UPDATE lets the
-- integration tests stand in for idle time by moving timestamps back.)
grant select, update on public.game_activity to service_role;
grant execute on function public.touch_game_activity(uuid, uuid) to service_role;
