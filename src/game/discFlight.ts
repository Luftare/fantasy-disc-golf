import { Quaternion, Vec3 } from "cannon-es";
import type { Body } from "cannon-es";
import type { DiscStats } from "./constants";
import { THROW_SPIN } from "./constants";

function clamp(x: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, x));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Model tunables. Forces are computed per unit mass (accelerations) and
 * multiplied by body mass, so behavior is independent of the body's mass.
 *
 * Sign conventions (RHBH = clockwise spin viewed from above):
 * - "bank right" = anhyzer = turn; "bank left" = hyzer = fade
 * - positive rotation around the velocity axis banks the disc right
 */
export const AERO = {
  /** Lumped 0.5 * rho * A / m for lift & drag (~physical for a 175g disc) */
  kAero: 0.115,
  /** Global lift multiplier (disc flight numbers unchanged) */
  liftScale: 0.5,
  /** Camber lift at zero angle of attack */
  cl0Base: 0.08,
  cl0PerGlide: 0.04,
  /** Lift slope per rad of angle of attack */
  clAlpha: 2.2,
  /** Crude stall limit for the linear lift model (rad) */
  aoaClamp: 0.45,
  /** Parasitic drag; faster-rated discs are more streamlined */
  cd0Base: 0.06,
  cd0PerSpeed: 0.0015,
  /** Induced drag factor (* aoa^2) */
  cdInduced: 1.3,

  /** Bank rate per fade rating point at full fade weight (rad/s) */
  fadeRate: 0.18,
  /** Fade starts below this fraction of rated speed */
  fadeOnset: 0.75,
  /** vRel span over which fade ramps to full (wider = gentler handoff) */
  fadeRamp: 0.5,
  /** Bank rate per negative turn rating point at full turn weight (rad/s) */
  turnRate: 0.32,
  /** Extra turn per unit of overspeed beyond ~1.15x rated */
  turnOverspeedBoost: 2.5,
  /** Climbing (dir.y > 0) strengthens fade; descending weakens it */
  fadeClimbGain: 2.0,
  /** Descending strengthens turn; climbing weakens it */
  turnDiveGain: 2.0,
  /**
   * Fade authority vanishes as left bank approaches this angle (rad),
   * so heavy fades stabilize ~35-45° rather than dumping past 55°.
   */
  fadeBankLimit: 0.75,
  /**
   * How strongly a right bank resists fade recovery. Scaled by understability
   * (|turn| / rightBankPersistRef): flippy discs keep turning right instead
   * of snapping back into a fade.
   */
  rightBankPersist: 0.9,
  /** |turn| at which right-bank fade suppression is full */
  rightBankPersistRef: 2.5,
  /** Reference speed (m/s) for a disc: sRefBase + speed rating */
  sRefBase: 9,
};

const REST_SPEED = 0.4;
const MAX_FLIGHT_TIME = 15;

/**
 * Disc flight model.
 *
 * Aerodynamics: lift perpendicular to velocity (in the plane of the disc
 * normal) with a linear angle-of-attack law, plus parasitic + induced drag.
 *
 * Bank dynamics: instead of simulating gyroscopic precession, the disc is
 * banked directly around its velocity axis:
 * - TURN (high speed, stronger when descending) banks it right; enough
 *   overspeed rolls it past vertical → roller.
 * - FADE (low speed, stronger when climbing) banks it left. A fading disc
 *   starts descending, which suppresses further fade, so the bank
 *   self-stabilizes around ~45-55° for a heavy-fade disc.
 * The curve of the flight path then emerges from the tilted lift vector.
 */
export class DiscFlight {
  private readonly dir = new Vec3();
  private readonly normal = new Vec3();
  private readonly liftDir = new Vec3();
  private readonly force = new Vec3();
  private readonly center = new Vec3();
  private readonly rightAxis = new Vec3();
  private readonly rollDelta = new Quaternion();

  didThrow = false;
  isLanded = false;
  /** +1 = RHBH (clockwise from above), -1 = LHBH */
  private spinSign = 1;
  private spinRate = 0;
  private airTime = 0;

  constructor(private disc: DiscStats) {}

  setDisc(disc: DiscStats) {
    this.disc = disc;
  }

  onThrow(body: Body, spinRate = THROW_SPIN, spinSign = 1) {
    this.didThrow = true;
    this.isLanded = false;
    this.spinRate = spinRate;
    this.spinSign = spinSign;
    this.airTime = 0;
    body.angularFactor.set(1, 1, 1);
    this.lockSpin(body);
  }

  onReset() {
    this.didThrow = false;
    this.isLanded = false;
    this.spinRate = 0;
    this.airTime = 0;
  }

  /**
   * Force angular velocity onto the disc face normal (visual spin).
   * Called after aero updates and again after physics so collisions cannot
   * leave tumble on the body.
   */
  lockSpin(body: Body) {
    if (!this.didThrow || this.isLanded || this.spinRate === 0) return;

    this.normal.set(0, 1, 0);
    body.quaternion.vmult(this.normal, this.normal);

    // Clockwise viewed from above = negative rotation around the up-ish normal
    body.angularVelocity.copy(this.normal);
    body.angularVelocity.scale(
      -this.spinSign * this.spinRate,
      body.angularVelocity,
    );
  }

