# Self-play training for the Sown AI

This folder trains the **learned evaluation** (`src/ai/features.ts`) that the
in-browser search can use instead of the hand-tuned one (`src/ai/evaluate.ts`).

## The model

`P(Dark wins) = sigmoid(w · phi(position))`

`phi` has 18 board features (squares, outer and inner wells, safe and fragile
wells, pressure, supply, ring beads, the wells the side to move can grab next
sow, ...), each taken as "Dark minus Light". Every feature appears twice, once
weighted toward the opening and once toward the end of the game. Swapping the
colours negates `phi`, so one weight vector plays both sides.

The only training signal is the **result of each game** (1 win, 0 loss, 0.5
draw). Nothing tells the model that wells or squares are good. It learns that
by TD(lambda): after each game, every recorded position's prediction moves
toward the predictions that followed it and, in the end, toward the real result.

## Recipes

| | Recipe 1 (`train`) | Recipe 2 (`train2`) |
|---|---|---|
| Start | all weights zero | recipe 1's weights |
| Look-ahead while training | one turn | two turns (best 12 own turns x every reply) |
| Opponents | itself | itself, and today's hand-tuned bot in half of the games |

Recipe 1 plateaued after about 50k games at roughly even with the hand-tuned
evaluation: pure greedy self-play drifted into positions that mostly teach it
to beat itself. Recipe 2 learns from better play and from a fixed outside opponent.

## Files

- `native/sown_train.c`: the trainer, in C for speed (multi-threaded, lock-free
  shared weights). It ports the rules (`src/ai/fastboard.ts`), the features and
  the hand-tuned evaluation.
- `verify-native.ts`: replays games printed by `sown_train verify` through the
  core rules engine, FastBoard, `extractFeatures` and `evaluate`, and fails on any
  difference. Run it after every change to the C code or to the TypeScript it mirrors.
- `arena.ts`: real, complete games for measuring strength. `curve` plays each
  checkpoint against the hand-tuned evaluation (one-turn look-ahead).
  `match` plays the actual in-browser search (`planTurn`) against itself with
  either evaluation. Games come in colour-swapped pairs that share a random opening.
- `export-weights.ts`: writes a checkpoint into `src/ai/learnedWeights.ts`.
- `selfplay.ts`: the one-turn look-ahead game loop used by `arena curve`.

## Commands

```sh
npm run training:build                      # bundles the scripts, compiles the C trainer
training/dist/sown_train verify 1000 7 > /tmp/v.txt
node training/dist/verify-native.mjs /tmp/v.txt

# Recipe 1: 500k games, checkpoint every 25k, 4 threads
training/dist/sown_train train 500000 25000 4 runs/r1 0.01 0.001 0.7 0.03 20261217
# Resume: append the checkpoint file as the 11th argument.

# Recipe 2 from a recipe-1 checkpoint
training/dist/sown_train train2 200000 10000 4 runs/r2 0.005 0.0005 0.7 0.03 777 - runs/r1/ckpt-0100000.json 2 12 0.5

node training/dist/arena.mjs curve runs/r2 400
node training/dist/export-weights.mjs runs/r2/ckpt-0100000.json
npm run training:build && node training/dist/arena.mjs match 200 300   # learned Hard vs today's Hard
```

## Known limits / technical debt

- The C trainer duplicates rules and evaluation code from TypeScript. `verify-native.ts`
  guards against drift, but it has to be re-run by hand (it is not part of `npm test`).
- The model is linear, which keeps the browser search fast but caps how much it can learn.
  A small neural network is the natural next step if more strength is needed.

## Results (December 2026)

Final weights: recipe 1 for 100k games, then recipe 2 for 100k games. All games below
are real, complete games between the in-browser search (`planTurn`) using each
evaluation, in colour-swapped pairs with shared random openings.

| Match (learned Hard vs today's Hard) | Time per turn | Games | Result | Score |
|---|---|---|---|---|
| Final weights, run 1 | 1.5 s (the site's setting) | 100 | 86 W, 14 L | 86% ±7 |
| Final weights, run 2 | 1.5 s | 60 | 54 W, 6 L | 90% ±8 |
| Final weights | 0.2 s | 80 | 53 W, 27 L | 66% ±10 |
| Control: today's Hard vs itself | 1.5 s | 40 | 23 W, 16 L, 1 D | 59% ±15 (noise) |
| Control: today's Hard vs itself | 0.2 s | 80 | 35 W, 42 L, 3 D | 46% ±11 (noise) |

The learned evaluation is slower to compute, so it searches a little shallower
(4.9 vs 5.5 turns on average at 1.5 s) and uses ~850 ms per turn vs ~690 ms,
both well inside the 1.5 s budget. It wins anyway.

![Results](results.png)
