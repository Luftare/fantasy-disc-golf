import { Quaternion, Vec3 } from "cannon-es";
import type { Body } from "cannon-es";
import type { DiscStats } from "./constants";
import { THROW_SPIN } from "./constants";

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Flight forces + RHBH turn/fade.
 *
 * High speed → turn (tilt right / anhyzer), enough overspeed can flip to a roller.
 * Low speed → fade (tilt left / hyzer). Blend yields an S-curve.
 *
 * Roll is applied around the flight direction (not local Z) so spin does not
 * smear the hyzer/anhyzer axis.
 */
export class DiscFlight {
  private readonly liftForce = new Vec3();
  private readonly airFrictionForce = new Vec3();
  private readonly discUpNormal = new Vec3();
  private readonly center = new Vec3();
  private readonly flightAxis = new Vec3();
  private readonly rollDelta = new Quaternion();

  /** rad/s per fade rating point at full fade weight */
  private readonly fadeRate = 0.42;
  /** rad/s per turn rating point at full turn weight (turn is typically negative) */
  private readonly turnRate = 0.62;

  dampFactor = 1;
  didThrow = false;
  isLanded = false;
  /** Signed spin rate around disc normal (rad/s). */
  private spinRate = 0;
  private landingTimerId = 0;
  private readonly maxFlightTime = 7000;

  constructor(private disc: DiscStats) {}

  setDisc(disc: DiscStats) {
    this.disc = disc;
  }

  onThrow(body: Body, spinRate = THROW_SPIN) {
    this.didThrow = true;
    this.isLanded = false;
    this.spinRate = spinRate;
    body.angularFactor.set(1, 1, 1);
    this.lockSpin(body);
    window.clearTimeout(this.landingTimerId);
    this.landingTimerId = window.setTimeout(() => {
      this.isLanded = true;
    }, this.maxFlightTime);
  }

  onReset() {
    this.didThrow = false;
    this.isLanded = false;
    this.spinRate = 0;
    this.dampFactor = 1;
    window.clearTimeout(this.landingTimerId);
  }

  /**
   * Force angular velocity onto the current disc face normal (local +Y).
   * Call after aero/turn updates and again after physics so collisions
   * cannot leave tumble on the body.
   */
  lockSpin(body: Body) {
    if (!this.didThrow || this.spinRate === 0) return;

    this.discUpNormal.set(0, 1, 0);
    body.quaternion.vmult(this.discUpNormal, this.discUpNormal);

    body.angularVelocity.copy(this.discUpNormal);
    body.angularVelocity.scale(this.spinRate, body.angularVelocity);
  }

  tick(body: Body, dt: number) {
    this.discUpNormal.set(0, 1, 0);
    body.quaternion.vmult(this.discUpNormal, this.discUpNormal);

    const velocityMagnitude = body.velocity.length();
    const discSpeedFrictionFactor =
      (9 + (1 - this.disc.speed / 9) * 2.0) * 0.1;
    const airFrictionMagnitude =
      -0.05 * discSpeedFrictionFactor * velocityMagnitude ** 2;

    this.airFrictionForce.copy(body.velocity);
    if (velocityMagnitude > 1e-6) {
      this.airFrictionForce.normalize();
    }
    this.airFrictionForce.scale(airFrictionMagnitude, this.airFrictionForce);

    const liftDot = this.discUpNormal.dot(body.velocity);
    const liftMagnitude = -5 * this.disc.glide * liftDot;

    this.liftForce.copy(this.discUpNormal);
    this.liftForce.scale(liftMagnitude, this.liftForce);

    if (this.didThrow && !this.isLanded) {
      const restLimit = 0.4;
      if (velocityMagnitude < restLimit) {
        this.isLanded = true;
      }
    }

    if (velocityMagnitude > 1) {
      this.applyTurnFade(body, velocityMagnitude, dt);
      body.applyForce(this.liftForce, this.center);
      body.applyForce(this.airFrictionForce, this.center);
    }

    this.lockSpin(body);

    body.velocity.x *= this.dampFactor;
    body.velocity.z *= this.dampFactor;
    this.dampFactor = 1;
  }

  /**
   * RHBH: positive roll around flight axis = fade left (hyzer);
   * negative = turn right (anhyzer). Hard overs speed can roll past vertical.
   */
  private applyTurnFade(body: Body, velocityMagnitude: number, dt: number) {
    const rated = Math.max(this.disc.speed, 1);
    const vRel = velocityMagnitude / rated;

    // Turn ramps in as you approach / exceed rated speed; very high → roller
    const turnWeight = smoothstep(0.5, 1.45, vRel);
    // Fade ramps in as the disc slows
    const fadeWeight = 1 - smoothstep(0.2, 0.9, vRel);

    // Extra punch when throwing well above the disc's speed (hyzer-flip / roller)
    const overspeed = Math.max(0, vRel - 1.15);
    const turnBoost = 1 + overspeed * 1.8;

    const rollRate =
      fadeWeight * this.disc.fade * this.fadeRate +
      turnWeight * this.disc.turn * this.turnRate * turnBoost;

    if (Math.abs(rollRate) < 1e-5) return;

    this.flightAxis.copy(body.velocity);
    this.flightAxis.scale(1 / velocityMagnitude, this.flightAxis);

    this.rollDelta.setFromAxisAngle(this.flightAxis, rollRate * dt);
    this.rollDelta.mult(body.quaternion, body.quaternion);
    body.quaternion.normalize();

    // Refresh up normal after bank change (lift uses it this same tick)
    this.discUpNormal.set(0, 1, 0);
    body.quaternion.vmult(this.discUpNormal, this.discUpNormal);
    const liftDot = this.discUpNormal.dot(body.velocity);
    const liftMagnitude = -5 * this.disc.glide * liftDot;
    this.liftForce.copy(this.discUpNormal);
    this.liftForce.scale(liftMagnitude, this.liftForce);
  }
}

/** Same power curve as demo: (power/10)^0.6 * maxVelocity */
export function getThrowVelocity(power: number, maxVelocity = 22): number {
  const normalizedPower = Math.min(10, Math.max(0, power)) / 10;
  const weightedPower = normalizedPower ** 0.6;
  return weightedPower * maxVelocity;
}
