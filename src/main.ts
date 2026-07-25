import { Game } from "./game/Game";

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
      // Rapid second tap — prevent Safari's double-tap zoom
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
  const game = await Game.create(canvas);
  game.start();
}

main().catch((err) => {
  console.error("Failed to start game", err);
});
