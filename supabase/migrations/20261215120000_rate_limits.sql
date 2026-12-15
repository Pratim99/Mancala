-- Per-account rate limits for the `game` server function.
--
-- The server function runs as many short-lived copies, so its counters live
-- here. There is one row per account and bucket ('request', 'create', 'join'),
-- holding the start of the current fixed window and the hits counted in it,
-- so the table never grows beyond (accounts x buckets) rows.
--
-- Browsers have no access at all: only the service role (the server
-- function) may call hit_rate_limit, and the table has no policies.

create table public.rate_limits (
  user_id      uuid not null references auth.users (id) on delete cascade,
  bucket       text not null check (bucket ~ '^[a-z_]{1,20}$'),
  window_start timestamptz not null,
  hits         integer not null,
  primary key (user_id, bucket)
);

comment on table public.rate_limits is 'Request counters per account and bucket for the game server function (fixed windows).';

alter table public.rate_limits enable row level security;
revoke all on public.rate_limits from anon, authenticated;

-- Records one hit for p_user in p_bucket and returns true while the account
-- has made at most p_limit hits in the current window of p_window_seconds.
-- Windows are aligned to the epoch, so every caller agrees on where a window
-- starts. A single upsert makes the count atomic under concurrent requests.
create function public.hit_rate_limit(
  p_user uuid,
  p_bucket text,
  p_limit integer,
  p_window_seconds integer
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  win  timestamptz;
  used integer;
begin
  if p_limit < 1 or p_window_seconds < 1 then
    raise exception 'hit_rate_limit: limit and window must be positive';
  end if;
  win := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  insert into public.rate_limits as r (user_id, bucket, window_start, hits)
  values (p_user, p_bucket, win, 1)
  on conflict (user_id, bucket) do update
    set hits = case when r.window_start = excluded.window_start then r.hits + 1 else 1 end,
        window_start = excluded.window_start
  returning r.hits into used;
  return used <= p_limit;
end;
$$;

revoke execute on function public.hit_rate_limit(uuid, text, integer, integer) from public, anon, authenticated;
