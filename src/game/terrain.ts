import * as THREE from "three";
import * as CANNON from "cannon-es";

export type TerrainOptions = {
  /** World extent along X and Z */
  size?: number;
  /** Grid cells per side (vertices = segments + 1) */
  segments?: number;
  /** Large-scale hill amplitude (meters) */
  hillAmp?: number;
  /** Medium undulation amplitude */
  midAmp?: number;
  /** Fine local noise amplitude */
  detailAmp?: number;
  /** Soft-flatten radius around the tee so the start stays playable */
  teeFlatRadius?: number;
};

export type Terrain = {
  mesh: THREE.Mesh;
  body: CANNON.Body;
  sampleHeight: (x: number, z: number) => number;
  size: number;
};

const DEFAULTS = {
  size: 80,
  segments: 96,
  hillAmp: 3.2,
  midAmp: 0.7,
  detailAmp: 0.18,
  teeFlatRadius: 10,
} as const;

function fract(n: number) {
  return n - Math.floor(n);
}

function hash2(ix: number, iz: number) {
  return fract(Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123);
}

function smoothstep(edge0: number, edge1: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Bilinear value noise in [0, 1] */
function valueNoise(x: number, z: number) {
  const x0 = Math.floor(x);
  const z0 = Math.floor(z);
  const fx = x - x0;
  const fz = z - z0;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(x0, z0);
  const b = hash2(x0 + 1, z0);
  const c = hash2(x0, z0 + 1);
  const d = hash2(x0 + 1, z0 + 1);
  return (
    a * (1 - ux) * (1 - uz) +
    b * ux * (1 - uz) +
    c * (1 - ux) * uz +
    d * ux * uz
  );
}

/** Fractal Brownian motion → roughly [-1, 1] */
function fbm(x: number, z: number, octaves: number) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += (valueNoise(x * freq, z * freq) * 2 - 1) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

/**
 * Procedural natural ground: broad hills + mid ripples + fine noise,
 * with a softened tee pad near (0, 4). Same function drives mesh + collider.
 */
export function createTerrain(options: TerrainOptions = {}): Terrain {
  const size = options.size ?? DEFAULTS.size;
  const segments = options.segments ?? DEFAULTS.segments;
  const hillAmp = options.hillAmp ?? DEFAULTS.hillAmp;
  const midAmp = options.midAmp ?? DEFAULTS.midAmp;
  const detailAmp = options.detailAmp ?? DEFAULTS.detailAmp;
  const teeFlatRadius = options.teeFlatRadius ?? DEFAULTS.teeFlatRadius;

  const half = size / 2;
  const elementSize = size / segments;
  const verts = segments + 1;

  const rawHeight = (x: number, z: number) => {
    const hills = fbm(x * 0.028, z * 0.028, 4) * hillAmp;
    const mid = fbm(x * 0.09 + 20, z * 0.09 - 7, 3) * midAmp;
    const detail = fbm(x * 0.35 - 3, z * 0.35 + 11, 2) * detailAmp;

    // Landmark hill just left of the tee — obvious from spawn
    const hx = x - (-14);
    const hz = z - 6;
    const r = Math.hypot(hx * 0.085, hz * 0.11);
    const landmark = Math.exp(-r * r) * 9.5;

    return hills + mid + detail + landmark;
  };

  // Bias so the tee sits near y≈0 after flattening
  const teeRaw = rawHeight(0, 4);

  const sampleHeight = (x: number, z: number) => {
    let h = rawHeight(x, z) - teeRaw * 0.55;
    const teeDist = Math.hypot(x - 0, z - 4);
    const flat = 1 - smoothstep(teeFlatRadius * 0.35, teeFlatRadius, teeDist);
    // Pull toward a gentle pad height near the tee
    h = h * (1 - flat * 0.92) + flat * 0.02;
    return h;
  };

  // --- Visual mesh (XZ plane, Y up) ---
  const geometry = new THREE.PlaneGeometry(size, size, segments, segments);
  geometry.rotateX(-Math.PI / 2);
  const pos = geometry.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const color = new THREE.Color();
  const grass = new THREE.Color("#4a8f45");
  const grassDeep = new THREE.Color("#2f6b38");
  const dirt = new THREE.Color("#6b5a3e");
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = sampleHeight(x, z);
    pos.setY(i, y);

    // Height + a touch of slope-ish variation from noise for color
    const t = smoothstep(-1.2, 2.8, y);
    tmp.copy(grassDeep).lerp(grass, 1 - t * 0.65);
    const speck = valueNoise(x * 0.4, z * 0.4);
    if (speck > 0.72) tmp.lerp(dirt, (speck - 0.72) * 1.4);
    color.copy(tmp);
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }

  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.02,
    flatShading: false,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  mesh.castShadow = false;

  // --- Cannon heightfield (local XY, height in Z; rotated to Y-up) ---
  // After Rx(-π/2): world (i*es, h, -j*es) + body.position
  // body.position = (-half, 0, half) ⇒ worldX = -half+i*es, worldZ = half-j*es
  const matrix: number[][] = [];
  for (let i = 0; i < verts; i++) {
    const row: number[] = [];
    const wx = -half + i * elementSize;
    for (let j = 0; j < verts; j++) {
      const wz = half - j * elementSize;
      row.push(sampleHeight(wx, wz));
    }
    matrix.push(row);
  }

  const shape = new CANNON.Heightfield(matrix, { elementSize });
  const body = new CANNON.Body({ mass: 0, type: CANNON.Body.STATIC });
  body.addShape(shape);
  body.position.set(-half, 0, half);
  body.quaternion.setFromEuler(-Math.PI / 2, 0, 0);

  return { mesh, body, sampleHeight, size };
}
