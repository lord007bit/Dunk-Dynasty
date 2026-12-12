/**
 * DD Engine — math module.
 * Column-major mat4 (WebGPU/WGSL convention), right-handed coordinates, NDC depth 0..1.
 * Pure functions; out-variants avoid allocation in hot paths. No platform APIs (isomorphism guard).
 */

export type Vec3 = Float32Array<ArrayBuffer>; // length 3
export type Vec4 = Float32Array<ArrayBuffer>; // length 4
export type Quat = Float32Array<ArrayBuffer>; // length 4 (x,y,z,w)
export type Mat4 = Float32Array<ArrayBuffer>; // length 16, column-major

export const TAU = Math.PI * 2;

// ---------- vec3 ----------
export function v3(x = 0, y = 0, z = 0): Vec3 { const o = new Float32Array(3); o[0] = x; o[1] = y; o[2] = z; return o; }

export function v3Set(out: Vec3, x: number, y: number, z: number): Vec3 { out[0] = x; out[1] = y; out[2] = z; return out; }
export function v3Copy(out: Vec3, a: Vec3): Vec3 { out[0] = a[0]; out[1] = a[1]; out[2] = a[2]; return out; }
export function v3Add(out: Vec3, a: Vec3, b: Vec3): Vec3 { out[0] = a[0]+b[0]; out[1] = a[1]+b[1]; out[2] = a[2]+b[2]; return out; }
export function v3Sub(out: Vec3, a: Vec3, b: Vec3): Vec3 { out[0] = a[0]-b[0]; out[1] = a[1]-b[1]; out[2] = a[2]-b[2]; return out; }
export function v3Scale(out: Vec3, a: Vec3, s: number): Vec3 { out[0] = a[0]*s; out[1] = a[1]*s; out[2] = a[2]*s; return out; }
export function v3Dot(a: Vec3, b: Vec3): number { return a[0]*b[0] + a[1]*b[1] + a[2]*b[2]; }
export function v3Cross(out: Vec3, a: Vec3, b: Vec3): Vec3 {
  const x = a[1]*b[2] - a[2]*b[1], y = a[2]*b[0] - a[0]*b[2], z = a[0]*b[1] - a[1]*b[0];
  out[0] = x; out[1] = y; out[2] = z; return out;
}
export function v3Len(a: Vec3): number { return Math.hypot(a[0], a[1], a[2]); }
export function v3LenSq(a: Vec3): number { return a[0]*a[0] + a[1]*a[1] + a[2]*a[2]; }
export function v3Dist(a: Vec3, b: Vec3): number { return Math.hypot(a[0]-b[0], a[1]-b[1], a[2]-b[2]); }
export function v3Normalize(out: Vec3, a: Vec3): Vec3 {
  const l = v3Len(a) || 1; out[0] = a[0]/l; out[1] = a[1]/l; out[2] = a[2]/l; return out;
}
export function v3Lerp(out: Vec3, a: Vec3, b: Vec3, t: number): Vec3 {
  out[0] = a[0]+(b[0]-a[0])*t; out[1] = a[1]+(b[1]-a[1])*t; out[2] = a[2]+(b[2]-a[2])*t; return out;
}
export function v3Min(out: Vec3, a: Vec3, b: Vec3): Vec3 { out[0]=Math.min(a[0],b[0]); out[1]=Math.min(a[1],b[1]); out[2]=Math.min(a[2],b[2]); return out; }
export function v3Max(out: Vec3, a: Vec3, b: Vec3): Vec3 { out[0]=Math.max(a[0],b[0]); out[1]=Math.max(a[1],b[1]); out[2]=Math.max(a[2],b[2]); return out; }

// ---------- mat4 (column-major) ----------
export function m4(): Mat4 { const o = new Float32Array(16); o[0] = 1; o[5] = 1; o[10] = 1; o[15] = 1; return o; }

