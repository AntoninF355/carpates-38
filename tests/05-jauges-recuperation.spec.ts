import { expect, test } from "./game";

test.describe("5. Récupérer les jauges", () => {
  test("le feu réchauffe, même la nuit", async ({ game }) => {
    await game.call((p) => p.setHour(23));
    await game.teleport(1.4, 0.6);
    await game.setGauges({ warmth: 20 });
    await game.hours(1.5);
    expect((await game.state()).gauges.warmth).toBeGreaterThan(45);
  });

  test("manger rend de la nourriture ; sans provisions, rien", async ({ game }) => {
    await game.setGauges({ food: 30 });
    await game.press("KeyR");
    await expect(game.message()).toContainText("plus rien à manger");
    await game.setInventory({ rations: 1, berries: 1 });
    await game.press("KeyR");
    let s = await game.state();
    expect(s.gauges.food).toBeGreaterThan(73);
    expect(s.inventory).toMatchObject({ rations: 0, berries: 1 });
    await game.press("KeyR");
    s = await game.state();
    expect(s.gauges.food).toBeGreaterThan(87);
    expect(s.inventory.berries).toBe(0);
  });

  test("les cynorhodons se cueillent et repoussent", async ({ game }) => {
    const [bush] = await game.call((p) => p.nearby(99, "bush"));
    await game.teleport(bush.x + 1, bush.z);
    await expect(game.prompt()).toContainText("cueillir");
    await game.press("KeyF");
    expect((await game.state()).inventory.berries).toBe(3);
    await game.teleport(bush.x + 20 * Math.sign(-bush.x || 1), bush.z);
    await game.call((p) => { for (let i = 0; i < 3; i++) p.setHour((p.state().time.hour + 17) % 24); });
    await game.step(0.1);
    const again = await game.call((p, id) => p.nearby(99, "bush").find((b) => b.id === id), bush.id);
    expect(again?.available).toBe(true);
  });

  test("une nuit près d'un feu plein rend l'énergie", async ({ game }) => {
    await game.call((p) => p.setHour(21));
    await game.teleport(1.4, 0.6);
    await game.call((p) => p.setFuel(100));
    await game.setGauges({ warmth: 80, food: 90, energy: 20, health: 70 });
    await game.press("KeyV");
    expect((await game.state()).sleeping).toBe(true);
    await expect(game.page.locator("#sleep")).toHaveClass(/visible/);
    await game.call((p) => { for (let i = 0; i < 400 && p.state().sleeping; i++) p.step(0.1); });
    const s = await game.state();
    expect(s.sleeping).toBe(false);
    expect(s.gauges.energy).toBeGreaterThan(90);
    expect(s.gauges.health).toBeGreaterThan(70);
  });

  test("impossible de dormir loin du feu", async ({ game }) => {
    await game.teleport(0, 20);
    await game.press("KeyV");
    expect((await game.state()).sleeping).toBe(false);
    await expect(game.message()).toContainText("loin du feu");
  });

  test("la santé remonte quand Henri est au chaud et nourri", async ({ game }) => {
    await game.teleport(1.4, 0.6);
    await game.setGauges({ warmth: 80, food: 80, energy: 80, health: 50 });
    await game.hours(2);
    expect((await game.state()).gauges.health).toBeCloseTo(56, 0);
  });
});
