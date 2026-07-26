import * as THREE from "three";
import { levelBaskets, type LevelDef } from "./levels";

export type HoleOverview = {
  group: THREE.Group;
  tick: (time: number) => void;
  dispose: () => void;
};

function makeLabelSprite(text: string, fill: string, stroke = "#0b140e") {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 192;
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.font = "700 92px 'Avenir Next', 'Segoe UI', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineWidth = 18;
  ctx.strokeStyle = stroke;
  ctx.strokeText(text, 256, 96);
  ctx.fillStyle = fill;
  ctx.fillText(text, 256, 96);

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({
    map,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(8.5, 3.2, 1);
  sprite.renderOrder = 20;
  return sprite;
}

function groundRing(
  radius: number,
  tube: number,
  color: number,
  y: number,
): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.TorusGeometry(radius, tube, 10, 48),
    new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = y;
  mesh.renderOrder = 5;
  return mesh;
}

function groundSquare(size: number, color: number, y: number): THREE.LineSegments {
  const h = size / 2;
  const pts = new Float32Array([
    -h, y, -h, h, y, -h, h, y, -h, h, y, h, h, y, h, -h, y, h, -h, y, h, -h, y, -h,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pts, 3));
  const line = new THREE.LineSegments(
    geo,
    new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    }),
  );
  line.renderOrder = 5;
  return line;
}

function beacon(color: number, height: number): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.08, 0.18, height, 10, 1, true),
    new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  mesh.position.y = height * 0.5;
  mesh.renderOrder = 4;
  return mesh;
}

/** Top-down route line + tee/basket highlights for the hole preview. */
export function createHoleOverview(
  level: LevelDef,
  sampleHeight: (x: number, z: number) => number,
): HoleOverview {
  const group = new THREE.Group();
  group.name = "hole-overview";

  const teeY = sampleHeight(level.tee.x, level.tee.z);
  const baskets = levelBaskets(level);
  const primary = level.basket;

  // --- Route (follows terrain) — primary basket only ---
  const routePts: THREE.Vector3[] = [];
  const steps = 40;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = level.tee.x + (primary.x - level.tee.x) * t;
    const z = level.tee.z + (primary.z - level.tee.z) * t;
    routePts.push(new THREE.Vector3(x, sampleHeight(x, z) + 0.55, z));
  }
  const routeGeo = new THREE.BufferGeometry().setFromPoints(routePts);
  const route = new THREE.Line(
    routeGeo,
    new THREE.LineDashedMaterial({
      color: 0xd4f06a,
      dashSize: 1.1,
      gapSize: 0.7,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    }),
  );
  route.computeLineDistances();
  route.renderOrder = 6;
  group.add(route);

  // Soft under-glow path
  const glowPts = routePts.map((p) => p.clone().setY(p.y - 0.15));
  const glow = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(glowPts),
    new THREE.LineBasicMaterial({
      color: 0x88aa44,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    }),
  );
  glow.renderOrder = 3;
  group.add(glow);

  // --- Tee ---
  const teeGroup = new THREE.Group();
  teeGroup.position.set(level.tee.x, teeY, level.tee.z);
  const teeRing = groundRing(1.55, 0.12, 0xd4f06a, 0.35);
  const teeSq = groundSquare(2.6, 0xf2ffb0, 0.42);
  const teeBeam = beacon(0xd4f06a, 9);
  const teeLabel = makeLabelSprite("TEE", "#d4f06a");
  teeLabel.position.set(0, 11.5, 0);
  teeGroup.add(teeRing, teeSq, teeBeam, teeLabel);
  group.add(teeGroup);

  // --- Baskets ---
  const basketRings: THREE.Mesh[] = [];
  const basketRing2s: THREE.Mesh[] = [];
  const basketLabels: THREE.Sprite[] = [];
  for (const spot of baskets) {
    const basketY = sampleHeight(spot.x, spot.z);
    const basketGroup = new THREE.Group();
    basketGroup.position.set(spot.x, basketY, spot.z);
    const basketRing = groundRing(1.7, 0.14, 0xe8c84a, 0.4);
    const basketRing2 = groundRing(2.35, 0.07, 0xffe08a, 0.32);
    const basketBeam = beacon(0xe8c84a, 11);
    const basketLabel = makeLabelSprite("BASKET", "#e8c84a");
    basketLabel.position.set(0, 13.5, 0);
    basketGroup.add(basketRing, basketRing2, basketBeam, basketLabel);
    group.add(basketGroup);
    basketRings.push(basketRing);
    basketRing2s.push(basketRing2);
    basketLabels.push(basketLabel);
  }

  const tick = (time: number) => {
    const pulse = 1 + Math.sin(time * 2.4) * 0.06;
    teeRing.scale.set(pulse, pulse, pulse);
    teeSq.scale.setScalar(pulse);
    const bob = Math.sin(time * 1.8) * 0.35;
    teeLabel.position.y = 11.5 + bob;
    for (let i = 0; i < basketRings.length; i++) {
      basketRings[i].scale.set(pulse, pulse, 1);
      basketRing2s[i].scale.set(2 - pulse, 2 - pulse, 1);
      basketLabels[i].position.y = 13.5 + bob;
    }
  };

  const dispose = () => {
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.LineSegments) {
        obj.geometry.dispose();
        const mat = obj.material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat.dispose();
      }
      if (obj instanceof THREE.Sprite) {
        obj.material.map?.dispose();
        obj.material.dispose();
      }
    });
  };

  return { group, tick, dispose };
}

