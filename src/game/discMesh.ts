import * as THREE from "three";
import { DISC_RADIUS, type DiscStats } from "./constants";

/**
 * Visible disc skins via LatheGeometry.
 * Collision stays a flat cylinder; these profiles only affect rendering.
 *
 * Profile points are (radius, height): Y is disc normal, revolved around Y.
 * Outer radius matches DISC_RADIUS so the skin lines up with the collider.
 *
 * Molds follow the sketched cross-sections (fast/sharp → slow/boxy):
 * stable driver → unstable driver → midrange → putter.
 */

export type DiscMold =
  | "stableDriver"
  | "unstableDriver"
  | "midrange"
  | "putter";

type Pt = readonly [number, number];

const SEGMENTS = 72;

/** Map a disc to its rim mold (by speed family). */
export function moldFor(disc: DiscStats): DiscMold {
  if (disc.speed >= 13) return "stableDriver";
  if (disc.speed >= 10) return "unstableDriver";
  if (disc.speed >= 4) return "midrange";
  return "putter";
}

function envelopeHeight(mold: DiscMold): number {
  switch (mold) {
    case "putter":
      return 0.034;
    case "midrange":
      return 0.03;
    case "unstableDriver":
      return 0.026;
    case "stableDriver":
      return 0.024;
  }
}

function profilePoints(mold: DiscMold): THREE.Vector2[] {
  const R = DISC_RADIUS;
  const H = envelopeHeight(mold);
  return rawProfile(mold).map(
    ([r, y]) => new THREE.Vector2(r * R, y * H * 0.5),
  );
}

/**
 * Normalized half-profiles (r: 0..1 center→rim, y: -1..1 bottom→top).
 * Ordered center-bottom → rim → center-top so LatheGeometry winds
 * with outward normals (top→bottom order looks like a missing lid).
 *
 * Every mold keeps a blunt rounded outer lip (no knife-edge tip),
 * while inner wing/bead shapes still follow the sketches.
 */
function rawProfile(mold: DiscMold): Pt[] {
  switch (mold) {
    case "stableDriver":
      // Slim wing + undercut, but a rounded outer lip (~30% of H thick)
      return [
        [0.0, -0.05],
        [0.3, -0.07],
        [0.6, -0.1],
        [0.76, -0.08],
        [0.78, 0.05],
        [0.82, 0.22],
        [0.88, 0.18],
        [0.94, -0.12],
        [0.97, -0.28],
        [0.99, -0.32],
        [1.0, -0.18],
        [1.0, 0.18],
        [0.99, 0.32],
        [0.97, 0.28],
        [0.92, 0.22],
        [0.84, 0.38],
        [0.72, 0.58],
        [0.5, 0.7],
        [0.28, 0.72],
        [0.0, 0.7],
      ];
    case "unstableDriver":
      // Same family, slightly deeper rim pocket, still blunt lip
      return [
        [0.0, -0.07],
        [0.3, -0.1],
        [0.58, -0.16],
        [0.74, -0.14],
        [0.76, -0.02],
        [0.8, 0.2],
        [0.86, 0.14],
        [0.93, -0.16],
        [0.97, -0.34],
        [0.99, -0.38],
        [1.0, -0.22],
        [1.0, 0.2],
        [0.99, 0.34],
        [0.97, 0.28],
        [0.92, 0.2],
        [0.84, 0.36],
        [0.72, 0.56],
        [0.5, 0.68],
        [0.28, 0.7],
        [0.0, 0.68],
      ];
    case "midrange":
      // Rounded nose, thicker body, soft shoulder and undercut
      return [
        [0.0, -0.1],
        [0.28, -0.14],
        [0.55, -0.18],
        [0.72, -0.08],
        [0.76, 0.1],
        [0.8, 0.06],
        [0.86, -0.28],
        [0.92, -0.55],
        [0.96, -0.62],
        [0.99, -0.55],
        [1.0, -0.28],
        [1.0, 0.28],
        [0.99, 0.48],
        [0.96, 0.42],
        [0.9, 0.22],
        [0.84, 0.4],
        [0.74, 0.62],
        [0.55, 0.74],
        [0.28, 0.72],
        [0.0, 0.7],
      ];
    case "putter":
      // Boxy bead: flat lid, rounded shoulder, thick near-vertical wall
      return [
        [0.0, -0.08],
        [0.28, -0.1],
        [0.55, -0.12],
        [0.76, -0.02],
        [0.8, 0.16],
        [0.84, 0.1],
        [0.86, -0.2],
        [0.88, -0.55],
        [0.92, -0.95],
        [0.96, -1.0],
        [0.99, -0.92],
        [1.0, -0.55],
        [1.0, 0.35],
        [0.99, 0.55],
        [0.96, 0.42],
        [0.9, 0.18],
        [0.84, 0.4],
        [0.76, 0.62],
        [0.58, 0.74],
        [0.28, 0.72],
        [0.0, 0.7],
      ];
  }
}

