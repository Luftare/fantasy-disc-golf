import * as THREE from "three";
import * as CANNON from "cannon-es";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { TerrainTextures } from "./environment";
import { createBasket, type Basket } from "./basket";
import type { XZ } from "./levels";

/** Flip to `true` to visualize oak canopy hitboxes. */
export const DEBUG_OAK_HITBOXES = false;

/** Sphere canopy trigger — roughly matches the demo foliage volume (r≈1.7 at y≈3.4). */
export const OAK_CANOPY_RADIUS = 1.57;
export const OAK_CANOPY_OFFSET_Y = 3.4;

/**
 * Per-frame horizontal damp while inside foliage (demo used 0.8 @ ~60fps).
 * Applied as Math.pow(factor, dt*60) so it stays frame-rate independent.
 */
export const OAK_CANOPY_DAMP = 0.8;

export type OakCanopy = {
  x: number;
  y: number;
  z: number;
  radius: number;
};

export type CourseLayout = {
  pines: XZ[];
  oaks: XZ[];
  rocks: XZ[];
  /** All baskets to place (range may have several) */
  baskets: { x: number; z: number }[];
  tee: { x: number; z: number };
};

export type CourseProps = {
  group: THREE.Group;
  oakCanopies: OakCanopy[];
  baskets: Basket[];
  /** Debug mesh group (empty if debug is off) */
  debugGroup: THREE.Group;
  bodies: CANNON.Body[];
};

function cloneTemplate(src: THREE.Object3D): THREE.Object3D {
  const root = src.clone(true);
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
      if (Array.isArray(obj.material)) {
        obj.material = obj.material.map((m) => m.clone());
      } else if (obj.material) {
        obj.material = obj.material.clone();
      }
    }
  });
  return root;
}

/** Darken foliage/bark so bright sky IBL doesn’t wash the demo trees out. */
function applyTreeLook(root: THREE.Object3D, shade = 0.42) {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!(mat instanceof THREE.MeshStandardMaterial)) continue;
      mat.color.multiplyScalar(shade);
      mat.roughness = Math.min(1, mat.roughness * 1.15 + 0.08);
      mat.metalness = 0;
      mat.envMapIntensity = 0.18;
      mat.needsUpdate = true;
    }
  });
}

/** Light granite look so demo rocks match the meadow ground. */
function applyRockLook(
  root: THREE.Object3D,
  diff: THREE.Texture,
  nor: THREE.Texture,
) {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!(mat instanceof THREE.MeshStandardMaterial)) continue;
      mat.color.set("#c9c5bc");
      mat.map = diff;
      mat.normalMap = nor;
      mat.normalScale.set(0.85, 0.85);
      mat.roughness = 0.92;
      mat.metalness = 0.02;
      mat.envMapIntensity = 0.4;
      mat.needsUpdate = true;
    }
  });
}

function addStaticBody(
  world: CANNON.World,
  shapes: { shape: CANNON.Shape; offset?: CANNON.Vec3 }[],
  x: number,
  y: number,
  z: number,
  bodies: CANNON.Body[],
) {
  const body = new CANNON.Body({ type: CANNON.Body.STATIC });
  for (const { shape, offset } of shapes) {
    body.addShape(shape, offset ?? new CANNON.Vec3());
  }
  body.position.set(x, y, z);
  world.addBody(body);
  bodies.push(body);
  return body;
}

function createOakHitboxDebugMesh(radius: number): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(radius, 20, 14),
    new THREE.MeshBasicMaterial({
      color: "#ff44cc",
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
      fog: false,
    }),
  );
  const wire = new THREE.LineSegments(
    new THREE.WireframeGeometry(new THREE.SphereGeometry(radius, 16, 12)),
    new THREE.LineBasicMaterial({
      color: "#ff88ee",
      transparent: true,
      opacity: 0.9,
      fog: false,
      depthWrite: false,
    }),
  );
  mesh.add(wire);
  mesh.renderOrder = 10;
  return mesh;
}

/** Slightly elevated square tee platform. */
function createTeePad(
  group: THREE.Group,
  world: CANNON.World,
  bodies: CANNON.Body[],
  x: number,
  z: number,
  groundY: number,
) {
  const padH = 0.16;
  const padSize = 2.2;
  const y = groundY + padH * 0.5 + 0.02;
  const mat = new THREE.MeshStandardMaterial({
    color: "#6b5a42",
    roughness: 0.88,
    metalness: 0.04,
    envMapIntensity: 0.25,
  });
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(padSize, padH, padSize),
    mat,
  );
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = "tee-pad";
  group.add(mesh);

  addStaticBody(
    world,
    [{ shape: new CANNON.Box(new CANNON.Vec3(padSize / 2, padH / 2, padSize / 2)) }],
    x,
    y,
    z,
    bodies,
  );
}

