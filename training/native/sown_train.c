/*
 * sown_train.c: fast native self-play trainer for Sown's learned evaluation.
 *
 * This is a C port of exactly three TypeScript pieces, kept deliberately
 * line-for-line close so they can be checked against each other:
 *   - the rules as implemented by src/ai/fastboard.ts (place + sow turns,
 *     ownership with the tied-well rule, wells win for the mover only, turn
 *     limit with the squares / beads-on-own-squares fallback, and the
 *     "no legal sow -> skip" edge case),
 *   - bestWellGain from src/ai/evaluate.ts,
 *   - extractFeatures from src/ai/features.ts,
 * plus the TD(lambda) self-play loop from training/train.ts.
 *
 * Correctness check: `sown_train verify N` prints N games (turn codes, the
 * number of legal turns and the feature vector after every turn, and the
 * result); training/verify-native.ts replays them through the TypeScript
 * FastBoard AND the core rules engine and fails on any difference.
 *
 * Build:  gcc -O3 -march=native -pthread -o sown_train sown_train.c -lm
 * Train:  sown_train train <games> <checkpointEvery> <threads> <outDir> [lr lrEnd lambda epsilon seed [resume.json]]
 * Recipe 2: sown_train train2 <games> <every> <threads> <outDir> lr lrEnd lambda epsilon seed
 *             <resume.json|-> <init.json|-> <lookahead 1|2> <beam> <pClassic>
 *         The learner looks two turns ahead and plays a share pClassic of its
 *         games against today's hand-tuned evaluation (same look-ahead).
 *         With resume.json (a checkpoint), training continues from its
 *         weights and game count, so a long run can be stopped and restarted.
 *
 * Positions are copied rather than undone (copy-make): a Board is ~450
 * bytes, so copying is cheap and far simpler to keep correct than undo.
 */
#include <math.h>
#include <pthread.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>

/* ---------- Geometry (mirrors src/core/board.ts and fastboard.ts) ---------- */

#define SIZE 10
#define CELLS 100
#define BEADS 28
#define EXTRA_ROUNDS 10
#define TURN_LIMIT (2 * BEADS + 2 * EXTRA_ROUNDS)
#define WELLS_TO_WIN 5
#define PASS_SOW 1023
#define MAX_TURNS (36 * 800)
#define NO_RESULT (-2)
#define DRAW (-1)
#define PH_PLACE 0
#define PH_SOW 1
#define PH_OVER 2

/* N, NE, E, SE, S, SW, W, NW as (dRow, dCol), row growing downward. */
static const int DIRS[8][2] = {{-1, 0}, {-1, 1}, {0, 1}, {1, 1}, {1, 0}, {1, -1}, {0, -1}, {-1, -1}};

static uint8_t FIELD[CELLS];      /* 1 for the 64 field squares */
static uint8_t WELL[CELLS];       /* 1 for the 8 wells */
static uint8_t OUTER[CELLS];      /* 1 for the 4 outer wells */
static uint8_t CENTER_W[CELLS];   /* centre weight 0..3 of field squares */
static int8_t DIR_STEP[8];        /* cell-index step per direction */
static uint8_t MAX_STEPS[CELLS * 8]; /* steps that fit on the 10x10 grid from cell in dir */
static int16_t NB[CELLS * 8];     /* all in-grid neighbours of a cell, -1 padded */
static int RING[36];              /* ring cells, clockwise from the top-left corner */
static int FIELD_CELLS[64];
/* Wells on the ray from a cell in a direction: up to 2 per ray (no line crosses more than two wells). */
static int8_t RAY_N[CELLS * 8];     /* how many wells on the ray */
static int8_t RAY_W[CELLS * 8][2];  /* well cell index (relative order: nearest first) */
static int8_t RAY_D[CELLS * 8][2];  /* steps from the start cell to that well */

/** Converts a square name like "b7" to a cell index (column a..h -> 1..8, rank r -> row 9 - r). */
static int parse_cell(const char *s) { return (9 - (s[1] - '0')) * SIZE + (s[0] - 'a' + 1); }

