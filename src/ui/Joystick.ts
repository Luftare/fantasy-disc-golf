export type StickAxes = { x: number; y: number };

/**
 * Virtual joystick — tracks a single pointer within a DOM element.
 * Output axes are in [-1, 1].
 */
export class Joystick {
  readonly axes: StickAxes = { x: 0, y: 0 };
  private activeId: number | null = null;
  private readonly knob: HTMLElement;
  private readonly maxTravel: number;

  constructor(
    private readonly el: HTMLElement,
    maxTravel = 42,
  ) {
    this.knob = el.querySelector(".joystick__knob")!;
    this.maxTravel = maxTravel;

    // iOS Safari double-tap zoom: touchend preventDefault is required on the control.
    // Do not preventDefault all touchstarts — that can suppress pointer events.
    el.addEventListener("touchend", this.killBrowserZoom, { passive: false });
    el.addEventListener("touchcancel", this.killBrowserZoom, { passive: false });
    el.addEventListener("touchmove", this.killBrowserZoom, { passive: false });

    el.addEventListener("pointerdown", this.onDown);
    window.addEventListener("pointermove", this.onMove);
    window.addEventListener("pointerup", this.onUp);
    window.addEventListener("pointercancel", this.onUp);
  }

  private readonly killBrowserZoom = (e: TouchEvent) => {
    e.preventDefault();
  };

  private onDown = (e: PointerEvent) => {
    if (this.activeId !== null) return;
    this.activeId = e.pointerId;
    this.el.setPointerCapture?.(e.pointerId);
    this.updateFromEvent(e);
  };

  private onMove = (e: PointerEvent) => {
    if (e.pointerId !== this.activeId) return;
    this.updateFromEvent(e);
  };

  private onUp = (e: PointerEvent) => {
    if (e.pointerId !== this.activeId) return;
    this.activeId = null;
    this.axes.x = 0;
    this.axes.y = 0;
    this.knob.style.transform = "translate(0px, 0px)";
  };

  private updateFromEvent(e: PointerEvent) {
    const rect = this.el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = e.clientX - cx;
    let dy = e.clientY - cy;
    const len = Math.hypot(dx, dy) || 1;
    const clamped = Math.min(len, this.maxTravel);
    dx = (dx / len) * clamped;
    dy = (dy / len) * clamped;
    this.axes.x = dx / this.maxTravel;
    this.axes.y = dy / this.maxTravel;
    this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
  }

  dispose() {
    this.el.removeEventListener("touchend", this.killBrowserZoom);
    this.el.removeEventListener("touchcancel", this.killBrowserZoom);
    this.el.removeEventListener("touchmove", this.killBrowserZoom);
    this.el.removeEventListener("pointerdown", this.onDown);
    window.removeEventListener("pointermove", this.onMove);
    window.removeEventListener("pointerup", this.onUp);
    window.removeEventListener("pointercancel", this.onUp);
  }
}
