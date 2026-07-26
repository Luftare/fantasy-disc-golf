import type { OverviewFocus } from "../game/holeOverview";

export type OverviewHudOptions = {
  onConfirm: () => void;
  onBack: () => void;
  onFocus: (focus: OverviewFocus) => void;
};

export class OverviewHud {
  private readonly root: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly metaEl: HTMLElement;
  private readonly teeBtn: HTMLButtonElement;
  private readonly basketBtn: HTMLButtonElement;
  private readonly onConfirmClick: () => void;
  private readonly onBackClick: () => void;
  private readonly onTeeClick: () => void;
  private readonly onBasketClick: () => void;

  constructor(private readonly options: OverviewHudOptions) {
    this.root = document.getElementById("overview-hud")!;
    this.titleEl = document.getElementById("overview-title")!;
    this.metaEl = document.getElementById("overview-meta")!;
    this.teeBtn = document.getElementById(
      "overview-focus-tee",
    ) as HTMLButtonElement;
    this.basketBtn = document.getElementById(
      "overview-focus-basket",
    ) as HTMLButtonElement;

    this.onConfirmClick = () => this.options.onConfirm();
    this.onBackClick = () => this.options.onBack();
    this.onTeeClick = () => this.options.onFocus("tee");
    this.onBasketClick = () => this.options.onFocus("basket");

    document
      .getElementById("overview-confirm")!
      .addEventListener("click", this.onConfirmClick);
    document
      .getElementById("overview-back")!
      .addEventListener("click", this.onBackClick);
    this.teeBtn.addEventListener("click", this.onTeeClick);
    this.basketBtn.addEventListener("click", this.onBasketClick);
  }

  show(opts: {
    name: string;
    hole: number;
    par: number;
    meta?: string;
  }) {
    this.titleEl.textContent = opts.name;
    this.metaEl.textContent =
      opts.meta ?? `Hole ${opts.hole} · Par ${opts.par}`;
    this.setFocus("tee");
    this.root.classList.remove("hidden");
    this.root.setAttribute("aria-hidden", "false");
  }

  setFocus(focus: OverviewFocus) {
    this.teeBtn.classList.toggle("is-active", focus === "tee");
    this.basketBtn.classList.toggle("is-active", focus === "basket");
    this.teeBtn.setAttribute("aria-pressed", String(focus === "tee"));
    this.basketBtn.setAttribute("aria-pressed", String(focus === "basket"));
  }

  hide() {
    this.root.classList.add("hidden");
    this.root.setAttribute("aria-hidden", "true");
  }

  get isOpen() {
    return !this.root.classList.contains("hidden");
  }

  dispose() {
    document
      .getElementById("overview-confirm")
      ?.removeEventListener("click", this.onConfirmClick);
    document
      .getElementById("overview-back")
      ?.removeEventListener("click", this.onBackClick);
    this.teeBtn.removeEventListener("click", this.onTeeClick);
    this.basketBtn.removeEventListener("click", this.onBasketClick);
  }
}