/** Darken vertices near the outer rim so the mold edge reads clearly. */
function applyRimShading(geo: THREE.LatheGeometry, mold: DiscMold) {
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const rimStart =
    mold === "putter" ? 0.72 : mold === "midrange" ? 0.75 : 0.78;
  const v = new THREE.Vector3();

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const r = Math.hypot(v.x, v.z) / DISC_RADIUS;
    const rim = THREE.MathUtils.smoothstep(rimStart, 1.02, r);
    // Rim ~22% darker; drivers keep a bit more face brightness
    const shade = 1 - rim * (mold === "putter" ? 0.18 : 0.28);
    colors[i * 3] = shade;
    colors[i * 3 + 1] = shade;
    colors[i * 3 + 2] = shade;
  }

  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
}

const geometryCache = new Map<DiscMold, THREE.LatheGeometry>();

/** Top of the flight plate in local Y (for stamp placement). */
export function flightPlateY(disc: DiscStats): number {
  // Matches the center-top y in rawProfile (~0.7)
  return 0.7 * envelopeHeight(moldFor(disc)) * 0.5;
}

export function createDiscGeometry(disc: DiscStats): THREE.LatheGeometry {
  const mold = moldFor(disc);
  const cached = geometryCache.get(mold);
  if (cached) return cached;

  const geo = new THREE.LatheGeometry(profilePoints(mold), SEGMENTS);
  geo.computeVertexNormals();
  applyRimShading(geo, mold);
  geometryCache.set(mold, geo);
  return geo;
}

const STAMP_SIZE = 256;
const stampTextureCache = new Map<string, THREE.CanvasTexture>();

function stampCacheKey(disc: DiscStats): string {
  return `${disc.name}|${disc.speed}|${disc.glide}|${disc.turn}|${disc.fade}`;
}

/** Canvas stamp: name + flight-number cells, matching the bag UI. */
function createStampTexture(disc: DiscStats): THREE.CanvasTexture {
  const key = stampCacheKey(disc);
  const cached = stampTextureCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement("canvas");
  canvas.width = STAMP_SIZE;
  canvas.height = STAMP_SIZE;
  const ctx = canvas.getContext("2d")!;

  ctx.clearRect(0, 0, STAMP_SIZE, STAMP_SIZE);

  // Slight stamp rotation for a printed-on look
  ctx.save();
  ctx.translate(STAMP_SIZE / 2, STAMP_SIZE / 2);
  const rot = (((disc.name.length * 13) % 65) - 32) * (Math.PI / 180);
  ctx.rotate(rot);

  ctx.fillStyle = "rgba(255, 255, 255, 0.88)";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font =
    '600 28px "Avenir Next Condensed", "Avenir Next", "Segoe UI", sans-serif';
  ctx.fillText(disc.name.toUpperCase(), 0, -18);

  const nums = [disc.speed, disc.glide, disc.turn, disc.fade];
  const cellW = 28;
  const cellH = 22;
  const totalW = cellW * nums.length;
  const x0 = -totalW / 2;
  const y0 = 8;

  ctx.strokeStyle = "rgba(255, 255, 255, 0.7)";
  ctx.fillStyle = "rgba(255, 255, 255, 0.82)";
  ctx.lineWidth = 1.5;
  ctx.font = '600 14px "Avenir Next", "Segoe UI", sans-serif';

  ctx.strokeRect(x0, y0, totalW, cellH);
  for (let i = 0; i < nums.length; i++) {
    const x = x0 + i * cellW;
    if (i > 0) {
      ctx.beginPath();
      ctx.moveTo(x, y0);
      ctx.lineTo(x, y0 + cellH);
      ctx.stroke();
    }
    ctx.fillText(String(nums[i]), x + cellW / 2, y0 + cellH / 2 + 1);
  }

  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  stampTextureCache.set(key, tex);
  return tex;
}

/**
 * Transparent decal on the flight plate with name + numbers.
 * Parent under the disc mesh so it follows pose/spin.
 */
export function createDiscStamp(disc: DiscStats): THREE.Mesh {
  const geo = new THREE.CircleGeometry(DISC_RADIUS * 0.55, 48);
  const mat = new THREE.MeshBasicMaterial({
    map: createStampTexture(disc),
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = flightPlateY(disc) + 0.0008;
  mesh.renderOrder = 1;
  return mesh;
}

export function updateDiscStamp(stamp: THREE.Mesh, disc: DiscStats) {
  const mat = stamp.material as THREE.MeshBasicMaterial;
  mat.map = createStampTexture(disc);
  mat.needsUpdate = true;
  stamp.position.y = flightPlateY(disc) + 0.0008;
}

export function disposeDiscGeometries() {
  for (const geo of geometryCache.values()) geo.dispose();
  geometryCache.clear();
  for (const tex of stampTextureCache.values()) tex.dispose();
  stampTextureCache.clear();
}
