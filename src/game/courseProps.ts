import * as THREE from "three";
import * as CANNON from "cannon-es";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { TerrainTextures } from "./environment";
import { createBasket, type Basket } from "./basket";

/** Flip to `true` to visualize oak canopy hitboxes. */
export const DEBUG_OAK_HITBOXES = false;

/** Sphere canopy trigger — roughly matches the demo foliage volume (r≈1.7 at y≈3.4). */
export const OAK_CANOPY_RADIUS = 1.57; // ~15% smaller than 1.85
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

export type CourseProps = {
  group: THREE.Group;
  oakCanopies: OakCanopy[];
  baskets: Basket[];
  /** Debug mesh group (empty if debug is off) */
  debugGroup: THREE.Group;
};

type XZ = readonly [number, number];

/**
 * Demo layout (Luftare/frisbee-golf-demo), filtered to our ~80 m terrain.
 * Y is snapped to the heightfield at runtime.
 */
const OAK_XZ: XZ[] = [
  [2.616, -11.534],
  [11.959, -18.569],
  [7.63, -23.811],
  [16.817, -29.548],
  [8.637, 2.945],
];

const PINE_XZ: XZ[] = [
  [-9.534, -14.688],
  [-13.428, -13.595],
  [-11.191, -8.542],
  [17.426, -34.179],
  [31.48, -11.003],
  [-0.662, -34.066],
  [4.724, -28.745],
  [2.041, 22.665],
  [10.973, 29.354],
  [-30.904, 6.098],
  [-26.136, -20.765],
  [9.816, -1.068],
  [24.697, -0.254],
  [33.868, 7.42],
  [28.777, 10.679],
  [9.912, 6.48],
  [13.15, 19.477],
  [27.312, 15.75],
];

const ROCK_XZ: XZ[] = [
  [14.361, -30.674],
  [36.65, -17.912],
  [35.111, -14.53],
  [33.065, -15.439],
  [32.306, -13.203],
  [-5.043, 23.11],
  [-6.024, 29.384],
  [-12.713, 21.041],
];

/** Temporary: on the landmark hill so it's easy to spot. */
const BASKET_SPOTS: XZ[] = [[-14, 6]];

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
) {
  const body = new CANNON.Body({ type: CANNON.Body.STATIC });
  for (const { shape, offset } of shapes) {
    body.addShape(shape, offset ?? new CANNON.Vec3());
  }
  body.position.set(x, y, z);
  world.addBody(body);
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
 * Place colliding pines, oaks, and rocks from the original A-Frame demo
 * (same scales, offsets, and collider sizes).
 */
export async function placeCourseProps(
  scene: THREE.Scene,
  world: CANNON.World,
  sampleHeight: (x: number, z: number) => number,
  textures: TerrainTextures,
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

  const onIsland = (x: number, z: number) =>
    !islandMask || islandMask(x, z) > 0.28;

  for (const [x, z] of PINE_XZ) {
    if (!onIsland(x, z)) continue;
    const y = sampleHeight(x, z);
    const root = new THREE.Group();
    root.position.set(x, y, z);
    const model = cloneTemplate(pineTpl);
    model.scale.setScalar(0.03);
    model.position.set(0, -1, 0);
    root.add(model);
    group.add(root);

    // Demo: static trunk cylinder r=0.3 h=10.5 at entity origin
    addStaticBody(
      world,
      [{ shape: new CANNON.Cylinder(0.3, 0.3, 10.5, 8) }],
      x,
      y,
      z,
    );
  }

  for (const [x, z] of OAK_XZ) {
    if (!onIsland(x, z)) continue;
    const y = sampleHeight(x, z);
    const root = new THREE.Group();
    root.position.set(x, y, z);
    const model = cloneTemplate(oakTpl);
    model.scale.setScalar(0.005);
    model.position.set(0, -0.3, 0);
    root.add(model);
    group.add(root);

    // Demo: static trunk cylinder r=0.3 h=7
    addStaticBody(
      world,
      [{ shape: new CANNON.Cylinder(0.3, 0.3, 7, 8) }],
      x,
      y,
      z,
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

  for (const [x, z] of ROCK_XZ) {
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

    // Demo: two static spheres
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
    );
  }

  for (const [x, z] of BASKET_SPOTS) {
    if (!onIsland(x, z)) continue;
    const y = sampleHeight(x, z);
    baskets.push(createBasket(scene, world, x, y, z));
  }

  group.add(debugGroup);
  scene.add(group);
  return { group, oakCanopies, baskets, debugGroup };
}