/** Fills every geometry table once. */
static void init_geometry(void) {
  const char *outer[4] = {"b7", "g7", "b2", "g2"};
  const char *inner[4] = {"e6", "c5", "f4", "d3"};
  for (int i = 0; i < 4; i++) {
    WELL[parse_cell(outer[i])] = 1;
    OUTER[parse_cell(outer[i])] = 1;
    WELL[parse_cell(inner[i])] = 1;
  }
  for (int d = 0; d < 8; d++) DIR_STEP[d] = (int8_t)(DIRS[d][0] * SIZE + DIRS[d][1]);
  int nf = 0;
  for (int c = 0; c < CELLS; c++) {
    int r = c / SIZE, col = c % SIZE;
    FIELD[c] = (r > 0 && r < SIZE - 1 && col > 0 && col < SIZE - 1);
    if (FIELD[c]) {
      int dr = r < 5 ? r - 1 : 8 - r;
      int dc = col < 5 ? col - 1 : 8 - col;
      CENTER_W[c] = (uint8_t)(dr < dc ? dr : dc);
      FIELD_CELLS[nf++] = c;
    }
    int k = 0;
    for (int d = 0; d < 8; d++) {
      int nr = r + DIRS[d][0], nc = col + DIRS[d][1];
      NB[c * 8 + d] = -1;
      if (nr >= 0 && nr < SIZE && nc >= 0 && nc < SIZE) NB[c * 8 + k++] = (int16_t)(nr * SIZE + nc);
      int steps = 0, rr = nr, cc = nc;
      while (rr >= 0 && rr < SIZE && cc >= 0 && cc < SIZE) {
        steps++;
        rr += DIRS[d][0];
        cc += DIRS[d][1];
      }
      MAX_STEPS[c * 8 + d] = (uint8_t)steps;
      RAY_N[c * 8 + d] = 0;
      for (int t = 1; t <= steps; t++) {
        int x = c + t * (DIRS[d][0] * SIZE + DIRS[d][1]);
        if (!WELL[x]) continue;
        if (RAY_N[c * 8 + d] >= 2) { fprintf(stderr, "ray crosses 3 wells\n"); exit(1); }
        RAY_W[c * 8 + d][RAY_N[c * 8 + d]] = (int8_t)x;
        RAY_D[c * 8 + d][RAY_N[c * 8 + d]++] = (int8_t)t;
      }
    }
  }
  int n = 0;
  for (int c = 0; c < SIZE; c++) RING[n++] = c;
  for (int r = 1; r < SIZE; r++) RING[n++] = r * SIZE + SIZE - 1;
  for (int c = SIZE - 2; c >= 0; c--) RING[n++] = (SIZE - 1) * SIZE + c;
  for (int r = SIZE - 2; r >= 1; r--) RING[n++] = r * SIZE;
}

/* ---------- Board ---------- */

typedef struct {
  uint8_t b[2][CELLS];  /* beads per player per cell */
  int8_t last[CELLS];   /* last sower, -1 for nobody */
  int supply[2];
  int sq[2];            /* field squares owned */
  int wells[2];         /* wells owned */
  int toMove, phase, turnsPlayed, winner;
} Board;

/** Owner of a cell under the official rules (tied wells go to the last sower), or -1. */
static inline int owner(const Board *f, int c) {
  if (!FIELD[c]) return -1;
  int a = f->b[0][c], d = f->b[1][c];
  if (a > d) return 0;
  if (d > a) return 1;
  if (a > 0 && WELL[c]) return f->last[c];
  return -1;
}

/** Removes / adds a cell's current owner from the square and well counters. */
static inline void unown(Board *f, int c) {
  int o = owner(f, c);
  if (o >= 0) { f->sq[o]--; if (WELL[c]) f->wells[o]--; }
}
static inline void own(Board *f, int c) {
  int o = owner(f, c);
  if (o >= 0) { f->sq[o]++; if (WELL[c]) f->wells[o]++; }
}

/** Sets up the empty starting board (28 beads in each supply, Dark to place). */
static void new_game(Board *f) {
  memset(f, 0, sizeof *f);
  memset(f->last, -1, sizeof f->last);
  f->supply[0] = f->supply[1] = BEADS;
  f->toMove = 0;
  f->phase = PH_PLACE;
  f->winner = NO_RESULT;
}

/** True if player p has a legal sow. */
static int has_sow(const Board *f, int p) {
  for (int c = 0; c < CELLS; c++) {
    int k = f->b[p][c];
    if (!k) continue;
    for (int d = 0; d < 8; d++) if (MAX_STEPS[c * 8 + d] >= k) return 1;
  }
  return 0;
}

/** Appends player p's legal sows (prefixed with placement bits) to out; returns the new length. */
static int push_sows(const Board *f, int p, int *out, int n, int prefix) {
  for (int c = 0; c < CELLS; c++) {
    int k = f->b[p][c];
    if (!k) continue;
    for (int d = 0; d < 8; d++) if (MAX_STEPS[c * 8 + d] >= k) out[n++] = prefix | (c * 8 + d);
  }
  return n;
}

/** Writes every legal full turn of the side to move into out, same order as FastBoard.genTurns. */
static int gen_turns(Board *f, int *out) {
  int me = f->toMove, n = 0;
  if (f->phase == PH_PLACE) {
    for (int i = 0; i < 36; i++) {
      int cell = RING[i];
      f->b[me][cell]++;
      n = push_sows(f, me, out, n, (cell + 1) << 10);
      f->b[me][cell]--;
    }
    return n;
  }
  if (f->phase == PH_SOW) {
    n = push_sows(f, me, out, 0, 0);
    if (n == 0) out[n++] = PASS_SOW;
  }
  return n;
}

/** Fallback result at the turn limit: squares, then beads on own squares, else a draw. */
static int fallback_winner(const Board *f) {
  if (f->sq[0] != f->sq[1]) return f->sq[0] > f->sq[1] ? 0 : 1;
  int t0 = 0, t1 = 0;
  for (int c = 0; c < CELLS; c++) {
    int o = owner(f, c);
    if (o == 0) t0 += f->b[0][c];
    else if (o == 1) t1 += f->b[1][c];
  }
  if (t0 != t1) return t0 > t1 ? 0 : 1;
  return DRAW;
}

