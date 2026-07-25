import { getThrowVelocity } from "../game/discFlight";
import { MAX_THROW_VELOCITY } from "../game/constants";

export type ThrowResult = {
  /** Power 0–10, mapped from swipe speed */
  power: number;
  /** Nose pitch (demo frisbeeOrientation.x) */
  pitch: number;
  /** Hyzer/anhyzer roll (demo frisbeeOrientation.z); + = hyzer */
  roll: number;
  /** Display speed string, e.g. "18.4 m/s" */
  speedLabel: string;
};

type ThrowPadOptions = {
  onThrow: (result: ThrowResult) => void;
  onCancel: () => void;
};

type Pt = { x: number; y: number; t: number };

/**
 * Drag throw pad:
 * - circular handle at bottom (must start there)
 * - dotted line from start → current finger
 * - live tilt disc + speed above the pad
 * - release commits if travel ≥ 30% of pad height
 */
export class ThrowPad {
  private readonly overlay: HTMLElement;
  private readonly pad: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly tiltCanvas: HTMLCanvasElement;
  private readonly liveSpeed: HTMLElement;
  private readonly discEl: HTMLElement;
  private readonly cancelBtn: HTMLElement;

  private activeId: number | null = null;
  private start: Pt | null = null;
  private current: Pt | null = null;
  private drawing = false;
  private padW = 0;
  private padH = 0;

  constructor(private readonly options: ThrowPadOptions) {
    this.overlay = document.getElementById("throw-overlay")!;
    this.pad = document.getElementById("throw-pad")!;
    this.canvas = document.getElementById(
      "throw-pad-canvas",
    ) as HTMLCanvasElement;
    this.ctx = this.canvas.getContext("2d")!;
    this.tiltCanvas = document.getElementById(
      "throw-tilt-canvas",
    ) as HTMLCanvasElement;
    this.liveSpeed = document.getElementById("throw-live-speed")!;
    this.discEl = document.getElementById("throw-disc")!;
    this.cancelBtn = document.getElementById("throw-cancel")!;

    this.cancelBtn.addEventListener("click", this.onCancelClick);
    this.overlay.addEventListener("pointerdown", this.onOverlayPointerDown);
    this.pad.addEventListener("pointerdown", this.onDown);
    window.addEventListener("pointermove", this.onMove);
    window.addEventListener("pointerup", this.onUp);
    window.addEventListener("pointercancel", this.onUp);
  }

  open() {
    this.overlay.classList.remove("hidden");
    this.overlay.setAttribute("aria-hidden", "false");
    this.start = null;
    this.current = null;
    this.drawing = false;
    this.activeId = null;
    this.discEl.classList.remove("is-dragging");
    this.resizeCanvas();
    this.clearCanvas();
    this.setLive(0, 0, null);
  }

  close() {
    this.overlay.classList.add("hidden");
    this.overlay.setAttribute("aria-hidden", "true");
    this.activeId = null;
    this.drawing = false;
    this.start = null;
    this.current = null;
    this.discEl.classList.remove("is-dragging");
    this.clearCanvas();
  }

  isOpen() {
    return !this.overlay.classList.contains("hidden");
  }

  private cancel() {
    this.close();
    this.options.onCancel();
  }

