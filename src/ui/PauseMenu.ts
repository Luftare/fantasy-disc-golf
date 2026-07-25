export type PauseMenuOptions = {
  onRestart: () => void;
  onBackToMenu: () => void;
  onDropDisc: () => void;
};

export class PauseMenu {
  private readonly root: HTMLElement;
  private readonly dropBtn: HTMLButtonElement;

  constructor(private readonly options: PauseMenuOptions) {
    this.root = document.getElementById("pause-modal")!;
    this.dropBtn = document.getElementById(
      "pause-drop",
    ) as HTMLButtonElement;
    document
      .getElementById("pause-restart")!
      .addEventListener("click", () => {
        this.hide();
        this.options.onRestart();
      });
    document
      .getElementById("pause-menu")!
      .addEventListener("click", () => {
        this.hide();
        this.options.onBackToMenu();
      });
    this.dropBtn.addEventListener("click", () => {
      this.hide();
      this.options.onDropDisc();
    });
    document
      .getElementById("pause-close")!
      .addEventListener("click", () => this.hide());
    this.root.addEventListener("click", (e) => {
      if (e.target === this.root) this.hide();
    });
  }

  get isOpen() {
    return !this.root.classList.contains("hidden");
  }

  /** Drop is only useful while holding a disc away from a free wander. */
  setDropEnabled(enabled: boolean) {
    this.dropBtn.disabled = !enabled;
    this.dropBtn.classList.toggle("is-disabled", !enabled);
  }

  show() {
    this.root.classList.remove("hidden");
    this.root.setAttribute("aria-hidden", "false");
  }

  hide() {
    this.root.classList.add("hidden");
    this.root.setAttribute("aria-hidden", "true");
  }

  toggle() {
    if (this.isOpen) this.hide();
    else this.show();
  }
}
