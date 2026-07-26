import {
  LEVELS,
  isLevelUnlocked,
  loadProgress,
  type LevelDef,
} from "../game/levels";

export type MainMenuOptions = {
  onPlay: (level: LevelDef) => void;
};

export class MainMenu {
  private readonly root: HTMLElement;
  private readonly list: HTMLElement;

  constructor(private readonly options: MainMenuOptions) {
    this.root = document.getElementById("main-menu")!;
    this.list = document.getElementById("level-list")!;
    this.render();
  }

  show() {
    this.render();
    this.root.classList.remove("hidden");
    this.root.setAttribute("aria-hidden", "false");
  }

  hide() {
    this.root.classList.add("hidden");
    this.root.setAttribute("aria-hidden", "true");
  }

  private render() {
    const progress = loadProgress();
    this.list.replaceChildren();
    for (const level of LEVELS) {
      const unlocked = isLevelUnlocked(level.id, progress);
      const canPlay = unlocked && level.playable;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "level-card";
      btn.disabled = !canPlay;
      if (!unlocked) btn.classList.add("is-locked");
      else if (!level.playable) btn.classList.add("is-placeholder");

      const best = progress.best[String(level.id)];
      const isRange = level.mode === "range";
      const status = !unlocked
        ? "Locked"
        : !level.playable
          ? "Coming soon"
          : isRange
            ? "Practice"
            : best !== undefined
              ? `Best ${best}`
              : `Par ${level.par}`;

      const numLabel = isRange ? "∞" : String(level.id);
      btn.innerHTML = `
        <span class="level-card__num">${numLabel}</span>
        <span class="level-card__body">
          <span class="level-card__name">${level.name}</span>
          <span class="level-card__meta">${status}</span>
        </span>
      `;

      if (canPlay) {
        btn.addEventListener("click", () => this.options.onPlay(level));
      }
      this.list.appendChild(btn);
    }
  }
}