  tick(body: Body, dt: number) {
    if (!this.didThrow || this.isLanded) return;

    this.airTime += dt;
    const v = body.velocity;
    const s = v.length();

    if (this.airTime > MAX_FLIGHT_TIME || s < REST_SPEED) {
      this.isLanded = true;
      return;
    }
    if (s < 1) return;

    this.dir.copy(v);
    this.dir.scale(1 / s, this.dir);

    this.normal.set(0, 1, 0);
    body.quaternion.vmult(this.normal, this.normal);

    // Angle of attack: positive when air hits the underside (nose up)
    const dotND = clamp(this.dir.dot(this.normal), -1, 1);
    const aoa = -Math.asin(dotND);
    const aoaEff = clamp(aoa, -AERO.aoaClamp, AERO.aoaClamp);

    const q = AERO.kAero * s * s;
    const cl =
      (AERO.cl0Base +
        AERO.cl0PerGlide * this.disc.glide +
        AERO.clAlpha * aoaEff) *
      AERO.liftScale;
    const cd =
      Math.max(0.015, AERO.cd0Base - AERO.cd0PerSpeed * this.disc.speed) +
      AERO.cdInduced * aoaEff * aoaEff;

    // Lift acts perpendicular to velocity, in the plane containing the normal
    this.liftDir.copy(this.normal);
    this.liftDir.addScaledVector(-dotND, this.dir, this.liftDir);
    const liftDirLen = this.liftDir.length();

    this.force.set(0, 0, 0);
    if (liftDirLen > 1e-6) {
      this.liftDir.scale(1 / liftDirLen, this.liftDir);
      this.force.addScaledVector(q * cl * body.mass, this.liftDir, this.force);
    }
    this.force.addScaledVector(-q * cd * body.mass, this.dir, this.force);
    body.applyForce(this.force, this.center);

    this.applyBankDynamics(body, s, dt);
    this.lockSpin(body);
  }

  private applyBankDynamics(body: Body, s: number, dt: number) {
    const sRef = AERO.sRefBase + this.disc.speed;
    const vRel = s / sRef;
    const climb = this.dir.y; // sin of flight path angle

    // Wide overlapping weights: turn bleeds off slowly, fade eases in
    const fadeFromSpeed =
      1 - smoothstep(AERO.fadeOnset - AERO.fadeRamp, AERO.fadeOnset, vRel);
    const overspeed = Math.max(0, vRel - 1.15);
    const turnWeight =
      smoothstep(0.45, 1.05, vRel) *
      (1 + AERO.turnOverspeedBoost * overspeed);

    const fadeClimbFactor = clamp(1 + AERO.fadeClimbGain * climb, 0, 2.5);
    const turnDiveFactor = clamp(1 - AERO.turnDiveGain * climb, 0, 2.5);

    const bankRight = this.signedBankRight(body);
    const leftBank = Math.max(0, -bankRight);
    const rightBank = Math.max(0, bankRight);
    const fadeHeadroom = clamp(1 - leftBank / AERO.fadeBankLimit, 0, 1);

    // Understable discs that have already banked right resist fade recovery.
    // Mildly stable discs (low |turn|) still get a gentle S-finish.
    const understability = clamp(
      Math.max(0, -this.disc.turn) / AERO.rightBankPersistRef,
      0,
      1,
    );
    const rightDepth = clamp((rightBank - 0.12) / 0.5, 0, 1);
    const rightPersist =
      1 -
      AERO.rightBankPersist * understability * understability * rightDepth;

    const effectiveFade = this.disc.fade + Math.max(0, this.disc.turn);
    const effectiveTurn = Math.max(0, -this.disc.turn);

    const bankRateRight =
      AERO.turnRate * effectiveTurn * turnWeight * turnDiveFactor -
      AERO.fadeRate *
        effectiveFade *
        fadeFromSpeed *
        fadeClimbFactor *
        fadeHeadroom *
        rightPersist;

    if (Math.abs(bankRateRight) < 1e-6) return;

    this.rollDelta.setFromAxisAngle(
      this.dir,
      this.spinSign * bankRateRight * dt,
    );
    this.rollDelta.mult(body.quaternion, body.quaternion);
    body.quaternion.normalize();
  }

  /** Bank around the horizontal travel direction, rad; positive = right. */
  private signedBankRight(body: Body): number {
    this.normal.set(0, 1, 0);
    body.quaternion.vmult(this.normal, this.normal);

    // right = cross(horizontal dir, up)
    this.rightAxis.set(-this.dir.z, 0, this.dir.x);
    const len = this.rightAxis.length();
    if (len < 1e-6) return 0;
    this.rightAxis.scale(1 / len, this.rightAxis);

    return Math.atan2(this.normal.dot(this.rightAxis), this.normal.y);
  }
}

/**
 * Power → release speed. Soft / medium swipes land in the midrange band;
 * hitting maxVelocity (~22 m/s) needs a near-max power swipe.
 */
export function getThrowVelocity(power: number, maxVelocity = 22): number {
  const normalizedPower = Math.min(10, Math.max(0, power)) / 10;
  const weightedPower = normalizedPower ** 1.65;
  return weightedPower * maxVelocity;
}
