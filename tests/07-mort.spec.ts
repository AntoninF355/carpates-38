import { expect, test } from "./game";

test.describe("7. Mourir et reprendre", () => {
  test("le froid tue, puis un clic ramène Henri au feu", async ({ game }) => {
    await game.teleport(-14, 10);
    await game.setInventory({ wood: 2, rations: 1 });
    await game.setGauges({ warmth: 0, health: 3 });
    await game.hours(0.5);
    expect((await game.state()).dead).toBe(true);
    await expect(game.page.locator("#death")).toHaveClass(/visible/);

    // Mort, plus rien ne répond et le temps s'arrête
    const t = (await game.state()).time.now;
    await game.press("KeyR");
    await game.hold("KeyW", 1);
    const s = await game.state();
    expect(s.time.now).toBeCloseTo(t, 5);
    expect(s.inventory.rations).toBe(1);
    expect(s.player.x).toBeCloseTo(-14, 1);

    await game.page.locator("#death").click();
    await game.step(0.1);
    const r = await game.state();
    expect(r.dead).toBe(false);
    expect(Math.hypot(r.player.x, r.player.z)).toBeLessThan(4);
    expect(r.gauges.health).toBeCloseTo(60, 0);
    expect(r.fire.fuel).toBeGreaterThan(38);
    expect(r.inventory).toMatchObject({ wood: 2, rations: 1 });
    await expect(game.page.locator("#death")).not.toHaveClass(/visible/);
  });

  test("tué par la meute, Henri n'est pas mordu dès la reprise", async ({ game }) => {
    await game.call((p) => { p.setHour(22); p.teleport(-14, 10); p.setGauges({ health: 5 }); p.spawnWolves(4); });
    await game.call((p) => { for (let i = 0; i < 900 && !p.state().dead; i++) p.step(0.1); });
    expect((await game.state()).dead).toBe(true);
    await game.page.locator("#death").click();
    await game.call((p) => { p.clearSounds(); p.step(15); });
    expect(await game.call((p) => p.sounds("snarl").length)).toBe(0);
    expect((await game.state()).dead).toBe(false);
  });
});