export function m4Identity(out: Mat4): Mat4 {
  out.fill(0); out[0] = 1; out[5] = 1; out[10] = 1; out[15] = 1; return out;
}
export function m4Copy(out: Mat4, a: Mat4): Mat4 { out.set(a); return out; }
export function m4Mul(out: Mat4, a: Mat4, b: Mat4): Mat4 {
  // out = a * b (column-major)
  for (let c = 0; c < 4; c++) {
    const b0 = b[c*4], b1 = b[c*4+1], b2 = b[c*4+2], b3 = b[c*4+3];
    out[c*4]   = a[0]*b0 + a[4]*b1 + a[8]*b2  + a[12]*b3;
    out[c*4+1] = a[1]*b0 + a[5]*b1 + a[9]*b2  + a[13]*b3;
    out[c*4+2] = a[2]*b0 + a[6]*b1 + a[10]*b2 + a[14]*b3;
    out[c*4+3] = a[3]*b0 + a[7]*b1 + a[11]*b2 + a[15]*b3;
  }
  return out;
}
export function m4Translate(out: Mat4, x: number, y: number, z: number): Mat4 {
  m4Identity(out); out[12] = x; out[13] = y; out[14] = z; return out;
}
export function m4Scale(out: Mat4, x: number, y: number, z: number): Mat4 {
  m4Identity(out); out[0] = x; out[5] = y; out[10] = z; return out;
}
export function m4FromQuat(out: Mat4, q: Quat): Mat4 {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  const x2 = x+x, y2 = y+y, z2 = z+z;
  const xx = x*x2, xy = x*y2, xz = x*z2, yy = y*y2, yz = y*z2, zz = z*z2, wx = w*x2, wy = w*y2, wz = w*z2;
  out.fill(0);
  out[0] = 1-(yy+zz); out[1] = xy+wz;     out[2] = xz-wy;
  out[4] = xy-wz;     out[5] = 1-(xx+zz); out[6] = yz+wx;
  out[8] = xz+wy;     out[9] = yz-wx;     out[10] = 1-(xx+yy);
  out[15] = 1; return out;
}
export function m4FromTRS(out: Mat4, t: Vec3, q: Quat, s: Vec3): Mat4 {
  m4FromQuat(out, q);
  out[0]*=s[0]; out[1]*=s[0]; out[2]*=s[0];
  out[4]*=s[1]; out[5]*=s[1]; out[6]*=s[1];
  out[8]*=s[2]; out[9]*=s[2]; out[10]*=s[2];
  out[12]=t[0]; out[13]=t[1]; out[14]=t[2];
  return out;
}
export function m4Invert(out: Mat4, a: Mat4): Mat4 {
  const a00=a[0],a01=a[1],a02=a[2],a03=a[3], a10=a[4],a11=a[5],a12=a[6],a13=a[7],
        a20=a[8],a21=a[9],a22=a[10],a23=a[11], a30=a[12],a31=a[13],a32=a[14],a33=a[15];
  const b00=a00*a11-a01*a10, b01=a00*a12-a02*a10, b02=a00*a13-a03*a10,
        b03=a01*a12-a02*a11, b04=a01*a13-a03*a11, b05=a02*a13-a03*a12,
        b06=a20*a31-a21*a30, b07=a20*a32-a22*a30, b08=a20*a33-a23*a30,
        b09=a21*a32-a22*a31, b10=a21*a33-a23*a31, b11=a22*a33-a23*a32;
  let det = b00*b11 - b01*b10 + b02*b09 + b03*b08 - b04*b07 + b05*b06;
  if (!det) { m4Identity(out); return out; }
  det = 1.0/det;
  out[0]=(a11*b11-a12*b10+a13*b09)*det; out[1]=(a02*b10-a01*b11-a03*b09)*det;
  out[2]=(a31*b05-a32*b04+a33*b03)*det; out[3]=(a22*b04-a21*b05-a23*b03)*det;
  out[4]=(a12*b08-a10*b11-a13*b07)*det; out[5]=(a00*b11-a02*b08+a03*b07)*det;
  out[6]=(a32*b02-a30*b05-a33*b01)*det; out[7]=(a20*b05-a22*b02+a23*b01)*det;
  out[8]=(a10*b10-a11*b08+a13*b06)*det; out[9]=(a01*b08-a00*b10-a03*b06)*det;
  out[10]=(a30*b04-a31*b02+a33*b00)*det; out[11]=(a21*b02-a20*b04-a23*b00)*det;
  out[12]=(a11*b07-a10*b09-a12*b06)*det; out[13]=(a00*b09-a01*b07+a02*b06)*det;
  out[14]=(a31*b01-a30*b03-a32*b00)*det; out[15]=(a20*b03-a21*b01+a22*b00)*det;
  return out;
}
/** Right-handed lookAt view matrix. */
export function m4LookAt(out: Mat4, eye: Vec3, target: Vec3, up: Vec3): Mat4 {
  const z = v3(), x = v3(), y = v3();
  v3Sub(z, eye, target); v3Normalize(z, z);           // z = eye - target (forward)
  v3Cross(x, up, z); v3Normalize(x, x);
  if (v3LenSq(x) < 1e-8) { v3Cross(x, v3(0,0,1), z); v3Normalize(x, x); }
  v3Cross(y, z, x);
  out.fill(0);
  out[0]=x[0]; out[1]=y[0]; out[2]=z[0]; out[3]=0;
  out[4]=x[1]; out[5]=y[1]; out[6]=z[1]; out[7]=0;
  out[8]=x[2]; out[9]=y[2]; out[10]=z[2]; out[11]=0;
  out[12]=-v3Dot(x,eye); out[13]=-v3Dot(y,eye); out[14]=-v3Dot(z,eye); out[15]=1;
  return out;
}
/** Perspective projection with NDC depth range 0..1 (WebGPU). */
export function m4PerspectiveZ01(out: Mat4, fovyRad: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fovyRad / 2);
  const nf = 1 / (near - far);
  out.fill(0);
  out[0] = f / aspect; out[5] = f;
  out[10] = far * nf; out[11] = -1;
  out[14] = near * far * nf;
  return out;
}
/** Perspective projection with NDC depth range -1..1 (OpenGL/WebGL). */
export function m4PerspectiveGL(out: Mat4, fovyRad: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fovyRad / 2);
  const nf = 1 / (near - far);
  out.fill(0);
  out[0] = f / aspect; out[5] = f;
  out[10] = (far + near) * nf; out[11] = -1;
  out[14] = 2 * near * far * nf;
  return out;
}
/** Orthographic projection with NDC depth range 0..1 (WebGPU), for shadow maps. */
export function m4OrthoZ01(out: Mat4, l: number, r: number, b: number, t: number, near: number, far: number): Mat4 {
  // view-space front is -Z; NDC depth 0..1: z=-near → 0, z=-far → 1
  out.fill(0);
  out[0] = 2/(r-l); out[5] = 2/(t-b);
  out[10] = 1/(near-far); out[14] = near/(near-far); out[15] = 1;
  out[12] = (r+l)/(l-r); out[13] = (t+b)/(b-t);
  return out;
}
export function m4TransformPoint(out: Vec3, m: Mat4, p: Vec3): Vec3 {
  const x=p[0],y=p[1],z=p[2];
  const w = m[3]*x + m[7]*y + m[11]*z + m[15] || 1;
  out[0] = (m[0]*x + m[4]*y + m[8]*z + m[12]) / w;
  out[1] = (m[1]*x + m[5]*y + m[9]*z + m[13]) / w;
  out[2] = (m[2]*x + m[6]*y + m[10]*z + m[14]) / w;
  return out;
}

