/**
 * Web Worker entry point for the AI: runs planTurn off the main thread so the
 * UI never freezes while the computer thinks.
 *
 * Protocol: the client posts an AiRequest, the worker answers with an
 * AiResponse carrying the same id (either a plan or an error message).
 */
import type { GameState } from '../core';
import type { AiLevel } from './client';
import { planTurn, type SearchOptions, type TurnPlan } from './search';

/** Message sent from the client to the worker. */
export interface AiRequest {
  id: number;
  state: GameState;
  level: AiLevel;
  opts: SearchOptions;
}

/** Message sent back from the worker. */
export interface AiResponse {
  id: number;
  plan?: TurnPlan;
  error?: string;
}

/** Minimal view of the worker global scope (avoids needing the WebWorker lib). */
interface WorkerScope {
  onmessage: ((e: MessageEvent<AiRequest>) => void) | null;
  postMessage(msg: AiResponse): void;
}

const scope = self as unknown as WorkerScope;

/** Handles one search request and posts the plan (or the error) back. */
scope.onmessage = (e: MessageEvent<AiRequest>): void => {
  const { id, state, level, opts } = e.data;
  try {
    scope.postMessage({ id, plan: planTurn(state, level, opts) });
  } catch (err) {
    scope.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
