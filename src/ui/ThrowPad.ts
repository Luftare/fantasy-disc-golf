export type ThrowResult = {
  /** Power 0–10, mapped from swipe speed */
  power: number;
  /** Nose pitch (demo frisbeeOrientation.x) */
  pitch: number;
  /** Hyzer/anhyzer roll (demo frisbeeOrientation.z); + = hyzer */
  roll: number;
  /** Normalized swipe speed for UI label (m/s equivalent display) */
  speedLabel: string;
  /** Path points in pad-local coords for thumbnail */
  path: { x: number; y: number }[];
  padWidth: number;
  padHeight: number;
};

type ThrowPadOptions = {
  onThrow: (result: ThrowResult) => void;
  onCancel: () => void;
};

/**
 * Swipe throw pad:
 * - start near disc at bottom center
 * - swipe upward; min travel 30% of pad height
 * - speed → throw power
 * - lateral offset → hyzer (left) / anhyzer (right)
 */
export class ThrowPad {
  private readonly overlay: HTMLElement;
  private readonly pad: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly cancelBtn: HTMLElement;

  private activeId: number | null = null;
  private path: { x: number; y: number; t: number }[] = [];
  private drawing = false;

  constructor(private readonly options: ThrowPadOptions) {
    this.overlay = document.getElementById("throw-overlay")!;
    this.pad = document.getElementById("throw-pad")!;
    this.canvas = document.getElementById(
      "throw-pad-canvas",
    ) as HTMLCanvasElement;
    this.ctx = this.canvas.getContext("2d")!;
    this.cancelBtn = document.getElementById("throw-cancel")!;

    this.cancelBtn.addEventListener("click", this.onCancelClick);
    this.pad.addEventListener("pointerdown", this.onDown);
    window.addEventListener("pointermove", this.onMove);
    window.addEventListener("pointerup", this.onUp);
    window.addEventListener("pointercancel", this.onUp);
  }

  open() {
    this.overlay.classList.remove("hidden");
    this.overlay.setAttribute("aria-hidden", "false");
    this.clearCanvas();
    this.resizeCanvas();
  }

