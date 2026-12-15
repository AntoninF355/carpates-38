import { Engine } from "@babylonjs/core";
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

// Accès depuis la console du navigateur pour déboguer.
(window as unknown as { game: Game }).game = game;
