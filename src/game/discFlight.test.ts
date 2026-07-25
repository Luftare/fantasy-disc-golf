import { describe, expect, it } from "vitest";
import { DISCS } from "./constants";
import { describeFlight, simulateThrow } from "./simulateFlight";

/**
 * Flight-characteristic tests (RHBH thrower, so spin is clockwise from above):
 * - TURN banks the disc right; scales with speed, stronger when descending
 * - FADE banks the disc left; kicks in at low speed, stronger when climbing
 * - Fade self-stabilizes (fading disc descends → fade weakens),
 *   landing bank for a heavy-fade disc ~45-55° left
 * - Turn does not stabilize: enough overspeed rolls past ~70° → roller
 */
describe("disc flight characteristics", () => {
  it("prints a tuning report", () => {
    const lines = [
      describeFlight(
        "stable driver 22m/s",
        simulateThrow(DISCS.stableDriver, { speed: 22, elevationDeg: 8 }),
      ),
      describeFlight(
        "stable driver 17m/s",
        simulateThrow(DISCS.stableDriver, { speed: 17, elevationDeg: 8 }),
      ),
      describeFlight(
        "unstable driver 27m/s",
        simulateThrow(DISCS.unstableDriver, { speed: 27, elevationDeg: 4 }),
      ),
      describeFlight(
        "midrange 15m/s flat",
        simulateThrow(DISCS.midrange, { speed: 15, elevationDeg: 5 }),
      ),
      describeFlight(
        "midrange 15m/s uphill",
        simulateThrow(DISCS.midrange, { speed: 15, elevationDeg: 20 }),
      ),
      describeFlight(
        "midrange 15m/s downhill",
        simulateThrow(DISCS.midrange, {
          speed: 15,
          elevationDeg: -10,
          releaseHeight: 12,
        }),
      ),
      describeFlight(
        "putter 11m/s",
        simulateThrow(DISCS.putter, { speed: 11, elevationDeg: 10 }),
      ),
    ];
    console.log("\n" + lines.join("\n"));
    expect(lines.length).toBeGreaterThan(0);
  });

  it("stable driver thrown hard flies an S-curve: turns right, then fades left", () => {
    const r = simulateThrow(DISCS.stableDriver, { speed: 22, elevationDeg: 8 });

    // Early turn pushes it right of the line
    expect(r.maxRightX).toBeGreaterThan(1);
    expect(r.maxBankRightDeg).toBeGreaterThan(10);
    // Fade reduces the peak anhyzer before landing
    expect(r.landing.bankRightDeg).toBeLessThan(r.maxBankRightDeg - 5);
    expect(r.landing.x).toBeLessThanOrEqual(r.maxRightX);
    // Plausible driver distance
    expect(r.distance).toBeGreaterThan(45);
    expect(r.distance).toBeLessThan(130);
  });

  it("heavy-fade disc lands banked left at a stabilized ~15-50° angle", () => {
    // Well below rated speed so turn never activates: pure fade finish
    const r = simulateThrow(DISCS.stableDriver, { speed: 14, elevationDeg: 8 });

    expect(r.landing.bankRightDeg).toBeLessThan(-15);
    expect(r.landing.bankRightDeg).toBeGreaterThan(-55);
    expect(r.landing.x).toBeLessThan(2);
  });

  it("medium anhyzer on a stable disc holds a right curve (no snap-left recovery)", () => {
    const r = simulateThrow(DISCS.stableDriver, {
      speed: 16,
      elevationDeg: 6,
      hyzerDeg: -25,
    });

    expect(r.maxRightX).toBeGreaterThan(2);
    expect(r.landing.x).toBeGreaterThan(0);
    // Peak right bank is reached; landing still on the right side of flat
    expect(r.maxBankRightDeg).toBeGreaterThan(15);
    expect(r.landing.bankRightDeg).toBeGreaterThan(-10);
  });

  it("unstable driver high-speed straight keeps turning right (no fade recovery)", () => {
    const r = simulateThrow(DISCS.unstableDriver, {
      speed: 22,
      elevationDeg: 6,
    });

    expect(r.maxBankRightDeg).toBeGreaterThan(40);
    // Still banked right at landing — does not snap back into a fade
    expect(r.landing.bankRightDeg).toBeGreaterThan(15);
    expect(r.landing.x).toBeGreaterThan(2);
  });

  it("overspeed unstable driver banks past 70° right (roller territory)", () => {
    const r = simulateThrow(DISCS.unstableDriver, {
      speed: 27,
      elevationDeg: 4,
    });

    expect(r.maxBankRightDeg).toBeGreaterThan(70);
  });

  it("fade never runs away: no disc lands more than 70° banked left", () => {
    for (const disc of Object.values(DISCS)) {
      const r = simulateThrow(disc, { speed: 15, elevationDeg: 8 });
      expect(r.landing.bankRightDeg).toBeGreaterThan(-70);
    }
  });

  it("putter thrown gently flies nearly straight", () => {
    const r = simulateThrow(DISCS.putter, { speed: 11, elevationDeg: 10 });

    expect(Math.abs(r.landing.x)).toBeLessThan(6);
    expect(r.maxRightX).toBeLessThan(3);
    expect(r.distance).toBeGreaterThan(10);
    expect(r.distance).toBeLessThan(45);
  });

  it("uphill flight fades harder than flat", () => {
    const flat = simulateThrow(DISCS.midrange, { speed: 15, elevationDeg: 5 });
    const uphill = simulateThrow(DISCS.midrange, {
      speed: 15,
      elevationDeg: 20,
    });

    expect(uphill.landing.bankRightDeg).toBeLessThan(
      flat.landing.bankRightDeg,
    );
  });

  it("downhill flight fades less than flat", () => {
    const flat = simulateThrow(DISCS.midrange, { speed: 15, elevationDeg: 5 });
    const downhill = simulateThrow(DISCS.midrange, {
      speed: 15,
      elevationDeg: -10,
      releaseHeight: 12,
    });

    expect(downhill.landing.bankRightDeg).toBeGreaterThan(
      flat.landing.bankRightDeg,
    );
  });

  it("downward throws turn (bank right) more than upward throws", () => {
    const up = simulateThrow(DISCS.unstableDriver, {
      speed: 24,
      elevationDeg: 15,
    });
    const down = simulateThrow(DISCS.unstableDriver, {
      speed: 24,
      elevationDeg: -8,
      releaseHeight: 12,
    });

    expect(down.maxBankRightDeg).toBeGreaterThan(up.maxBankRightDeg);
  });

  it("flat throws land and never gain speed", () => {
    for (const disc of Object.values(DISCS)) {
      const speed = 10 + disc.speed;
      const r = simulateThrow(disc, { speed, elevationDeg: 6 });

      expect(r.flightTime).toBeLessThan(16);
      expect(r.landing.y).toBeLessThanOrEqual(0.01);
      expect(r.landing.speed).toBeLessThan(speed);
    }
  });
});
