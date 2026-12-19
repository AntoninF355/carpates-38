import { expect, test } from "./game";

test.describe("8. Les sons", () => {
  test("le moteur audio démarre au premier clic", async ({ game }) => {
    expect((await game.state()).audioReady).toBe(true);
  });

  test("le feu crépite de près, pas de loin ni éteint", async ({ game }) => {
    const count = (x: number, z: number, fuel: number) =>
      game.call((p, [a, b, f]) => { p.teleport(a, b); p.setFuel(f); p.clearSounds(); p.step(3); return p.sounds("crackle").length; }, [x, z, fuel] as const);
    expect(await count(1.4, 0.6, 80)).toBeGreaterThan(10);
    expect(await count(0, 20, 80)).toBe(0);
    expect(await count(1.4, 0.6, 0)).toBe(0);
  });

  test("hurlement à l'arrivée de la meute, du bon côté, avec la flèche", async ({ game }) => {
    const r = await game.call((p) => {
      p.setHour(22);
      p.teleport(0, 20);
      p.clearSounds();
      p.spawnWolves(2);
      const c = p.wolves().reduce((a, w) => ({ x: a.x + w.x / 2, z: a.z + w.z / 2 }), { x: 0, z: 0 });
      const me = p.state().player;
      return { howls: p.sounds("howl"), side: p.screenPoint(c.x, c.z).x - p.screenPoint(me.x, me.z).x };
    });
    expect(r.howls).toHaveLength(2);
    const pan = r.howls.reduce((a, h) => a + h.pan, 0) / 2;
    if (Math.abs(r.side) > 150) expect(Math.sign(pan)).toBe(Math.sign(r.side));
    await expect(game.page.locator("#howl")).toHaveClass(/visible/);
  });

  test("grognement avant chaque morsure, puis claquement de mâchoires", async ({ game }) => {
    const names = await game.call((p) => {
      p.setHour(22);
      p.teleport(-14, 10);
      p.spawnWolves(2);
      p.clearSounds();
      for (let i = 0; i < 600 && !p.sounds("snarl").length; i++) p.step(0.1);
      return p.sounds().map((s) => s.name).filter((n) => n === "growl" || n === "snarl");
    });
    expect(names.at(-1)).toBe("snarl");
    expect(names).toContain("growl");
  });

  test("la fusée a son propre son", async ({ game }) => {
    await game.setInventory({ flares: 1 });
    await game.press("KeyX");
    expect(await game.call((p) => p.sounds("flare").length)).toBe(1);
  });
});
