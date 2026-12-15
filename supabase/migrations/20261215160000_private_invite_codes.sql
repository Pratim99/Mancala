-- Security fixes for online play (audit of 2026-12-15).
--
-- 1. Invite codes are private to the players seated in a game. Before this,
--    anyone (even signed out) could list every waiting game's code through
--    the public API or read it from a game's live updates, and join any game.
--    Browsers now read every column of `games` except `code` (column grants in
--    20261215160100_private_invite_code_grants.sql); a seated player gets the
--    code from invite_code(), and live updates no longer carry it.
-- 2. Finishing a game whose opponent's account was deleted no longer fails.
--    Deleting an account empties its seat (on delete set null), and the
--    rating update then wrote NULL into the other player's rating, so every
--    resignation or final move in that game failed with a server error. Such a
--    game now ends normally without changing anyone's rating.

-- ---------------------------------------------------------------- invite codes

-- The invite code of game p_game, for a player seated in it; NULL for anyone else.
create function public.invite_code(p_game uuid) returns text
language sql stable security definer set search_path = '' as $$
  select g.code
    from public.games g
   where g.id = p_game
     and (select auth.uid()) in (g.dark, g.light);
$$;

revoke execute on function public.invite_code(uuid) from public, anon, authenticated;

-- Broadcasts the changed game on its private channel "game:<id>", without the
-- invite code: any signed-in account may listen to any game's channel.
create or replace function public.broadcast_game_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send(to_jsonb(new) - 'code', 'game', 'game:' || new.id::text, true);
  return null;
end;
$$;

-- ---------------------------------------------------------------- ratings with an empty seat

-- Same as in 20261215000000_online_play.sql, except that ratings and records
-- are only updated when both seats still hold an account.
create or replace function public.commit_game_update(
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

  -- A deleted account leaves its seat empty; such a game ends unrated.
  if p_result is not null and g.dark is not null and g.light is not null then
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
