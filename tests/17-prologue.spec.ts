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
      for (; p.flight() && t < 250; t += 0.5) {
        p.fly(0.5);
        lines.add(p.texts().speech);
      }
      return { t, lines: [...lines].join("\n"), black: document.getElementById("black")!.textContent };
    });
    expect(r.t).toBeGreaterThan(160);
    expect(r.t).toBeLessThan(205);
    expect(r.lines).toContain("Un type en manteau gris");
    expect(r.lines).toContain("Quoi qu'il arrive, la sacoche");
    expect(r.lines).toMatch(/Henri«\s*On la remet à l'aérodrome/);
    expect(r.lines).toContain("Ne la donne à personne");
    expect(r.black).toBe("Henri prit la sacoche, et fit du feu.");
    await game.step(0.1);
    const s = await game.state();
    expect(s.started).toBe(true);
    expect(s.time.hour).toBeLessThan(9.1);
    await expect(game.page.locator("#black")).not.toHaveClass(/visible/);
    await expect(game.page.locator("#gauges")).toBeVisible();
    await expect(game.page.locator("#flight")).toBeHidden();
  });

  test("la tempête monte peu à peu, puis bouche la vue", async ({ game }) => {
    await fly(game, 45);
    expect(await flight(game)).toMatchObject({ front: 0, storm: null });
    await fly(game, 27);
    const far = await flight(game);
    expect(far.front).toBeGreaterThan(0.1);
    expect(far.view).toBeGreaterThan(5000);
    await game.call((p) => p.storm("entrée"));
    await fly(game, 5);
    expect((await flight(game)).view).toBeLessThan(400);
  });

  test("les cadrans disent vrai par beau temps, puis se dérèglent un par un", async ({ game }) => {
    const gap = async () => {
      const f = await flight(game);
      return { bank: Math.abs(f.readings.bank - f.bank), altitude: Math.abs(f.readings.altitude - f.altitude), heading: Math.abs(f.readings.heading - f.heading) };
    };
    await holdFor(game, "KeyD", 2);
    expect(await gap()).toEqual({ bank: 0, altitude: 0, heading: 0 });
    await game.call((p) => p.storm("horizon"));
    await fly(game, 5);
    const first = await gap();
    expect(first.bank).toBeGreaterThan(0.3);
    expect(first.altitude).toBeGreaterThan(200);
    await game.call((p) => p.storm("boussole"));
    await fly(game, 5);
    expect((await gap()).heading).toBeLessThan(0.1); // au deuxième doute, la boussole dit encore vrai
    await game.call((p) => p.storm("affolée"));
    await fly(game, 3);
    expect((await gap()).heading).toBeGreaterThan(2);
  });

  // Chaque doute : le geste qui suit Lucien, celui qui suit l'instrument, et ce que dit la trouée
  for (const [doubt, lucien, other, right, wrong] of [
    ["horizon", null, "KeyA", "On était droits", "Redresse"],
    ["boussole", "KeyA", null, "Je me suis trompé", "Tu as bien fait"],
    ["altimètre", "KeyS", null, "On passe", "TIRE"],
  ] as const) {
    test(`le doute « ${doubt} » : la réplique dépend de qui on croit, et on s'en sort toujours`, async ({ game }) => {
      for (const [key, trusted, says] of [[lucien, true, right], [other, false, wrong]] as const) {
        await game.call((p, d) => p.storm(d), doubt);
        await fly(game, 0.1);
        await expect(hint(game)).toContainText("Qui croire");
        if (key) await game.page.keyboard.down(key);
        await fly(game, 7.1);
        if (key) await game.page.keyboard.up(key);
        expect((await flight(game)).choices[doubt]).toBe(trusted);
        await fly(game, 1.2);
        await expect(game.speech()).toContainText(says);
        await expect(hint(game)).toBeHidden();
        if (doubt === "horizon") { // la trouée montre l'erreur : le cadran penche encore
          const f = await flight(game);
          expect(f.readings.bank - f.bank).toBeGreaterThan(0.3);
        }
        const lowest = await game.call((p) => {
          let low = Infinity;
          for (let i = 0; i < 40; i++) {
            p.fly(0.1);
            const f = p.flight()!;
            low = Math.min(low, f.altitude - f.ground);
          }
          return low;
        });
        expect(lowest).toBeGreaterThan(44);
      }
    });
  }

  test("la crête : tirer la franchit, la vue bouchée cache les changements de lieu", async ({ game }) => {
    const jumps = await game.call((p) => {
      p.storm("mur");
      const seen: number[] = [];
      let before = p.flight()!;
      while (p.flight() && !p.flight()!.crashed) {
        p.fly(1 / 30);
        const f = p.flight()!;
        if (Math.hypot(f.x - before.x, f.z - before.z) > 20) seen.push(Math.max(before.view, f.view));
        before = f;
      }
      return seen;
    });
    expect(jumps.length).toBe(4);
    for (const view of jumps) expect(view).toBeLessThan(420);
  });

  test("la chute : le manche ne répond plus, et la fin est la même en tirant ou non", async ({ game }) => {
    for (const pull of [false, true]) {
      const r = await game.call((p, on) => {
        window.dispatchEvent(new KeyboardEvent(on ? "keydown" : "keyup", { code: "KeyS" }));
        p.storm("moteur");
        p.fly(1);
        const start = p.flight()!.grip;
        let t = 1;
        let early = Infinity;
        for (; !p.flight()!.crashed && t < 30; t += 0.1) {
          p.fly(0.1);
          const f = p.flight()!;
          if (!f.crashed) early = f.altitude - f.ground;
        }
        return { start, end: p.flight()!.grip, t, early, sounds: p.sounds("crash").length };
      }, pull);
      expect(r.start).toBeGreaterThan(0.8);
      expect(r.end).toBe(0);
      expect(r.t).toBeGreaterThan(14);
      expect(r.t).toBeLessThan(16);
      expect(r.early).toBeLessThan(40); // l'écran devient noir à hauteur des arbres
      if (!pull) {
        await fly(game, 0.1);
        await expect(game.page.locator("#black")).toHaveClass(/visible/);
        await game.skipFlight();
        await game.load(); // on recommence, en tirant cette fois
        await game.takeOff();
      }
    }
  });

  test("dans l'épave, Lucien parle, tend la sacoche, puis meurt à côté d'Henri", async ({ game }) => {
    await game.call((p) => p.storm("moteur"));
    await fly(game, 15.2);
    expect(await flight(game)).toMatchObject({ crashed: true, farewell: "noir" });
    await expect(game.page.locator("#black")).toHaveClass(/visible/);
    await fly(game, 7);
    await expect(game.page.locator("#black")).not.toHaveClass(/visible/);
    await expect(game.speech()).toContainText("tu m'entends");

    // Chaque réplique est affichée au-dessus de Lucien, dans l'écran
    const seen = await game.call((p) => {
      const boxes: { text: string; alive: boolean; left: number; right: number; top: number; bottom: number }[] = [];
      for (let t = 0; t < 60 && p.flight(); t += 0.25) {
        p.fly(0.25);
        const el = document.getElementById("speech")!;
        const f = p.flight();
        if (!f || !el.classList.contains("visible")) continue;
        const b = el.getBoundingClientRect();
        boxes.push({ text: el.textContent!, alive: f.lucienAlive, left: b.left, right: b.right, top: b.top, bottom: b.bottom });
      }
      return boxes;
    });
    for (const b of seen) {
      expect(b.left).toBeGreaterThanOrEqual(0);
      expect(b.right).toBeLessThanOrEqual(1280);
      expect(b.top).toBeGreaterThanOrEqual(0);
      expect(b.bottom).toBeLessThanOrEqual(720);
      if (b.text.startsWith("Lucien«")) expect(b.alive, b.text).toBe(true); // mort, il ne parle plus
    }
    const said = seen.map((b) => b.text).join("\n");
    expect(said).toContain("Prends-la, Henri");
    expect(seen.at(-1)!.text).toContain("Lucien ?… Lucien !");
    expect(seen.at(-1)!.alive).toBe(false);

    expect(await game.call((p) => p.flight())).toBeNull();
    expect((await game.state()).started).toBe(true);
  });

  test("on peut passer la scène de l'épave", async ({ game }) => {
    await game.call((p) => p.farewell());
    await fly(game, 12);
    await expect(game.speech()).toContainText("jambes");
    await game.skipFlight();
    await game.step(0.1);
    await expect(game.page.locator("#speech")).not.toHaveClass(/visible/);
    await expect(game.page.locator("#black")).not.toHaveClass(/visible/);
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
