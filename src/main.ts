import { Engine } from "@babylonjs/core";
import { DEV_TOOLS } from "./debug/devTools";
import { Game } from "./game/Game";
import { SaveStore } from "./game/Save";
import { Prologue } from "./prologue/Prologue";

const canvas = document.getElementById("game") as HTMLCanvasElement;
const engine = new Engine(canvas, true, { stencil: true }, true);
const store = new SaveStore();
const game = new Game(engine, canvas, (data) => store.write(data));

/** Le dernier vol, avant une nouvelle partie. */
let prologue: Prologue | null = null;

engine.runRenderLoop(() => {
  const dt = engine.getDeltaTime() / 1000;
  if (!prologue) return game.update(dt);
  if (!game.paused) prologue.simulate(dt);
  prologue?.render(); // elle a pu se terminer à l'instant
});
window.addEventListener("resize", () => {
  engine.resize();
  game.onResize();
});

// Écran titre : reprendre la partie enregistrée, ou en commencer une nouvelle.
const title = document.getElementById("title")!;
const startText = title.querySelector(".start")!;
const newGame = document.getElementById("new-game") as HTMLButtonElement;
const found = await store.read();
const saved = found && game.canRestore(found) ? found : null;

function begin(save: typeof saved) {
  if (title.classList.contains("hidden")) return;
  title.classList.add("hidden");
  newGame.disabled = true;
  if (save) return game.start(save);
  prologue = new Prologue(engine, canvas, game.hud, game.sound, game.keyLabel, () => {
    prologue = null;
    game.start();
  });
}
if (saved) {
  startText.textContent = "Cliquer pour reprendre au feu de camp";
  newGame.hidden = false;
}
title.addEventListener("click", () => begin(saved));
newGame.addEventListener("click", (e) => {
  e.stopPropagation();
  // La partie enregistrée sera perdue : un seul clic ne suffit pas
  if (newGame.dataset.sure) return begin(null);
  newGame.dataset.sure = "1";
  newGame.textContent = "Effacer la partie en cours ? Cliquer encore pour confirmer";
});

// API de débogage et de tests : absente de la version publiée (le code est retiré à la compilation).
if (DEV_TOOLS) {
  const { installPlaytestApi } = await import("./debug/PlaytestApi");
  installPlaytestApi(game, () => prologue);
}
