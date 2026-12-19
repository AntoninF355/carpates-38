import { expect, test } from "./game";

test.describe("2. L'épave", () => {
  test("un clic suffit pour y aller et la fouiller", async ({ game }) => {
    await game.step(1);
    await game.clickWorld(10, -9, 0.8);
    await game.step(8);
    const s = await game.state();
    expect(s.inventory).toMatchObject({ rations: 3, flares: 2 });
    await expect(game.message()).toContainText("rations");
  });

  test("au clavier, une seule fois", async ({ game }) => {
    await game.teleport(8, -5);
    await expect(game.prompt()).toContainText("fouiller l'épave");
    await game.press("KeyF");
    await game.press("KeyF");
    expect((await game.state()).inventory).toMatchObject({ rations: 3, flares: 2 });
    await expect(game.prompt()).toBeHidden();
    await game.hours(50);
    expect((await game.call((p) => p.nearby(99, "wreck")))[0].available).toBe(false);
  });

  test("accessible quel que soit le côté d'où l'on vient", async ({ game }) => {
    const [wreck] = await game.call((p) => p.nearby(99, "wreck"));
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      await game.teleport(wreck.x + Math.cos(a) * 7.5, wreck.z + Math.sin(a) * 7.5);
      await game.step(0.5);
      await game.clickWorld(wreck.x, wreck.z);
      await game.step(4);
      const s = await game.state();
      expect(s.inventory.rations, `côté ${i * 45}°`).toBeGreaterThanOrEqual(3);
      // Nouvelle partie pour le côté suivant
      await game.open(i + 2);
    }
  });
});
