import { test as base, expect, type Page } from "@playwright/test";
import type { PlaytestApi } from "../src/debug/PlaytestApi";

declare global {
  interface Window {
    playtest: PlaytestApi;
  }
}

/** Pilote du jeu : vraies entrées clavier/souris, horloge avancée à la main. */
export class GameDriver {
  readonly errors: string[] = [];

  constructor(readonly page: Page) {
    page.on("pageerror", (e) => this.errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && this.errors.push(m.text()));
  }

  /** Ouvre une nouvelle partie avec un hasard reproductible, passe le prologue et fige l'horloge. */
  async open(seed = 1) {
    await this.takeOff(seed);
    await this.skipFlight();
  }

  /** Passe le prologue, comme un joueur pressé. */
  async skipFlight() {
    await this.page.waitForFunction(() => !!window.playtest.flight());
    await this.page.keyboard.press("Enter");
    await this.page.waitForFunction(() => window.playtest.state().started);
  }

  /** Commence une nouvelle partie et s'arrête au début du prologue. */
  async takeOff(seed = 1) {
    await this.page.addInitScript((s) => {
      let a = s * 0x9e3779b9;
      Math.random = () => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }, seed);
    await this.load();
    const newGame = this.page.locator("#new-game");
    if (await newGame.isVisible()) {
      await newGame.click();
      await newGame.click();
    } else await this.page.locator("#title").click();
    await expect(this.page.locator("#title")).toHaveClass(/hidden/);
  }

  /** Charge la page (comme après une fermeture du navigateur) et s'arrête à l'écran titre. */
  async load() {
    await this.page.goto("/");
    await this.page.waitForFunction(() => !!window.playtest);
    await this.page.evaluate(() => window.playtest.pause());
  }

  call<T>(fn: (p: PlaytestApi) => T): Promise<T>;
  call<T, A>(fn: (p: PlaytestApi, arg: A) => T, arg: A): Promise<T>;
  call(fn: unknown, arg?: unknown): Promise<unknown> {
    return this.page.evaluate(
      ([src, a]) => (0, eval)(`(${src})`)(window.playtest, a),
      [String(fn), arg] as const,
    );
  }

  state() {
    return this.call((p) => p.state());
  }
  step(seconds: number) {
    return this.call((p, s) => p.step(s), seconds);
  }
  hours(h: number) {
    return this.call((p, x) => p.advanceHours(x), h);
  }
  teleport(x: number, z: number) {
    return this.call((p, [a, b]) => p.teleport(a, b), [x, z] as const);
  }
  setGauges(v: Parameters<PlaytestApi["setGauges"]>[0]) {
    return this.call((p, x) => p.setGauges(x), v);
  }
  setInventory(v: Parameters<PlaytestApi["setInventory"]>[0]) {
    return this.call((p, x) => p.setInventory(x), v);
  }

  /** Appuie sur une touche physique (KeyF…), puis laisse le jeu réagir. */
  async press(code: string) {
    await this.page.keyboard.press(code);
    await this.step(0.1);
  }
  async hold(code: string, seconds: number) {
    await this.page.keyboard.down(code);
    await this.step(seconds);
    await this.page.keyboard.up(code);
  }
  /** Clique sur un point du monde, comme un joueur. */
  async clickWorld(x: number, z: number, height = 0) {
    const at = await this.call((p, [a, b, h]) => p.screenPoint(a, b, h), [x, z, height] as const);
    await this.page.mouse.click(at.x, at.y);
  }

  message() {
    return this.page.locator("#message");
  }
  /** La bulle de dialogue. */
  speech() {
    return this.page.locator("#speech");
  }
  prompt() {
    return this.page.locator("#prompt");
  }
  gauge(label: string) {
    return this.page.locator(".gauge", { hasText: label });
  }
}

export const test = base.extend<{ game: GameDriver }>({
  game: async ({ page }, use, info) => {
    const game = new GameDriver(page);
    await game.open();
    await use(game);
    if (info.status === "passed") expect(game.errors, "erreurs dans la console").toEqual([]);
  },
});

export { expect };
