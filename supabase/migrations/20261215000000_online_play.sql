-- Five Wells online play: player profiles with ratings, games, and live updates.
--
-- Design notes
-- * Browsers may READ profiles and games, but never write them directly. Every
--   change goes through the `game` Edge Function, which checks the move with
--   the same TypeScript rules engine the browser uses and then calls the
--   service-only SQL functions below. That keeps ranked results honest.
-- * A game row stores the full list of half-moves. The current position is
--   always recomputed from that list, so it can never disagree with history.
-- * Live updates use Realtime Broadcast on a private channel per game
--   ("game:<id>"), sent by a trigger. Broadcast fans out cheaply to many
--   subscribers, which scales better than per-row change feeds.

-- ---------------------------------------------------------------- profiles

create table public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  username     text not null check (username ~ '^[A-Za-z0-9_]{3,20}$'),
  rating       integer not null default 1200,
  games_played integer not null default 0,
  wins         integer not null default 0,
  losses       integer not null default 0,
  draws        integer not null default 0,
  created_at   timestamptz not null default now()
);

comment on table public.profiles is 'One row per account: public username, Elo rating and win/loss record.';

-- Usernames are unique regardless of letter case.
create unique index profiles_username_lower_idx on public.profiles (lower(username));
-- Serves the leaderboard (highest rating first among players who have finished a game).
create index profiles_leaderboard_idx on public.profiles (rating desc) where games_played > 0;

-- Creates a profile for every new account. The username comes from the
-- sign-up form (user metadata); if it is missing, invalid or taken, a
-- unique fallback such as "player_1a2b3c4d" is used instead.
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  wanted text := new.raw_user_meta_data ->> 'username';
begin
  if wanted is null
     or wanted !~ '^[A-Za-z0-9_]{3,20}$'
     or exists (select 1 from public.profiles p where lower(p.username) = lower(wanted)) then
    wanted := 'player_' || substr(replace(new.id::text, '-', ''), 1, 8);
  end if;
  insert into public.profiles (id, username) values (new.id, wanted);
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

alter table public.profiles enable row level security;

create policy "Profiles are public" on public.profiles
  for select to anon, authenticated using (true);

create policy "Players may rename themselves" on public.profiles
  for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

-- Only the username column may be changed by its owner; ratings and records are server-only.
revoke insert, update, delete on public.profiles from anon, authenticated;
grant update (username) on public.profiles to authenticated;

-- ---------------------------------------------------------------- games

create table public.games (
  id           uuid primary key default gen_random_uuid(),
  -- Short invite code shared in the link (?game=CODE).
  code         text not null unique check (code ~ '^[A-Z2-9]{6}$'),
  status       text not null default 'waiting' check (status in ('waiting', 'active', 'finished', 'aborted')),
  dark         uuid references public.profiles (id) on delete set null,
  light        uuid references public.profiles (id) on delete set null,
  created_by   uuid not null references public.profiles (id) on delete cascade,
  -- Every half-move so far, as rules-engine Move objects.
  moves        jsonb not null default '[]'::jsonb check (jsonb_typeof(moves) = 'array'),
  move_count   integer not null default 0,
  -- Whose turn it is (0 = Dark, 1 = Light), kept for game lists.
  to_move      smallint not null default 0 check (to_move in (0, 1)),
  -- {"winner": 0 | 1 | null, "reason": "wells" | "squares" | "beads" | "draw" | "resign"}
  result       jsonb,
  -- Rating change applied when the game ended: [dark, light].
  rating_delta jsonb,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check (move_count = jsonb_array_length(moves))
);

comment on table public.games is 'Online games. Written only by the game Edge Function; readable by everyone.';

create index games_dark_idx on public.games (dark, updated_at desc);
create index games_light_idx on public.games (light, updated_at desc);
-- Lets a cleanup job find stale games quickly.
create index games_open_idx on public.games (updated_at) where status in ('waiting', 'active');

alter table public.games enable row level security;

create policy "Games are public" on public.games
  for select to anon, authenticated using (true);

revoke insert, update, delete on public.games from anon, authenticated;

-- ---------------------------------------------------------------- server-only writes

-- Elo expected score for a player rated `a` against one rated `b`.
create function public.elo_expected(a integer, b integer) returns double precision
language sql immutable as $$
  select 1.0 / (1.0 + power(10.0, (b - a) / 400.0));
$$;

-- Appends one half-move (or a resignation) to a game, atomically.
--
-- p_expected is the move_count the caller saw; if another write got there
-- first, or the game is not active, nothing changes and NULL is returned so
-- the caller can report a conflict. When p_result is given the game is finished and both players'
-- ratings and records are updated in the same transaction (Elo, K = 32).
create function public.commit_game_update(
  p_game     uuid,
  p_expected integer,
  p_move     jsonb,
  p_to_move  smallint,
  p_result   jsonb
) returns public.games
language plpgsql security definer set search_path = '' as $$
declare
  g      public.games;
  rd     integer;
  rl     integer;
  score  double precision;
  delta  integer;
  deltas jsonb;
begin
  select * into g from public.games where id = p_game for update;
  if not found or g.status <> 'active' or g.move_count <> p_expected then
    return null;
  end if;

  if p_result is not null then
    -- Lock both profiles in a fixed order so two games ending at once cannot deadlock.
    perform 1 from public.profiles where id in (g.dark, g.light) order by id for update;
    select rating into rd from public.profiles where id = g.dark;
    select rating into rl from public.profiles where id = g.light;

    score := case (p_result ->> 'winner') when '0' then 1.0 when '1' then 0.0 else 0.5 end;
    delta := round(32 * (score - public.elo_expected(rd, rl)));
    deltas := jsonb_build_array(delta, -delta);

    update public.profiles
       set rating = rating + delta, games_played = games_played + 1,
           wins = wins + (score = 1)::int, losses = losses + (score = 0)::int, draws = draws + (score = 0.5)::int
     where id = g.dark;
    update public.profiles
       set rating = rating - delta, games_played = games_played + 1,
           wins = wins + (score = 0)::int, losses = losses + (score = 1)::int, draws = draws + (score = 0.5)::int
     where id = g.light;
  end if;

  update public.games
     set moves        = case when p_move is null then moves else moves || jsonb_build_array(p_move) end,
         move_count   = case when p_move is null then move_count else move_count + 1 end,
         to_move      = p_to_move,
         status       = case when p_result is null then status else 'finished' end,
         result       = p_result,
         rating_delta = deltas,
         updated_at   = now()
   where id = p_game
  returning * into g;
  return g;
end;
$$;

revoke execute on function public.commit_game_update(uuid, integer, jsonb, smallint, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------- live updates

-- Broadcasts the changed game on its private channel "game:<id>".
create function public.broadcast_game_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send(to_jsonb(new), 'game', 'game:' || new.id::text, true);
  return null;
end;
$$;

create trigger games_broadcast
  after insert or update on public.games
  for each row execute function public.broadcast_game_change();

-- Signed-in players may listen to game channels; nobody may send on them.
create policy "Players can listen to games" on realtime.messages
  for select to authenticated
  using (realtime.topic() like 'game:%' and realtime.messages.extension = 'broadcast');
