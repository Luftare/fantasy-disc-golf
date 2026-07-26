import * as THREE from "three";

/** Soft vertical light column — radius matches world meters at the base. */
export function createLightBeam(
  radius: number,
  height: number,
  color: number,
  opacity = 0.28,
): THREE.Mesh {
  const geo = new THREE.CylinderGeometry(
    radius * 0.35,
    radius,
    height,
    20,
    1,
    true,
  );
  const mat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = height * 0.5;
  mesh.renderOrder = 3;
  mesh.frustumCulled = false;
  return mesh;
}

export function disposeLightBeam(mesh: THREE.Mesh) {
  mesh.geometry.dispose();
  const mat = mesh.material;
  if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
  else mat.dispose();
}