  private resizeCanvas() {
    const rect = this.pad.getBoundingClientRect();
    this.padW = rect.width;
    this.padH = rect.height;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.floor(rect.width * dpr);
    this.canvas.height = Math.floor(rect.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private clearCanvas() {
    this.ctx.clearRect(0, 0, this.padW || this.canvas.width, this.padH || this.canvas.height);
  }

  private localPoint(e: PointerEvent): Pt & { width: number; height: number } {
    const rect = this.pad.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      t: performance.now(),
      width: rect.width,
      height: rect.height,
    };
  }

  private handleCenter(w: number, h: number) {
    return { x: w / 2, y: h - 28 - 36 };
  }

  private nearHandle(x: number, y: number, w: number, h: number) {
    const c = this.handleCenter(w, h);
    return Math.hypot(x - c.x, y - c.y) < 48;
  }

  private onDown = (e: PointerEvent) => {
    if (this.activeId !== null || !this.isOpen()) return;
    const p = this.localPoint(e);
    if (!this.nearHandle(p.x, p.y, p.width, p.height)) return;
    this.activeId = e.pointerId;
    this.drawing = true;
    const origin = this.handleCenter(p.width, p.height);
    this.start = { x: origin.x, y: origin.y, t: p.t };
    this.current = { x: p.x, y: p.y, t: p.t };
    this.discEl.classList.add("is-dragging");
    this.pad.setPointerCapture?.(e.pointerId);
    this.redraw();
    e.preventDefault();
  };

  private onMove = (e: PointerEvent) => {
    if (e.pointerId !== this.activeId || !this.drawing || !this.start) return;
    const p = this.localPoint(e);
    this.current = { x: p.x, y: p.y, t: p.t };
    this.redraw();
  };

  private onUp = (e: PointerEvent) => {
    if (e.pointerId !== this.activeId || !this.drawing) return;
    this.drawing = false;
    this.activeId = null;
    this.discEl.classList.remove("is-dragging");
    this.finishStroke();
  };

  /** Shared throw math for live preview and commit. */
  private evaluate(start: Pt, end: Pt, w: number, h: number) {
    const dy = start.y - end.y;
    const dx = end.x - start.x;
    const minTravel = h * 0.03;
    const dt = Math.max(16, end.t - start.t);
    const speedPxPerMs = Math.hypot(dx, dy) / dt;
    const power = Math.min(10, Math.max(0.5, speedPxPerMs * 5.5));
    const lateral = Math.max(-1, Math.min(1, dx / (w * 0.45)));
    const roll = -lateral * 0.35;
    const pitch = Math.min(0.15, Math.max(0, (dy / h) * 0.12));
    const speedMs = getThrowVelocity(Math.min(10, Math.max(1, power)), MAX_THROW_VELOCITY);
    return {
      dy,
      dx,
      minTravel,
      valid: dy >= minTravel,
      power,
      roll,
      pitch,
      speedMs,
      speedLabel: `${speedMs.toFixed(1)} m/s`,
    };
  }

  private setLive(roll: number, speedMs: number, valid: boolean | null) {
    drawTiltDisc(this.tiltCanvas, roll, valid === false ? 0.45 : 1);
    if (valid === null) {
      this.liveSpeed.textContent = "Drag";
      this.liveSpeed.classList.remove("is-hot", "is-weak");
      return;
    }
    this.liveSpeed.textContent = `${speedMs.toFixed(1)} m/s`;
    this.liveSpeed.classList.toggle("is-hot", valid);
    this.liveSpeed.classList.toggle("is-weak", !valid);
  }

  private redraw() {
    this.clearCanvas();
    if (!this.start || !this.current) {
      this.setLive(0, 0, null);
      return;
    }

    const ev = this.evaluate(this.start, this.current, this.padW, this.padH);
    this.setLive(ev.roll, ev.speedMs, ev.valid);

    // Dotted aim line: start → current
    this.ctx.lineCap = "round";
    this.ctx.strokeStyle = ev.valid
      ? "rgba(212, 240, 106, 0.95)"
      : "rgba(238, 245, 234, 0.45)";
    this.ctx.lineWidth = 3;
    this.ctx.setLineDash([5, 9]);
    this.ctx.beginPath();
    this.ctx.moveTo(this.start.x, this.start.y);
    this.ctx.lineTo(this.current.x, this.current.y);
    this.ctx.stroke();
    this.ctx.setLineDash([]);

    // Finger marker
    this.ctx.fillStyle = ev.valid
      ? "rgba(212, 240, 106, 0.95)"
      : "rgba(238, 245, 234, 0.55)";
    this.ctx.beginPath();
    this.ctx.arc(this.current.x, this.current.y, 7, 0, Math.PI * 2);
    this.ctx.fill();
  }

  private finishStroke() {
    if (!this.start || !this.current) {
      this.clearCanvas();
      this.setLive(0, 0, null);
      this.start = null;
      this.current = null;
      return;
    }

    const ev = this.evaluate(this.start, this.current, this.padW, this.padH);
    this.start = null;
    this.current = null;

    if (!ev.valid) {
      this.clearCanvas();
      this.setLive(0, 0, null);
      return;
    }

    this.options.onThrow({
      power: Math.min(10, Math.max(1, ev.power)),
      pitch: ev.pitch,
      roll: ev.roll,
      speedLabel: ev.speedLabel,
    });
  }

  private readonly onCancelClick = () => this.cancel();

  /** Tap the dimmed backdrop (anything outside the pad) to dismiss. */
  private readonly onOverlayPointerDown = (e: PointerEvent) => {
    if (!this.isOpen() || this.drawing) return;
    const target = e.target as Node | null;
    if (!target) return;
    if (this.pad.contains(target) || this.cancelBtn.contains(target)) return;
    e.preventDefault();
    this.cancel();
  };

  dispose() {
    this.cancelBtn.removeEventListener("click", this.onCancelClick);
    this.overlay.removeEventListener("pointerdown", this.onOverlayPointerDown);
    this.pad.removeEventListener("pointerdown", this.onDown);
    window.removeEventListener("pointermove", this.onMove);
    window.removeEventListener("pointerup", this.onUp);
    window.removeEventListener("pointercancel", this.onUp);
  }
}

/** Tilted disc glyph for live pad + post-throw thumbnail. */
export function drawTiltDisc(
  canvas: HTMLCanvasElement,
  roll: number,
  alpha = 1,
  clear = true,
) {
  const ctx = canvas.getContext("2d")!;
  const w = canvas.width;
  const h = canvas.height;
  if (clear) ctx.clearRect(0, 0, w, h);

  const cx = w / 2;
  const cy = h / 2;
  const rx = w * 0.38;
  const ry = h * 0.14;

  ctx.save();
  ctx.translate(cx, cy);
  // Canvas Y is down; negate so left drag tips the glyph left (matches pad)
  ctx.rotate(-roll);
  ctx.globalAlpha = alpha;

  const discColor =
    getComputedStyle(document.documentElement).getPropertyValue("--disc").trim() ||
    "#c040ff";
  ctx.fillStyle = discColor;
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = "rgba(255,255,255,0.55)";
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = "rgba(255,255,255,0.35)";
  ctx.beginPath();
  ctx.ellipse(0, -ry * 0.15, rx * 0.35, ry * 0.35, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

/** Thumbnail after throw: tilt only (speed is a separate label). */
export function drawThrowThumbnail(canvas: HTMLCanvasElement, roll: number) {
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "rgba(20, 36, 24, 1)";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  drawTiltDisc(canvas, roll, 1, false);
}
