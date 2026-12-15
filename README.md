# Five Wells — playable web draft

Five Wells is an original two-player abstract strategy game: no luck, nothing hidden,
every consequence stays on the board. This repository is a playable browser version
written in TypeScript, with a computer opponent and a test suite. It is a draft for
playtesting the rules before the physical board is built.

The look follows the planned physical board: a **walnut** board with 8 x 8 carved
mancala cups, an entry ring of **royal blue felt** with **gold embroidered stitching**,
and the eight wells lined in coloured felt (crimson for the four outer wells, emerald
for the four inner pinwheel wells), each ringed in gold thread.

**Play it now:** https://pratim99.github.io/Mancala/

## Quick start

You need Node.js 18 or newer.

```bash
npm install
npm run dev        # opens a local server, usually http://localhost:5173
```

Other scripts:

| Command | What it does |
|---|---|
| `npm run dev` | Start the dev server with hot reload |
| `npm run build` | Type-check, then build a static site into `dist/` |
| `npm run preview` | Serve the built `dist/` folder locally |
| `npm test` | Run the Vitest suite (about 8 seconds) |
| `npm run typecheck` | Run the TypeScript compiler in strict mode, no output |

The built site in `dist/` is plain static files, so it can be hosted anywhere. This repo
publishes it to GitHub Pages automatically: `.github/workflows/deploy.yml` runs the
tests, builds, and deploys on every push to `main`. It must be served over http, not opened from disk,
because the computer opponent runs in a module Web Worker.

## The rules in one minute

- **Board:** a 10 x 10 grid. The middle 8 x 8 is the **field** (squares a1 to h8). The 36
  spaces around it are the **entry ring**, which never scores.
- **Wells:** eight marked field squares: b7, g7, b2, g2 (outer) and e6, c5, f4, d3 (inner
  pinwheel). No straight line passes through more than two wells.
