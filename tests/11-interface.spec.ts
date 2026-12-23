import { expect, test, type GameDriver } from "./game";

/** Amène la souris sur un point du monde, décalée de quelques pixels, sans cliquer. */
async function hover(game: GameDriver, x: number, z: number, dx = 0, dy = 0) {
  const at = await game.call((p, [a, b]) => p.screenPoint(a, b), [x, z] as const);
  await game.page.mouse.move(at.x + dx, at.y + dy);
  await game.step(0.1);
  return { x: at.x + dx, y: at.y + dy };
}
const cursor = (game: GameDriver) => game.page.evaluate(() => document.getElementById("game")!.style.cursor);

/** Le fagot du camp, dégagé de tout obstacle. */
const STICK = { x: 3.2, z: -2.5 };

test.describe("11. Les messages", () => {
  test.beforeEach(async ({ game }) => {
    await game.call((p) => p.setHour(12));
    await game.step(7); // le message d'introduction s'efface
  });

  test("plusieurs alertes au même moment s'affichent l'une après l'autre, la plus grave d'abord", async ({ game }) => {
    await game.teleport(0, 20);
    await game.setGauges({ warmth: 20, food: 20, energy: 20, health: 20 });
    for (const text of ["bord de l'épuisement", "grelotte", "a faim", "fatigue"]) {
      await expect(game.message()).toContainText(text);
      await expect(game.message()).toHaveClass(/visible/);
      await game.step(2.6);
    }
    await game.step(3);
    await expect(game.message()).not.toHaveClass(/visible/);
  });

  test("une réponse à une touche n'efface pas une alerte non lue", async ({ game }) => {
    await game.teleport(0, 20);
    await game.setGauges({ warmth: 20 });
    await expect(game.message()).toContainText("grelotte");
    await game.press("KeyG");
    await expect(game.message()).toContainText("allumer la torche");
    await game.step(2.6);
    await expect(game.message()).toContainText("grelotte");
  });

  test("une alerte en attente est oubliée si elle n'est plus vraie", async ({ game }) => {
    await game.teleport(0, 20);
    await game.setInventory({ rations: 1 });
    await game.setGauges({ food: 20 });
    await expect(game.message()).toContainText("a faim");
    await game.press("KeyR");
    await expect(game.message()).toContainText("mange une ration");
    await game.step(3);
    await expect(game.message()).toContainText("mange une ration");
    await game.step(3);
    await expect(game.message()).not.toHaveClass(/visible/);
  });

  test("une alerte survenue pendant le sommeil est donnée au réveil", async ({ game }) => {
    await game.call((p) => { p.setHour(23); p.teleport(1.4, 0.6); p.setFuel(100); });
    await game.setGauges({ warmth: 100, food: 27, energy: 70, health: 100 });
    await game.press("KeyV");
    expect((await game.state()).sleeping).toBe(true);
    await game.call((p) => { for (let i = 0; i < 1500 && p.state().sleeping; i++) { p.setFuel(100); p.step(0.1); } });
    expect((await game.state()).sleeping).toBe(false);
    expect((await game.state()).gauges.food).toBeLessThan(25);
    const seen = await game.call((p) => {
      const texts = new Set<string>();
      for (let i = 0; i < 120; i++) { p.step(0.1); texts.add(document.getElementById("message")!.textContent!); }
      return [...texts];
    });
    expect(seen).toContain("Henri a faim.");
    expect(seen).toContain("Henri se réveille, engourdi.");
  });

  test("lisibles et sans chevauchement dans toutes les tailles de fenêtre", async ({ game }) => {
    await game.teleport(1.4, 0.6);
    await game.setInventory({ wood: 6, rations: 3, berries: 12, flares: 2 });
    await game.press("KeyG"); // la ligne d'inventaire la plus longue
    for (const [width, height] of [[1280, 720], [900, 600], [600, 800]]) {
      await game.page.setViewportSize({ width, height });
      await game.setGauges({ warmth: 90, food: 90, energy: 60 });
      await game.setGauges({ warmth: 20 });
      await expect(game.prompt()).toBeVisible();
      const boxes = await game.page.evaluate(() =>
        ["hud", "gauges", "message", "prompt", "fire-fuel", "inventory", "hint"].map((id) => {
          const r = document.createRange();
          r.selectNodeContents(document.getElementById(id)!);
          const b = r.getBoundingClientRect();
          return { id, left: b.left, right: b.right, top: b.top, bottom: b.bottom };
        }),
      );
      for (const [i, a] of boxes.entries()) {
        expect(a.left >= 0 && a.right <= width && a.top >= 0 && a.bottom <= height, `${a.id} dans l'écran à ${width}`).toBe(true);
        for (const b of boxes.slice(i + 1)) {
          const overlap = a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
          expect(overlap, `${a.id} et ${b.id} à ${width}x${height}`).toBe(false);
        }
      }
    }
  });
});

