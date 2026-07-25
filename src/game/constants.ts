export type DiscStats = {
  /** Short stamp name printed on the disc */
  name: string;
  /** Type label shown under the disc in the bag */
  label: string;
  color: string;
  speed: number;
  glide: number;
  turn: number;
  fade: number;
};

/** Ported flight numbers from Luftare/frisbee-golf-demo */
export const DISCS = {
  stableDriver: {
    name: "Northwind",
    label: "Stable Driver",
    color: "#c0f",
    speed: 13,
    glide: 4,
    turn: -1,
    fade: 4,
  },
  unstableDriver: {
    name: "Wildfire",
    label: "Unstable Driver",
    color: "#f52",
    speed: 12,
    glide: 4,
    turn: -2,
    fade: 3,
  },
  midrange: {
    name: "Compass",
    label: "Midrange",
    color: "#2fa",
    speed: 5,
    glide: 4,
    turn: 0,
    fade: 2,
  },
  putter: {
    name: "Anchor",
    label: "Putter",
    color: "#755",
    speed: 2,
    glide: 3,
    turn: 0,
    fade: 1,
  },
} as const satisfies Record<string, DiscStats>;

export const DEFAULT_DISC = DISCS.stableDriver;

/** Disc mesh / collider scale from the demo */
export const DISC_RADIUS = 0.2;
export const DISC_HEIGHT = 0.03;

/** Throw power curve from frisbee-thrower */
export const MAX_THROW_VELOCITY = 22;
/** Spin around disc normal on release (rad/s) — gyroscopic stability */
export const THROW_SPIN = 28;
export const HOLD_DISTANCE = 1.3;
export const HOLD_Y_OFFSET = -0.3;
export const PLAYER_EYE_HEIGHT = 1.6;
export const PLAYER_MOVE_SPEED = 4.5;
export const LOOK_SENSITIVITY = 1.4;
export const MOUSE_LOOK_SENSITIVITY = 0.0022;

/** Movement radius around tee / lie after pickup (meters) */
export const LIE_RADIUS = 1;
/** Distance at which the pick-up button appears (meters) */
export const PICKUP_RADIUS = 1;
/** Disc is OB once its altitude is this far below sampled ground */
export const OOB_BELOW_GROUND = 0.3;
