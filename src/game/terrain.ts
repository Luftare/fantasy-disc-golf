import * as THREE from "three";
import * as CANNON from "cannon-es";
import {
  createGrassCardTexture,
  type TerrainTextures,
} from "./environment";

export type TerrainHill = {
  x: number;
  z: number;
  amp: number;
  sx?: number;
  sz?: number;
};

export type TerrainOptions = {
  size?: number;
  segments?: number;
  hillAmp?: number;
  midAmp?: number;
  detailAmp?: number;
  teeFlatRadius?: number;
  /** Tee flatten center (world XZ) */
  tee?: { x: number; z: number };
  /** Extra Gaussian hills on top of FBM */
  hills?: TerrainHill[];
  textures: TerrainTextures;
};

export type Terrain = {
  mesh: THREE.Group;
  decor: THREE.Group;
  body: CANNON.Body;
  sampleHeight: (x: number, z: number) => number;
  islandMask: (x: number, z: number) => number;
  /** True when still on the playable island surface */
  isInBounds: (x: number, z: number, maskMin?: number) => boolean;
  clampToIsland: (
    x: number,
    z: number,
    margin?: number,
  ) => { x: number; z: number };
  size: number;
  /** Call each frame for subtle grass sway + mist */
  tick: (time: number) => void;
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

type HeightFn = (x: number, z: number) => number;
type MaskFn = (x: number, z: number) => number;

type Spot = {
  x: number;
  z: number;
  y: number;
  rot: number;
  sx: number;
  sy: number;
  sz: number;
};

/** Organic island radius at a given angle (radians), world XZ around center. */
function islandRadiusAt(
  angle: number,
  baseR: number,
  cx: number,
  cz: number,
): number {
  // Slight Z elongation so the fairway reads longer than wide
  const elong = 1.08 + 0.16 * Math.cos(2 * angle + 0.55);
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  const n1 = fbm(ca * 2.2 + cx * 0.01, sa * 2.2 + cz * 0.01, 4);
  const n2 = fbm(ca * 5.8 - 2, sa * 5.8 + 1.5, 3);
  const n3 = fbm(ca * 11.0, sa * 11.0, 2);
  return baseR * elong * (0.72 + 0.2 * n1 + 0.08 * n2 + 0.04 * n3);
}

function makeIslandMask(baseR: number, cx: number, cz: number): MaskFn {
  return (x: number, z: number) => {
    const dx = x - cx;
    const dz = z - cz;
    const r = Math.hypot(dx, dz);
    if (r < 1e-6) return 1;
    const angle = Math.atan2(dz, dx);
    const R = islandRadiusAt(angle, baseR, cx, cz);
    // 1 deep inside → 0 past the rim
    return 1 - smoothstep(R * 0.78, R, r);
  };
}

function clampToIslandXZ(
  x: number,
  z: number,
  baseR: number,
  cx: number,
  cz: number,
  margin = 0.92,
): { x: number; z: number } {
  const dx = x - cx;
  const dz = z - cz;
  const r = Math.hypot(dx, dz);
  if (r < 1e-6) return { x, z };
  const angle = Math.atan2(dz, dx);
  const maxR = islandRadiusAt(angle, baseR, cx, cz) * margin;
  if (r <= maxR) return { x, z };
  return { x: cx + Math.cos(angle) * maxR, z: cz + Math.sin(angle) * maxR };
}

/**
 * Floating meadow island: organic rim, grass top, rocky tapering underside.
 */
export function createTerrain(options: TerrainOptions): Terrain {
  const size = options.size ?? DEFAULTS.size;
  const segments = options.segments ?? DEFAULTS.segments;
  const hillAmp = options.hillAmp ?? DEFAULTS.hillAmp;
  const midAmp = options.midAmp ?? DEFAULTS.midAmp;
  const detailAmp = options.detailAmp ?? DEFAULTS.detailAmp;
  const teeFlatRadius = options.teeFlatRadius ?? DEFAULTS.teeFlatRadius;
  const teeX = options.tee?.x ?? 0;
  const teeZ = options.tee?.z ?? 4;
  const landmarkHills = options.hills ?? [
    { x: -14, z: 6, amp: 9.5, sx: 0.085, sz: 0.11 },
  ];
  const { textures } = options;

  const half = size / 2;
  const elementSize = size / segments;
  const verts = segments + 1;
  const baseR = size * 0.42;
  const islandCx = 0;
  const islandCz = 2;
  const islandMask = makeIslandMask(baseR, islandCx, islandCz);

  const rawHeight = (x: number, z: number) => {
    const hills = fbm(x * 0.028, z * 0.028, 4) * hillAmp;
    const mid = fbm(x * 0.09 + 20, z * 0.09 - 7, 3) * midAmp;
    const detail = fbm(x * 0.35 - 3, z * 0.35 + 11, 2) * detailAmp;
    let landmarks = 0;
    for (const hill of landmarkHills) {
      const hx = x - hill.x;
      const hz = z - hill.z;
      const sx = hill.sx ?? 0.085;
      const sz = hill.sz ?? 0.11;
      landmarks += Math.exp(-(hx * sx) * (hx * sx) - (hz * sz) * (hz * sz)) * hill.amp;
    }
    return hills + mid + detail + landmarks;
  };

  const teeRaw = rawHeight(teeX, teeZ);

  /** Playable surface height (grass top). */
  const surfaceHeight = (x: number, z: number) => {
    let h = rawHeight(x, z) - teeRaw * 0.55;
    const teeDist = Math.hypot(x - teeX, z - teeZ);
    const flat = 1 - smoothstep(teeFlatRadius * 0.35, teeFlatRadius, teeDist);
    return h * (1 - flat * 0.92) + flat * 0.02;
  };

  /** Heightfield: solid on the island, void beyond the rim. */
  const physicsHeight = (x: number, z: number) => {
    const dx = x - islandCx;
    const dz = z - islandCz;
    const r = Math.hypot(dx, dz);
    const angle = r < 1e-6 ? 0 : Math.atan2(dz, dx);
    const R = islandRadiusAt(angle, baseR, islandCx, islandCz);
    if (r <= R * 1.01) return surfaceHeight(x, z);
    return -45;
  };

  const radial = Math.max(64, Math.floor(segments * 0.85));
  const rings = Math.max(32, Math.floor(segments * 0.45));

  const topGeo = createIslandTopGeometry(
    radial,
    rings,
    baseR,
    islandCx,
    islandCz,
    surfaceHeight,
    islandMask,
    size,
  );
  const topMat = createMeadowGroundMaterial(textures);
  const topMesh = new THREE.Mesh(topGeo, topMat);
  topMesh.name = "island-top";
  topMesh.receiveShadow = true;
  topMesh.castShadow = false;

  const undersideGeo = createIslandUndersideGeometry(
    radial,
    28,
    baseR,
    islandCx,
    islandCz,
    surfaceHeight,
    32,
  );
  const cliffMat = createCliffMaterial(textures);
  const underside = new THREE.Mesh(undersideGeo, cliffMat);
  underside.name = "island-underside";
  underside.receiveShadow = true;
  underside.castShadow = true;

  const mist = createIslandMist(baseR, islandCx, islandCz, surfaceHeight);

  const mesh = new THREE.Group();
  mesh.name = "floating-island";
  mesh.add(topMesh);
  mesh.add(underside);
  mesh.add(mist.group);

  const { group: decor, tick: decorTick } = createDecor(
    size,
    surfaceHeight,
    islandMask,
    options.textures,
  );

  // --- Physics heightfield (deep void off-island) ---
  const matrix: number[][] = [];
  for (let i = 0; i < verts; i++) {
    const row: number[] = [];
    const wx = -half + i * elementSize;
    for (let j = 0; j < verts; j++) {
      row.push(physicsHeight(wx, half - j * elementSize));
    }
    matrix.push(row);
  }
  const shape = new CANNON.Heightfield(matrix, { elementSize });
  const body = new CANNON.Body({ mass: 0, type: CANNON.Body.STATIC });
  body.addShape(shape);
  body.position.set(-half, 0, half);
  body.quaternion.setFromEuler(-Math.PI / 2, 0, 0);

  return {
    mesh,
    decor,
    body,
    sampleHeight: surfaceHeight,
    size,
    islandMask,
    isInBounds: (x, z, maskMin = 0.28) => islandMask(x, z) >= maskMin,
    clampToIsland: (x, z, margin = 0.9) =>
      clampToIslandXZ(x, z, baseR, islandCx, islandCz, margin),
    tick: (time: number) => {
      decorTick(time);
      mist.tick(time);
    },
  };
}

function pushTopVertex(
  positions: number[],
  uvs: number[],
  weights: number[],
  x: number,
  z: number,
  surfaceHeight: HeightFn,
  islandMask: MaskFn,
  uvScale: number,
) {
  const y = surfaceHeight(x, z);
  positions.push(x, y, z);
  uvs.push(x * uvScale + 0.5, z * uvScale + 0.5);

  const m = islandMask(x, z);
  const yx = surfaceHeight(x + 0.5, z);
  const yz = surfaceHeight(x, z + 0.5);
  const slope = Math.min(1, Math.hypot(yx - y, yz - y) / 0.5);
  const patch = valueNoise(x * 0.18, z * 0.18);
  const micro = valueNoise(x * 0.9, z * 0.9);
  const fair =
    smoothstep(8, 3, Math.abs(x)) * smoothstep(32, 6, Math.abs(z - 4));
  const tee = 1 - smoothstep(2, 7, Math.hypot(x, z - 4));
  const rim = smoothstep(0.45, 0.05, m);

  let dirt =
    smoothstep(0.35, 0.85, slope) * 0.85 +
    smoothstep(0.7, 0.92, patch) * 0.35 +
    smoothstep(0.82, 0.95, micro) * 0.25 * (1 - fair) +
    tee * 0.2 +
    rim * 0.85;
  dirt *= 1 - fair * 0.55;
  dirt = Math.min(1, Math.max(0, dirt));
  weights.push(dirt, 1 - dirt, fair);
}

function createIslandTopGeometry(
  radial: number,
  rings: number,
  baseR: number,
  cx: number,
  cz: number,
  surfaceHeight: HeightFn,
  islandMask: MaskFn,
  size: number,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const weights: number[] = [];
  const indices: number[] = [];
  const uvScale = 1 / size;

  // Single center vertex — a full ring at r=0 degenerates and breaks normals.
  pushTopVertex(
    positions,
    uvs,
    weights,
    cx,
    cz,
    surfaceHeight,
    islandMask,
    uvScale,
  );
  const center = 0;

  // Rings 1..rings (skip r=0). Index layout: ring r uses vertices
  // [1 + (r-1)*(radial+1) .. ] with radial+1 verts (seam duplicated).
  for (let ring = 1; ring <= rings; ring++) {
    const t = ring / rings;
    for (let i = 0; i <= radial; i++) {
      const angle = (i / radial) * Math.PI * 2;
      const R = islandRadiusAt(angle, baseR, cx, cz);
      const r = R * t * (ring === rings ? 0.995 : 1);
      const x = cx + Math.cos(angle) * r;
      const z = cz + Math.sin(angle) * r;
      pushTopVertex(
        positions,
        uvs,
        weights,
        x,
        z,
        surfaceHeight,
        islandMask,
        uvScale,
      );
    }
  }

  const stride = radial + 1;
  const ringStart = (ring: number) => 1 + (ring - 1) * stride;

  // Fan from center to first ring
  {
    const rs = ringStart(1);
    for (let i = 0; i < radial; i++) {
      // Winding so normals face +Y (outside / above)
      indices.push(center, rs + i + 1, rs + i);
    }
  }

  // Quads between rings
  for (let ring = 1; ring < rings; ring++) {
    const inner = ringStart(ring);
    const outer = ringStart(ring + 1);
    for (let i = 0; i < radial; i++) {
      const a = inner + i;
      const b = inner + i + 1;
      const c = outer + i;
      const d = outer + i + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(weights, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  geo.computeBoundingBox();
  return geo;
}

function createIslandUndersideGeometry(
  radial: number,
  rings: number,
  baseR: number,
  cx: number,
  cz: number,
  surfaceHeight: HeightFn,
  depth: number,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const rimY: number[] = [];
  for (let i = 0; i <= radial; i++) {
    const angle = (i / radial) * Math.PI * 2;
    const R = islandRadiusAt(angle, baseR, cx, cz);
    rimY.push(
      surfaceHeight(cx + Math.cos(angle) * R, cz + Math.sin(angle) * R),
    );
  }
  const avgRim = rimY.reduce((a, b) => a + b, 0) / rimY.length;
  const tipY = avgRim - depth;
  const tipX = cx + (hash2(3, 7) - 0.5) * 4;
  const tipZ = cz + (hash2(9, 2) - 0.5) * 5;

  for (let ring = 0; ring <= rings; ring++) {
    const t = ring / rings;
    // Fat near the grass lip, then tapers to a jagged tip
    const taper = Math.pow(1 - t, 1.28);
    // Inset + drop the rim so cliff mesh never pokes through the grass top
    const rimPull = 0.96;
    const rimDrop = 0.35;
    for (let i = 0; i <= radial; i++) {
      const angle = (i / radial) * Math.PI * 2;
      const ca = Math.cos(angle);
      const sa = Math.sin(angle);
      const R0 = islandRadiusAt(angle, baseR, cx, cz) * rimPull;
      const jagged =
        0.88 +
        0.1 * fbm(ca * 4.2 + t * 3, sa * 4.2 - t * 2, 3) +
        0.06 * fbm(ca * 9 + t * 6, sa * 9, 2);

      const rimX = cx + ca * R0;
      const rimZ = cz + sa * R0;
      // Scale rim toward center, then ease toward the tip
      const sx = cx + (rimX - cx) * taper * jagged;
      const sz = cz + (rimZ - cz) * taper * jagged;
      const wx = sx * (1 - t) + tipX * t;
      const wz = sz * (1 - t) + tipZ * t;
      const wy =
        (rimY[i] - rimDrop) * (1 - t) +
        tipY * t +
        fbm(angle * 3 + t * 5, t * 8, 3) * (1 - t) * 2.2;

      positions.push(wx, wy, wz);
      uvs.push(i / radial, t * 3.5);
    }
  }

  const stride = radial + 1;
  for (let ring = 0; ring < rings; ring++) {
    for (let i = 0; i < radial; i++) {
      const a = ring * stride + i;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  geo.computeBoundingBox();
  return geo;
}

function createCliffMaterial(tex: TerrainTextures) {
  const mat = new THREE.MeshStandardMaterial({
    map: tex.rockDiff,
    normalMap: tex.rockNor,
    normalScale: new THREE.Vector2(1.1, 1.1),
    color: "#7a756c",
    roughness: 0.96,
    metalness: 0.03,
    envMapIntensity: 0.28,
  });

  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        /* glsl */ `
        #include <common>
        varying vec3 vCliffWorld;
        `,
      )
      .replace(
        "#include <begin_vertex>",
        /* glsl */ `
        #include <begin_vertex>
        vCliffWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
        `,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        /* glsl */ `
        #include <common>
        varying vec3 vCliffWorld;
        `,
      )
      .replace(
        "#include <color_fragment>",
        /* glsl */ `
        #include <color_fragment>
        // Horizontal strata + depth darkening
        float bands = sin(vCliffWorld.y * 1.85 + sin(vCliffWorld.x * 0.35) * 0.8) * 0.5 + 0.5;
        float strata = mix(0.72, 1.08, bands);
        float depthShade = smoothstep(8.0, -28.0, vCliffWorld.y);
        diffuseColor.rgb *= strata * mix(1.0, 0.55, depthShade);
        `,
      );
  };
  mat.customProgramCacheKey = () => "island-cliff-strata-v1";
  return mat;
}

function createMistTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, size, size);
  const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 60);
  g.addColorStop(0, "rgba(255,255,255,0.55)");
  g.addColorStop(0.45, "rgba(255,255,255,0.22)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createIslandMist(
  baseR: number,
  cx: number,
  cz: number,
  surfaceHeight: HeightFn,
): { group: THREE.Group; tick: (t: number) => void } {
  const group = new THREE.Group();
  group.name = "island-mist";
  const tex = createMistTexture();
  const sprites: THREE.Sprite[] = [];

  for (let i = 0; i < 26; i++) {
    const angle = (i / 26) * Math.PI * 2 + hash2(i, 1) * 0.4;
    const R = islandRadiusAt(angle, baseR, cx, cz);
    const radial = 0.35 + hash2(i, 4) * 0.55;
    const x = cx + Math.cos(angle) * R * radial;
    const z = cz + Math.sin(angle) * R * radial;
    const rim = surfaceHeight(
      cx + Math.cos(angle) * R,
      cz + Math.sin(angle) * R,
    );
    const y = rim - 6 - hash2(i, 8) * 16;

    const mat = new THREE.SpriteMaterial({
      map: tex,
      color: i % 4 === 0 ? 0xe8c8f4 : i % 4 === 1 ? 0xf0d0e8 : 0xe8eef4,
      transparent: true,
      opacity: 0.22 + hash2(i, 2) * 0.2,
      depthWrite: false,
      fog: true,
    });
    const s = new THREE.Sprite(mat);
    const sc = 10 + hash2(i, 5) * 18;
    s.scale.set(sc * 1.4, sc * 0.55, 1);
    s.position.set(x, y, z);
    s.userData = {
      baseY: y,
      phase: hash2(i, 6) * Math.PI * 2,
      spin: (hash2(i, 7) - 0.5) * 0.15,
    };
    group.add(s);
    sprites.push(s);
  }

  // Tip cloud
  const tipMat = new THREE.SpriteMaterial({
    map: tex,
    color: 0xe8d4f8,
    transparent: true,
    opacity: 0.35,
    depthWrite: false,
    fog: true,
  });
  const tip = new THREE.Sprite(tipMat);
  tip.scale.set(22, 10, 1);
  const tipRim = surfaceHeight(cx, cz);
  tip.position.set(cx, tipRim - 30, cz);
  tip.userData = { baseY: tip.position.y, phase: 0, spin: 0.05 };
  group.add(tip);
  sprites.push(tip);

  return {
    group,
    tick: (time) => {
      for (const s of sprites) {
        const d = s.userData;
        s.position.y = d.baseY + Math.sin(time * 0.35 + d.phase) * 0.8;
        s.material.rotation += d.spin * 0.016;
      }
    },
  };
}


/**
 * Cheap splat: grass↔dirt by vertex color, dual-scale UVs, valley darkening.
 * Macro variation from world XZ breaks the “tiled carpet” look.
 */
function createMeadowGroundMaterial(tex: TerrainTextures) {
  const mat = new THREE.MeshStandardMaterial({
    map: tex.grassDiff,
    normalMap: tex.grassNor,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.9,
    metalness: 0.02,
    vertexColors: true,
    envMapIntensity: 0.25,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.dirtMap = { value: tex.dirtDiff };
    shader.uniforms.dirtNor = { value: tex.dirtNor };

    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        /* glsl */ `
        #include <common>
        varying vec3 vWorldPos;
        varying float vHeight;
        `,
      )
      .replace(
        "#include <worldpos_vertex>",
        /* glsl */ `
        #include <worldpos_vertex>
        vWorldPos = (modelMatrix * vec4( transformed, 1.0 )).xyz;
        vHeight = vWorldPos.y;
        `,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        /* glsl */ `
        #include <common>
        uniform sampler2D dirtMap;
        uniform sampler2D dirtNor;
        varying vec3 vWorldPos;
        varying float vHeight;
        `,
      )
      .replace(
        "#include <map_fragment>",
        /* glsl */ `
        #ifdef USE_MAP
          vec2 uvA = vMapUv;
          vec2 uvB = vMapUv * 3.17 + vec2(0.17, 0.41);
          vec2 uvC = vMapUv * 0.37 + vec2(0.61, 0.13);
          vec4 grassA = texture2D(map, uvA);
          vec4 grassB = texture2D(map, uvB);
          vec4 grassC = texture2D(map, uvC);
          // Triple-scale blend — very effective anti-tiling
          vec4 grassSample = mix(mix(grassA, grassB, 0.4), grassC, 0.25);
          vec4 dirtSample = mix(
            texture2D(dirtMap, uvA * 0.85),
            texture2D(dirtMap, uvB * 0.55),
            0.35
          );
          float dirtW = clamp(vColor.r, 0.0, 1.0);

          // Macro mottling from world position
          float macro = sin(vWorldPos.x * 0.11) * sin(vWorldPos.z * 0.09) * 0.5 + 0.5;
          grassSample.rgb *= mix(0.92, 1.08, macro);

          // Fairway: brighter living green
          grassSample.rgb = mix(
            grassSample.rgb,
            grassSample.rgb * vec3(1.05, 1.18, 0.88),
            vColor.b
          );

          // Valleys slightly cooler / darker (fake AO)
          float valley = smoothstep(2.5, -0.5, vHeight);
          grassSample.rgb *= mix(1.0, 0.78, valley * 0.55);
          dirtSample.rgb *= mix(1.0, 0.85, valley * 0.4);

          diffuseColor *= mix(grassSample, dirtSample, dirtW);
        #endif
        `,
      )
      .replace(
        "#include <normal_fragment_maps>",
        /* glsl */ `
        #ifdef USE_NORMALMAP_OBJECTSPACE
          normal = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
          #ifdef FLIP_SIDED
            normal = - normal;
          #endif
          #ifdef DOUBLE_SIDED
            normal = normal * faceDirection;
          #endif
          normal = normalize( normalMatrix * normal );
        #elif defined( USE_NORMALMAP_TANGENTSPACE )
          vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
          vec3 dirtN = texture2D( dirtNor, vNormalMapUv * 0.85 ).xyz * 2.0 - 1.0;
          mapN = mix(mapN, dirtN, clamp(vColor.r, 0.0, 1.0));
          mapN.xy *= normalScale;
          normal = normalize( tbn * mapN );
        #elif defined( USE_BUMPMAP )
          normal = perturbNormalArb( - vViewPosition, normal, dHdxy_fwd(), faceDirection );
        #endif
        `,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        /* glsl */ `
        #include <roughnessmap_fragment>
        // Dirt a bit shinier when damp in valleys; fairway softer
        roughnessFactor = mix(roughnessFactor, 0.78, clamp(vColor.r, 0.0, 1.0) * 0.25);
        roughnessFactor = mix(roughnessFactor, 0.96, vColor.b * 0.35);
        `,
      );
  };

  mat.customProgramCacheKey = () => "meadow-ground-v2";
  return mat;
}

function slopeAt(sampleHeight: HeightFn, x: number, z: number) {
  const y = sampleHeight(x, z);
  return (
    Math.hypot(sampleHeight(x + 0.4, z) - y, sampleHeight(x, z + 0.4) - y) /
    0.4
  );
}

function gatherSpots(
  size: number,
  sampleHeight: HeightFn,
  islandMask: MaskFn,
  spacing: number,
  opts: {
    density: number;
    minTee: number;
    maxSlope: number;
    offFairway?: boolean;
    seed: number;
  },
): Spot[] {
  const half = size / 2;
  const cells = Math.floor(size / spacing);
  const spots: Spot[] = [];
  const s = opts.seed;

  for (let iz = 0; iz < cells; iz++) {
    for (let ix = 0; ix < cells; ix++) {
      const n = hash2(ix * 2.7 + s, iz * 5.3 + s * 0.4);
      if (n > opts.density) continue;

      const jx = (hash2(ix + s, iz + 11) - 0.5) * spacing * 0.85;
      const jz = (hash2(ix + 4, iz + s) - 0.5) * spacing * 0.85;
      const x = -half + (ix + 0.5) * spacing + jx;
      const z = -half + (iz + 0.5) * spacing + jz;

      if (islandMask(x, z) < 0.35) continue;
      if (Math.hypot(x, z - 4) < opts.minTee) continue;
      if (opts.offFairway && Math.abs(x) < 5 && z < 12 && z > -25) {
        if (n < opts.density * 0.85) continue;
      }
      if (slopeAt(sampleHeight, x, z) > opts.maxSlope) continue;

      const y = sampleHeight(x, z);
      const rot = hash2(ix + 8 + s, iz + 2) * Math.PI * 2;
      const sc = 0.7 + hash2(ix + s * 2, iz + 9) * 0.8;
      spots.push({ x, z, y, rot, sx: sc, sy: sc, sz: sc });
    }
  }
  return spots;
}

function plantInstances(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  spots: Spot[],
  settle = 0,
  colorFn?: (i: number, spot: Spot) => THREE.Color,
): THREE.InstancedMesh {
  const inst = new THREE.InstancedMesh(geo, mat, Math.max(1, spots.length));
  const dummy = new THREE.Object3D();
  inst.count = spots.length;
  inst.castShadow = false;
  inst.receiveShadow = true;
  inst.frustumCulled = true;

  for (let i = 0; i < spots.length; i++) {
    const s = spots[i];
    dummy.position.set(s.x, s.y - settle * s.sy, s.z);
    dummy.rotation.set(0, s.rot, 0);
    dummy.scale.set(s.sx, s.sy, s.sz);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
    if (colorFn) inst.setColorAt(i, colorFn(i, s));
  }
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  return inst;
}

function createRockGeometry() {
  const geo = new THREE.IcosahedronGeometry(0.22, 1);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n = 0.85 + hash2(x * 40, z * 40) * 0.35;
    pos.setXYZ(i, x * n * 1.15, y * n * 0.55, z * n * 1.05);
  }
  geo.computeVertexNormals();
  return geo;
}

function createShrubGeometry() {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  let base = 0;
  const offsets: [number, number, number, number][] = [
    [0, 0.12, 0, 1],
    [0.14, 0.1, 0.06, 0.72],
    [-0.12, 0.09, -0.08, 0.65],
    [0.02, 0.14, -0.12, 0.55],
  ];
  for (const [ox, oy, oz, sc] of offsets) {
    const g = new THREE.SphereGeometry(0.28 * sc, 7, 5);
    g.scale(1.15, 0.7, 1.1);
    g.translate(ox, oy, oz);
    const p = g.attributes.position;
    const n = g.attributes.normal;
    for (let i = 0; i < p.count; i++) {
      positions.push(p.getX(i), p.getY(i), p.getZ(i));
      normals.push(n.getX(i), n.getY(i), n.getZ(i));
    }
    const idx = g.index!;
    for (let i = 0; i < idx.count; i++) indices.push(idx.getX(i) + base);
    base += p.count;
    g.dispose();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geo.setIndex(indices);
  return geo;
}

function createFlowerGeometry() {
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const stemH = 0.09;
  const sw = 0.008;
  positions.push(-sw, 0, 0, sw, 0, 0, sw, stemH, 0, -sw, stemH, 0);
  const stem = [0.2, 0.45, 0.15];
  for (let i = 0; i < 4; i++) colors.push(...stem);
  indices.push(0, 1, 2, 0, 2, 3);

  const pr = 0.045;
  const center = positions.length / 3;
  positions.push(0, stemH, 0);
  colors.push(1, 1, 1);
  const ringStart = positions.length / 3;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    positions.push(Math.cos(a) * pr, stemH + 0.004, Math.sin(a) * pr);
    colors.push(1, 1, 1);
  }
  for (let i = 0; i < 8; i++) {
    indices.push(center, ringStart + i, ringStart + ((i + 1) % 8));
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Classic toadstool: tan stem + white cap (instance color tints the cap strongly). */
function createMushroomGeometry() {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  let base = 0;

  const append = (
    g: THREE.BufferGeometry,
    color: [number, number, number],
  ) => {
    const p = g.attributes.position;
    const n = g.attributes.normal;
    for (let i = 0; i < p.count; i++) {
      positions.push(p.getX(i), p.getY(i), p.getZ(i));
      normals.push(n.getX(i), n.getY(i), n.getZ(i));
      colors.push(color[0], color[1], color[2]);
    }
    const idx = g.index;
    if (idx) {
      for (let i = 0; i < idx.count; i++) indices.push(idx.getX(i) + base);
    } else {
      for (let i = 0; i < p.count; i++) indices.push(base + i);
    }
    base += p.count;
    g.dispose();
  };

  const stem = new THREE.CylinderGeometry(0.028, 0.036, 0.11, 7, 1);
  stem.translate(0, 0.055, 0);
  append(stem, [0.55, 0.42, 0.32]);

  const cap = new THREE.SphereGeometry(0.095, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.55);
  cap.scale(1.15, 0.72, 1.15);
  cap.translate(0, 0.12, 0);
  append(cap, [1, 1, 1]);

  // Soft underside lip (DoubleSide so it never reads as a one-faced black disc)
  const gills = new THREE.CircleGeometry(0.08, 10);
  gills.rotateX(-Math.PI / 2);
  gills.translate(0, 0.105, 0);
  append(gills, [0.92, 0.82, 0.95]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  return geo;
}

function createMoteTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 30);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.35, "rgba(255,220,255,0.7)");
  g.addColorStop(1, "rgba(255,180,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Crossed alpha-cutout cards — the classic dense-grass illusion. */
function createGrassCardCluster(): THREE.BufferGeometry {
  const plane = new THREE.PlaneGeometry(0.35, 0.45);
  plane.translate(0, 0.225, 0);
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let base = 0;

  for (let i = 0; i < 2; i++) {
    const g = plane.clone();
    g.rotateY((i * Math.PI) / 2);
    const p = g.attributes.position;
    const uv = g.attributes.uv;
    for (let v = 0; v < p.count; v++) {
      positions.push(p.getX(v), p.getY(v), p.getZ(v));
      uvs.push(uv.getX(v), uv.getY(v));
    }
    const idx = g.index!;
    for (let j = 0; j < idx.count; j++) indices.push(idx.getX(j) + base);
    base += p.count;
    g.dispose();
  }
  plane.dispose();

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createDecor(
  size: number,
  sampleHeight: HeightFn,
  islandMask: MaskFn,
  textures: TerrainTextures,
): { group: THREE.Group; tick: (t: number) => void } {
  const group = new THREE.Group();
  group.name = "terrain-decor";

  // --- Alpha grass cards (near-field density, skips steep + tee) ---
  const cardTex = createGrassCardTexture();
  const cardMat = new THREE.MeshStandardMaterial({
    map: cardTex,
    transparent: true,
    alphaTest: 0.35,
    depthWrite: true,
    side: THREE.DoubleSide,
    roughness: 0.95,
    metalness: 0,
  });
  // Cheap wind: bend tips in the vertex shader
  const windUniform = { value: 0 };
  cardMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWind = windUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        /* glsl */ `
        #include <common>
        uniform float uWind;
        `,
      )
      .replace(
        "#include <begin_vertex>",
        /* glsl */ `
        #include <begin_vertex>
        float tip = max(position.y, 0.0);
        float sway = sin(uWind * 1.6 + instanceMatrix[3].x * 0.35 + instanceMatrix[3].z * 0.28) * tip * tip * 0.55;
        transformed.x += sway;
        transformed.z += sway * 0.35;
        `,
      );
  };
  cardMat.customProgramCacheKey = () => "grass-card-wind-v1";

  const grassSpots = gatherSpots(size, sampleHeight, islandMask, 0.85, {
    density: 0.55,
    minTee: 2.8,
    maxSlope: 0.75,
    seed: 0.3,
  }).map((s) => ({
    ...s,
    sx: 0.7 + hash2(s.x, s.z) * 0.9,
    sy: 0.65 + hash2(s.z, s.x) * 0.85,
    sz: 0.7 + hash2(s.x + 1, s.z) * 0.9,
  }));
  const grassCards = plantInstances(
    createGrassCardCluster(),
    cardMat,
    grassSpots,
    0.01,
  );
  group.add(grassCards);

  // --- Light gray textured pebbles (visual only; big rocks are course props) ---
  const rockSpots = gatherSpots(size, sampleHeight, islandMask, 4.2, {
    density: 0.18,
    minTee: 5,
    maxSlope: 1.15,
    seed: 1.7,
  }).map((s) => {
    const squash = 0.55 + hash2(s.x, s.z) * 0.5;
    return {
      ...s,
      sx: s.sx * (0.45 + hash2(s.x + 1, s.z) * 1.1),
      sy: s.sy * squash * 0.55,
      sz: s.sz * (0.45 + hash2(s.x, s.z + 2) * 1.0),
    };
  });
  const rockColors = [
    new THREE.Color("#d2cec6"),
    new THREE.Color("#c6c2ba"),
    new THREE.Color("#bdb9b0"),
  ];
  group.add(
    plantInstances(
      createRockGeometry(),
      new THREE.MeshStandardMaterial({
        color: "#cbc7bf",
        map: textures.rockDiff,
        normalMap: textures.rockNor,
        normalScale: new THREE.Vector2(0.7, 0.7),
        roughness: 0.94,
        metalness: 0.02,
        envMapIntensity: 0.35,
      }),
      rockSpots,
      0.04,
      (i) => rockColors[i % rockColors.length],
    ),
  );

  // --- Soft shrubs off-fairway ---
  const shrubSpots = gatherSpots(size, sampleHeight, islandMask, 5.2, {
    density: 0.2,
    minTee: 11,
    maxSlope: 0.95,
    offFairway: true,
    seed: 4.2,
  }).map((s) => ({
    ...s,
    sx: s.sx * (0.95 + hash2(s.z, s.x) * 0.7),
    sy: s.sy * (0.7 + hash2(s.x * 0.3, s.z) * 0.45),
    sz: s.sz * (0.95 + hash2(s.x, s.z * 0.3) * 0.7),
  }));
  const shrubColors = [
    new THREE.Color("#2f5c2c"),
    new THREE.Color("#3a6b32"),
    new THREE.Color("#254820"),
  ];
  group.add(
    plantInstances(
      createShrubGeometry(),
      new THREE.MeshStandardMaterial({
        color: "#2f5c2c",
        roughness: 0.9,
        metalness: 0,
      }),
      shrubSpots,
      0.02,
      (i) => shrubColors[i % shrubColors.length],
    ),
  );

  // --- Wildflowers (lean mystical pinks / violets) ---
  const flowerSpots = gatherSpots(size, sampleHeight, islandMask, 2.2, {
    density: 0.18,
    minTee: 4,
    maxSlope: 0.65,
    seed: 9.1,
  });
  const petals = [
    new THREE.Color("#e8a0d8"),
    new THREE.Color("#c070e8"),
    new THREE.Color("#f0b0e0"),
    new THREE.Color("#a888f0"),
    new THREE.Color("#e8d45a"),
    new THREE.Color("#f0f0e8"),
  ];
  group.add(
    plantInstances(
      createFlowerGeometry(),
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.7,
        metalness: 0,
        side: THREE.DoubleSide,
        emissive: new THREE.Color("#401060"),
        emissiveIntensity: 0.15,
      }),
      flowerSpots,
      0,
      (i) => petals[i % petals.length],
    ),
  );

  // --- Mushrooms (clusters off the fairway) ---
  const mushSpots = gatherSpots(size, sampleHeight, islandMask, 3.4, {
    density: 0.22,
    minTee: 6,
    maxSlope: 0.85,
    offFairway: true,
    seed: 12.4,
  }).map((s) => {
    const sc = 0.7 + hash2(s.x, s.z) * 1.4;
    return {
      ...s,
      sx: sc * (0.85 + hash2(s.z, s.x) * 0.35),
      sy: sc * (0.75 + hash2(s.x * 0.2, s.z) * 0.55),
      sz: sc * (0.85 + hash2(s.x, s.z * 0.2) * 0.35),
    };
  });
  const mushColors = [
    new THREE.Color("#d060c8"),
    new THREE.Color("#a050e8"),
    new THREE.Color("#f080c0"),
    new THREE.Color("#8860f0"),
    new THREE.Color("#e898d8"),
    new THREE.Color("#c04090"),
  ];
  const mushMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.72,
    metalness: 0.05,
    emissive: new THREE.Color("#6020a0"),
    emissiveIntensity: 0.35,
    envMapIntensity: 0.4,
    side: THREE.DoubleSide,
  });
  const glowUniform = { value: 0 };
  mushMat.onBeforeCompile = (shader) => {
    shader.uniforms.uGlow = glowUniform;
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        /* glsl */ `
        #include <common>
        uniform float uGlow;
        `,
      )
      .replace(
        "#include <emissivemap_fragment>",
        /* glsl */ `
        #include <emissivemap_fragment>
        totalEmissiveRadiance *= 0.65 + 0.55 * (0.5 + 0.5 * sin(uGlow * 1.8));
        `,
      );
  };
  mushMat.customProgramCacheKey = () => "mystic-mushroom-glow-v1";
  group.add(
    plantInstances(
      createMushroomGeometry(),
      mushMat,
      mushSpots,
      0.01,
      (i) => mushColors[i % mushColors.length],
    ),
  );

  // --- Floating mystical motes ---
  const moteTex = createMoteTexture();
  const moteColors = [0xf0a0ff, 0xffb0e0, 0xc090ff, 0xffd0f0];
  const motes: THREE.Sprite[] = [];
  const moteSpots = gatherSpots(size, sampleHeight, islandMask, 5.5, {
    density: 0.28,
    minTee: 5,
    maxSlope: 1.2,
    seed: 15.2,
  });
  for (let i = 0; i < moteSpots.length; i++) {
    const s = moteSpots[i];
    const mat = new THREE.SpriteMaterial({
      map: moteTex,
      color: moteColors[i % moteColors.length],
      transparent: true,
      opacity: 0.45 + hash2(s.x, s.z) * 0.35,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: true,
    });
    const sprite = new THREE.Sprite(mat);
    const sc = 0.25 + hash2(s.z, s.x) * 0.55;
    sprite.scale.set(sc, sc, 1);
    const lift = 0.4 + hash2(i, 3) * 1.8;
    sprite.position.set(s.x, s.y + lift, s.z);
    sprite.userData = {
      baseY: s.y + lift,
      phase: hash2(i, 8) * Math.PI * 2,
      amp: 0.15 + hash2(i, 9) * 0.35,
      speed: 0.6 + hash2(i, 10) * 1.1,
    };
    group.add(sprite);
    motes.push(sprite);
  }

  return {
    group,
    tick: (time: number) => {
      windUniform.value = time;
      glowUniform.value = time;
      for (const m of motes) {
        const d = m.userData;
        m.position.y = d.baseY + Math.sin(time * d.speed + d.phase) * d.amp;
        m.material.opacity =
          0.3 + 0.35 * (0.5 + 0.5 * Math.sin(time * 1.4 + d.phase));
      }
    },
  };
}
