import { expect, test, type GameDriver } from "./game";

const saved = (game: GameDriver) => game.page.locator("#saved");

/** Attend la fin de l'écriture : la mention ne s'affiche qu'une fois la partie enregistrée. */
async function saveAtFire(game: GameDriver) {
  await game.page.evaluate(() => document.getElementById("saved")!.classList.remove("show"));
  await game.teleport(1.4, 0.6);
  await game.step(56); // au-delà du délai entre deux mentions, plus une période de sauvegarde
  await expect(saved(game)).toHaveClass(/show/);
}
async function resume(game: GameDriver) {
  await game.load();
  await expect(game.page.locator("#title .start")).toHaveText("Cliquer pour reprendre au feu de camp");
  await game.page.locator("#title h1").click();
  await expect(game.page.locator("#title")).toHaveClass(/hidden/);
  await game.step(0.1);
}

test.describe("12. Sauvegarder au feu de camp", () => {
  test("après une fermeture, Henri retrouve sa partie", async ({ game }) => {
    await game.call((p) => { p.setHour(14); p.setHour(13); }); // le lendemain
    // Un fagot ramassé, un églantier cueilli et l'épave fouillée
    const used = await game.call((p) => (["wood", "bush", "wreck"] as const).map((k) => p.nearby(99, k)[0]));
    for (const i of used) {
      await game.teleport(i.x + i.reach * 0.6, i.z);
      await game.press("KeyF");
    }
    await game.call((p) => { p.setFuel(80); });
    await game.setInventory({ wood: 4, rations: 2, berries: 3, flares: 1 });
    await game.setGauges({ warmth: 90, food: 55, energy: 44, health: 77 });
    await saveAtFire(game);
    const before = await game.state();
    const items = await game.call((p) => p.nearby(99).filter((i) => !i.available).map((i) => i.id).sort());
    expect(items).toEqual(expect.arrayContaining(used.map((i) => i.id)));

    await resume(game);
    const after = await game.state();
    expect(after.time.day).toBe(2);
    // Au pire, on perd les 10 s écoulées depuis la dernière sauvegarde
    expect(before.time.now - after.time.now).toBeLessThan(0.35);
    expect(before.time.now - after.time.now).toBeGreaterThan(-0.02);
    expect(after.inventory).toEqual(before.inventory);
    for (const g of ["warmth", "food", "energy", "health"] as const) expect(Math.abs(after.gauges[g] - before.gauges[g])).toBeLessThan(6);
    expect(Math.abs(after.fire.fuel - before.fire.fuel)).toBeLessThan(3);
    expect(Math.hypot(after.player.x - before.player.x, after.player.z - before.player.z)).toBeLessThan(0.1);
    expect(await game.call((p) => p.nearby(99).filter((i) => !i.available).map((i) => i.id).sort())).toEqual(items);
  });

  test("loin du feu ou près d'un feu éteint, rien ne s'enregistre", async ({ game }) => {
    await saveAtFire(game);
    await game.setInventory({ wood: 5 });
    await game.teleport(0, 20);
    await game.step(30);
    await game.call((p) => { p.setFuel(0); p.teleport(1.4, 0.6); p.step(30); });
    await resume(game);
    expect((await game.state()).inventory.wood).toBe(0);
    expect((await game.state()).fire.fuel).toBeGreaterThan(0);
  });

  test("le réveil enregistre la nuit passée", async ({ game }) => {
    await game.call((p) => { p.setHour(21); p.teleport(1.4, 0.6); p.setFuel(100); });
    await game.setGauges({ warmth: 90, food: 90, energy: 30 });
    await game.press("KeyV");
    await game.call((p) => { for (let i = 0; i < 3000 && p.state().sleeping; i++) p.step(1 / 30); p.step(0.1); });
    const morning = await game.state();
    expect(morning.sleeping).toBe(false);
    expect(morning.time.day).toBe(2);
    await game.page.waitForTimeout(200); // l'écriture est asynchrone
    await resume(game);
    const s = await game.state();
    expect(s.sleeping).toBe(false);
    expect(s.time.now).toBeCloseTo(morning.time.now, 1);
    expect(s.gauges.energy).toBeGreaterThan(90);
  });

  test("recharger la page ne fait pas disparaître les loups, sauf s'ils ont fui", async ({ game }) => {
    await game.call((p) => { p.setHour(21); p.teleport(1.4, 0.6); p.setFuel(100); p.spawnWolves(2); });
    await saveAtFire(game);
    await resume(game);
    expect(await game.call((p) => p.wolves().length)).toBe(0);
    await game.hours(2.2);
    expect(await game.call((p) => p.wolves().length)).toBeGreaterThan(0);

    // La fusée les chasse pour la nuit : ils ne reviennent pas au chargement
    await game.setInventory({ flares: 1 });
    await game.press("KeyX");
    await saveAtFire(game);
    await resume(game);
    await game.hours(2.2);
    expect(await game.call((p) => p.wolves().length)).toBe(0);
  });

  test("une nouvelle partie demande confirmation, puis remplace l'ancienne", async ({ game }) => {
    await game.setInventory({ wood: 3 });
    await saveAtFire(game);
    await game.load();
    const button = game.page.locator("#new-game");
    await button.click();
    await expect(button).toContainText("confirmer");
    expect((await game.state()).started).toBe(false);
    await button.click();
    await game.skipFlight();
    await game.step(0.1);
    const s = await game.state();
    expect(s.started).toBe(true);
    expect(s.time.hour).toBeLessThan(9.1);
    expect(s.inventory.wood).toBe(0);
    await expect(saved(game)).toHaveClass(/show/);
    await resume(game);
    expect((await game.state()).inventory.wood).toBe(0);
  });

  test("première visite : rien à reprendre", async ({ browser, baseURL }) => {
    const page = await (await browser.newContext({ baseURL })).newPage();
    await page.goto("/");
    await page.waitForFunction(() => !!window.playtest);
    await expect(page.locator("#title .start")).toHaveText("Cliquer pour commencer");
    await expect(page.locator("#new-game")).toBeHidden();
    await page.context().close();
  });

  test("si le navigateur refuse le stockage, le jeu prévient et continue", async ({ game }) => {
    await game.page.addInitScript(() => {
      IDBFactory.prototype.open = () => { throw new Error("stockage refusé"); };
    });
    await game.load();
    await game.page.locator("#title h1").click();
    await game.skipFlight();
    await expect(game.message()).toContainText("refuse d'enregistrer");
    await game.step(5);
    expect((await game.state()).time.hour).toBeGreaterThan(9.1);
  });
});
