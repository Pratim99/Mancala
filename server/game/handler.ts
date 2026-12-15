/**
 * HTTP layer of the `game` server function: CORS, sign-in check, request
 * parsing and error mapping. Turns a web Request into a call on the game
 * service and its result into a JSON Response. Runtime-neutral (standard
 * Request/Response only), so it runs in Deno on Supabase and in Vitest.
 */
import { parseMove, type GameErrorCode, type GameRequest, type GameResponse } from '../../src/online/protocol';
import { ServiceError, cancelGame, createGame, joinGame, playMove, resign, type GameStore } from './service';

/** What the handler needs from its environment. */
export interface HandlerDeps {
  store: GameStore;
  /** Returns the account id for a bearer token, or null if it is not a valid signed-in session. */
  authenticate(token: string): Promise<string | null>;
}

/** HTTP status for each error code. */
const STATUS: Record<GameErrorCode, number> = {
  bad_request: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  illegal_move: 422,
  server_error: 500,
};

/**
 * CORS headers. The function is called from the game's web page on another
 * origin; access is controlled by the bearer token, not by origin.
 */
const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

/** Largest request body accepted, in bytes; real requests are under 200. */
const MAX_BODY_BYTES = 2048;

/** Builds a JSON response with CORS headers. */
function json(body: GameResponse, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}

/** Builds an error response. */
function fail(code: GameErrorCode, message: string): Response {
  return json({ error: { code, message } }, STATUS[code]);
}

/** True if `v` is a non-empty string of reasonable length (ids, codes). */
function isId(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= 64;
}

/** Validates the JSON body into a GameRequest, or returns null if it is malformed. */
export function parseRequest(body: unknown): GameRequest | null {
  if (typeof body !== 'object' || body === null) return null;
  const b = body as Record<string, unknown>;
  switch (b.action) {
    case 'create':
      return b.side === 0 || b.side === 1 ? { action: 'create', side: b.side } : null;
    case 'join':
      return isId(b.code) ? { action: 'join', code: b.code } : null;
    case 'move': {
      const move = parseMove(b.move);
      const seq = b.seq;
      if (!isId(b.gameId) || !move || typeof seq !== 'number' || !Number.isInteger(seq) || seq < 0) return null;
      return { action: 'move', gameId: b.gameId, seq, move };
    }
    case 'resign':
    case 'cancel':
      return isId(b.gameId) ? { action: b.action, gameId: b.gameId } : null;
    default:
      return null;
  }
}

/** Runs a validated request for `userId` against the service. */
function dispatch(store: GameStore, userId: string, req: GameRequest) {
  switch (req.action) {
    case 'create': return createGame(store, userId, req.side);
    case 'join': return joinGame(store, userId, req.code);
    case 'move': return playMove(store, userId, req.gameId, req.seq, req.move);
    case 'resign': return resign(store, userId, req.gameId);
    case 'cancel': return cancelGame(store, userId, req.gameId);
  }
}

/** Handles one HTTP request to the game function. */
export async function handleRequest(request: Request, deps: HandlerDeps): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'POST') return fail('bad_request', 'Use POST.');

  const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  const userId = token ? await deps.authenticate(token) : null;
  if (!userId) return fail('unauthorized', 'Please sign in to play online.');

  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return fail('bad_request', 'Request too large.');
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return fail('bad_request', 'Request body must be JSON.');
  }
  const req = parseRequest(body);
  if (!req) return fail('bad_request', 'Malformed request.');

  try {
    return json({ game: await dispatch(deps.store, userId, req) });
  } catch (err) {
    if (err instanceof ServiceError) return fail(err.code, err.message);
    console.error('game function failed', err);
    return fail('server_error', 'Something went wrong on the server.');
  }
}