/** Lower birds-eye framing — fixed mid-fairway vantage; focus only changes look target. */
export type OverviewFocus = "tee" | "basket";

export type BirdsEyeStation = {
  position: THREE.Vector3;
  lookTee: THREE.Quaternion;
  lookBasket: THREE.Quaternion;
};

/**
 * Park the camera beside the mid-fairway line (perpendicular offset) and
 * precompute rotations that look down toward tee / basket.
 */
export function createBirdsEyeStation(
  level: LevelDef,
  sampleHeight: (x: number, z: number) => number,
): BirdsEyeStation {
  const tee = new THREE.Vector3(level.tee.x, 0, level.tee.z);
  const basket = new THREE.Vector3(level.basket.x, 0, level.basket.z);
  const mid = tee.clone().add(basket).multiplyScalar(0.5);
  const fairway = basket.clone().sub(tee);
  const span = Math.max(fairway.length(), 1);
  fairway.normalize();

  // Perpendicular in XZ (left of tee→basket) so the hole reads ahead, not underfoot
  const side = new THREE.Vector3(-fairway.z, 0, fairway.x);
  const sideDist = Math.min(90, Math.max(26, span * 0.55));
  const height = Math.min(42, Math.max(13, span * 0.22));

  const groundY = sampleHeight(mid.x, mid.z);
  const position = new THREE.Vector3(
    mid.x + side.x * sideDist,
    groundY + height,
    mid.z + side.z * sideDist,
  );

  const lookQuat = (targetX: number, targetZ: number) => {
    const lookAt = new THREE.Vector3(
      targetX,
      sampleHeight(targetX, targetZ) + 1.2,
      targetZ,
    );
    const cam = new THREE.PerspectiveCamera();
    cam.position.copy(position);
    cam.up.set(0, 1, 0);
    cam.lookAt(lookAt);
    return cam.quaternion.clone();
  };

  return {
    position,
    lookTee: lookQuat(level.tee.x, level.tee.z),
    lookBasket: lookQuat(level.basket.x, level.basket.z),
  };
}

export function teeEyePose(
  level: LevelDef,
  sampleHeight: (x: number, z: number) => number,
  eyeHeight: number,
): { position: THREE.Vector3; quaternion: THREE.Quaternion } {
  const y = sampleHeight(level.tee.x, level.tee.z) + eyeHeight + 0.18;
  const position = new THREE.Vector3(level.tee.x, y, level.tee.z);

  // Same convention as PlayerControls.faceToward
  const yaw = Math.atan2(
    -(level.basket.x - level.tee.x),
    -(level.basket.z - level.tee.z),
  );
  const euler = new THREE.Euler(0, yaw, 0, "YXZ");
  const quaternion = new THREE.Quaternion().setFromEuler(euler);
  return { position, quaternion };
}
