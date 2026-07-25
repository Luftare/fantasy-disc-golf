import type { DiscStats } from "../game/constants";

type DiscBagOptions = {
  discs: DiscStats[];
  selected: DiscStats;
  onSelect: (disc: DiscStats, index: number) => void;
  canSelect?: () => boolean;
};

const SPREAD_MS = 450;

/**
 * Touch-friendly disc bag: tap the stack to spread discs across the screen,
 * tap a disc to select and tuck the others back into the bag.
 */
export class DiscBag {
  private readonly root: HTMLElement;
  private readonly stack: HTMLElement;
  private readonly hint: HTMLElement;
  private readonly stage: HTMLElement;
  private selectedIndex: number;
  private open = false;
  private closeTimer = 0;

  constructor(private readonly options: DiscBagOptions) {
    this.root = document.getElementById("disc-bag")!;
    this.stack = this.root.querySelector(".disc-bag__stack")!;
    this.hint = this.root.querySelector(".disc-bag__hint")!;
    this.stage = this.root.querySelector(".disc-bag__stage")!;
    this.selectedIndex = Math.max(
      0,
      options.discs.findIndex((d) => d === options.selected),
    );

    this.build();
    this.stage.addEventListener("click", this.onStageClick);
    window.addEventListener("keydown", this.onKeyDown);
  }

  setSelected(index: number) {
    this.selectedIndex = index;
    this.syncSelected();
  }

  setEnabled(enabled: boolean) {
    this.root.classList.toggle("is-disabled", !enabled);
    if (!enabled) this.close();
  }

  private build() {
    this.stack.replaceChildren();
    const n = this.options.discs.length;

    this.options.discs.forEach((disc, i) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "disc-bag__disc";
      btn.style.setProperty("--i", String(i));
      btn.style.setProperty("--n", String(n));
      btn.style.setProperty("--col", String(i % 2));
      btn.style.setProperty("--row", String(Math.floor(i / 2)));
      btn.style.setProperty("--disc-color", disc.color);
      // Speed 2 → thin rim, speed 13 → thick rim (in px when open)
      const rimCollapsed = 1.5 + (disc.speed / 14) * 2;
      const rimOpen = 3 + (disc.speed / 14) * 7;
      btn.style.setProperty("--rim-collapsed", `${rimCollapsed.toFixed(2)}px`);
      btn.style.setProperty("--rim-open", `${rimOpen.toFixed(2)}px`);
      // Stable pseudo-random stamp angle per disc (−32°…32°)
      const stampRot = ((i * 67 + disc.name.length * 13) % 65) - 32;
      btn.style.setProperty("--stamp-rot", `${stampRot}deg`);
      btn.setAttribute("aria-label", disc.label);
      btn.dataset.index = String(i);

      btn.innerHTML = `
        <span class="disc-bag__rim" aria-hidden="true"></span>
        <span class="disc-bag__face" aria-hidden="true">
          <span class="disc-bag__stamp">
            <span class="disc-bag__stamp-name">${disc.name}</span>
            <span class="disc-bag__stamp-nums" aria-label="${disc.speed} ${disc.glide} ${disc.turn} ${disc.fade}">
              <span class="disc-bag__stamp-num">${disc.speed}</span>
              <span class="disc-bag__stamp-num">${disc.glide}</span>
              <span class="disc-bag__stamp-num">${disc.turn}</span>
              <span class="disc-bag__stamp-num">${disc.fade}</span>
            </span>
          </span>
        </span>
        <span class="disc-bag__info">
          <span class="disc-bag__type">${disc.label}</span>
        </span>
      `;

      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.onDiscTap(i);
      });

      this.stack.appendChild(btn);
    });

    this.syncSelected();
  }

  private onDiscTap(index: number) {
    if (this.options.canSelect && !this.options.canSelect()) return;
    if (this.root.classList.contains("is-closing")) return;

    if (!this.open) {
      this.openBag();
      return;
    }

    this.selectedIndex = index;
    this.syncSelected();
    this.options.onSelect(this.options.discs[index], index);
    this.close();
  }

  private openBag() {
    if (this.options.canSelect && !this.options.canSelect()) return;
    window.clearTimeout(this.closeTimer);
    this.root.classList.remove("is-closing");
    this.open = true;
    this.root.classList.add("is-open");
    this.root.setAttribute("aria-expanded", "true");
  }

  private close() {
    if (!this.open && !this.root.classList.contains("is-closing")) return;
    this.open = false;
    this.root.classList.remove("is-open");
    this.root.classList.add("is-closing");
    this.root.setAttribute("aria-expanded", "false");
    this.syncSelected();

    window.clearTimeout(this.closeTimer);
    this.closeTimer = window.setTimeout(() => {
      this.root.classList.remove("is-closing");
    }, SPREAD_MS);
  }

  private syncSelected() {
    for (const el of this.stack.children) {
      const i = Number((el as HTMLElement).dataset.index);
      el.classList.toggle("is-selected", i === this.selectedIndex);
    }
    this.hint.textContent = this.options.discs[this.selectedIndex].label;
  }

  private onStageClick = () => {
    if (this.open) this.close();
  };

  private onKeyDown = (e: KeyboardEvent) => {
    if (e.code === "Escape" && this.open) this.close();
  };

  dispose() {
    window.clearTimeout(this.closeTimer);
    this.stage.removeEventListener("click", this.onStageClick);
    window.removeEventListener("keydown", this.onKeyDown);
  }
}