test.describe("11. Les actions", () => {
  test("ramasser du bois et nourrir le feu se voient et s'entendent", async ({ game }) => {
    const gain = game.page.locator("#gain");
    await game.teleport(3.2, -3.2);
    await game.press("KeyF");
    await expect(gain).toHaveText("+1 bois");
    await expect(gain).toHaveClass(/rise/);
    expect(await game.call((p) => p.sounds("pickUp").length)).toBe(1);
    await game.teleport(1.4, 0.6);
    await game.press("KeyF");
    await expect(gain).toHaveText("Feu +25 %");
    expect(await game.call((p) => p.sounds("log").length)).toBe(1);
    // Un refus ne doit pas ressembler à une réussite
    await game.press("KeyF");
    expect(await game.call((p) => p.sounds("log").length)).toBe(1);
    await expect(game.message()).toContainText("bois sec");
  });

  test("près du feu, l'invite ne propose que ce qui marche", async ({ game }) => {
    await game.teleport(1.4, 0.6);
    await game.setGauges({ energy: 60 });
    await game.setInventory({ wood: 2 });
    await expect(game.prompt()).toHaveText(/ajouter une bûche.*torche.*dormir/);
    await game.call((p) => p.setFuel(99));
    await expect(game.prompt()).toHaveText(/bien nourri.*torche.*dormir/);
    await game.press("KeyG");
    await expect(game.prompt()).not.toContainText("torche");
    await game.setGauges({ energy: 95 });
    await expect(game.prompt()).not.toContainText("dormir");
    // Feu mourant : Henri refuserait de dormir, l'invite ne le propose pas
    await game.setGauges({ energy: 60 });
    await game.call((p) => p.setFuel(5));
    await expect(game.prompt()).toHaveText(/ajouter une bûche/);
    await expect(game.prompt()).not.toContainText("dormir");
    await game.call((p) => p.setFuel(0));
    await expect(game.prompt()).toHaveText(/rallumer le feu$/);
    await game.setInventory({ wood: 0 });
    await expect(game.prompt()).toHaveText("Il faut du bois pour rallumer le feu");
  });

  test("les bras pleins, l'invite ne propose pas de ramasser", async ({ game }) => {
    await game.teleport(3.2, -3.2);
    await game.setInventory({ wood: 6 });
    await expect(game.prompt()).toHaveText("Impossible de porter plus de bois");
  });

  test("l'épave fouillée et l'églantier cueilli répondent encore", async ({ game }) => {
    await game.teleport(8, -5);
    await game.press("KeyF");
    await game.step(6);
    await game.press("KeyF");
    await expect(game.message()).toContainText("déjà fouillé");

    const [bush] = await game.call((p) => p.nearby(99, "bush"));
    await game.teleport(bush.x + 1, bush.z);
    await game.press("KeyF");
    await game.step(6);
    await game.clickWorld(bush.x, bush.z, 0.3);
    await expect(game.message()).toContainText("plus rien à cueillir");
  });
});