/** Mirrors FastBoard.endTurn: wells win for the mover, turn limit, hand-over, skip if no sow. */
static void end_turn(Board *f) {
  for (;;) {
    int me = f->toMove;
    f->turnsPlayed++;
    if (f->wells[me] >= WELLS_TO_WIN) { f->winner = me; f->phase = PH_OVER; return; }
    if (f->turnsPlayed >= TURN_LIMIT) { f->winner = fallback_winner(f); f->phase = PH_OVER; return; }
    int nxt = 1 - me;
    f->toMove = nxt;
    f->phase = f->supply[nxt] > 0 ? PH_PLACE : PH_SOW;
    if (f->phase == PH_SOW && !has_sow(f, nxt)) continue;
    return;
  }
}

/** Changes player p's beads on c by delta, keeping ownership counters in sync. */
static inline void add_beads(Board *f, int c, int p, int delta) {
  if (FIELD[c]) unown(f, c);
  f->b[p][c] = (uint8_t)(f->b[p][c] + delta);
  if (FIELD[c]) own(f, c);
}

/** Applies a full turn (assumed legal) in place. */
static void apply_turn(Board *f, int code) {
  int me = f->toMove;
  int place = (code >> 10) - 1;
  if (place >= 0) { add_beads(f, place, me, 1); f->supply[me]--; }
  int sow = code & 1023;
  if (sow != PASS_SOW) {
    int from = sow >> 3, step = DIR_STEP[sow & 7];
    int k = f->b[me][from];
    add_beads(f, from, me, -k);
    int c = from;
    for (int i = 0; i < k; i++) {
      c += step;
      if (FIELD[c]) unown(f, c);
      f->last[c] = (int8_t)me;
      f->b[me][c]++;
      if (FIELD[c]) own(f, c);
    }
  }
  end_turn(f);
}

/* ---------- Evaluation features (mirror src/ai/evaluate.ts and features.ts) ---------- */

#define RAW_COUNT 18
#define FEATURE_COUNT (RAW_COUNT * 2)
static const double SCALE[RAW_COUNT] = {1, 8, 1, 1, 1, 8, 1, 1, 1, 20, 40, 20, 10, 10, 20, 1, 1, 1};
static const char *RAW_NAMES[RAW_COUNT] = {
  "tempo", "squares", "outerWells", "innerWells", "nearWin", "safeSquares", "safeWells", "thinWells",
  "tiedWells", "centre", "pressure", "wellPressure", "supply", "ringBeads", "ownBeads", "moverGain",
  "moverWins", "waiterGain"};

/**
 * Mirrors bestWellGain: net wells player t can gain with one sow (ring
 * stacks tried one bead taller if t can still place). Same result as the
 * TypeScript step-by-step walk, but only visits the (at most two) wells on
 * each sow ray, using the precomputed RAY_* tables.
 */
static int best_well_gain(const Board *f, int t) {
  const uint8_t *mine = f->b[t], *theirs = f->b[1 - t];
  /* gainAt[x] = 1 if sowing one t-bead onto well x makes it t's (and it is not t's already). */
  uint8_t gainAt[CELLS];
  for (int c = 0; c < CELLS; c++) gainAt[c] = 0;
  for (int c = 0; c < CELLS; c++)
    if (WELL[c]) gainAt[c] = owner(f, c) != t && mine[c] + 1 >= theirs[c];
  int canPlace = f->supply[t] > 0, best = 0;
  for (int c = 0; c < CELLS; c++) {
    int k0 = mine[c];
    if (!k0) continue;
    int loss = WELL[c] && owner(f, c) == t ? 1 : 0;
    int tries = canPlace && !FIELD[c] ? 2 : 1;
    for (int extra = 0; extra < tries; extra++) {
      int k = k0 + extra;
      for (int d = 0; d < 8; d++) {
        int r = c * 8 + d;
        if (MAX_STEPS[r] < k) continue;
        int g = -loss;
        for (int j = 0; j < RAY_N[r]; j++) if (RAY_D[r][j] <= k && gainAt[RAY_W[r][j]]) g++;
        if (g > best) best = g;
      }
    }
  }
  return best;
}

/** Sum of player p's beads on the 8 grid neighbours of c (FastBoard's nb0/nb1). */
static inline int nb_sum(const Board *f, int p, int c) {
  int s = 0;
  for (int i = 0; i < 8; i++) {
    int n = NB[c * 8 + i];
    if (n < 0) break;
    s += f->b[p][n];
  }
  return s;
}

/**
 * Mirrors extractFeatures: the tapered feature vector from Dark's point of
 * view. The two pressure features are summed "from the beads outward"
 * (each bead difference is credited to its unowned neighbours) instead of
 * "from each square inward" as in TypeScript; the neighbour relation is
 * symmetric, so the totals are identical, and only occupied cells are visited.
 */
