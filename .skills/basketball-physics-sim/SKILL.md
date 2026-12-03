---
name: basketball-physics-sim
description: Custom basketball physics — ball flight, spin, rim-torus/backboard contact, verlet net, possession semantics and golden-test methodology. Use in packages/sim and packages/engine/phys.
---

# Basketball Physics Simulation

## Purpose
Believable, deterministic basketball ball behavior: gravity/Magnus flight, rim and backboard
contact, net interaction, floor bounces, and possession hand-offs that never misbehave.

## Sources (verified Stage 0)
- `.github-resources/box2d` (MIT, SHA 2b14ae3f) — soft-step solver, contact/impulse patterns,
  restitution/mixing rules (src/solver, collision). Reading reference for our impulse solver.
- Rapier (dimforge, Apache-2.0) — documented FALLBACK option (not cloned; see TECHNICAL_DECISIONS D4):
  revisit trigger = rim-contact acceptance failure in P3 golden suite.
- Constants (tuning table lives in packages/sim): ball r=0.1213 m, m=0.6 kg; rim r=0.2286 m at 3.048 m;
  backboard 1.83×1.07 m; FIBA/NBA geometry from rulebooks.

## Recipes
- Ball as sphere rigid body; floor plane + court box + analytic shapes: rim = torus
  (sphere-vs-torus = distance to torus centerline circle), backboard = OBB, pole = capped cylinder.
- Continuous collision for the ball at vmax·dt (sub-step or raycast sweep) — no tunneling.
- Spin: angular velocity visual rotation + Magnus term (small, tunable) on flight.
- Net: verlet points on rim circle, constrained rings, one-way ball push (visual-only, never affects outcome).
- Possession: HELD attaches ball to hand socket with procedural dribble bounce — real ball position,
  so steal windows interact with actual ball location.
- Golden tests: 200+ seeded trajectories (makes, rim-rolls, bricks, banks, rattlers) hash-stable in CI.

## Guardrails
- No dice-roll outcomes: scoring emerges from trajectory vs geometry, only launch error is modeled.
- Net simulation is visual-only by design (documented in MASTER_PLAN D.5).
- Any solver change reruns the full golden suite before commit.

## Phase mapping
P3 (core+golden suite) → P4 (gameplay integration: contest/pressure affects launch error only)
→ P7 (feel tuning) → P8 (1k-trajectory fuzz audit).
