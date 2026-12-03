/** Type surface for the JS asset pipeline (tests import the .mjs directly). */

export interface GlbStats {
  triangles: number;
  vertices: number;
  skins: number[];
  animations: unknown[];
  images: number;
  requiredExts: string[];
  [k: string]: unknown;
}

export interface QcResult {
  pass: boolean;
  reasons: string[];
  stats: GlbStats | null;
}

export declare function glbStats(bytes: Uint8Array): GlbStats;
export declare function qcGlb(
  bytes: Uint8Array,
  opts?: { maxTris?: number; maxVerts?: number; maxBytes?: number; maxJoints?: number },
): QcResult;
export declare function sha256(buf: Uint8Array | Buffer): string;
export declare function optimizeGlb(inputPath: string, outputPath: string, cwd?: string): string;
export declare function checkLicenseLedger(
  ledgerPath?: string,
  assetsDir?: string,
): { pass: boolean; problems: string[]; covered: string[] };
export declare const ALLOWED_EXTENSIONS: Set<string>;
