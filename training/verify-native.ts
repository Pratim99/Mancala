/**
 * Checks the native trainer (training/native/sown_train.c) against the
 * TypeScript code the website actually runs.
 *
 * Usage:  sown_train verify 500 7 > games.txt
 *         node training/dist/verify-native.mjs games.txt
 *
 * For every game the C program printed, this replays each turn through
 *   1. the core rules engine (src/core, the source of truth): the turn must
 *      be legal, the number of legal turns must match, and the final result
 *      and turn count must match;
 *   2. the AI's FastBoard (src/ai/fastboard.ts): same legal-turn count, and
 *      the learned-evaluation feature vector (src/ai/features.ts) after
 *      every turn must equal the C one to within 1e-9, and the hand-tuned
 *      evaluation (src/ai/evaluate.ts) must equal the C port's value.
 * Any mismatch is printed and the script exits with code 1.
 */
import { readFileSync } from 'node:fs';
import { FastBoard, MAX_TURNS, turnToMoves } from '../src/ai/fastboard';
import { FEATURE_COUNT, extractFeatures } from '../src/ai/features';
import { evaluate } from '../src/ai/evaluate';
import {
  applyMove, legalPlacements, legalSows, newGame, type GameState, type PlaceMove, type SowMove,
} from '../src/core';

/** Counts the legal full turns in a core state (every placement x the sows it allows). */
function coreTurnCount(s: GameState): number {
  if (s.phase === 'place') {
    let n = 0;
    for (const cell of legalPlacements(s)) n += legalSows(applyMove(s, { kind: 'place', cell })).length;
    return n;
  }
  const n = legalSows(s).length;
  return n === 0 ? 1 : n; // a sow phase with no sow is one "pass" turn in FastBoard
}

/** Replays all games in the verify file and returns the number of mismatches. */
function verify(path: string): number {
  const lines = readFileSync(path, 'utf8').trim().split('\n');
  const moves = new Int32Array(MAX_TURNS);
  const phi = new Float64Array(FEATURE_COUNT);
  let errors = 0;
  let games = 0;
  let turns = 0;
  const wins: Record<string, number> = {};
  let core: GameState = newGame();
  let fast = FastBoard.fromState(core);
  /** Records a mismatch (only the first few are printed). */
  const fail = (msg: string): void => {
    if (errors++ < 20) console.log(`game ${games} turn ${core.turnsPlayed}: ${msg}`);
  };
  for (const line of lines) {
    const parts = line.split(' ');
    if (parts[0] === 'G') {
      core = newGame();
      fast = FastBoard.fromState(core);
      games++;
    } else if (parts[0] === 'T') {
      turns++;
      const code = Number(parts[1]);
      const n = Number(parts[2]);
      const fn = fast.genTurns(moves);
      if (fn !== n) fail(`FastBoard has ${fn} legal turns, C has ${n}`);
      if (!moves.subarray(0, fn).includes(code)) fail(`turn ${code} not legal in FastBoard`);
      const cn = coreTurnCount(core);
      if (cn !== n) fail(`core engine has ${cn} legal turns, C has ${n}`);
      const { place, sow } = turnToMoves(code);
      try {
        if (place) core = applyMove(core, place as PlaceMove);
        if (sow) core = applyMove(core, sow as SowMove);
        else if (!core.result) fail('C passed but core has a legal sow');
      } catch (e) {
        fail(`core rejected turn ${code}: ${(e as Error).message}`);
      }
      fast.applyTurn(code);
      if (parts.length > 3) {
        extractFeatures(fast, phi);
        for (let i = 0; i < FEATURE_COUNT; i++) {
          const c = Number(parts[3 + i]);
          if (Math.abs(c - phi[i]) > 1e-9) {
            fail(`feature ${i}: TypeScript ${phi[i]}, C ${c}`);
            break;
          }
        }
        // The hand-tuned evaluation (used by recipe 2's opponent) must match too.
        const classicC = Number(parts[3 + FEATURE_COUNT]);
        const classicTs = evaluate(fast, 0, true);
        if (Math.abs(classicC - classicTs) > 1e-6) fail(`hand-tuned evaluation: TypeScript ${classicTs}, C ${classicC}`);
      }
    } else if (parts[0] === 'R') {
      const winner = Number(parts[1]);
      const coreWinner = !core.result ? 'running' : core.result.winner === null ? -1 : core.result.winner;
      if (coreWinner !== winner) fail(`result: core ${coreWinner}, C ${winner}`);
      if (core.turnsPlayed !== Number(parts[2])) fail(`turns: core ${core.turnsPlayed}, C ${parts[2]}`);
      const key = core.result ? `${core.result.reason}` : 'running';
      wins[key] = (wins[key] ?? 0) + 1;
    }
  }
  console.log(`checked ${games} games, ${turns} turns; endings ${JSON.stringify(wins)}; mismatches: ${errors}`);
  return errors;
}

process.exit(verify(process.argv[2]) === 0 ? 0 : 1);
