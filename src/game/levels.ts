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
  /** Always available from the menu (e.g. test range) */
  alwaysUnlocked?: boolean;
  /** Practice range: free throws, multiple baskets, no hole finish */
  mode?: "hole" | "range";
  /** Terrain mesh size in meters (default ~80) */
  terrainSize?: number;
  /** Procedural FBM hill amplitude (default ~3.2) */
  hillAmp?: number;
  midAmp?: number;
  tee: { x: number; z: number };
  /** Primary basket (overview focus / facing) */
  basket: { x: number; z: number };
  /** Extra baskets (test range). Defaults to [basket]. */
  baskets?: { x: number; z: number }[];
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
  if (level.mode === "range") {
    return { madePar: true, unlockedNext: false };
  }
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
    unlockedNext: madePar && Boolean(LEVELS.find((l) => l.id === level.id + 1 && l.mode !== "range")),
  };
}

export function isLevelUnlocked(levelId: number, progress = loadProgress()) {
  const level = getLevel(levelId);
  if (level?.alwaysUnlocked) return true;
  return levelId <= progress.unlockedThrough;
}

export function levelBaskets(level: LevelDef): { x: number; z: number }[] {
  return level.baskets?.length ? level.baskets : [level.basket];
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
 * Hole 1 — easy opener: clear sightline, sparse props, ~29 m straight shot.
 */
export const LEVEL_1: LevelDef = {
  id: 1,
  name: "Fairway First",
  par: 3,
  playable: true,
  tee: { x: 0, z: 14 },
  basket: { x: 0, z: -15 },
  teeFlatRadius: 7,
  hills: [
    // Soft side berms — keep the lane open
    { x: -18, z: 0, amp: 2.4, sx: 0.1, sz: 0.08 },
    { x: 20, z: -4, amp: 2.8, sx: 0.09, sz: 0.09 },
  ],
  forests: [
    { cx: -16, cz: 6, rx: 5, rz: 5, pines: 4, oaks: 1, seed: 3 },
    { cx: 17, cz: -8, rx: 5, rz: 4.5, pines: 3, oaks: 1, seed: 7 },
  ],
  rocks: [
    [-10, 10],
    [12, 4],
    [-8, -12],
    [9, -6],
  ],
};

/**
 * Hole 2 — former opener: tee bottom-right → basket upper-left with mid cover.
 */
export const LEVEL_2: LevelDef = {
  id: 2,
  name: "Meadow Opening",
  par: 3,
  playable: true,
  tee: { x: 16, z: 18 },
  basket: { x: -5, z: -2 },
  teeFlatRadius: 6,
  hills: [
    { x: 2, z: 10, amp: 3.4, sx: 0.12, sz: 0.14 },
    { x: -16, z: -14, amp: 7.2, sx: 0.09, sz: 0.1 },
  ],
  forests: [
    { cx: -4, cz: 6, rx: 9, rz: 8, pines: 14, oaks: 4, seed: 11 },
    { cx: 14, cz: -8, rx: 8, rz: 7, pines: 12, oaks: 3, seed: 22 },
  ],
  rocks: [
    [8, 14],
    [20, 10],
    [-20, -6],
    [6, -16],
  ],
};

/**
 * Practice range — wide open field, baskets at ~10 / 50 / 100 m off-line.
 * Tap recalls the disc; swipe throws again even while it's still flying.
 */
export const TEST_RANGE: LevelDef = {
  id: 90,
  name: "Test Range",
  par: 0,
  playable: true,
  alwaysUnlocked: true,
  mode: "range",
  terrainSize: 300,
  // Keep FBM low so the fairway stays readable from the overview
  hillAmp: 0.9,
  midAmp: 0.25,
  tee: { x: 0, z: 70 },
  // Primary face target = nearest basket (~10 m, offset)
  basket: { x: 7, z: 62 },
  baskets: [
    { x: 7, z: 62 }, // ~10.6 m
    { x: -25, z: 28 }, // ~48.9 m
    { x: 30, z: -25 }, // ~99.6 m
  ],
  teeFlatRadius: 28,
  hills: [
    // Far, low landmarks only — nothing near the tee
    { x: -80, z: -40, amp: 2.2, sx: 0.045, sz: 0.04 },
    { x: 85, z: -55, amp: 2.5, sx: 0.04, sz: 0.045 },
  ],
  forests: [
    { cx: -60, cz: 40, rx: 10, rz: 9, pines: 5, oaks: 1, seed: 41 },
    { cx: 65, cz: 25, rx: 9, rz: 8, pines: 4, oaks: 1, seed: 42 },
    { cx: -55, cz: -35, rx: 8, rz: 8, pines: 4, oaks: 0, seed: 43 },
    { cx: 60, cz: -60, rx: 9, rz: 7, pines: 3, oaks: 1, seed: 44 },
  ],
  rocks: [
    [-35, 45],
    [30, 40],
    [-45, -5],
    [50, 5],
    [-20, -50],
    [25, -65],
  ],
};

/** Locked placeholders until more holes are authored */
const PLACEHOLDERS: LevelDef[] = [
  {
    id: 3,
    name: "Ridge Line",
    par: 3,
    playable: false,
    tee: { x: 0, z: 0 },
    basket: { x: 0, z: 0 },
    hills: [],
    forests: [],
  },
  {
    id: 4,
    name: "Mist Hollow",
    par: 4,
    playable: false,
    tee: { x: 0, z: 0 },
    basket: { x: 0, z: 0 },
    hills: [],
    forests: [],
  },
  {
    id: 5,
    name: "Sky Reach",
    par: 3,
    playable: false,
    tee: { x: 0, z: 0 },
    basket: { x: 0, z: 0 },
    hills: [],
    forests: [],
  },
];

export const LEVELS: LevelDef[] = [LEVEL_1, LEVEL_2, ...PLACEHOLDERS, TEST_RANGE];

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
