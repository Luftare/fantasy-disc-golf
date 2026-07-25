import { Game } from "./game/Game";

async function main() {
  const canvas = document.getElementById("game-canvas") as HTMLCanvasElement;
  const game = await Game.create(canvas);
  game.start();
}

main().catch((err) => {
  console.error("Failed to start game", err);
});