static void extract_features(const Board *f, double *out) {
  double raw[RAW_COUNT] = {0};
  int mover = f->toMove, ms = mover == 0 ? 1 : -1;
  raw[0] = ms;
  raw[1] = f->sq[0] - f->sq[1];
  int near = WELLS_TO_WIN - 1;
  raw[4] = (f->wells[0] >= near) - (f->wells[1] >= near);
  /* free[c]: 1 = unowned ordinary square, 2 = unowned well, 0 = owned or ring. */
  uint8_t freeKind[CELLS];
  memset(freeKind, 0, sizeof freeKind);
  for (int i = 0; i < 64; i++) {
    int c = FIELD_CELLS[i];
    int a = f->b[0][c], d = f->b[1][c];
    int o = owner(f, c);
    if (o < 0) { freeKind[c] = WELL[c] ? 2 : 1; continue; }
    int sgn = o == 0 ? 1 : -1;
    int margin = a > d ? a - d : d - a;
    if (WELL[c]) {
      raw[OUTER[c] ? 2 : 3] += sgn;
      if (margin >= 2) raw[6] += sgn;
      else if (margin == 1) raw[7] += sgn;
      else raw[8] += sgn;
    } else if (margin >= 2) {
      raw[5] += sgn;
    }
    raw[9] += sgn * CENTER_W[c];
    raw[14] += sgn * (o == 0 ? a : d);
  }
  for (int c = 0; c < CELLS; c++) {
    int diff = f->b[0][c] - f->b[1][c];
    if (!diff) continue;
    for (int i = 0; i < 8; i++) {
      int n = NB[c * 8 + i];
      if (n < 0) break;
      if (freeKind[n] == 1) raw[10] += diff;
      else if (freeKind[n] == 2) raw[11] += diff;
    }
  }
  raw[12] = f->supply[0] - f->supply[1];
  int ring0 = 0, ring1 = 0;
  for (int c = 0; c < CELLS; c++) if (!FIELD[c]) { ring0 += f->b[0][c]; ring1 += f->b[1][c]; }
  raw[13] = ring0 - ring1;
  int gain = best_well_gain(f, mover);
  raw[15] = ms * gain;
  raw[16] = f->wells[mover] + gain >= WELLS_TO_WIN ? ms : 0;
  raw[17] = -ms * best_well_gain(f, 1 - mover);
  double p = (double)f->turnsPlayed / TURN_LIMIT;
  if (p > 1) p = 1;
  for (int i = 0; i < RAW_COUNT; i++) {
    double v = raw[i] / SCALE[i];
    out[i] = v * (1 - p);
    out[i + RAW_COUNT] = v * p;
  }
}

/** Dot product over the full feature vector (same summation order as features.ts dot()). */
static inline double dot(const double *w, const double *x) {
  double s = 0;
  for (int i = 0; i < FEATURE_COUNT; i++) s += w[i] * x[i];
  return s;
}

/* ---------- RNG (xorshift64*) ---------- */

/** Returns a uniform double in [0, 1). */
static inline double rnd(uint64_t *s) {
  uint64_t x = *s;
  x ^= x >> 12; x ^= x << 25; x ^= x >> 27;
  *s = x;
  return (double)((x * 2685821657736338717ULL) >> 11) * (1.0 / 9007199254740992.0);
}

/* ---------- Self-play ---------- */

/**
 * Picks the best one-turn-ahead turn for the side to move under weights w
 * (Dark maximises the logit, Light minimises it; a winning turn scores
 * +inf, a losing one -inf, a draw 0). Ties are broken at random.
 */
static int greedy_turn(const Board *f, const double *w, int *moves, uint64_t *rng) {
  int me = f->toMove, sign = me == 0 ? 1 : -1;
  Board tmp = *f;
  int n = gen_turns(&tmp, moves);
  double best = -INFINITY, phi[FEATURE_COUNT];
  int bestCode = moves[0], ties = 0;
  for (int i = 0; i < n; i++) {
    Board g = *f;
    apply_turn(&g, moves[i]);
    double s;
    if (g.winner != NO_RESULT) s = g.winner == DRAW ? 0 : g.winner == me ? 1e9 : -1e9;
    else { extract_features(&g, phi); s = sign * dot(w, phi); }
    if (s > best) { best = s; bestCode = moves[i]; ties = 1; }
    else if (s == best && rnd(rng) * ++ties < 1) bestCode = moves[i];
  }
  return bestCode;
}

/** Plays `turns` uniformly random turns (fewer if the game ends). */
static void random_opening(Board *f, int turns, int *moves, uint64_t *rng) {
  for (int t = 0; t < turns && f->winner == NO_RESULT; t++) {
    int n = gen_turns(f, moves);
    apply_turn(f, moves[(int)(rnd(rng) * n)]);
  }
}


/* ---------- Hand-tuned evaluation (mirror of src/ai/evaluate.ts, threats on) ---------- */

#define WIN_SCORE 10000000.0

/** Mirrors terminalScore: decisive score of a finished game from me's view (faster wins higher). */
static double terminal_score(const Board *f, int me) {
  if (f->winner == DRAW) return 0;
  return f->winner == me ? WIN_SCORE - f->turnsPlayed : -WIN_SCORE + f->turnsPlayed;
}

