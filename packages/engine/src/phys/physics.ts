/**
 * engine/phys — generic physics services (ARCHITECTURE.md engine/phys row): analytic raycast
 * against registered colliders and a deterministic stepper registry behind the
 * `PhysicsWorld.step(dt)` / `raycast()` facade. Game rules and ball dynamics live in
 * packages/sim (dependency law: engine never imports sim) — the client composes the two by
 * registering the sim world as a stepper. Broadphase/ImpulseSolver arrive when body counts
 * justify them (P4/P5); current collider counts (tens) make direct analytic tests cheapest.
 */

export type Vec3Like = { x: number; y: number; z: number };

export type Collider =
  | { kind: 'plane'; point: Vec3Like; normal: Vec3Like }
  | { kind: 'sphere'; center: Vec3Like; radius: number }
  | { kind: 'capsule'; a: Vec3Like; b: Vec3Like; radius: number };

export interface RayHit {
  /** collider id (registration order) */
  id: number;
  /** hit distance along the (normalized) ray */
  t: number;
  /** hit point */
  x: number; y: number; z: number;
  /** unit surface normal, oriented against the ray */
  nx: number; ny: number; nz: number;
}

export interface Stepper { step(dt: number): void }

/** internal normalized-ray form */
interface Ray { ox: number; oy: number; oz: number; dx: number; dy: number; dz: number }

/** ray vs plane (double-sided); smallest t >= tMin else -1 */
function rayPlane(r: Ray, p: Vec3Like, n: Vec3Like, tMin: number): number {
  const denom = n.x * r.dx + n.y * r.dy + n.z * r.dz;
  if (Math.abs(denom) < 1e-9) return -1;
  const t = ((p.x - r.ox) * n.x + (p.y - r.oy) * n.y + (p.z - r.oz) * n.z) / denom;
  return t >= tMin ? t : -1;
}

/** ray vs sphere; nearest root >= tMin else -1 */
function raySphere(r: Ray, c: Vec3Like, radius: number, tMin: number): number {
  const ox = r.ox - c.x, oy = r.oy - c.y, oz = r.oz - c.z;
  const b = ox * r.dx + oy * r.dy + oz * r.dz; // dir normalized → a = 1
  const cc = ox * ox + oy * oy + oz * oz - radius * radius;
  const disc = b * b - cc;
  if (disc < 0) return -1;
  const s = Math.sqrt(disc);
  if (-b - s >= tMin) return -b - s;
  if (-b + s >= tMin) return -b + s;
  return -1;
}

/** ray vs capsule (cylinder slab + hemispherical caps); nearest root >= tMin else -1 */
function rayCapsule(r: Ray, a: Vec3Like, b: Vec3Like, radius: number, tMin: number): number {
  const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
  const ab2 = abx * abx + aby * aby + abz * abz;
  const wx = r.ox - a.x, wy = r.oy - a.y, wz = r.oz - a.z;
  if (ab2 < 1e-12) return raySphere(r, a, radius, tMin); // degenerate → sphere
  const m = abx * r.dx + aby * r.dy + abz * r.dz;
  const n = abx * wx + aby * wy + abz * wz;
  // infinite-cylinder quadratic in t (|d| = 1): A t² + B t + C = 0
  const A = 1 - (m * m) / ab2;
  const B = wx * r.dx + wy * r.dy + wz * r.dz - (n * m) / ab2;
  const C = wx * wx + wy * wy + wz * wz - (n * n) / ab2 - radius * radius;
  let best = -1;
  if (A > 1e-9) {
    const disc = B * B - A * C;
    if (disc >= 0) {
      const s = Math.sqrt(disc);
      for (const t of [(-B - s) / A, (-B + s) / A]) {
        if (t < tMin || (best >= 0 && t >= best)) continue;
        const u = (t * m + n) / ab2; // projection of hit point on AB: (w + t·d)·ab / |ab|²
        if (u >= 0 && u <= 1) best = t;
      }
    }
  }
  const tA = raySphere(r, a, radius, tMin);
  const tB = raySphere(r, b, radius, tMin);
  for (const t of [tA, tB]) if (t >= 0 && (best < 0 || t < best)) best = t;
  return best;
}

export class PhysicsWorld {
  private steppers: Stepper[] = [];
  private colliders: Collider[] = [];

  registerStepper(s: Stepper): void { this.steppers.push(s); }

  removeStepper(s: Stepper): void {
    const i = this.steppers.indexOf(s);
    if (i >= 0) this.steppers.splice(i, 1);
  }

  registerCollider(c: Collider): number { return this.colliders.push(c) - 1; }

  clearColliders(): void { this.colliders.length = 0; }

  /** advance all registered steppers by one fixed step (caller owns the accumulator) */
  step(dt: number): void {
    for (const s of this.steppers) s.step(dt);
  }

  /**
   * Analytic raycast against registered colliders. `dir` need not be normalized — hit `t`
   * is reported in units of |dir|. Returns the closest hit or null.
   */
  raycast(origin: Vec3Like, dir: Vec3Like, maxT = Infinity): RayHit | null {
    const len = Math.hypot(dir.x, dir.y, dir.z);
    if (len < 1e-9) return null;
    const r: Ray = { ox: origin.x, oy: origin.y, oz: origin.z, dx: dir.x / len, dy: dir.y / len, dz: dir.z / len };
    let best: RayHit | null = null;
    for (let i = 0; i < this.colliders.length; i++) {
      const c = this.colliders[i];
      let t = -1, nx = 0, ny = 0, nz = 0;
      if (c.kind === 'plane') {
        t = rayPlane(r, c.point, c.normal, 1e-6);
        if (t >= 0) { nx = c.normal.x; ny = c.normal.y; nz = c.normal.z; }
      } else if (c.kind === 'sphere') {
        t = raySphere(r, c.center, c.radius, 1e-6);
        if (t >= 0) {
          nx = r.ox + r.dx * t - c.center.x; ny = r.oy + r.dy * t - c.center.y; nz = r.oz + r.dz * t - c.center.z;
        }
      } else {
        t = rayCapsule(r, c.a, c.b, c.radius, 1e-6);
        if (t >= 0) {
          const hx = r.ox + r.dx * t, hy = r.oy + r.dy * t, hz = r.oz + r.dz * t;
          const abx = c.b.x - c.a.x, aby = c.b.y - c.a.y, abz = c.b.z - c.a.z;
          const ab2 = abx * abx + aby * aby + abz * abz || 1e-9;
          let u = ((hx - c.a.x) * abx + (hy - c.a.y) * aby + (hz - c.a.z) * abz) / ab2;
          u = u < 0 ? 0 : u > 1 ? 1 : u;
          nx = hx - (c.a.x + abx * u); ny = hy - (c.a.y + aby * u); nz = hz - (c.a.z + abz * u);
        }
      }
      if (t >= 0 && t <= maxT && (best === null || t < best.t)) {
        const nl = Math.hypot(nx, ny, nz) || 1;
        const facing = (nx * r.dx + ny * r.dy + nz * r.dz) / nl;
        const sgn = facing > 0 ? -1 : 1; // orient against the ray
        best = { id: i, t, x: r.ox + r.dx * t, y: r.oy + r.dy * t, z: r.oz + r.dz * t, nx: (nx / nl) * sgn, ny: (ny / nl) * sgn, nz: (nz / nl) * sgn };
      }
    }
    return best;
  }
}
