/**
 * Procedural geometry builders (unit-scaled primitives with normals + uvs).
 * Vertex layout: 8 floats — position(3), normal(3), uv(2) = 32-byte stride.
 */

export const VERTEX_STRIDE_FLOATS = 8;

export interface GeometryData {
  vertices: Float32Array;  // interleaved pos/normal/uv
  indices: Uint32Array;
}

function push(out: number[], px: number, py: number, pz: number, nx: number, ny: number, nz: number, u: number, v: number): void {
  out.push(px, py, pz, nx, ny, nz, u, v);
}

export function makePlane(sizeX: number, sizeZ: number, segments = 1): GeometryData {
  const v: number[] = [], idx: number[] = [];
  for (let iz = 0; iz <= segments; iz++) {
    for (let ix = 0; ix <= segments; ix++) {
      const u = ix / segments, w = iz / segments;
      push(v, (u - 0.5) * sizeX, 0, (w - 0.5) * sizeZ, 0, 1, 0, u, w);
    }
  }
  for (let iz = 0; iz < segments; iz++) {
    for (let ix = 0; ix < segments; ix++) {
      const a = iz * (segments + 1) + ix;
      const b = a + 1, c = a + segments + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  return { vertices: new Float32Array(v), indices: new Uint32Array(idx) };
}

export function makeBox(w: number, h: number, d: number): GeometryData {
  const x = w / 2, y = h / 2, z = d / 2;
  const v: number[] = [], idx: number[] = [];
  const corners: number[][] = [
    [-x,-y, z],[ x,-y, z],[ x, y, z],[-x, y, z],   // +Z
    [ x,-y,-z],[-x,-y,-z],[-x, y,-z],[ x, y,-z],   // -Z
    [ x,-y, z],[ x,-y,-z],[ x, y,-z],[ x, y, z],   // +X
    [-x,-y,-z],[-x,-y, z],[-x, y, z],[-x, y,-z],   // -X
    [-x, y, z],[ x, y, z],[ x, y,-z],[-x, y,-z],   // +Y
    [-x,-y,-z],[ x,-y,-z],[ x,-y, z],[-x,-y, z],   // -Y
  ];
  const normals = [[0,0,1],[0,0,-1],[1,0,0],[-1,0,0],[0,1,0],[0,-1,0]];
  const uv = [[0,1],[1,1],[1,0],[0,0]];
  let quad = 0;
  for (let fi = 0; fi < 6; fi++) {
    const n = normals[fi];
    for (let k = 0; k < 4; k++) {
      const p = corners[fi * 4 + k];
      push(v, p[0], p[1], p[2], n[0], n[1], n[2], uv[k][0], uv[k][1]);
    }
    idx.push(quad, quad+1, quad+2, quad, quad+2, quad+3);
    quad += 4;
  }
  return { vertices: new Float32Array(v), indices: new Uint32Array(idx) };
}

export function makeSphere(radius: number, latBands = 16, longBands = 24): GeometryData {
  const v: number[] = [], idx: number[] = [];
  for (let lat = 0; lat <= latBands; lat++) {
    const theta = (lat / latBands) * Math.PI;
    const st = Math.sin(theta), ct = Math.cos(theta);
    for (let lon = 0; lon <= longBands; lon++) {
      const phi = (lon / longBands) * Math.PI * 2;
      const sp = Math.sin(phi), cp = Math.cos(phi);
      const x = st * cp, y = ct, z = st * sp;
      push(v, x * radius, y * radius, z * radius, x, y, z, lon / longBands, 1 - lat / latBands);
    }
  }
  for (let lat = 0; lat < latBands; lat++) {
    for (let lon = 0; lon < longBands; lon++) {
      const a = lat * (longBands + 1) + lon, b = a + longBands + 1;
      idx.push(a, a+1, b, b, a+1, b+1);
    }
  }
  return { vertices: new Float32Array(v), indices: new Uint32Array(idx) };
}

export function makeCapsule(radius: number, height: number, segments = 16, rings = 6): GeometryData {
  // cylinder body + hemisphere caps; total height includes caps
  const v: number[] = [], idx: number[] = [];
  const half = Math.max(height - 2 * radius, 0) / 2;
  const ringCount = rings * 2 + 2;
  const rows: Array<{ y: number; r: number }> = [];
  for (let i = rings; i >= 0; i--) { const a = (i / rings) * Math.PI / 2; rows.push({ y: half + Math.sin(a) * radius, r: Math.cos(a) * radius }); } // top cap
  rows.push({ y: half, r: radius });
  rows.push({ y: -half, r: radius });
  for (let i = 0; i <= rings; i++) { const a = -(i / rings) * Math.PI / 2; rows.push({ y: -half + Math.sin(a) * radius, r: Math.cos(a) * radius }); } // bottom cap
  let row = 0;
  for (const rowDef of rows) {
    for (let s = 0; s <= segments; s++) {
      const phi = (s / segments) * Math.PI * 2;
      const nx = Math.cos(phi), nz = Math.sin(phi);
      push(v, nx * rowDef.r, rowDef.y, nz * rowDef.r, nx, 0, nz, s / segments, 1 - row / (ringCount - 1));
    }
    row++;
  }
  for (let r = 0; r < ringCount - 1; r++) {
    for (let s = 0; s < segments; s++) {
      const a = r * (segments + 1) + s, b = a + segments + 1;
      idx.push(a, b, a+1, a+1, b, b+1);
    }
  }
  return { vertices: new Float32Array(v), indices: new Uint32Array(idx) };
}

/** torus (ring) centered at origin in the XZ plane — rim/net anchors. */
export function makeTorus(radius: number, tube: number, radialSegments = 28, tubularSegments = 12): GeometryData {
  const verts: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= radialSegments; i++) {
    const u = (i / radialSegments) * Math.PI * 2;
    const cu = Math.cos(u), su = Math.sin(u);
    for (let j = 0; j <= tubularSegments; j++) {
      const v = (j / tubularSegments) * Math.PI * 2;
      const cv = Math.cos(v), sv = Math.sin(v);
      const x = (radius + tube * cv) * cu;
      const y = tube * sv;
      const z = (radius + tube * cv) * su;
      const nx = cv * cu, ny = sv, nz = cv * su;
      verts.push(x, y, z, nx, ny, nz, i / radialSegments, j / tubularSegments);
    }
  }
  for (let i = 0; i < radialSegments; i++) {
    for (let j = 0; j < tubularSegments; j++) {
      const a = i * (tubularSegments + 1) + j;
      const b = a + tubularSegments + 1;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  return { vertices: new Float32Array(verts), indices: new Uint32Array(indices) };
}

export function makeCylinder(radius: number, height: number, segments = 24): GeometryData {
  const v: number[] = [], idx: number[] = [];
  const h = height / 2;
  // side
  for (let s = 0; s <= segments; s++) {
    const phi = (s / segments) * Math.PI * 2;
    const nx = Math.cos(phi), nz = Math.sin(phi);
    push(v, nx*radius, h, nz*radius, nx, 0, nz, s/segments, 0);
    push(v, nx*radius, -h, nz*radius, nx, 0, nz, s/segments, 1);
  }
  for (let s = 0; s < segments; s++) {
    const a = s*2, b = a+1, c = a+2, d = a+3;
    idx.push(a, c, b, b, c, d);
  }
  // caps
  for (const [y, ny] of [[h, 1], [-h, -1]] as Array<[number, number]>) {
    const center = v.length / 8;
    push(v, 0, y, 0, 0, ny, 0, 0.5, 0.5);
    for (let s = 0; s <= segments; s++) {
      const phi = (s / segments) * Math.PI * 2;
      push(v, Math.cos(phi)*radius, y, Math.sin(phi)*radius, 0, ny, 0, Math.cos(phi)*0.5+0.5, Math.sin(phi)*0.5+0.5);
    }
    for (let s = 0; s < segments; s++) {
      const a = center + 1 + s;
      if (ny > 0) idx.push(center, a+1, a); else idx.push(center, a, a+1);
    }
  }
  return { vertices: new Float32Array(v), indices: new Uint32Array(idx) };
}
