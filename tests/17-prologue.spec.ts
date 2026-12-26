import { test as base, expect } from "@playwright/test";
import { GameDriver } from "./game";

/** Ici, la partie s'arrête au début du prologue au lieu de le passer. */
const test = base.extend<{ game: GameDriver }>({
  game: async ({ page }, use, info) => {
    const game = new GameDriver(page);
    await game.takeOff();
    await use(game);
    if (info.status === "passed") expect(game.errors, "erreurs dans la console").toEqual([]);
  },
});

const fly = (game: GameDriver, seconds: number) => game.call((p, s) => p.fly(s), seconds);
const flight = async (game: GameDriver) => (await game.call((p) => p.flight()))!;
const hint = (game: GameDriver) => game.page.locator("#flight-hint");

async function holdFor(game: GameDriver, key: string, seconds: number) {
  await game.page.keyboard.down(key);
  await fly(game, seconds);
  const f = await flight(game);
  await game.page.keyboard.up(key);
  return f;
}

test.describe("17. Le prologue", () => {
  test("une nouvelle partie commence en vol, sans l'interface de survie", async ({ game }) => {
    await expect(game.page.locator("#black")).toHaveText("Décembre 1938, au-dessus des Carpates");
    expect((await game.state()).started).toBe(false);
    await expect(game.page.locator("#gauges")).toBeHidden();
    await expect(game.page.locator("#bottom")).toBeHidden();
    await fly(game, 5);
    await expect(game.page.locator("#black")).not.toHaveClass(/visible/);
    await expect(game.speech()).toContainText("Le soleil est déjà bas");
  });

  for (const [left, right, down, up] of [["KeyA", "KeyD", "KeyW", "KeyS"], ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]] as const) {
    test(`le manche répond : ${left}, ${right}, ${down}, ${up}`, async ({ game }) => {
      const start = await flight(game);
      const r = await holdFor(game, right, 2);
      expect(r.bank).toBeGreaterThan(0.4);
      expect(r.heading).toBeGreaterThan(start.heading + 0.05);
      const l = await holdFor(game, left, 3);
      expect(l.bank).toBeLessThan(-0.4);
      await fly(game, 4);
      const climb = await holdFor(game, up, 3);
      expect(climb.pitch).toBeGreaterThan(0.15);
      await fly(game, 3);
      const high = await flight(game);
      expect(high.altitude).toBeGreaterThan(start.altitude + 20);
      const dive = await holdFor(game, down, 3);
      expect(dive.pitch).toBeLessThan(-0.15);
      expect(dive.altitude).toBeLessThan(high.altitude);
    });
  }

  test("manche lâché, l'avion se remet à plat et tient son altitude", async ({ game }) => {
    await holdFor(game, "KeyD", 1.5);
    await fly(game, 5);
    const a = await flight(game);
    expect(Math.abs(a.bank)).toBeLessThan(0.08);
    await fly(game, 15);
    const b = await flight(game);
    expect(Math.abs(b.altitude - a.altitude)).toBeLessThan(40);
  });

  test("on ne peut ni s'écraser, ni monter sans fin, ni faire demi-tour", async ({ game }) => {
    const r = await game.call((p) => {
      const press = (code: string, on: boolean) => window.dispatchEvent(new KeyboardEvent(on ? "keydown" : "keyup", { code }));
      const extremes = (codes: string[], seconds: number) => {
        for (const c of codes) press(c, true);
        let lowest = Infinity;
        let highest = 0;
        let turn = 0;
        for (let t = 0; t < seconds && p.flight(); t += 0.5) {
          p.fly(0.5);
          const f = p.flight();
          if (!f) break;
          lowest = Math.min(lowest, f.altitude - f.ground);
          highest = Math.max(highest, f.altitude);
          turn = Math.max(turn, Math.abs(f.heading));
        }
        for (const c of codes) press(c, false);
        return { lowest, highest, turn };
      };
      return { dive: extremes(["KeyW", "KeyD"], 28), climb: extremes(["KeyS", "KeyA"], 28) };
    });
    expect(r.dive.lowest).toBeGreaterThan(44);
    expect(r.climb.highest).toBeLessThan(2950);
    expect(Math.max(r.dive.turn, r.climb.turn)).toBeLessThan(1.2);
  });

  test("le soleil se couche derrière les montagnes, jamais devant", async ({ game }) => {
    const r = await game.call((p) => {
      const hidden: { ground: number; sun: number }[] = [];
      let seen = 0;
      for (let z = 0; z < 6400; z += 200) {
        for (const [x, altitude] of [[-1200, 1650], [0, 1350], [0, 2000], [1200, 1650]]) {
          p.setFlight({ x, z, altitude, heading: 0 });
          p.fly(1 / 30);
          const s = p.towardSun()!;
          if (s.sun !== null) seen++;
          if (s.sun !== null && s.ground !== null) hidden.push({ ground: s.ground, sun: s.sun });
        }
      }
      return { seen, farthest: Math.max(...hidden.map((h) => h.ground)), hidden: hidden.length, inFront: hidden.filter((h) => h.sun < h.ground).length };
    });
    expect(r.seen).toBeGreaterThan(90);
    expect(r.farthest).toBeGreaterThan(4200); // sinon le test ne prouverait rien
    expect(r.inFront).toBe(0);
  });

  test("Lucien apprend les commandes : la consigne reste jusqu'à ce qu'elle soit suivie", async ({ game }) => {
    await fly(game, 11);
    await expect(hint(game)).toContainText("incliner à droite");
    await expect(game.speech()).toContainText("Incline un peu à droite");
    await holdFor(game, "KeyD", 2);
    await expect(hint(game)).toBeHidden();
    await fly(game, 4);
    await expect(hint(game)).toContainText("incliner à gauche");
    await holdFor(game, "KeyA", 3);
    await fly(game, 3);
    await expect(hint(game)).toContainText("tirer, monter");
    await holdFor(game, "KeyS", 3);
    await expect(hint(game)).toBeHidden();
  });

  test("Lucien prévient une fois quand l'avion s'écarte de la vallée", async ({ game }) => {
    const said = await game.call((p) => {
      let count = 0;
      let before = "";
      for (let t = 0; t < 400 && p.flight(); t++) {
        if (p.flight()!.step >= 4) p.setFlight({ heading: 0.9 });
        p.fly(0.25);
        const s = p.texts().speech;
        if (s !== before && s.includes("Reviens au cap")) count++;
        before = s;
      }
      return count;
    });
    expect(said).toBe(1);
  });

  test("sans rien toucher, le vol va au bout et la partie commence près du feu", async ({ game }) => {
    const r = await game.call((p) => {
      const lines = new Set<string>();
      let t = 0;
      for (; p.flight() && t < 200; t += 0.5) {
        p.fly(0.5);
        lines.add(p.texts().speech);
      }
      return { t, lines: [...lines].join("\n"), black: document.getElementById("black")!.textContent };
    });
    expect(r.t).toBeGreaterThan(50);
    expect(r.t).toBeLessThan(120);
    expect(r.lines).toContain("Un type en manteau gris");
    expect(r.lines).toMatch(/Henri«\s*On la remet à l'aérodrome/);
    expect(r.black).toContain("Le blizzard les prit");
    await game.step(0.1);
    const s = await game.state();
    expect(s.started).toBe(true);
    expect(s.time.hour).toBeLessThan(9.1);
    await expect(game.page.locator("#black")).not.toHaveClass(/visible/);
    await expect(game.page.locator("#gauges")).toBeVisible();
    await expect(game.page.locator("#flight")).toBeHidden();
  });

  test("le bouton passe le prologue, et les touches de vol ne font pas agir Henri", async ({ game }) => {
    await game.page.keyboard.press("KeyV");
    await game.page.locator("#skip-flight").click();
    await game.page.waitForFunction(() => window.playtest.state().started);
    expect(await game.call((p) => p.flight())).toBeNull();
    const s = await game.state();
    expect(s.sleeping).toBe(false);
    await game.hold("KeyW", 1);
    const after = await game.state();
    expect(Math.hypot(after.player.x - s.player.x, after.player.z - s.player.z)).toBeGreaterThan(1);
  });

  test("reprendre une partie enregistrée ne rejoue pas le prologue", async ({ game }) => {
    await game.skipFlight();
    await expect(game.page.locator("#saved")).toHaveClass(/show/);
    await game.load();
    await game.page.locator("#title h1").click();
    await game.page.waitForFunction(() => window.playtest.state().started);
    expect(await game.call((p) => p.flight())).toBeNull();
  });
});
