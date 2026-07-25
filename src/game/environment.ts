import * as THREE from "three";
import { RGBELoader } from "three/examples/jsm/loaders/RGBELoader.js";

export type TerrainTextures = {
  grassDiff: THREE.Texture;
  grassNor: THREE.Texture;
  dirtDiff: THREE.Texture;
  dirtNor: THREE.Texture;
  rockDiff: THREE.Texture;
  rockNor: THREE.Texture;
};

export type MeadowAtmosphere = {
  group: THREE.Group;
  /** Drift clouds + keep them around the camera */
  tick: (time: number, camera: THREE.Camera) => void;
};

function prepMap(tex: THREE.Texture, repeat: number) {
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.anisotropy = 12;
  tex.needsUpdate = true;
  return tex;
}

function prepNor(tex: THREE.Texture, repeat: number) {
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/** Load Poly Haven CC0 ground + rock textures. */
export async function loadTerrainTextures(): Promise<TerrainTextures> {
  const loader = new THREE.TextureLoader();
  const [grassDiff, grassNor, dirtDiff, dirtNor, rockDiff, rockNor] =
    await Promise.all([
      loader.loadAsync("/textures/grass_diff_2k.jpg"),
      loader.loadAsync("/textures/grass_nor_2k.jpg"),
      loader.loadAsync("/textures/dirt_diff_2k.jpg"),
      loader.loadAsync("/textures/dirt_nor_2k.jpg"),
      loader.loadAsync("/textures/rock_diff.jpg"),
      loader.loadAsync("/textures/rock_nor.jpg"),
    ]);
  const tile = 36;
  prepMap(grassDiff, tile);
  prepNor(grassNor, tile);
  prepMap(dirtDiff, tile * 0.72);
  prepNor(dirtNor, tile * 0.72);
  prepMap(rockDiff, 2.4);
  prepNor(rockNor, 2.4);
  return { grassDiff, grassNor, dirtDiff, dirtNor, rockDiff, rockNor };
}

/**
 * Soft cumulus puff — stacked radial blobs, used as billboard/sprite alpha.
 * Cheap stand-in for volumetric clouds when viewed from the ground.
 */
function createCloudPuffTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, size, size);

  const blobs = [
    [0.5, 0.55, 0.42],
    [0.32, 0.5, 0.3],
    [0.68, 0.5, 0.3],
    [0.42, 0.38, 0.26],
    [0.6, 0.4, 0.24],
    [0.5, 0.68, 0.28],
  ] as const;

  for (const [ux, uy, ur] of blobs) {
    const x = ux * size;
    const y = uy * size;
    const r = ur * size;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, "rgba(255,255,255,0.85)");
    g.addColorStop(0.45, "rgba(255,255,255,0.45)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

type CloudSprite = THREE.Sprite & {
  userData: {
    baseY: number;
    drift: THREE.Vector2;
    phase: number;
    radius: number;
  };
};

function createCloudLayer(puff: THREE.Texture, count: number, yMin: number, yMax: number) {
  const sprites: CloudSprite[] = [];
  const mat = new THREE.SpriteMaterial({
    map: puff,
    color: 0xffffff,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    fog: true,
  });

  for (let i = 0; i < count; i++) {
    const sprite = new THREE.Sprite(mat.clone()) as CloudSprite;
    const scale = 28 + Math.random() * 55;
    sprite.scale.set(scale * (1.2 + Math.random() * 0.6), scale * 0.55, 1);
    sprite.position.set(
      (Math.random() - 0.5) * 220,
      yMin + Math.random() * (yMax - yMin),
      (Math.random() - 0.5) * 220,
    );
    sprite.material.opacity = 0.35 + Math.random() * 0.4;
    sprite.userData = {
      baseY: sprite.position.y,
      drift: new THREE.Vector2(
        1.2 + Math.random() * 2.2,
        (Math.random() - 0.5) * 0.6,
      ),
      phase: Math.random() * Math.PI * 2,
      radius: 110 + Math.random() * 40,
    };
    sprites.push(sprite);
  }
  return sprites;
}

/**
 * Clear sky (HDRI + PMREM IBL), drifting cloud billboards, soft sun, haze.
 * HDRI: Poly Haven “kloofendal puresky” CC0 — sky only, no buildings/trees.
 */
export async function setupMeadowEnvironment(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
): Promise<MeadowAtmosphere> {
  const hdr = (await new RGBELoader().loadAsync(
    "/env/puresky_2k.hdr",
  )) as THREE.DataTexture;
  hdr.mapping = THREE.EquirectangularReflectionMapping;

  // PMREM = proper filtered env map (sharper reflections, better diffuse IBL)
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envMap = pmrem.fromEquirectangular(hdr).texture;
  hdr.dispose();
  pmrem.dispose();

  scene.background = envMap;
  scene.environment = envMap;

  // Soft distance fog — lavender haze for a mystical cast
  scene.fog = new THREE.FogExp2("#d4c8e4", 0.03);

  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;

  const group = new THREE.Group();
  group.name = "atmosphere";

  // --- Soft sun disc (matches directional light direction) ---
  const sunCanvas = document.createElement("canvas");
  sunCanvas.width = 128;
  sunCanvas.height = 128;
  {
    const ctx = sunCanvas.getContext("2d")!;
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, "rgba(255,250,230,1)");
    g.addColorStop(0.2, "rgba(255,230,160,0.7)");
    g.addColorStop(0.55, "rgba(255,200,100,0.15)");
    g.addColorStop(1, "rgba(255,180,80,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
  }
  const sunTex = new THREE.CanvasTexture(sunCanvas);
  sunTex.colorSpace = THREE.SRGBColorSpace;
  const sun = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: sunTex,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      fog: false,
    }),
  );
  sun.scale.set(40, 40, 1);
  sun.position.set(-80, 90, 50);
  group.add(sun);

  // --- Two cloud decks (near / far) ---
  const puff = createCloudPuffTexture();
  const nearClouds = createCloudLayer(puff, 18, 42, 62);
  const farClouds = createCloudLayer(puff, 14, 70, 95);
  for (const s of farClouds) {
    s.material.opacity *= 0.75;
    s.scale.multiplyScalar(1.35);
  }
  const clouds = [...nearClouds, ...farClouds];
  for (const c of clouds) group.add(c);

  scene.add(group);

  const wrap = 160;
  return {
    group,
    tick: (time, camera) => {
      const cx = camera.position.x;
      const cz = camera.position.z;

      // Keep sun fixed in world direction relative to camera (sky-locked feel)
      const sunDir = new THREE.Vector3(-0.55, 0.72, 0.35).normalize();
      sun.position.copy(camera.position).addScaledVector(sunDir, 140);

      for (const cloud of clouds) {
        const d = cloud.userData;
        cloud.position.x += d.drift.x * 0.016;
        cloud.position.z += d.drift.y * 0.016;
        cloud.position.y =
          d.baseY + Math.sin(time * 0.15 + d.phase) * 1.5;

        // Wrap around camera so the sky stays populated
        let dx = cloud.position.x - cx;
        let dz = cloud.position.z - cz;
        if (dx > wrap) cloud.position.x -= wrap * 2;
        if (dx < -wrap) cloud.position.x += wrap * 2;
        if (dz > wrap) cloud.position.z -= wrap * 2;
        if (dz < -wrap) cloud.position.z += wrap * 2;

        // Soft fade by distance
        const dist = Math.hypot(cloud.position.x - cx, cloud.position.z - cz);
        const baseOp = cloud.material.userData.baseOpacity as number | undefined;
        if (baseOp === undefined) {
          cloud.material.userData.baseOpacity = cloud.material.opacity;
        }
        const b = (cloud.material.userData.baseOpacity as number) ?? 0.5;
        cloud.material.opacity = b * (1 - smoothstep(90, 150, dist));
      }
    },
  };
}

function smoothstep(edge0: number, edge1: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Procedural alpha grass card — dense blade silhouettes without a big texture.
 * Classic “alpha-cutout planes” trick from Codrops / mobile games.
 */
export function createGrassCardTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, size, size);

  const blades = 9;
  for (let i = 0; i < blades; i++) {
    const x = 12 + (i / (blades - 1)) * (size - 24) + (Math.random() - 0.5) * 6;
    const w = 2.5 + Math.random() * 3.5;
    const h = 55 + Math.random() * 60;
    const lean = (Math.random() - 0.5) * 18;
    const g = ctx.createLinearGradient(0, size, 0, size - h);
    g.addColorStop(0, "rgba(28, 72, 30, 1)");
    g.addColorStop(0.55, "rgba(70, 130, 50, 0.95)");
    g.addColorStop(1, "rgba(150, 190, 70, 0.15)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(x - w * 0.5, size);
    ctx.quadraticCurveTo(x + lean * 0.3, size - h * 0.45, x + lean, size - h);
    ctx.quadraticCurveTo(x + lean * 0.3, size - h * 0.45, x + w * 0.5, size);
    ctx.closePath();
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
