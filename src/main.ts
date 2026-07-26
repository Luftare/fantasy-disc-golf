import { Game } from "./game/Game";
import { type LevelDef } from "./game/levels";
import { MainMenu } from "./ui/MainMenu";
import { PauseMenu } from "./ui/PauseMenu";
import { ResultModal } from "./ui/ResultModal";

/**
 * Block pinch / double-tap zoom on iOS Safari.
 * Double-tap zoom must be stopped on touchstart of the 2nd tap — touchend is too late.
 */
function lockViewportZoom() {
  let lastTouchEnd = 0;

  const blockGesture = (e: Event) => e.preventDefault();
  document.addEventListener("gesturestart", blockGesture, { passive: false });
  document.addEventListener("gesturechange", blockGesture, { passive: false });
  document.addEventListener("gestureend", blockGesture, { passive: false });

  document.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length > 1) {
        e.preventDefault();
        return;
      }
      if (Date.now() - lastTouchEnd <= 350) {
        e.preventDefault();
      }
    },
    { passive: false },
  );

  document.addEventListener(
    "touchend",
    () => {
      lastTouchEnd = Date.now();
    },
    { passive: true },
  );

  document.addEventListener(
    "touchmove",
    (e) => {
      if (e.touches.length > 1) e.preventDefault();
    },
    { passive: false },
  );
}

async function main() {
  lockViewportZoom();
  const canvas = document.getElementById("game-canvas") as HTMLCanvasElement;
  const loading = document.getElementById("loading")!;
  let game: Game | null = null;
  let starting = false;

  const returnToMenu = () => {
    game?.dispose();
    game = null;
    pauseMenu.hide();
    resultModal.hide();
    mainMenu.show();
  };

  const pauseMenu = new PauseMenu({
    onRestart: () => game?.restartLevel(),
    onBackToMenu: returnToMenu,
    onDropDisc: () => game?.dropDisc(),
  });

  const resultModal = new ResultModal({
    onBackToMenu: returnToMenu,
    onPlayAgain: () => game?.restartLevel(),
  });

  const startLevel = async (level: LevelDef) => {
    if (starting) return;
    starting = true;
    mainMenu.hide();
    loading.classList.remove("hidden");
    try {
      game?.dispose();
      game = await Game.create(canvas, level, {
        pauseMenu,
        resultModal,
        onExitToMenu: returnToMenu,
      });
      game.start();
    } catch (err) {
      console.error(err);
      mainMenu.show();
    } finally {
      loading.classList.add("hidden");
      starting = false;
    }
  };

  const mainMenu = new MainMenu({ onPlay: startLevel });
  mainMenu.show();
}

main().catch((err) => {
  console.error("Failed to start game", err);
});