/** Mirrors evaluate(f, me, true): today's hand-tuned evaluation, from player me's view. */
static double classic_eval(const Board *f, int me) {
  if (f->winner != NO_RESULT) return terminal_score(f, me);
  double v = (f->sq[0] - f->sq[1]) * 1000.0 + (f->wells[0] - f->wells[1]) * 2900.0;
  if (f->wells[0] >= WELLS_TO_WIN - 1) v += 2500;
  if (f->wells[1] >= WELLS_TO_WIN - 1) v -= 2500;
  for (int i = 0; i < 64; i++) {
    int c = FIELD_CELLS[i];
    int a = f->b[0][c], d = f->b[1][c], well = WELL[c];
    if (a != d) {
      int margin = a > d ? a - d : d - a;
      double bonus = CENTER_W[c] * 20.0;
      if (margin >= 2) bonus += well ? 400 : 120;
      v += a > d ? bonus : -bonus;
    } else if (well && a > 0 && f->last[c] >= 0) {
      double bonus = CENTER_W[c] * 20.0;
      v += f->last[c] == 0 ? bonus : -bonus;
    } else {
      v += (nb_sum(f, 0, c) - nb_sum(f, 1, c)) * (well ? 75.0 : 25.0);
    }
  }
  int t = f->toMove, gain = best_well_gain(f, t);
  double tv = f->wells[t] + gain >= WELLS_TO_WIN ? 60000.0 : gain * 1800.0;
  v += t == 1 ? -tv : tv;
  return me == 0 ? v : -v;
}

/** Learned evaluation from player me's view in logit units (finished games: +-1e9, draw 0). */
static double learned_eval(const Board *f, int me, const double *w) {
  if (f->winner != NO_RESULT) return f->winner == DRAW ? 0 : f->winner == me ? 1e9 : -1e9;
  double phi[FEATURE_COUNT];
  extract_features(f, phi);
  double v = dot(w, phi);
  return me == 0 ? v : -v;
}

/** Scores a position for player me: with weights w (learned) or, if w is NULL, the hand-tuned evaluation. */
static inline double eval_for(const Board *f, int me, const double *w) {
  return w ? learned_eval(f, me, w) : classic_eval(f, me);
}

/**
 * Two-turn look-ahead (like the Medium level): score every own turn one turn
 * ahead, take an immediate win, then for the best `beam` turns search every
 * opponent reply (alpha-beta: stop as soon as a reply refutes the turn) and
 * play the turn whose worst reply is best. Leaves are scored with w (NULL =
 * hand-tuned). Ties at depth 1 are broken at random. beam = 0 means one turn
 * of look-ahead only (the best depth-1 score).
 */
static int search2_turn(const Board *f, const double *w, int beam, int *moves, int *replies, uint64_t *rng) {
  int me = f->toMove;
  Board tmp = *f;
  int n = gen_turns(&tmp, moves);
  static __thread double sc[MAX_TURNS];
  static __thread int order[MAX_TURNS];
  for (int i = 0; i < n; i++) {
    Board g = *f;
    apply_turn(&g, moves[i]);
    sc[i] = eval_for(&g, me, w) + rnd(rng) * 1e-9; /* tiny noise = random tie-break */
    if (g.winner == me) return moves[i];
    order[i] = i;
  }
  int k = beam < n ? beam : n;
  if (k <= 0) { /* one turn of look-ahead only */
    int bi = 0;
    for (int i = 1; i < n; i++) if (sc[i] > sc[bi]) bi = i;
    return moves[bi];
  }
  for (int j = 0; j < k; j++) { /* partial selection sort: best k first */
    int bi = j;
    for (int i = j + 1; i < n; i++) if (sc[order[i]] > sc[order[bi]]) bi = i;
    int t = order[j]; order[j] = order[bi]; order[bi] = t;
  }
  double alpha = -INFINITY;
  int bestCode = moves[order[0]];
  for (int j = 0; j < k; j++) {
    Board g = *f;
    apply_turn(&g, moves[order[j]]);
    double v;
    if (g.winner != NO_RESULT) v = eval_for(&g, me, w);
    else {
      int opp = g.toMove, m = gen_turns(&g, replies);
      double worst = INFINITY;
      for (int r = 0; r < m; r++) {
        Board h = g;
        apply_turn(&h, replies[r]);
        double x = -eval_for(&h, opp, w); /* my view */
        if (x < worst) { worst = x; if (worst <= alpha) break; }
      }
      v = worst;
    }
    if (v > alpha) { alpha = v; bestCode = moves[order[j]]; }
  }
  return bestCode;
}

/* ---------- Training ---------- */

typedef struct {
  long games, checkpoint;
  int threads;
  const char *out;
  double lr, lrEnd, lambda, epsilon;
  uint64_t seed;
  /* Recipe 2 ("train2") only: */
  int lookahead;     /* 1 = one turn ahead (recipe 1), 2 = two turns with a beam */
  int beam;          /* own turns searched to two turns */
  double pClassic;   /* share of games played against today's hand-tuned bot */
} Config;

static Config cfg;
static double W[FEATURE_COUNT];           /* shared weights (Hogwild SGD) */
static long st_games, st_dark, st_light, st_turns; /* updated with __atomic builtins */
static long st_vsGames, st_vsPoints2; /* games vs the hand-tuned bot, and the learner's points x2 in them */

/** Logistic function. */
static inline double sigmoid(double x) { return 1.0 / (1.0 + exp(-x)); }

/**
 * Plays one self-play game with the shared weights choosing both sides and
 * applies the TD(lambda) update (see training/train.ts for the method).
 * Returns the outcome for Dark (1, 0, 0.5) and stores the game length.
 */
