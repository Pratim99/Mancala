-- Explicit privileges for the rate limiter (see 20261215120000_rate_limits.sql).
--
-- Newer hosted Supabase projects do not grant the API roles anything on new
-- objects automatically. Only the game server function (service role) may
-- count hits. hit_rate_limit is SECURITY DEFINER, so it reaches the
-- rate_limits table with its owner's rights; no role gets the table itself.
grant execute on function public.hit_rate_limit(uuid, text, integer, integer) to service_role;
