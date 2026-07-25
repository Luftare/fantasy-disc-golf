import * as CANNON from "cannon-es";
import type { DiscStats } from "./constants";
import { DISC_HEIGHT, DISC_RADIUS } from "./constants";
import { DiscFlight } from "./discFlight";

/**
 * Headless flight simulator. Mirrors the Game loop (flight.tick →
 * world.step → lockSpin) so tests exercise exactly what the game runs.
 *
 * Frame: throw travels along -Z. Facing the throw direction,
 * +X is RIGHT and -X is LEFT.
 */
export type ThrowSpec = {
  /** Release speed, m/s */
  speed: number;
  /** Velocity angle above the horizon, degrees (negative = downhill throw) */
  elevationDeg?: number;
  /** Disc nose pitch relative to velocity, degrees (positive = nose up) */
  aoaDeg?: number;
  /** Initial bank, degrees; positive = hyzer (left edge down, RHBH) */
  hyzerDeg?: number;
  /** Release height, m */
  releaseHeight?: number;
};

export type FlightSample = {
  t: number;
  x: number;
  y: number;
  z: number;
  speed: number;
  /** Flight path angle above horizon, degrees */
  climbDeg: number;
  /** Bank around travel direction, degrees; positive = right (anhyzer) */
  bankRightDeg: number;
};

export type FlightResult = {
  samples: FlightSample[];
  landing: FlightSample;
  flightTime: number;
  /** Horizontal distance from release, m */
  distance: number;
  maxHeight: number;
  /** Lateral extremes; +X = right of the throw line */
  maxRightX: number;
  minLeftX: number;
  maxBankRightDeg: number;
  minBankRightDeg: number;
};

const DT = 1 / 60;
const UP = new CANNON.Vec3(0, 1, 0);

function bankRightDeg(body: CANNON.Body, lastDir: CANNON.Vec3): number {
  const n = new CANNON.Vec3(0, 1, 0);
  body.quaternion.vmult(n, n);

  // Horizontal travel direction (fall back to last known when hovering)
  const dh = new CANNON.Vec3(body.velocity.x, 0, body.velocity.z);
  if (dh.length() > 0.2) {
    dh.normalize();
    lastDir.copy(dh);
  } else {
    dh.copy(lastDir);
  }

  // cross(dir, up): for dir=(0,0,-1) this is +X, the right-hand side
  const right = dh.cross(UP);
  if (right.length() < 1e-6) return 0;
  right.normalize();

  return (Math.atan2(n.dot(right), n.y) * 180) / Math.PI;
}

export function simulateThrow(
  disc: DiscStats,
  spec: ThrowSpec,
): FlightResult {
  const {
    speed,
    elevationDeg = 5,
    aoaDeg = 4,
    hyzerDeg = 0,
    releaseHeight = 1.5,
  } = spec;

  const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.82, 0) });
  const body = new CANNON.Body({
    mass: 5,
    shape: new CANNON.Cylinder(DISC_RADIUS, DISC_RADIUS, DISC_HEIGHT, 16),
    linearDamping: 0.01,
    angularDamping: 0.05,
  });
  world.addBody(body);

  const elevation = (elevationDeg * Math.PI) / 180;
  const pitch = ((elevationDeg + aoaDeg) * Math.PI) / 180;
  const hyzer = (hyzerDeg * Math.PI) / 180;

  body.position.set(0, releaseHeight, 0);
  body.velocity.set(0, Math.sin(elevation) * speed, -Math.cos(elevation) * speed);
  // Facing -Z: euler X pitches the nose up, euler Z tilts left edge down
  body.quaternion.setFromEuler(pitch, 0, hyzer, "YXZ");

  const flight = new DiscFlight(disc);
  flight.onThrow(body);

  const samples: FlightSample[] = [];
  const lastDir = new CANNON.Vec3(0, 0, -1);
  let t = 0;

  const record = () => {
    const s = body.velocity.length();
    const climbDeg =
      s > 1e-6 ? (Math.asin(body.velocity.y / s) * 180) / Math.PI : 0;
    samples.push({
      t,
      x: body.position.x,
      y: body.position.y,
      z: body.position.z,
      speed: s,
      climbDeg,
      bankRightDeg: bankRightDeg(body, lastDir),
    });
  };

  record();

  while (body.position.y > 0 && t < 20) {
    flight.tick(body, DT);
    world.step(DT);
    flight.lockSpin(body);
    t += DT;
    record();
  }

  const landing = samples[samples.length - 1];
  const distance = Math.hypot(landing.x, landing.z);

  return {
    samples,
    landing,
    flightTime: t,
    distance,
    maxHeight: Math.max(...samples.map((p) => p.y)),
    maxRightX: Math.max(...samples.map((p) => p.x)),
    minLeftX: Math.min(...samples.map((p) => p.x)),
    maxBankRightDeg: Math.max(...samples.map((p) => p.bankRightDeg)),
    minBankRightDeg: Math.min(...samples.map((p) => p.bankRightDeg)),
  };
}

/** Compact one-line summary for tuning runs. */
export function describeFlight(label: string, r: FlightResult): string {
  const l = r.landing;
  return (
    `${label}: dist ${r.distance.toFixed(1)}m, time ${r.flightTime.toFixed(1)}s, ` +
    `apex ${r.maxHeight.toFixed(1)}m, x [${r.minLeftX.toFixed(1)}, ${r.maxRightX.toFixed(1)}]m, ` +
    `bank [${r.minBankRightDeg.toFixed(0)}, ${r.maxBankRightDeg.toFixed(0)}]°, ` +
    `landing: x ${l.x.toFixed(1)}m, bank ${l.bankRightDeg.toFixed(0)}°, ` +
    `speed ${l.speed.toFixed(1)}m/s, glide ${l.climbDeg.toFixed(0)}°`
  );
}
