import { expect, test } from "./game";

test.describe("6. Les loups", () => {
  test("la meute arrive la nuit, jamais le jour", async ({ game }) => {
    await game.call((p) => p.setHour(8));
    await game.hours(6);
    expect(await game.call((p) => p.wolves().length)).toBe(0);
    await game.call((p) => { p.setHour(20); p.setFuel(100); });
    await game.teleport(1.4, 0.6);
    await game.hours(2.2);
    expect(await game.call((p) => p.wolves().length)).toBe(3); // deuxième nuit
    await expect(game.message()).toContainText(/loups|faim|grelotte|fatigue/);
  });

  for (const seed of [1, 2, 3]) {
    test(`près d'un feu nourri, aucune morsure et aucun loup dans la lumière (graine ${seed})`, async ({ game }) => {
      if (seed > 1) await game.open(seed);
      const r = await game.call((p) => {
        p.setHour(22);
        p.teleport(1.4, 0.6);
        p.spawnWolves(4);
        let inside = 0;
        for (let i = 0; i < 600; i++) {
          p.setFuel(80);
          p.step(0.1);
          const s = p.state();
          // Tolérance d'une longueur de loup ; 5 s pour prendre position
          if (i > 50) for (const w of p.wolves()) if (Math.hypot(w.x - s.fire.x, w.z - s.fire.z) < s.fire.safeRadius - 0.5) inside++;
        }
        return { inside, bites: p.sounds("snarl").length, wolves: p.wolves().length };
      });
      expect(r).toEqual({ inside: 0, bites: 0, wolves: 4 });
    });

    test(`loin du feu, les loups finissent par mordre (graine ${seed})`, async ({ game }) => {
      if (seed > 1) await game.open(seed);
      const r = await game.call((p) => {
        p.setHour(22);
        p.teleport(-14, 10);
        p.spawnWolves(2);
        const t: number[] = [];
        for (let i = 0; i < 600 && t.length === 0; i++) {
          p.step(0.1);
          if (p.sounds("snarl").length) t.push(i / 10);
        }
        return { firstBite: t[0] ?? null, health: p.state().gauges.health };
      });
      expect(r.firstBite, "secondes avant la première morsure").not.toBeNull();
      expect(r.firstBite!).toBeGreaterThan(6); // le temps de réagir
      expect(r.firstBite!).toBeLessThan(45);
      expect(r.health).toBeGreaterThan(80);
    });
  }

  test("la torche empêche toute morsure tant qu'elle brûle", async ({ game }) => {
    await game.call((p) => p.setHour(22));
    await game.teleport(1.4, 0.6);
    await game.setInventory({ wood: 1 });
    await game.press("KeyG");
    expect((await game.state()).torch.lit).toBe(true);
    await game.teleport(-14, 10);
    const r = await game.call((p) => {
      p.spawnWolves(4);
      let closest = Infinity;
      let seconds = 0;
      while (p.state().torch.lit && seconds < 120) {
        p.step(0.1);
        seconds += 0.1;
        if (p.state().torch.lit) for (const w of p.wolves()) closest = Math.min(closest, w.distance);
      }
      return { closest, seconds, bites: p.sounds("snarl").length };
    });
    expect(r.bites).toBe(0);
    expect(r.closest).toBeGreaterThan(4);
    expect(r.seconds).toBeCloseTo(60, 0); // 2 h de jeu
  });

  test("une fusée chasse la meute pour la nuit", async ({ game }) => {
    await game.call((p) => { p.setHour(21); p.teleport(-14, 10); p.spawnWolves(4); p.step(3); });
    await game.setInventory({ flares: 1 });
    await game.press("KeyX");
    expect((await game.state()).inventory.flares).toBe(0);
    await game.step(12);
    expect(await game.call((p) => p.wolves())).toEqual([]);
    await game.setGauges({ warmth: 100, food: 100, health: 100 });
    await game.hours(5);
    expect(await game.call((p) => p.wolves().length)).toBe(0);
  });

  test("ils fuient au lever du jour", async ({ game }) => {
    await game.call((p) => { p.setHour(4); p.teleport(1.4, 0.6); p.spawnWolves(4); p.step(4); p.setHour(9); p.step(15); });
    expect(await game.call((p) => p.wolves().length)).toBe(0);
  });

  test("un loup qui charge entre les arbres atteint Henri", async ({ game }) => {
    const stuck = await game.call((p) => {
      p.setHour(22);
      const failed: string[] = [];
      for (const [x, z] of [[-14, 10], [15, 15], [-20, -12], [22, -4]]) {
        p.teleport(x, z);
        p.setGauges({ health: 100, warmth: 100, food: 100 });
        p.spawnWolves(1);
        p.clearSounds();
        p.setWolf(0, { x: x + 16, z: z + 6, state: "charge" });
        let ok = false;
        for (let i = 0; i < 100 && !ok; i++) {
          p.step(0.1);
          ok = p.sounds("snarl").length > 0;
        }
        if (!ok) failed.push(`${x},${z}`);
        while (p.wolves().length) { p.setWolf(0, { x: 200, z: 200, state: "flee" }); p.step(0.1); }
      }
      return failed;
    });
    expect(stuck, "positions jamais atteintes en 10 s").toEqual([]);
  });

  test("près d'un feu mourant, le froid réveille Henri avant les loups", async ({ game }) => {
    await game.call((p) => { p.setHour(21); p.teleport(1.4, 0.6); p.setFuel(15); p.spawnWolves(3); });
    await game.setGauges({ warmth: 100, food: 100, energy: 10, health: 100 });
    await game.press("KeyV");
    await game.call((p) => { for (let i = 0; i < 300 && p.state().sleeping; i++) p.step(0.1); });
    const s = await game.state();
    expect(s.sleeping).toBe(false);
    expect(s.gauges.health).toBe(100);
    expect(s.fire.fuel).toBeGreaterThan(5);
    await expect(game.message()).toContainText("le feu va s'éteindre");
  });
});