static double train_game(double lr, int *moves, uint64_t *rng, double (*states)[FEATURE_COUNT], int *turnsOut) {
  Board f;
  new_game(&f);
  random_opening(&f, (int)(rnd(rng) * 4), moves, rng);
  int n = 0;
  while (f.winner == NO_RESULT) {
    if (rnd(rng) < cfg.epsilon) {
      int m = gen_turns(&f, moves);
      apply_turn(&f, moves[(int)(rnd(rng) * m)]);
      continue;
    }
    apply_turn(&f, greedy_turn(&f, W, moves, rng));
    if (f.winner == NO_RESULT) extract_features(&f, states[n++]);
  }
  double outcome = f.winner == DRAW ? 0.5 : f.winner == 0 ? 1 : 0;
  double p[TURN_LIMIT + 8];
  for (int t = 0; t < n; t++) p[t] = sigmoid(dot(W, states[t]));
  double target = outcome;
  for (int t = n - 1; t >= 0; t--) {
    double err = target - p[t];
    for (int i = 0; i < FEATURE_COUNT; i++) W[i] += lr * err * states[t][i];
    target = (1 - cfg.lambda) * p[t] + cfg.lambda * target;
  }
  *turnsOut = f.turnsPlayed;
  return outcome;
}


/**
 * Recipe 2: one game where the learner (shared weights W) looks two turns
 * ahead, against either itself or, with probability pClassic, today's
 * hand-tuned evaluation with the same look-ahead. Only the learner's own
 * positions are recorded; the TD(lambda) update is the same as recipe 1,
 * with the outcome seen from the side the learner played. Returns the
 * outcome for Dark.
 */
static double train_game2(double lr, int *moves, int *replies, uint64_t *rng, double (*states)[FEATURE_COUNT],
                          int *turnsOut) {
  Board f;
  new_game(&f);
  random_opening(&f, (int)(rnd(rng) * 4), moves, rng);
  int vsClassic = rnd(rng) < cfg.pClassic;
  int learnerSide = rnd(rng) < 0.5 ? 0 : 1; /* only matters vs the hand-tuned bot */
  int n = 0;
  while (f.winner == NO_RESULT) {
    int learnerMoves = !vsClassic || f.toMove == learnerSide;
    if (learnerMoves && rnd(rng) < cfg.epsilon) {
      int m = gen_turns(&f, moves);
      apply_turn(&f, moves[(int)(rnd(rng) * m)]);
      continue;
    }
    const double *w = learnerMoves ? W : NULL;
    int code = search2_turn(&f, w, cfg.lookahead >= 2 ? cfg.beam : 0, moves, replies, rng);
    apply_turn(&f, code);
    if (learnerMoves && f.winner == NO_RESULT) extract_features(&f, states[n++]);
  }
  double outcome = f.winner == DRAW ? 0.5 : f.winner == 0 ? 1 : 0;
  if (vsClassic) {
    double pts = learnerSide == 0 ? outcome : 1 - outcome;
    __atomic_add_fetch(&st_vsGames, 1, __ATOMIC_RELAXED);
    __atomic_add_fetch(&st_vsPoints2, (long)(pts * 2), __ATOMIC_RELAXED);
  }
  double p[TURN_LIMIT + 8];
  for (int t = 0; t < n; t++) p[t] = sigmoid(dot(W, states[t]));
  double target = outcome;
  for (int t = n - 1; t >= 0; t--) {
    double err = target - p[t];
    for (int i = 0; i < FEATURE_COUNT; i++) W[i] += lr * err * states[t][i];
    target = (1 - cfg.lambda) * p[t] + cfg.lambda * target;
  }
  *turnsOut = f.turnsPlayed;
  return outcome;
}

/** Worker thread: plays training games until the shared counter reaches the target. */
static void *worker(void *arg) {
  long id = (long)arg;
  uint64_t rng = cfg.seed * 0x9E3779B97F4A7C15ULL + (uint64_t)(id + 1) * 0xD1B54A32D192ED03ULL;
  if (!rng) rng = 1;
  int *moves = malloc(sizeof(int) * MAX_TURNS);
  int *replies = malloc(sizeof(int) * MAX_TURNS);
  double (*states)[FEATURE_COUNT] = malloc(sizeof(double) * FEATURE_COUNT * (TURN_LIMIT + 8));
  for (;;) {
    long done = __atomic_load_n(&st_games, __ATOMIC_RELAXED);
    if (done >= cfg.games) break;
    double prog = (double)done / cfg.games;
    double lr = cfg.lr + (cfg.lrEnd - cfg.lr) * prog;
    int turns;
    double o = cfg.lookahead > 0 ? train_game2(lr, moves, replies, &rng, states, &turns)
                                 : train_game(lr, moves, &rng, states, &turns);
    if (o == 1) __atomic_add_fetch(&st_dark, 1, __ATOMIC_RELAXED);
    else if (o == 0) __atomic_add_fetch(&st_light, 1, __ATOMIC_RELAXED);
    __atomic_add_fetch(&st_turns, turns, __ATOMIC_RELAXED);
    __atomic_add_fetch(&st_games, 1, __ATOMIC_RELAXED);
  }
  free(moves);
  free(replies);
  free(states);
  return NULL;
}

