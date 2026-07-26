import * as THREE from "three";
import * as CANNON from "cannon-es";

/** Horizontal damp while inside the chains (demo used 0.7 @ ~60fps). */
export const BASKET_DAMP = 0.7;

/** Must stay in the chains this long to count as a make (demo: 1000ms). */
export const BASKET_SCORE_HOLD_MS = 1000;

export const BASKET_BAND_COLOR = "#e8c84a";
export const BASKET_SCORED_COLOR = "#ff7a28";

export type BasketTrigger = {
  x: number;
  y: number;
  z: number;
  radius: number;
  halfHeight: number;
};

export type Basket = {
  group: THREE.Group;
  trigger: BasketTrigger;
  bandMat: THREE.MeshStandardMaterial;
};

/**
 * Demo basket (Luftare/frisbee-golf-demo):
 * pole + lower/upper trays + soft chains cylinder (r=0.4, h=0.7 at y≈0.9).
 */
export function createBasket(
  scene: THREE.Scene,
  world: CANNON.World,
  x: number,
  groundY: number,
  z: number,
): Basket {
  const group = new THREE.Group();
  group.name = "basket";
  group.position.set(x, groundY, z);

  const metal = new THREE.MeshStandardMaterial({
    color: "#6a6e72",
    metalness: 0.55,
    roughness: 0.4,
    envMapIntensity: 0.5,
  });
  const bandMat = new THREE.MeshStandardMaterial({
    color: BASKET_BAND_COLOR,
    metalness: 0.35,
    roughness: 0.45,
    envMapIntensity: 0.45,
  });
  const chains = new THREE.MeshStandardMaterial({
    color: "#9aa0a6",
    metalness: 0.7,
    roughness: 0.35,
    transparent: true,
    opacity: 0.55,
    envMapIntensity: 0.4,
  });

  // Lower tray (static) — demo: r=0.5 h=0.2 at y=0.5
  const lower = new THREE.Mesh(
    new THREE.CylinderGeometry(0.5, 0.5, 0.2, 24),
    metal,
  );
  lower.position.y = 0.5;
  lower.castShadow = true;
  lower.receiveShadow = true;
  group.add(lower);

  // Pole — demo: r=0.05 h=5.5 at y=-1.5 (buried base, rises through trays)
  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.05, 0.05, 5.5, 12),
    metal,
  );
  pole.position.y = -1.5;
  pole.castShadow = true;
  group.add(pole);

  // Chains / catch zone visual — demo trigger: r=0.4 h=0.7 at y=0.9
  const chainCage = new THREE.Mesh(
    new THREE.CylinderGeometry(0.4, 0.42, 0.7, 16, 1, true),
    chains,
  );
  chainCage.position.y = 0.9;
  group.add(chainCage);

  // Simple hanging chain strands
  const strandMat = new THREE.MeshStandardMaterial({
    color: "#b0b6bc",
    metalness: 0.8,
    roughness: 0.3,
  });
  const strandGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.62, 5);
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    const strand = new THREE.Mesh(strandGeo, strandMat);
    strand.position.set(Math.cos(a) * 0.28, 0.9, Math.sin(a) * 0.28);
    group.add(strand);
  }

  // Upper band — demo: r=0.5 h=0.2 at y=1.25, yellow
  const upper = new THREE.Mesh(
    new THREE.CylinderGeometry(0.5, 0.5, 0.2, 24),
    bandMat,
  );
  upper.position.y = 1.25;
  upper.castShadow = true;
  upper.receiveShadow = true;
  group.add(upper);

  scene.add(group);

  // Physics: trays + pole (static)
  const body = new CANNON.Body({ type: CANNON.Body.STATIC });
  body.position.set(x, groundY, z);
  body.addShape(
    new CANNON.Cylinder(0.5, 0.5, 0.2, 12),
    new CANNON.Vec3(0, 0.5, 0),
  );
  body.addShape(
    new CANNON.Cylinder(0.05, 0.05, 5.5, 8),
    new CANNON.Vec3(0, -1.5, 0),
  );
  body.addShape(
    new CANNON.Cylinder(0.5, 0.5, 0.2, 12),
    new CANNON.Vec3(0, 1.25, 0),
  );
  world.addBody(body);

  const trigger: BasketTrigger = {
    x,
    // Cover chains + lower tray so a disc that settles in the cage still scores
    y: groundY + 0.7,
    z,
    radius: 0.52,
    halfHeight: 0.55,
  };

  return { group, trigger, bandMat };
}

export function setBasketScored(basket: Basket, scored: boolean) {
  basket.bandMat.color.set(scored ? BASKET_SCORED_COLOR : BASKET_BAND_COLOR);
}

export function isInsideBasketTrigger(
  trigger: BasketTrigger,
  x: number,
  y: number,
  z: number,
): boolean {
  if (Math.abs(y - trigger.y) > trigger.halfHeight) return false;
  const dx = x - trigger.x;
  const dz = z - trigger.z;
  return dx * dx + dz * dz <= trigger.radius * trigger.radius;
}