// ---------- quat ----------
export function q4(): Quat { const o = new Float32Array(4); o[3] = 1; return o; }
export function q4Identity(out: Quat): Quat { out[0]=0; out[1]=0; out[2]=0; out[3]=1; return out; }
export function q4FromAxisAngle(out: Quat, axis: Vec3, rad: number): Quat {
  const h = rad * 0.5, s = Math.sin(h);
  const l = v3Len(axis) || 1;
  out[0] = axis[0]/l*s; out[1] = axis[1]/l*s; out[2] = axis[2]/l*s; out[3] = Math.cos(h);
  return out;
}
export function q4FromEulerYXZ(out: Quat, yaw: number, pitch: number, roll: number): Quat {
  const cy=Math.cos(yaw/2), sy=Math.sin(yaw/2), cp=Math.cos(pitch/2), sp=Math.sin(pitch/2), cr=Math.cos(roll/2), sr=Math.sin(roll/2);
  out[0]=sr*cp*cy - cr*sp*sy; out[1]=cr*sp*cy + sr*cp*sy; out[2]=cr*cp*sy - sr*sp*cy; out[3]=cr*cp*cy + sr*sp*sy;
  return out;
}
export function q4Mul(out: Quat, a: Quat, b: Quat): Quat {
  const ax=a[0],ay=a[1],az=a[2],aw=a[3], bx=b[0],by=b[1],bz=b[2],bw=b[3];
  out[0]=aw*bx+ax*bw+ay*bz-az*by; out[1]=aw*by-ax*bz+ay*bw+az*bx;
  out[2]=aw*bz+ax*by-ay*bx+az*bw; out[3]=aw*bw-ax*bx-ay*by-az*bz;
  return out;
}
export function q4Normalize(out: Quat, a: Quat): Quat {
  const l = Math.hypot(a[0],a[1],a[2],a[3]) || 1;
  out[0]=a[0]/l; out[1]=a[1]/l; out[2]=a[2]/l; out[3]=a[3]/l; return out;
}
export function q4Slerp(out: Quat, a: Quat, b: Quat, t: number): Quat {
  let cos = a[0]*b[0]+a[1]*b[1]+a[2]*b[2]+a[3]*b[3];
  let bb = b;
  if (cos < 0) { // take shortest path
    cos = -cos;
    const neg = q4(); neg[0]=-b[0]; neg[1]=-b[1]; neg[2]=-b[2]; neg[3]=-b[3]; bb = neg;
  }
  let s0: number, s1: number;
  if (cos > 0.9995) { s0 = 1-t; s1 = t; }
  else {
    const theta = Math.acos(cos), sin = Math.sin(theta);
    s0 = Math.sin((1-t)*theta)/sin; s1 = Math.sin(t*theta)/sin;
  }
  out[0]=a[0]*s0+bb[0]*s1; out[1]=a[1]*s0+bb[1]*s1; out[2]=a[2]*s0+bb[2]*s1; out[3]=a[3]*s0+bb[3]*s1;
  return out;
}

// ---------- aabb / plane / ray ----------
export interface AABB { min: Vec3; max: Vec3 }
export function aabb(): AABB { return { min: v3(Number.MAX_VALUE, Number.MAX_VALUE, Number.MAX_VALUE), max: v3(-Number.MAX_VALUE, -Number.MAX_VALUE, -Number.MAX_VALUE) }; }
export function aabbExpand(a: AABB, p: Vec3): void { v3Min(a.min, a.min, p); v3Max(a.max, a.max, p); }
export function aabbCenter(out: Vec3, a: AABB): Vec3 { return v3Lerp(out, a.min, a.max, 0.5); }
export function aabbExtent(out: Vec3, a: AABB): Vec3 { return v3Scale(out, v3Sub(out, a.max, a.min), 0.5); }
export function aabbInfinite(a: AABB): boolean { return a.min[0] > a.max[0]; }