/** Writes ckpt-<games>.json ({"games": n, "weights": [...]}) into the output folder. */
static void write_checkpoint(long games, const double *w) {
  char path[1024];
  snprintf(path, sizeof path, "%s/ckpt-%07ld.json", cfg.out, games);
  FILE *fp = fopen(path, "w");
  fprintf(fp, "{\"games\":%ld,\"weights\":[", games);
  for (int i = 0; i < FEATURE_COUNT; i++) fprintf(fp, "%s%.9g", i ? "," : "", w[i]);
  fprintf(fp, "]}\n");
  fclose(fp);
}

/** Appends a line to train.log and echoes it to stdout. */
static void log_line(const char *line) {
  char path[1024];
  snprintf(path, sizeof path, "%s/train.log", cfg.out);
  FILE *fp = fopen(path, "a");
  fprintf(fp, "%s\n", line);
  fclose(fp);
  printf("%s\n", line);
  fflush(stdout);
}

/** Seconds since an arbitrary start (monotonic clock). */
static double now_s(void) {
  struct timespec ts;
  clock_gettime(CLOCK_MONOTONIC, &ts);
  return ts.tv_sec + ts.tv_nsec * 1e-9;
}

/**
 * Loads a checkpoint written by write_checkpoint into W and returns its game
 * count (exits on a malformed file).
 */
static long load_checkpoint(const char *path) {
  FILE *fp = fopen(path, "r");
  if (!fp) { perror(path); exit(1); }
  static char buf[1 << 16];
  size_t len = fread(buf, 1, sizeof buf - 1, fp);
  fclose(fp);
  buf[len] = 0;
  long games = 0;
  char *g = strstr(buf, "\"games\":");
  char *p = strchr(buf, '[');
  if (!g || !p) { fprintf(stderr, "bad checkpoint %s\n", path); exit(1); }
  games = atol(g + 8);
  p++;
  for (int i = 0; i < FEATURE_COUNT; i++) {
    char *end;
    W[i] = strtod(p, &end);
    if (end == p) { fprintf(stderr, "bad checkpoint %s\n", path); exit(1); }
    p = end + 1; /* skip the comma */
  }
  return games;
}

/** Runs a training session: starts the threads, logs progress, writes checkpoints. */
static int run_training(void) {
  mkdir(cfg.out, 0755);
  char line[4096];
  snprintf(line, sizeof line, "config games=%ld checkpoint=%ld threads=%d lr=%g lrEnd=%g lambda=%g epsilon=%g seed=%llu",
           cfg.games, cfg.checkpoint, cfg.threads, cfg.lr, cfg.lrEnd, cfg.lambda, cfg.epsilon,
           (unsigned long long)cfg.seed);
  log_line(line);
  if (st_games == 0) write_checkpoint(0, W);
  pthread_t th[256];
  for (long i = 0; i < cfg.threads; i++) pthread_create(&th[i], NULL, worker, (void *)i);
  double start = now_s();
  long next = (st_games / cfg.checkpoint + 1) * cfg.checkpoint, lastGames = st_games, lastDark = 0, lastLight = 0, lastTurns = 0;
  while (next <= cfg.games) {
    long g = __atomic_load_n(&st_games, __ATOMIC_RELAXED);
    if (g < next) { usleep(200000); continue; }
    double snap[FEATURE_COUNT];
    memcpy(snap, W, sizeof snap);
    write_checkpoint(next, snap);
    long dark = st_dark, light = st_light, turns = st_turns, dg = g - lastGames;
    snprintf(line, sizeof line, "games %ld (%.1f min): last %ld games Dark %.1f%% Light %.1f%% avg %.1f turns",
             next, (now_s() - start) / 60, dg, 100.0 * (dark - lastDark) / dg, 100.0 * (light - lastLight) / dg,
             (double)(turns - lastTurns) / dg);
    log_line(line);
    if (cfg.lookahead > 0) {
      long vg = st_vsGames, vp = st_vsPoints2;
      snprintf(line, sizeof line, "  vs today's evaluation: learner scored %.1f%% in %ld training games so far (this run)",
               vg ? 50.0 * vp / vg : 0.0, vg);
      log_line(line);
    }
    for (int i = 0; i < RAW_COUNT; i++) {
      snprintf(line, sizeof line, "  %-13s %8.3f / %8.3f", RAW_NAMES[i], snap[i], snap[i + RAW_COUNT]);
      log_line(line);
    }
    lastGames = g; lastDark = dark; lastLight = light; lastTurns = turns;
    next += cfg.checkpoint;
  }
  for (int i = 0; i < cfg.threads; i++) pthread_join(th[i], NULL);
  snprintf(line, sizeof line, "finished %ld games in %.1f min", cfg.games, (now_s() - start) / 60);
  log_line(line);
  return 0;
}

/* ---------- Verification output ---------- */

/**
 * Prints `games` games for training/verify-native.ts. Turns are a mix of
 * random turns and greedy turns under random weights, so both wild and
 * purposeful positions (including wells wins) are covered. Format, one game
 * per block:
 *   G <opening>
 *   T <code> <legalTurnsBefore> <f0> ... <f35>     (features only if the game is still running)
 *   R <winner> <turnsPlayed>
 */