- **Supply:** each player (Dark, who moves first, and Light) starts with 28 beads off the board.
- **A turn:** 1) **Place** one bead from your supply on any ring space (skipped once your
  supply is empty). 2) **Sow** (mandatory): pick any space holding your beads, lift *all
  of your* beads from it (the opponent's stay), and drop one per space in a straight line
  in one of 8 directions. The whole line must fit on the board.
- **Ownership:** a field square belongs to whoever has more beads on it. A tied square
  belongs to nobody, except a tied **well**, which belongs to whoever last sowed onto it.
- **Win:** own **5 of the 8 wells** at the end of your own turn.
- **Fallback:** if nobody gets there, play continues until every bead is placed plus 10
  sow-only rounds (76 turns in total). Then most squares wins, then most beads on your own
  squares, otherwise a draw.

The full rulebook with diagrams is the separate "Five Wells — Rulebook" document.

## How to play in the browser

- **Mode:** pick *2 players* (pass and play on one screen) or *vs Computer*, then choose
  your side and a level (easy, medium, hard). Settings are remembered.
- **Place step:** the ring spaces glow. Click or tap one.
- **Sow step:** spaces holding your beads glow. Click one to select it and eight gold
  arrows appear around it; directions that don't fit are faded. Hover an arrow to preview
  where each bead lands, then click it. On a touch screen, tap once to preview and again
  to confirm.
- **Undo** steps back a turn (against the computer, back to your last decision).
  **Esc** clears a selection, **Ctrl/Cmd+Z** undoes.
- The side panel shows each player's supply, wells (out of 5) and squares, the turn
  counter, a move log, and a "How to play" summary. A banner announces the winner and why.

## Project structure

```
five-wells/
├── index.html              Page shell: board and panel containers
├── src/
│   ├── main.ts             Entry point: loads CSS, mounts the GameController
│   ├── core/               The rules engine (no DOM, no AI, pure functions)
│   │   ├── types.ts        GameState, Move, Player, RuleConfig and the default rules
│   │   ├── board.ts        Geometry: ring vs field, wells, 8 directions, cell names, sow paths
│   │   ├── rules.ts        newGame, legalMoves, applyMove, ownership, win and fallback scoring
│   │   └── index.ts        Public entry point for the engine
│   ├── ai/                 The computer opponent
│   │   ├── client.ts       requestAiMove(state, level): runs the search in a Worker
│   │   ├── worker.ts       Web Worker entry that runs the search off the main thread
│   │   ├── search.ts       Whole-turn alpha-beta search with beams and iterative deepening
│   │   ├── evaluate.ts     Static evaluation of a position
│   │   ├── fastboard.ts    Fast mutable board used only inside the search
│   │   └── rng.ts          Seeded random numbers (repeatable games in tests)
│   ├── ui/                 Everything on screen
│   │   ├── GameController.ts  Turn flow, history and undo, input, computer turns
│   │   ├── BoardView.ts    SVG board: artwork layer plus a live layer for beads and highlights
│   │   ├── svgDefs.ts      SVG filters and gradients: walnut grain, felt, gold thread, beads
│   │   ├── geometry.ts     Board layout in SVG units, bead clustering inside a cup
│   │   ├── Panel.ts        Side panel: status, player cards, controls, log, rules
│   │   ├── EndBanner.ts    End-of-game banner
│   │   ├── notation.ts     Move-log text and status strings
│   │   ├── settings.ts     Mode, side and level settings
│   │   └── dom.ts          Small typed DOM and SVG helpers
│   └── styles/main.css     Page layout, panel styling, animations
└── tests/                  Vitest suite
    ├── rules.test.ts       Every rule from the rulebook, plus bad-input checks
    ├── fastboard.test.ts   The AI's fast board agrees with the engine over random games
    ├── ai.test.ts          Legal moves, takes wins, blocks threats, never mutates input
    ├── selfplay.test.ts    Full games between levels finish; medium beats easy
    ├── bench.test.ts       Optional benchmark (BENCH=1)
    └── helpers.ts          Test helpers to build positions and play games
```

Every file opens with a comment that explains its role, and every function and method
has a comment explaining what it does.

## How it works

### Rules engine (`src/core`)

The engine is the single source of truth for the rules, and both the UI and the tests
use it. A `GameState` is plain data: bead counts per cell for each player, who last
sowed onto each cell (for the tied-well rule), supplies, whose turn it is, the current
step (`place`, `sow` or `over`), the turn count and the result.

Every function is **pure**: `applyMove(state, move)` returns a new state and never
changes the old one. That makes undo trivial (keep a list of past states), makes the
AI safe (it can't corrupt the real game), and makes tests easy to write.

A turn is two half-moves. `applyMove` with a placement moves the game to the sow step.
`applyMove` with a sow drops the beads, records the last sower on each cell, then ends
the turn: it checks whether the mover now owns 5 wells, checks the 76-turn limit and
scores the fallback if it's reached, and hands the turn to the other player. Illegal
moves throw an error rather than being silently ignored.

`RuleConfig` holds the tunable numbers (beads per player, wells to win, extra rounds),
so a variant can be tried with `newGame({ beadsPerPlayer: 24, wellsToWin: 5, extraRounds: 10 })`.

### Computer opponent (`src/ai`)

The AI plans a **whole turn** (placement plus sow) as one decision, because a placement
only makes sense together with the sow that follows it. From the start position that is
roughly 36 placements times dozens of sows per turn.

- **Search:** negamax with alpha-beta pruning over whole turns. Each position's turns are
  first scored with the evaluation, and only the best few are searched deeper (a *beam*).
  The last level is always searched in full, so the AI sees every reply that could win
  immediately. If every candidate loses, it widens the search until it finds a block.
- **Evaluation:** adapted from the C engine used for the balance testing. It counts
  wells and squares owned, safe margins, central squares and pressure from neighbouring
  beads, plus a threat term: how many wells each side could grab with its next sow.
- **Levels:** *easy* looks one turn ahead with some randomness; *medium* looks at its own
  turn and every reply; *hard* searches deeper with iterative deepening for up to 1.5 s.
  All levels always take a winning move. In self-play medium beat easy 8 of 10 games and
  hard beat medium 10 of 10.
- **Off the main thread:** the search runs in a Web Worker so the page stays responsive.
  The client remembers the sow it planned with its placement and replays it.

### User interface (`src/ui`)

`GameController` owns the game: the current state, a history of states for undo, the
move log, the current selection, and the computer's turns. It asks `BoardView` and
`Panel` to redraw whenever something changes. A counter cancels stale animations and
computer replies after New game or Undo.

`BoardView` draws the board as SVG in two layers. The heavy artwork (walnut grain made
with SVG noise filters, felt texture, gold stitching, carved cups, engraved
coordinates) is drawn once. A light layer on top holds the beads, ownership tints,
highlights, arrows and sow previews, so clicks stay quick. Everything is drawn in code;
there are no image files.

## Status and next steps

This is a first draft for playtesting. Ideas for later:

- Keyboard shortcuts for choosing a sow direction
- Saving and loading games, or sharing a position as text
- A stronger AI (Monte Carlo tree search or a learned evaluation)
- Online play between two browsers
