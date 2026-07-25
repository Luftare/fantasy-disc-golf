import * as THREE from "three";
import {
  LOOK_SENSITIVITY,
  MOUSE_LOOK_SENSITIVITY,
  PLAYER_EYE_HEIGHT,
  PLAYER_MOVE_SPEED,
} from "../game/constants";
import type { StickAxes } from "./Joystick";

export class PlayerControls {
  private _yaw = 0;
  private _pitch = 0;

  private readonly keys = new Set<string>();
  private fHeld = false;
  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly onKeyUp: (e: KeyboardEvent) => void;
  private readonly onMouseMove: (e: MouseEvent) => void;

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly position: THREE.Vector3,
  ) {
    this.position.set(0, PLAYER_EYE_HEIGHT, 4);
    this.camera.position.copy(this.position);
    this.camera.rotation.order = "YXZ";

    this.onKeyDown = (e) => {
      this.keys.add(e.code);
      if (e.code === "KeyF") this.fHeld = true;
    };
    this.onKeyUp = (e) => {
      this.keys.delete(e.code);
      if (e.code === "KeyF") this.fHeld = false;
    };
    this.onMouseMove = (e) => {
      if (!this.fHeld) return;
      this._yaw -= e.movementX * MOUSE_LOOK_SENSITIVITY;
      this._pitch -= e.movementY * MOUSE_LOOK_SENSITIVITY;
      this._pitch = Math.max(-1.2, Math.min(1.2, this._pitch));
    };

    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("mousemove", this.onMouseMove);
  }

  get yawAngle() {
    return this._yaw;
  }

  get pitchAngle() {
    return this._pitch;
  }

  setPose(x: number, y: number, z: number, yaw: number, pitch = 0) {
    this.position.set(x, y, z);
    this._yaw = yaw;
    this._pitch = pitch;
    this.camera.position.copy(this.position);
    this.camera.rotation.set(this._pitch, this._yaw, 0);
  }

  /** Face a world XZ target from the current position. */
  faceToward(tx: number, tz: number) {
    this._yaw = Math.atan2(-(tx - this.position.x), -(tz - this.position.z));
    this._pitch = 0;
    this.camera.rotation.set(this._pitch, this._yaw, 0);
  }

  update(
    dt: number,
    moveStick: StickAxes,
    lookStick: StickAxes,
    locked: boolean,
  ) {
    // Looking is always allowed; `locked` only freezes locomotion
    this._yaw -= lookStick.x * LOOK_SENSITIVITY * dt;
    this._pitch -= lookStick.y * LOOK_SENSITIVITY * dt;
    this._pitch = Math.max(-1.2, Math.min(1.2, this._pitch));

    if (!locked) {
      let mx = moveStick.x;
      let mz = moveStick.y;

      if (this.keys.has("KeyW") || this.keys.has("ArrowUp")) mz -= 1;
      if (this.keys.has("KeyS") || this.keys.has("ArrowDown")) mz += 1;
      if (this.keys.has("KeyA") || this.keys.has("ArrowLeft")) mx -= 1;
      if (this.keys.has("KeyD") || this.keys.has("ArrowRight")) mx += 1;

      const len = Math.hypot(mx, mz);
      if (len > 1) {
        mx /= len;
        mz /= len;
      }

      if (len > 0.001) {
        const sin = Math.sin(this._yaw);
        const cos = Math.cos(this._yaw);
        this.position.x += (mx * cos + mz * sin) * PLAYER_MOVE_SPEED * dt;
        this.position.z += (-mx * sin + mz * cos) * PLAYER_MOVE_SPEED * dt;
      }
    }

    this.camera.position.copy(this.position);
    this.camera.rotation.set(this._pitch, this._yaw, 0);
  }

  dispose() {
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("mousemove", this.onMouseMove);
  }
}
