import { expect, test } from "./game";

const ALERTS = [
  { key: "warmth", label: "Chaleur", text: "grelotte" },
  { key: "food", label: "Nourriture", text: "a faim" },
  { key: "energy", label: "Énergie", text: "fatigue" },
] as const;

test.describe("4. Laisser les jauges se vider", () => {
  for (const g of ALERTS) {
    test(`${g.label} : alerte sous 25 %`, async ({ game }) => {
      await game.teleport(0, 20); // loin du feu, en plein jour
      await game.call((p) => p.setHour(10));
      await game.setGauges({ warmth: 90, food: 90, energy: 90, health: 100, [g.key]: 26 });
      await expect(game.gauge(g.label)).not.toHaveClass(/low/);
      // Avance jusqu'au passage sous 25, puis une demi-seconde pour l'affichage
      await game.call((p, key) => {
        for (let i = 0; i < 600 && p.state().gauges[key] >= 25; i++) p.step(0.1);
        p.step(0.5);
      }, g.key);
      expect((await game.state()).gauges[g.key]).toBeLessThan(25);
      await expect(game.gauge(g.label)).toHaveClass(/low/);
      await expect(game.message()).toContainText(g.text);
      await expect(game.message()).toHaveClass(/visible/);
    });
  }

  test("chaleur ou nourriture vide : la santé baisse, et le froid tue plus vite", async ({ game }) => {
    await game.teleport(0, 20);
    await game.call((p) => p.setHour(9));
    const loss = async (v: object) => {
      await game.setGauges({ warmth: 80, food: 80, energy: 80, health: 100, ...v });
      await game.hours(1);
      return 100 - (await game.state()).gauges.health;
    };
    const cold = await loss({ warmth: 0 });
    const hunger = await loss({ food: 0 });
    expect(hunger).toBeGreaterThan(1);
    expect(cold).toBeGreaterThan(hunger);
  });

  test("énergie vide : Henri marche plus lentement", async ({ game }) => {
    await game.call((p) => p.setHour(10));
    const walk = async (energy: number) => {
      await game.call((p) => { const o = p.openSpot(); p.teleport(o.x, o.z); });
      await game.setGauges({ energy });
      const a = (await game.state()).player;
      await game.hold("KeyW", 1);
      const b = (await game.state()).player;
      return Math.hypot(b.x - a.x, b.z - a.z);
    };
    const normal = await walk(80);
    const tired = await walk(0);
    expect(tired / normal).toBeGreaterThan(0.5);
    expect(tired / normal).toBeLessThan(0.75);
  });

  test("santé basse : alerte visible même si une autre jauge est déjà basse", async ({ game }) => {
    await game.teleport(0, 20);
    await game.call((p) => p.setHour(10));
    await game.setGauges({ warmth: 0, food: 80, energy: 80, health: 30 });
    await game.hours(0.6);
    await expect(game.gauge("Santé")).toHaveClass(/low/);
    await expect(game.message()).toContainText("bord de l'épuisement");
  });
});
