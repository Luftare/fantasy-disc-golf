/**
 * Tuning tool: prints flight summaries for a spread of throws.
 * Run with: npx vite-node scripts/flightReport.ts
 */
import { DISCS } from "../src/game/constants";
import { describeFlight, simulateThrow } from "../src/game/simulateFlight";

const rows: [string, ReturnType<typeof simulateThrow>][] = [
  ["stable driver 22m/s +8°", simulateThrow(DISCS.stableDriver, { speed: 22, elevationDeg: 8 })],
  ["stable driver 24m/s +6°", simulateThrow(DISCS.stableDriver, { speed: 24, elevationDeg: 6 })],
  ["stable driver 17m/s +8°", simulateThrow(DISCS.stableDriver, { speed: 17, elevationDeg: 8 })],
  ["unstable driver 27m/s +4°", simulateThrow(DISCS.unstableDriver, { speed: 27, elevationDeg: 4 })],
  ["unstable driver 22m/s +6°", simulateThrow(DISCS.unstableDriver, { speed: 22, elevationDeg: 6 })],
  ["stable anhyzer 16m/s -25°", simulateThrow(DISCS.stableDriver, { speed: 16, elevationDeg: 6, hyzerDeg: -25 })],
  ["midrange 15m/s +5°", simulateThrow(DISCS.midrange, { speed: 15, elevationDeg: 5 })],
  ["midrange 15m/s +20°", simulateThrow(DISCS.midrange, { speed: 15, elevationDeg: 20 })],
  ["midrange 15m/s -10° (high)", simulateThrow(DISCS.midrange, { speed: 15, elevationDeg: -10, releaseHeight: 12 })],
  ["putter 11m/s +10°", simulateThrow(DISCS.putter, { speed: 11, elevationDeg: 10 })],
];

for (const [label, r] of rows) {
  console.log(describeFlight(label, r));
}