  close() {
    this.overlay.classList.add("hidden");
    this.overlay.setAttribute("aria-hidden", "true");
    this.activeId = null;
    this.drawing = false;
    this.path = [];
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
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.floor(rect.width * dpr);
    this.canvas.height = Math.floor(rect.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private clearCanvas() {
    const rect = this.pad.getBoundingClientRect();
    this.ctx.clearRect(0, 0, rect.width || this.canvas.width, rect.height || this.canvas.height);
  }

  private localPoint(e: PointerEvent) {
    const rect = this.pad.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      t: performance.now(),
      width: rect.width,
      height: rect.height,
    };
  }

  private nearDiscStart(x: number, y: number, w: number, h: number) {
    const discX = w / 2;
    const discY = h - 28 - 9;
    return Math.hypot(x - discX, y - discY) < 56;
  }

  private onDown = (e: PointerEvent) => {
    if (this.activeId !== null || !this.isOpen()) return;
    const p = this.localPoint(e);
    if (!this.nearDiscStart(p.x, p.y, p.width, p.height)) return;
    this.activeId = e.pointerId;
    this.drawing = true;
    this.path = [{ x: p.x, y: p.y, t: p.t }];
    this.pad.setPointerCapture?.(e.pointerId);
    this.redraw();
    e.preventDefault();
  };

  private onMove = (e: PointerEvent) => {
    if (e.pointerId !== this.activeId || !this.drawing) return;
    const p = this.localPoint(e);
    this.path.push({ x: p.x, y: p.y, t: p.t });
    this.redraw();
  };

  private onUp = (e: PointerEvent) => {
    if (e.pointerId !== this.activeId || !this.drawing) return;
    this.drawing = false;
    this.activeId = null;
    this.finishStroke();
  };

  private redraw() {
    const rect = this.pad.getBoundingClientRect();
    this.clearCanvas();
    if (this.path.length < 2) return;

    this.ctx.lineCap = "round";
    this.ctx.lineJoin = "round";
    this.ctx.strokeStyle = "rgba(212, 240, 106, 0.95)";
    this.ctx.lineWidth = 4;
    this.ctx.beginPath();
    this.ctx.moveTo(this.path[0].x, this.path[0].y);
    for (let i = 1; i < this.path.length; i++) {
      this.ctx.lineTo(this.path[i].x, this.path[i].y);
    }
    this.ctx.stroke();

    // Direction guides
    this.ctx.strokeStyle = "rgba(255,255,255,0.08)";
    this.ctx.lineWidth = 1;
    this.ctx.beginPath();
    this.ctx.moveTo(rect.width * 0.5, rect.height - 40);
    this.ctx.lineTo(rect.width * 0.5, 40);
    this.ctx.moveTo(rect.width * 0.5, rect.height - 40);
    this.ctx.lineTo(rect.width * 0.18, 50);
    this.ctx.moveTo(rect.width * 0.5, rect.height - 40);
    this.ctx.lineTo(rect.width * 0.82, 50);
    this.ctx.stroke();
  }

  private finishStroke() {
    const rect = this.pad.getBoundingClientRect();
    if (this.path.length < 2) {
      this.clearCanvas();
      this.path = [];
      return;
    }

    const start = this.path[0];
    const end = this.path[this.path.length - 1];
    const dy = start.y - end.y; // positive = upward
    const dx = end.x - start.x;
    const minTravel = rect.height * 0.3;

    if (dy < minTravel) {
      // Reject — flash briefly then clear
      this.path = [];
      this.clearCanvas();
      return;
    }

    const dt = Math.max(16, end.t - start.t);
    // pixels per ms → map into power 1–10
    const speedPxPerMs = Math.hypot(dx, dy) / dt;
    // Tuned for finger swipes: ~0.4–2.5 px/ms typical
    const power = Math.min(10, Math.max(1, speedPxPerMs * 5.5));

    // Left swipe → hyzer (+roll, matches demo J); right → anhyzer
    const lateral = Math.max(-1, Math.min(1, dx / (rect.width * 0.45)));
    const roll = -lateral * 0.35;
    const pitch = Math.min(0.15, (dy / rect.height) * 0.12);

    const pathCopy = this.path.map(({ x, y }) => ({ x, y }));
    this.options.onThrow({
      power,
      pitch,
      roll,
      speedLabel: `${(power * 2.2).toFixed(1)} m/s`,
      path: pathCopy,
      padWidth: rect.width,
      padHeight: rect.height,
    });
  }

  private readonly onCancelClick = () => this.cancel();

  dispose() {
    this.cancelBtn.removeEventListener("click", this.onCancelClick);
    this.pad.removeEventListener("pointerdown", this.onDown);
    window.removeEventListener("pointermove", this.onMove);
    window.removeEventListener("pointerup", this.onUp);
    window.removeEventListener("pointercancel", this.onUp);
  }
}

export function drawThrowThumbnail(
  canvas: HTMLCanvasElement,
  path: { x: number; y: number }[],
  padWidth: number,
  padHeight: number,
) {
  const ctx = canvas.getContext("2d")!;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = "rgba(20, 36, 24, 1)";
  ctx.fillRect(0, 0, w, h);

  if (path.length < 2) return;

  const sx = w / padWidth;
  const sy = h / padHeight;
  ctx.strokeStyle = "#d4f06a";
  ctx.lineWidth = 2.5;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(path[0].x * sx, path[0].y * sy);
  for (let i = 1; i < path.length; i++) {
    ctx.lineTo(path[i].x * sx, path[i].y * sy);
  }
  ctx.stroke();

  // Disc start marker
  const last = path[0];
  ctx.fillStyle = "#c040ff";
  ctx.beginPath();
  ctx.ellipse(last.x * sx, last.y * sy, 6, 2.5, 0, 0, Math.PI * 2);
  ctx.fill();
}