test.describe("11. La souris et le clavier", () => {
  test("le curseur montre ce qui est cliquable", async ({ game }) => {
    await game.step(1);
    await hover(game, STICK.x, STICK.z);
    expect(await cursor(game)).toBe("pointer");
    await hover(game, STICK.x, STICK.z, 60, 40);
    expect(await cursor(game)).toBe("");
    // Plus rien n'est cliquable une fois Henri mort
    await hover(game, STICK.x, STICK.z);
    await game.setGauges({ health: 0 });
    await game.step(0.1);
    expect(await cursor(game)).toBe("");
  });

  test("un fagot se ramasse en cliquant juste à côté, même caméra éloignée", async ({ game }) => {
    await game.page.mouse.move(640, 300);
    for (let i = 0; i < 8; i++) await game.page.mouse.wheel(0, 100);
    await game.step(2);
    const at = await hover(game, STICK.x, STICK.z, 9, -9);
    expect(await cursor(game)).toBe("pointer");
    await game.page.mouse.click(at.x, at.y);
    await game.step(4);
    expect((await game.state()).inventory.wood).toBe(1);
  });

  test("Henri le dit quand il renonce à atteindre un objet", async ({ game }) => {
    // Depuis ce point, l'épave barre le chemin vers le fagot à l'ouest du camp.
    await game.teleport(12.253, -8.191);
    await game.page.mouse.move(640, 300);
    for (let i = 0; i < 9; i++) await game.page.mouse.wheel(0, 100);
    await game.step(2);
    await game.clickWorld(-3.5, -1.8);
    await game.step(13);
    expect((await game.state()).inventory.wood).toBe(0);
    await expect(game.message()).toContainText("pas à l'atteindre");
  });

  test("un clic tremblant sur un objet proche ne fait pas repartir Henri", async ({ game }) => {
    await game.teleport(3.2, -3.4);
    await game.step(1);
    const at = await hover(game, STICK.x, STICK.z);
    await game.page.mouse.down();
    await game.step(0.1);
    await game.page.mouse.move(at.x + 40, at.y + 3);
    await game.page.mouse.up();
    const s = await game.state();
    expect(s.inventory.wood).toBe(1);
    expect(s.player.walkingToTarget).toBe(false);
  });

  test("un raccourci du navigateur ne laisse pas Henri marcher tout seul", async ({ game }) => {
    // Sur Mac, relâcher une touche pendant que Cmd est enfoncée n'envoie aucun évènement.
    await game.page.evaluate(() => {
      const key = (code: string, metaKey: boolean) => window.dispatchEvent(new KeyboardEvent("keydown", { code, metaKey }));
      key("KeyW", false);
      key("MetaLeft", true);
      key("KeyS", true);
    });
    const a = (await game.state()).player;
    await game.step(1);
    const b = (await game.state()).player;
    expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeLessThan(0.01);
  });

  test("perdre la fenêtre arrête la marche au clavier", async ({ game }) => {
    await game.page.keyboard.down("KeyW");
    await game.step(0.5);
    await game.page.evaluate(() => window.dispatchEvent(new Event("blur")));
    const a = (await game.state()).player;
    await game.step(1);
    const b = (await game.state()).player;
    expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeLessThan(0.01);
  });

  test("un clic de panique au moment de la mort ne saute pas l'écran", async ({ game }) => {
    await game.page.mouse.move(640, 300);
    await game.setGauges({ health: 0 });
    await game.step(0.1);
    await game.page.mouse.down();
    await game.page.mouse.up();
    await game.step(0.1);
    expect((await game.state()).dead).toBe(true);
    await game.page.locator("#death").click();
    await game.step(0.1);
    expect((await game.state()).dead).toBe(false);
  });

  test("une touche réveille Henri, et il peut agir aussitôt", async ({ game }) => {
    await game.call((p) => { p.setHour(22); p.teleport(1.4, 0.6); p.setFuel(90); });
    await game.setGauges({ energy: 30 });
    await game.press("KeyV");
    await expect(game.page.locator("#sleep")).toHaveClass(/visible/);
    await expect(game.page.locator("#wake-hint")).toContainText("se réveiller");
    await game.step(1);
    await game.press("KeyV");
    const s = await game.state();
    expect(s.sleeping).toBe(false);
    expect(s.gauges.energy).toBeGreaterThan(30);
    await expect(game.page.locator("#sleep")).not.toHaveClass(/visible/);
    await expect(game.message()).toContainText("se lever");
    await game.hold("KeyS", 0.5);
    expect((await game.state()).player).not.toMatchObject({ x: s.player.x, z: s.player.z });
  });
});
