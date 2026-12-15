-- Privileges for private invite codes (see 20261215160000_private_invite_codes.sql).
--
-- Browsers may read every column of `games` except `code`. Row-level security
-- still lets them see every row; only the invite code is withheld. Seated
-- players fetch their own game's code through invite_code(). The game server
-- function (service role) keeps full access.
revoke select on public.games from anon, authenticated;
grant select (id, status, dark, light, created_by, moves, move_count, to_move, result, rating_delta, created_at, updated_at)
  on public.games to anon, authenticated;
grant execute on function public.invite_code(uuid) to authenticated;
grant execute on function public.commit_game_update(uuid, integer, jsonb, smallint, jsonb) to service_role;
