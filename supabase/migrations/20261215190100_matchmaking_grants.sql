-- Privileges for matchmaking (see 20261215190000_matchmaking.sql).
-- Browsers get nothing: the queue is private. Only the game server function
-- (service role) reads and clears queue rows and calls the queue functions.
-- (UPDATE lets the integration tests stand in for waiting by moving
-- timestamps back, the same way they move game clocks.)
grant select, update, delete on public.match_queue to service_role;
grant execute on function public.enter_queue(uuid, text, integer) to service_role;
grant execute on function public.queue_candidates(uuid, text, integer, integer, integer, integer) to service_role;
grant execute on function public.pair_from_queue(uuid, uuid, text, smallint, jsonb, integer) to service_role;
