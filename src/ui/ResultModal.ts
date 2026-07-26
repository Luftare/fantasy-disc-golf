export type ResultModalOptions = {
  onBackToMenu: () => void;
  onPlayAgain: () => void;
};

export class ResultModal {
  private readonly root: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly detailEl: HTMLElement;
  private readonly unlockEl: HTMLElement;

  constructor(private readonly options: ResultModalOptions) {
    this.root = document.getElementById("result-modal")!;
    this.titleEl = document.getElementById("result-title")!;
    this.detailEl = document.getElementById("result-detail")!;
    this.unlockEl = document.getElementById("result-unlock")!;
    document
      .getElementById("result-again")!
      .addEventListener("click", () => {
        this.hide();
        this.options.onPlayAgain();
      });
    document
      .getElementById("result-menu")!
      .addEventListener("click", () => {
        this.hide();
        this.options.onBackToMenu();
      });
  }

  show(opts: {
    title: string;
    detail: string;
    unlockNote?: string;
  }) {
    this.titleEl.textContent = opts.title;
    this.detailEl.textContent = opts.detail;
    if (opts.unlockNote) {
      this.unlockEl.textContent = opts.unlockNote;
      this.unlockEl.classList.remove("hidden");
    } else {
      this.unlockEl.textContent = "";
      this.unlockEl.classList.add("hidden");
    }
    this.root.classList.remove("hidden");
    this.root.setAttribute("aria-hidden", "false");
  }

  hide() {
    this.root.classList.add("hidden");
    this.root.setAttribute("aria-hidden", "true");
  }

  get isOpen() {
    return !this.root.classList.contains("hidden");
  }
}
