import { expect, test } from "./game";

test.describe("1. Marcher", () => {
  test("au clavier, à la vitesse prévue", async ({ game }) => {
    await game.call((p) => { const o = p.openSpot(); p.teleport(o.x, o.z); });
    const a = (await game.state()).player;
    await game.hold("KeyW", 1);
    const b = (await game.state()).player;
    expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeCloseTo(3.2, 0);
    await game.step(0.5);
    const c = (await game.state()).player;
    expect(Math.hypot(c.x - b.x, c.z - b.z)).toBeLessThan(0.05);
  });

  test("au clic, jusqu'au point cliqué", async ({ game }) => {
    await game.step(1);
    await game.clickWorld(5, -3);
    await game.step(5);
    const p = (await game.state()).player;
    expect(Math.hypot(p.x - 5, p.z + 3)).toBeLessThan(0.4);
    expect(p.walkingToTarget).toBe(false);
  });

  test("sans jamais traverser un obstacle", async ({ game }) => {
    const worst = await game.call((p) => {
      let min = Infinity;
      for (const c of p.colliders().filter((c) => Math.hypot(c.x, c.z) < 34).slice(0, 60)) {
        p.teleport(c.x + c.r + 1.5, c.z);
        window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyA" }));
        for (let i = 0; i < 20; i++) {
          p.step(0.1);
          const me = p.state().player;
          for (const o of p.colliders()) min = Math.min(min, Math.hypot(me.x - o.x, me.z - o.z) - o.r);
        }
        window.dispatchEvent(new KeyboardEvent("keyup", { code: "KeyA" }));
      }
      return min;
    });
    expect(worst).toBeGreaterThan(0.2);
  });

  test("le clic contourne un arbre isolé au lieu de rester bloqué", async ({ game }) => {
    const r = await game.call((p) => {
      const cs = p.colliders();
      const t = cs.find(
        (c) => c.r < 0.7 && Math.hypot(c.x, c.z) > 8 && Math.hypot(c.x, c.z) < 30 &&
          cs.every((o) => o === c || Math.hypot(o.x - c.x, o.z - c.z) > 3.2),
      )!;
      p.teleport(t.x - 2.5, t.z);
      return t;
    });
    await game.step(1);
    await game.clickWorld(r.x + 2, r.z);
    await game.step(5);
    const p = (await game.state()).player;
    expect(Math.hypot(p.x - (r.x + 2), p.z - r.z)).toBeLessThan(0.5);
  });
});
