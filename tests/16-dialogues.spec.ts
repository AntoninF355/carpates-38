import { expect, test, type GameDriver } from "./game";

/** Vasile vient d'aborder Henri devant la cabane et prononce sa première phrase. */
async function meeting(game: GameDriver, from: readonly [number, number] = [-90, 0]) {
  await game.call((p, [x, z]) => {
    p.setHour(14.95);
    p.teleport(x, z);
    for (let i = 0; i < 900 && !p.texts().speech; i++) p.step(0.1);
  }, from);
  await expect(game.speech()).toHaveClass(/visible/);
}

/** Rectangles à l'écran de la bulle, du bas de l'interface, et positions des deux personnages. */
function layout(game: GameDriver) {
  return game.call((p) => {
    const box = (id: string) => {
      const r = document.getElementById(id)!.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    };
    const s = p.state();
    const v = s.story.vasile!;
    return {
      bubble: box("speech"), hud: box("bottom"), gauges: box("gauges"),
      away: document.getElementById("speech")!.classList.contains("away"),
      vasile: p.screenPoint(v.x, v.z, 1), henri: p.screenPoint(s.player.x, s.player.z, 1),
    };
  });
}

const inside = (p: { x: number; y: number }, r: { left: number; right: number; top: number; bottom: number }) =>
  p.x > r.left && p.x < r.right && p.y > r.top && p.y < r.bottom;

test.describe("16. Dialogues", () => {
  test("Vasile parle dans une bulle à son nom, pas dans les indications du jeu", async ({ game }) => {
    await meeting(game);
    await expect(game.speech().locator(".name")).toHaveText("Vasile");
    await expect(game.speech().locator(".text")).toContainText("Un aviateur, vivant !");
    await expect(game.message()).not.toContainText("aviateur");
  });

  test("une alerte de loups s'affiche sans remplacer ni raccourcir la phrase", async ({ game }) => {
    await meeting(game);
    const r = await game.call((p) => {
      const line = p.texts().speech;
      p.spawnWolves(2);
      const { x, z } = p.state().player;
      p.setWolf(0, { x: x + 9, z });
      let together = false;
      let seconds = 0;
      for (; p.texts().speech === line && seconds < 10; seconds += 0.1) {
        p.step(0.1);
        const t = p.texts();
        together ||= t.speech === line && /loup/i.test(t.message);
      }
      return { together, seconds };
    });
    expect(r.together).toBe(true);
    expect(r.seconds).toBeGreaterThan(3.5);
  });

  for (const [name, x, z] of [["devant la cabane", -90, 0], ["au camp", 4, 3], ["dans la forêt", -75, -15]] as const) {
    test(`${name}, la bulle est près de Vasile sans cacher les personnages ni l'interface`, async ({ game }) => {
      await meeting(game, [x, z]);
      const l = await layout(game);
      expect(inside(l.vasile, l.bubble)).toBe(false);
      expect(inside(l.henri, l.bubble)).toBe(false);
      expect(l.bubble.bottom).toBeLessThan(l.hud.top);
      expect(l.bubble.top).toBeGreaterThan(l.gauges.bottom);
      expect(l.vasile.x).toBeGreaterThan(l.bubble.left);
      expect(l.vasile.x).toBeLessThan(l.bubble.right);
    });
  }

  test("la bulle passe sous Vasile quand elle cacherait Henri", async ({ game }) => {
    await meeting(game);
    // Henri de l'autre côté de Vasile, juste au-dessus de lui à l'écran
    await game.call((p) => {
      const v = p.state().story.vasile!;
      const up = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]
        .map(([a, b]) => ({ x: v.x + a * 2, z: v.z + b * 2 }))
        .sort((a, b) => p.screenPoint(a.x, a.z).y - p.screenPoint(b.x, b.z).y)[0];
      p.teleport(up.x, up.z);
    });
    const l = await layout(game);
    expect(l.henri.y).toBeLessThan(l.vasile.y);
    expect(l.bubble.top).toBeGreaterThan(l.vasile.y);
    expect(l.bubble.bottom).toBeLessThan(l.hud.top);
  });

  test("dans la cabane, la bulle reste au-dessus de Vasile et laisse voir la pièce", async ({ game }) => {
    await game.call((p) => {
      p.setHour(17.4);
      p.setStory("accueil");
      const { table } = p.forest();
      p.walkTo(table.x - 0.2, table.z - 1.2);
      p.step(9);
    });
    await game.press("KeyF");
    await game.call((p) => { for (let i = 0; i < 100 && !p.texts().speech.includes("sacoche"); i++) p.step(0.1); });
    const l = await layout(game);
    expect(l.bubble.bottom).toBeLessThan(l.vasile.y);
    expect(inside(l.henri, l.bubble)).toBe(false);
  });

  test("hors de l'écran, la bulle reste au bord, du côté de Vasile", async ({ game }) => {
    await meeting(game);
    await game.call((p) => {
      const v = p.state().story.vasile!;
      p.teleport(v.x + 40, v.z);
    });
    const l = await layout(game);
    expect(inside(l.vasile, { left: 0, top: 0, right: 1280, bottom: 720 })).toBe(false);
    expect(l.away).toBe(true);
    expect(l.bubble.left).toBeGreaterThanOrEqual(15);
    expect(l.bubble.right).toBeLessThanOrEqual(1265);
    expect(l.bubble.bottom).toBeLessThan(l.hud.top);
    expect(Math.sign((l.bubble.left + l.bubble.right) / 2 - 640)).toBe(Math.sign(l.vasile.x - 640));
  });

  test("la bulle disparaît quand Vasile a fini de parler", async ({ game }) => {
    await expect(game.speech()).toBeHidden();
    await meeting(game);
    const silent = await game.call((p) => {
      let t = 0;
      for (; p.texts().speech && t < 30; t += 0.1) p.step(0.1);
      return t;
    });
    expect(silent).toBeGreaterThan(8); // deux phrases d'affilée
    expect(silent).toBeLessThan(11);
    await expect(game.speech()).toBeHidden();
  });

  test("la bulle se tait quand la lutte commence", async ({ game }) => {
    const r = await game.call((p) => {
      p.setHour(21);
      p.setStory("soiree");
      p.setFuel(60);
      let warned = false;
      for (let i = 0; i < 3000 && p.state().story.stage !== "lutte"; i++) {
        p.step(0.1);
        warned ||= p.texts().speech.includes("Vous auriez dû dormir");
      }
      return { warned, stage: p.state().story.stage, speech: p.texts().speech };
    });
    expect(r).toEqual({ warned: true, stage: "lutte", speech: "" });
  });
});
