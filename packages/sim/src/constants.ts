/**
 * packages/sim/constants.ts — the basketball tuning table (per basketball-physics-sim skill:
 * "constants (tuning table) live in packages/sim").
 *
 * Geometry: FIBA/NBA regulation — P2-pinned by tests/unit/benchConstants.test.ts.
 * Physics values: experiment-tuned in Phase 3 (evidence in docs/phase-reports/Phase3.md,
 * decisions D-19/D-20). Feel values (player/meter) are PROVISIONAL per master-plan discipline
 * (adjustable via playtesting; recorded, never silently changed).
 *
 * Sim purity rule: this module is platform-free (runs in browser + Node, lint-enforced).
 */

/** Regulation geometry (meters). Single source of truth — client re-exports for scene building. */
export const COURT = {
  rimHeight: 3.05,        // FIBA/NBA rulebook (10 ft = 3.048 m exact; rulebook rounds to 3.05)
  rimRadius: 0.2286,      // rim torus centerline radius (18 in diameter / 2)
  rimTubeRadius: 0.016,   // rim steel tube thickness
  backboardW: 1.83,       // NBA 72 in
  backboardH: 1.22,       // NBA 48 in
  backboardBottomZ: 2.90, // bottom edge height
  backboardThickness: 0.05,
  poleHeight: 3.9,
  ballRadius: 0.1213,     // size-7 basketball (24.26 cm diameter / 2)
  courtW: 15,             // half-court street slab
  courtD: 11,
} as const;

/**
 * Ball physics. Experiment-derived values carry an `evidence:` tag naming the Phase-3
 * measurement that set them (D-19/D-20); others are documented literature/feel starts.
 * Drag: quadratic F = ½ρ·Cd·A·v² → a = kDrag·v² with kDrag = ½·1.225·0.5·0.0462/0.6 ≈ 0.0236.
 */
export const BALL = {
  massKg: 0.6,
  gravityY: -9.81,
  /** floor restitution — measured bounce-decay fit (Phase3 §experiments) */
  restitutionFloor: 0.78,
  /** backboard restitution — D-20 tuning grid */
  restitutionBoard: 0.62,
  /** rim restitution — D-20 tuning grid winner */
  restitutionRim: 0.45,
  /** pole restitution (low — dead steel) */
  restitutionPole: 0.3,
  /** tangential friction impulse scale on floor contacts */
  floorFriction: 0.35,
  /** rolling decel m/s² once ball rolls on floor */
  rollingResistance: 1.1,
  /** quadratic air drag k (1/m) — literature-derived (see header math) */
  kDrag: 0.0236,
  /** Magnus coefficient (1/(rad/s · m)·m/s² scale) — D-19 calibration */
  kMagnus: 0.045,
  /** backspin applied on shot release (rad/s, -X axis of launch frame) */
  shotBackspin: 5.5,
  /** hard bound: max center motion per integrated substep (m) — no-tunneling guarantee
   *  (≈ 0.04 < rim tube overlap window 0.137 m and board window 0.146 m; property-tested) */
  maxSubstepMotion: 0.04,
} as const;

/** Player feel table — PROVISIONAL (master-plan: adjustable via playtesting). */
export const PLAYER = {
  radius: 0.35,           // kinematic capsule/circle footprint for pushout
  handReach: 0.95,        // steal/block reach radius from defender hand to ball center (m)
  accel: 14,              // m/s² toward desired velocity
  decel: 18,              // m/s² when no input
  stopSnap: 26,           // extra decel on hard-stop input (m/s²)
  maxWalk: 2.3,           // m/s
  maxJog: 4.3,            // m/s
  maxSprint: 6.9,         // m/s
  turnRate: 11,           // rad/s facing slew
} as const;

/** Dribble/handling timing (seconds, meters). PROVISIONAL — feel-tuned. */
export const HANDLING = {
  dribblePeriod: 0.62,    // s per bounce cycle at standstill
  dribblePeriodMoving: 0.52,
  dribbleHeight: 0.72,    // hand socket height at top of cycle
  handForward: 0.42,      // hand socket forward offset from player center
  handSide: 0.28,         // lateral offset of the dribbling hand
  crossoverBlendS: 0.28,  // lateral ball-path switch duration
  crossoverPush: 1.1,     // lateral impulse-scale on crossover (m/s added to ball path)
  fakeDuration: 0.45,     // pump-fake upper-body window (no release)
  stepBackPush: 2.4,      // backward burst on step-back (m/s)
  stepBackCooldown: 1.1,
} as const;

/** Shooting meter. PROVISIONAL — feel-tuned. */
export const SHOOT = {
  arcAngleRad: 0.92,      // ≈ 52.7° launch elevation for the ideal-velocity solve
  // sin/cos of arcAngleRad as literal constants (determinism: no runtime transcendentals;
  // values computed offline to 15 digits — see Phase-3 report §methods)
  arcSin: 0.795601620036366,
  arcCos: 0.6058201566434628,
  makeRadial: 0.1986,     // score window: ball-center distance from rim center at the rim-plane
                          // crossing (SINGLE SOURCE — solveLaunch probe and match scoring MUST use
                          // the same value or the solver targets trajectories the scorer rejects)
  meterMaxCharge: 1.1,    // s to full charge
  idealWindow: 0.06,      // s around ideal charge counted "perfect"
  errPerSec: 0.9,         // launch-speed error gain per meter-second away from ideal (m/s) —
                          //  P4 recalibration: at 65° descent the depth tolerance is ~0.09 m, so the
                          //  window needs ±0.06 m/s ≈ ±3 ticks; ladder lives in AI/human timing noise
                          //  (D-8 adjustable, evidence in Phase-4 report §experiments)
  errAimJitter: 0.55,     // lateral error gain (m/s at full deviation)
  minFlightSolveIters: 24, // deterministic bisection iterations for ideal-speed solve
  releaseCooldown: 0.35,  // s before next possession action after release
} as const;

