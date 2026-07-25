/** World XZ spot */
export type XZ = readonly [number, number];

export type HillSpec = {
  x: number;
  z: number;
  /** Peak height contribution (m) */
  amp: number;
  /** Inverse width along X (larger = narrower) */
  sx?: number;
  /** Inverse width along Z */
  sz?: number;
};

export type ForestSpec = {
  cx: number;
  cz: number;
  rx: number;
  rz: number;
  pines?: number;
  oaks?: number;
  seed?: number;
};

export type LevelDef = {
  id: number;
  name: string;
  par: number;
  /** Playable only when unlocked; placeholders stay locked */
  playable: boolean;
  tee: { x: number; z: number };
  basket: { x: number; z: number };
  hills: HillSpec[];
  forests: ForestSpec[];
  rocks?: XZ[];
  /** Flatten radius around tee for the pad */
  teeFlatRadius?: number;
};

const PROGRESS_KEY = "friba.progress";

export type Progress = {
  /** Highest level id unlocked (1 = first hole) */
  unlockedThrough: number;
  /** Best strokes per completed level id (only if ≤ par) */
  best: Record<string, number>;
};

export function loadProgress(): Progress {
  try {
    const raw = localStorage.getItem(PROGRESS_KEY);
    if (!raw) return { unlockedThrough: 1, best: {} };
    const parsed = JSON.parse(raw) as Progress;
    return {
      unlockedThrough: Math.max(1, parsed.unlockedThrough | 0),
      best: parsed.best ?? {},
    };
  } catch {
    return { unlockedThrough: 1, best: {} };
  }
}

export function saveProgress(progress: Progress) {
  localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress));
}

/** Record a finish; unlocks next if strokes ≤ par. Returns whether unlocked. */
export function recordLevelFinish(
  level: LevelDef,
  strokes: number,
): { unlockedNext: boolean; madePar: boolean } {
  const madePar = strokes <= level.par;
  const progress = loadProgress();
  if (madePar) {
    const key = String(level.id);
    const prev = progress.best[key];
    if (prev === undefined || strokes < prev) progress.best[key] = strokes;
    if (level.id >= progress.unlockedThrough) {
      progress.unlockedThrough = level.id + 1;
    }
    saveProgress(progress);
  }
  return {
    madePar,
    unlockedNext: madePar && Boolean(LEVELS.find((l) => l.id === level.id + 1)),
  };
}

export function isLevelUnlocked(levelId: number, progress = loadProgress()) {
  return levelId <= progress.unlockedThrough;
}

/** Deterministic 0–1 hash for forest scatter */
function hash01(n: number) {
  const x = Math.sin(n * 127.1) * 43758.5453;
  return x - Math.floor(x);
}

/** Scatter tree XZ inside an ellipse */
export function scatterForest(forest: ForestSpec): { pines: XZ[]; oaks: XZ[] } {
  const seed = forest.seed ?? 1;
  const pines: XZ[] = [];
  const oaks: XZ[] = [];
  const pineN = forest.pines ?? 10;
  const oakN = forest.oaks ?? 3;

  const place = (i: number, out: XZ[]) => {
    for (let attempt = 0; attempt < 24; attempt++) {
      const a = hash01(seed * 17 + i * 31 + attempt * 7) * Math.PI * 2;
      const r = Math.sqrt(hash01(seed * 41 + i * 13 + attempt * 3));
      const x = forest.cx + Math.cos(a) * forest.rx * r;
      const z = forest.cz + Math.sin(a) * forest.rz * r;
      const ok = out.every(([ox, oz]) => Math.hypot(ox - x, oz - z) > 2.2);
      if (ok) {
        out.push([x, z]);
        return;
      }
    }
  };

  for (let i = 0; i < pineN; i++) place(i, pines);
  for (let i = 0; i < oakN; i++) place(100 + i, oaks);
  return { pines, oaks };
}

export function layoutTrees(level: LevelDef): {
  pines: XZ[];
  oaks: XZ[];
  rocks: XZ[];
} {
  const pines: XZ[] = [];
  const oaks: XZ[] = [];
  for (const f of level.forests) {
    const s = scatterForest(f);
    pines.push(...s.pines);
    oaks.push(...s.oaks);
  }
  return { pines, oaks, rocks: [...(level.rocks ?? [])] };
}

/**
 * Hole 1 — from the sketch:
 * Tee bottom-right → basket upper-left, small hill + forest mid, medium hill
 * behind basket, second forest upper-right.
 */
export const LEVEL_1: LevelDef = {
  id: 1,
  name: "Meadow Opening",
  par: 3,
  playable: true,
  tee: { x: 16, z: 18 },
  // Basket on the open flat between the left forest and the medium hill
  basket: { x: -5, z: -2 },
  teeFlatRadius: 6,
  hills: [
    // Small hill — bottom-center, between tee and fairway
    { x: 2, z: 10, amp: 3.4, sx: 0.12, sz: 0.14 },
    // Medium hill — top-left backdrop behind the basket
    { x: -16, z: -14, amp: 7.2, sx: 0.09, sz: 0.1 },
  ],
  forests: [
    // Central-left forest overlapping the small hill
    { cx: -4, cz: 6, rx: 9, rz: 8, pines: 14, oaks: 4, seed: 11 },
    // Upper-right forest
    { cx: 14, cz: -8, rx: 8, rz: 7, pines: 12, oaks: 3, seed: 22 },
  ],
  rocks: [
    [8, 14],
    [20, 10],
    [-20, -6],
    [6, -16],
  ],
};

/** Locked placeholders until more holes are authored */
const PLACEHOLDERS: LevelDef[] = [
  {
    id: 2,
    name: "Ridge Line",
    par: 3,
    playable: false,
    tee: { x: 0, z: 0 },
    basket: { x: 0, z: 0 },
    hills: [],
    forests: [],
  },
  {
    id: 3,
    name: "Mist Hollow",
    par: 4,
    playable: false,
    tee: { x: 0, z: 0 },
    basket: { x: 0, z: 0 },
    hills: [],
    forests: [],
  },
  {
    id: 4,
    name: "Sky Reach",
    par: 3,
    playable: false,
    tee: { x: 0, z: 0 },
    basket: { x: 0, z: 0 },
    hills: [],
    forests: [],
  },
];

export const LEVELS: LevelDef[] = [LEVEL_1, ...PLACEHOLDERS];

export function getLevel(id: number): LevelDef | undefined {
  return LEVELS.find((l) => l.id === id);
}

export function scoreLabel(strokes: number, par: number): string {
  const d = strokes - par;
  if (strokes === 1) return "Ace!";
  if (d <= -2) return "Eagle!";
  if (d === -1) return "Birdie!";
  if (d === 0) return "Par!";
  if (d === 1) return "Bogey";
  if (d === 2) return "Double bogey";
  return `+${d}`;
}
