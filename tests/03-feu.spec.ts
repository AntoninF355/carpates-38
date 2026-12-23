import { expect, test } from "./game";

test.describe("3. Entretenir le feu", () => {
  test("ramasser un fagot puis nourrir le feu", async ({ game }) => {
    await game.teleport(3.2, -3.2);
    await expect(game.prompt()).toContainText("ramasser du bois");
    await game.press("KeyF");
    expect((await game.state()).inventory.wood).toBe(1);
    await game.teleport(1.4, 0.6);
    const before = (await game.state()).fire.fuel;
    await expect(game.prompt()).toContainText("ajouter une bûche");
    await game.press("KeyF");
    const s = await game.state();
    expect(s.inventory.wood).toBe(0);
    expect(s.fire.fuel - before).toBeGreaterThan(24);
  });

  test("le feu s'éteint faute de bois, puis repart", async ({ game }) => {
    await game.teleport(1.4, 0.6);
    await game.call((p) => p.setFuel(10));
    await game.hours(2.2);
    expect((await game.state()).fire).toMatchObject({ fuel: 0, strength: 0, heat: 0, safeRadius: 0 });
    await expect(game.page.locator("#fire-fuel")).toHaveText("Feu éteint");
    await game.setInventory({ wood: 1 });
    await game.press("KeyF");
    expect((await game.state()).fire.heat).toBeGreaterThan(0.3);
    await expect(game.message()).toHaveText("Le feu repart.");
  });

  test("un feu plein ne gaspille pas de bûche, et l'inventaire a une limite", async ({ game }) => {
    await game.teleport(1.4, 0.6);
    await game.setInventory({ wood: 6 });
    await game.call((p) => p.setFuel(99));
    await game.press("KeyF");
    expect((await game.state()).inventory.wood).toBe(6);
    await expect(game.message()).toContainText("bien nourri");
    await game.teleport(3.2, -3.2);
    await game.press("KeyF");
    expect((await game.state()).inventory.wood).toBe(6);
    await expect(game.message()).toContainText("plus de bois");
  });
});