/** Defense windows. PROVISIONAL — wired to REAL ball position (skill contract). */
export const DEFENSE = {
  stealActive: 0.16,      // s the steal window is open after input
  stealCooldown: 0.9,
  stealLunge: 1.4,        // m/s forward burst on steal attempt
  blockActive: 0.24,
  blockCooldown: 1.2,
  blockDeflect: 3.2,      // m/s impulse applied to blocked ball
  blockWinEarlyS: 0.08,   // block only within this window after release (rising ball) — D.5 band
                          // tuning (0.06 makes early blocks physically unreachable: the jump can't
                          // rise to ball height in 7 ticks)
} as const;

/**
 * Match flow constants (MASTER_PLAN D.8). ADJUSTABLE by playtesting (documented in
 * SPEC_GAMEPLAY.md). Streetball 1v1: first to 11 (2/3 pts), 3:00 cap, 15 s shot clock,
 * steal=swap, OOB/shot-clock=turnover-swap, sudden-death tie.
 */
export const RULES = {
  targetScore: 11,
  matchCapS: 180,           // 3:00 — higher score wins; tie → sudden death (next basket)
  shotClockS: 15,
  beatS: 1.2,               // result-beat banner duration (sim keeps settling, inputs neutral)
  countdownS: 3,
  oobMargin: 0.3,           // m beyond the court slab before the OOB whistle
  checkAttackerDist: 6.75,  // check spot: rim-center dist toward court center (top of the arc)
  checkDefenderGap: 1.5,    // defender gap in front of the attacker along the same line
  clockStopOnShot: true,    // shot clock pauses while a shot is in flight (adjustable)
} as const;

/**
 * Contest model (Phase 4). PHYSICS-style, zero accuracy multipliers (D-22): a contest adds
 * launch-speed error (m/s) scaled by defender proximity × front-cone alignment; outcomes still
 * emerge from the perturbed trajectory vs geometry.
 */
export const CONTEST = {
  radius: 1.6,              // m defender→shooter for any contest effect
  frontConeDot: 0.2,        // min dot(hoopDir, defenderDir) for "between shooter and hoop"
  maxSpeedErr: 0.55,        // m/s at zero distance, full front alignment (nudge, not a wall —
                            //  must stay comparable to the ±0.31 m/s ideal window)
  lateralScale: 0.5,        // aim-jitter share of the contest error
} as const;

/** Contextual finishing (MASTER_PLAN D.3): layup/dunk detection at release. */
export const FINISH = {
  layupDist: 2.5,           // m to rim center → layup (steep arc) when driving toward hoop
  dunkDist: 1.8,            // m → dunk when sprinting, defender beaten
  dunkDefenderBeaten: 0.8,  // m defender must trail the attacker
  dunkApproach: 3.0,        // attacker speed toward hoop for a dunk (m/s)
  layupDriveDot: 0.35,
  layupArc2Sin: 0.9781476007338057,  // 78° fallback arc for sub-1.3 m driving releases
                                   // (65° has no descending crossing that close)
  layupArc2Cos: 0.20791169081775934,      // dot(vel, hoopDir) required for a layup
  layupArcSin: 0.9063077870366499,   // 65° (offline literals — determinism, no transcendentals)
  layupArcCos: 0.42261826174069944,
  dunkDropSpeed: 3.2,       // downward speed of the slam (m/s)
} as const;

/**
 * AI difficulties (MASTER_PLAN D.4): reaction delay + execution noise + tactical gates.
 * Deliberately NO accuracy field — AI shots go through the SAME meter/contest error model as
 * humans; difficulty shapes WHEN and HOW PRECISELY it acts (config-audit tested).
 */
export const AI = {
  // shadowLerp: defensive marking tightness as a fraction of the attacker→rim vector —
  // a TACTIC per D.4 (legend smothers at ~0.7 m, rookie floats at ~1.8 m; gap must be
  // compared against CONTEST.radius 1.6 m: shots only get genuinely open past it)
  rookie:  { reactionS: 0.30, noise: 0.35, aggression: 0.45, stealRange: 0.80, shotRange: 5.2, shadowLerp: 0.30 },
  pro:     { reactionS: 0.18, noise: 0.20, aggression: 0.65, stealRange: 0.90, shotRange: 6.0, shadowLerp: 0.22 },
  allstar: { reactionS: 0.11, noise: 0.10, aggression: 0.80, stealRange: 0.95, shotRange: 6.6, shadowLerp: 0.16 },
  legend:  { reactionS: 0.07, noise: 0.04, aggression: 0.92, stealRange: 0.95, shotRange: 6.9, shadowLerp: 0.12 },
} as const;
export type DifficultyName = keyof typeof AI;

/** Fixed-step schedule (ecs-game-loop-determinism skill: 120 Hz sim, clamped accumulator). */
export const TICK = {
  rateHz: 120,
  dt: 1 / 120,
  maxStepsPerFrame: 5,
} as const;

/** Quantizer grid for state hashing (1e-4 m ≈ 0.1 mm — robust to float64 last-bit noise). */
export const QUANT_GRID = 1e4 as const;
