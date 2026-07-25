import { Game } from "./game/Game";

/** Block pinch / double-tap zoom on iOS Safari. */
function lockViewportZoom() {
  const block = (e: Event) => e.preventDefault();
  document.addEventListener("gesturestart", block, { passive: false });
  document.addEventListener("gesturechange", block, { passive: false });
  document.addEventListener("gestureend", block, { passive: false });

  let lastTouchEnd = 0;
  document.addEventListener(
    "touchend",
    (e) => {
      const now = Date.now();
      if (now - lastTouchEnd <= 320) e.preventDefault();
      lastTouchEnd = now;
    },
    { passive: false },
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