static int run_verify(int games, uint64_t seed) {
  int *moves = malloc(sizeof(int) * MAX_TURNS);
  uint64_t rng = seed ? seed : 1;
  for (int g = 0; g < games; g++) {
    double w[FEATURE_COUNT];
    for (int i = 0; i < FEATURE_COUNT; i++) w[i] = rnd(&rng) * 2 - 1;
    w[16] = w[16 + RAW_COUNT] = 5; /* care about winning so some games end on wells */
    w[2] = w[3] = w[2 + RAW_COUNT] = w[3 + RAW_COUNT] = 2;
    double randomRate = rnd(&rng) * 0.6;
    Board f;
    new_game(&f);
    printf("G\n");
    while (f.winner == NO_RESULT) {
      int n = gen_turns(&f, moves);
      int code = rnd(&rng) < randomRate ? moves[(int)(rnd(&rng) * n)] : greedy_turn(&f, w, moves, &rng);
      apply_turn(&f, code);
      printf("T %d %d", code, n);
      if (f.winner == NO_RESULT) {
        double phi[FEATURE_COUNT];
        extract_features(&f, phi);
        for (int i = 0; i < FEATURE_COUNT; i++) printf(" %.17g", phi[i]);
        printf(" %.17g", classic_eval(&f, 0));
      }
      printf("\n");
    }
    printf("R %d %d\n", f.winner, f.turnsPlayed);
  }
  free(moves);
  return 0;
}

/** Benchmarks raw greedy self-play speed on one thread. */
static int run_bench(int games) {
  int *moves = malloc(sizeof(int) * MAX_TURNS);
  uint64_t rng = 12345;
  double w[FEATURE_COUNT];
  for (int i = 0; i < FEATURE_COUNT; i++) w[i] = rnd(&rng) * 0.2;
  double t0 = now_s();
  long turns = 0;
  for (int g = 0; g < games; g++) {
    Board f;
    new_game(&f);
    while (f.winner == NO_RESULT) apply_turn(&f, greedy_turn(&f, w, moves, &rng));
    turns += f.turnsPlayed;
  }
  double s = now_s() - t0;
  printf("%d games, %.2f ms/game, %.1f turns/game\n", games, 1000 * s / games, (double)turns / games);
  free(moves);
  return 0;
}

/** Entry point: `train`, `verify` or `bench` (see the header comment). */
int main(int argc, char **argv) {
  init_geometry();
  if (argc >= 2 && !strcmp(argv[1], "verify")) return run_verify(argc > 2 ? atoi(argv[2]) : 100, argc > 3 ? strtoull(argv[3], 0, 10) : 7);
  if (argc >= 2 && !strcmp(argv[1], "bench")) return run_bench(argc > 2 ? atoi(argv[2]) : 50);
  if (argc >= 6 && (!strcmp(argv[1], "train") || !strcmp(argv[1], "train2"))) {
    int recipe2 = !strcmp(argv[1], "train2");
    cfg.games = atol(argv[2]);
    cfg.checkpoint = atol(argv[3]);
    cfg.threads = atoi(argv[4]);
    cfg.out = argv[5];
    cfg.lr = argc > 6 ? atof(argv[6]) : 0.01;
    cfg.lrEnd = argc > 7 ? atof(argv[7]) : 0.001;
    cfg.lambda = argc > 8 ? atof(argv[8]) : 0.7;
    cfg.epsilon = argc > 9 ? atof(argv[9]) : 0.03;
    cfg.seed = argc > 10 ? strtoull(argv[10], 0, 10) : 20261217;
    if (cfg.threads < 1 || cfg.threads > 256) cfg.threads = 4;
    if (argc > 11) {
      if (strcmp(argv[11], "-")) st_games = load_checkpoint(argv[11]);
      if (strcmp(argv[11], "-")) printf("resuming from %s at %ld games\n", argv[11], st_games);
    }
    if (recipe2) {
      /* train2 ... seed <resume.json|-> <init.json|-> <lookahead> <beam> <pClassic> */
      if (argc > 11 && !strcmp(argv[11], "-")) st_games = 0;
      if (argc > 12 && strcmp(argv[12], "-")) {
        load_checkpoint(argv[12]); /* start from these weights, game count 0 */
        printf("starting from the weights in %s\n", argv[12]);
      }
      cfg.lookahead = argc > 13 ? atoi(argv[13]) : 2;
      cfg.beam = argc > 14 ? atoi(argv[14]) : 12;
      cfg.pClassic = argc > 15 ? atof(argv[15]) : 0.5;
      printf("recipe 2: lookahead %d, beam %d, %.0f%% of games vs today's evaluation\n", cfg.lookahead, cfg.beam,
             100 * cfg.pClassic);
    }
    return run_training();
  }
  fprintf(stderr, "usage: %s train <games> <checkpointEvery> <threads> <outDir> [lr lrEnd lambda epsilon seed [resume.json]]\n"
                  "       %s verify [games] [seed]\n       %s bench [games]\n", argv[0], argv[0], argv[0]);
  return 2;
}
