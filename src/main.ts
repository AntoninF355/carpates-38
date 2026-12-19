import { Engine } from "@babylonjs/core";
import { DEV_TOOLS } from "./debug/devTools";
import { Game } from "./game/Game";

const canvas = document.getElementById("game") as HTMLCanvasElement;
const engine = new Engine(canvas, true, { stencil: true }, true);
const game = new Game(engine, canvas);

engine.runRenderLoop(() => game.update(engine.getDeltaTime() / 1000));
window.addEventListener("resize", () => {
  engine.resize();
  game.onResize();
});

const title = document.getElementById("title")!;
title.addEventListener("click", () => {
  title.classList.add("hidden");
  game.start();
});

// API de débogage et de tests : absente de la version publiée (le code est retiré à la compilation).
if (DEV_TOOLS) {
  const { installPlaytestApi } = await import("./debug/PlaytestApi");
  installPlaytestApi(game);
}