/** True if point is inside any oak canopy sphere. */
export function isInsideOakCanopy(
  canopies: OakCanopy[],
  x: number,
  y: number,
  z: number,
): boolean {
  for (const c of canopies) {
    const dx = x - c.x;
    const dy = y - c.y;
    const dz = z - c.z;
    if (dx * dx + dy * dy + dz * dz <= c.radius * c.radius) return true;
  }
  return false;
}

/**
 * Place colliding pines, oaks, rocks, tee pad, and basket for a level layout.
 */
export async function placeCourseProps(
  scene: THREE.Scene,
  world: CANNON.World,
  sampleHeight: (x: number, z: number) => number,
  textures: TerrainTextures,
  layout: CourseLayout,
  islandMask?: (x: number, z: number) => number,
): Promise<CourseProps> {
  const loader = new GLTFLoader();
  const [pineGltf, oakGltf, rockGltf] = await Promise.all([
    loader.loadAsync("/models/pine/scene.gltf"),
    loader.loadAsync("/models/oak/scene.gltf"),
    loader.loadAsync("/models/rock/scene.gltf"),
  ]);

  const pineTpl = pineGltf.scene;
  const oakTpl = oakGltf.scene;
  const rockTpl = rockGltf.scene;
  applyTreeLook(pineTpl, 0.22);
  applyTreeLook(oakTpl, 0.45);
  applyRockLook(rockTpl, textures.rockDiff, textures.rockNor);

  const group = new THREE.Group();
  group.name = "course-props";
  const debugGroup = new THREE.Group();
  debugGroup.name = "oak-hitbox-debug";
  debugGroup.visible = DEBUG_OAK_HITBOXES;

  const oakCanopies: OakCanopy[] = [];
  const baskets: Basket[] = [];
  const bodies: CANNON.Body[] = [];

  const onIsland = (x: number, z: number) =>
    !islandMask || islandMask(x, z) > 0.28;

  createTeePad(
    group,
    world,
    bodies,
    layout.tee.x,
    layout.tee.z,
    sampleHeight(layout.tee.x, layout.tee.z),
  );

  for (const [x, z] of layout.pines) {
    if (!onIsland(x, z)) continue;
    const y = sampleHeight(x, z);
    const root = new THREE.Group();
    root.position.set(x, y, z);
    const model = cloneTemplate(pineTpl);
    model.scale.setScalar(0.03);
    model.position.set(0, -1, 0);
    root.add(model);
    group.add(root);

    addStaticBody(
      world,
      [{ shape: new CANNON.Cylinder(0.3, 0.3, 10.5, 8) }],
      x,
      y,
      z,
      bodies,
    );
  }

  for (const [x, z] of layout.oaks) {
    if (!onIsland(x, z)) continue;
    const y = sampleHeight(x, z);
    const root = new THREE.Group();
    root.position.set(x, y, z);
    const model = cloneTemplate(oakTpl);
    model.scale.setScalar(0.005);
    model.position.set(0, -0.3, 0);
    root.add(model);
    group.add(root);

    addStaticBody(
      world,
      [{ shape: new CANNON.Cylinder(0.3, 0.3, 7, 8) }],
      x,
      y,
      z,
      bodies,
    );

    const canopy: OakCanopy = {
      x,
      y: y + OAK_CANOPY_OFFSET_Y,
      z,
      radius: OAK_CANOPY_RADIUS,
    };
    oakCanopies.push(canopy);

    if (DEBUG_OAK_HITBOXES) {
      const dbg = createOakHitboxDebugMesh(canopy.radius);
      dbg.position.set(canopy.x, canopy.y, canopy.z);
      debugGroup.add(dbg);
    }
  }

  for (const [x, z] of layout.rocks) {
    if (!onIsland(x, z)) continue;
    const y = sampleHeight(x, z);
    const root = new THREE.Group();
    root.position.set(x, y, z);
    const model = cloneTemplate(rockTpl);
    model.scale.setScalar(1.1);
    model.position.set(0, 0, -0.5);
    model.rotation.set(THREE.MathUtils.degToRad(100), 0, 0);
    root.add(model);
    group.add(root);

    addStaticBody(
      world,
      [
        {
          shape: new CANNON.Sphere(0.75),
          offset: new CANNON.Vec3(0.2, 0.8, -0.25),
        },
        {
          shape: new CANNON.Sphere(1.05),
          offset: new CANNON.Vec3(0, -0.2, -0.15),
        },
      ],
      x,
      y,
      z,
      bodies,
    );
  }

  for (const spot of layout.baskets) {
    if (!onIsland(spot.x, spot.z)) continue;
    const y = sampleHeight(spot.x, spot.z);
    baskets.push(createBasket(scene, world, spot.x, y, spot.z));
  }

  group.add(debugGroup);
  scene.add(group);
  return { group, oakCanopies, baskets, debugGroup, bodies };
}
