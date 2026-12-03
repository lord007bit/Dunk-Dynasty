/** Phase-2 bench/sim court constants — single source of truth for hoop/court assembly.
 *  Values are FIBA/NBA regulation (QC-pinned by tests/unit/benchConstants.test.ts).
 *  packages/sim will import these (or re-home them) when gameplay constants are born in Phase 3. */
export const BENCH_CONSTANTS = {
  rimHeight: 3.05,        // m, FIBA/NBA
  rimRadius: 0.2286,      // m, rim torus centerline radius (18" diameter)
  rimTubeRadius: 0.016,   // m, rim steel tube thickness
  backboardW: 1.83,       // m
  backboardH: 1.22,       // m
  backboardBottomZ: 2.90, // m, bottom edge height
  backboardThickness: 0.05,
  poleHeight: 3.9,
  ballRadius: 0.1213,     // m, size-7 basketball
  courtW: 15,             // m (half-court street slab)
  courtD: 11,
} as const;
