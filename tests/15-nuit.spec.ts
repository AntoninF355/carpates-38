import { expect, test, type GameDriver } from "./game";

/** Henri est dans la cabane après le repas, à `hour` heures, près du poêle. */
async function evening(game: GameDriver, hour = 20) {
  await game.call((p, h) => {
    p.setHour(h);
    p.setStory("soiree");
    p.setFuel(60);
    p.setGauges({ warmth: 80, food: 80, energy: 60, health: 100 });
    const { stove } = p.forest();
    p.walkTo(stove.x, stove.z - 1.4);
    p.step(4);
  }, hour);
}

/** Avance jusqu'à une étape de l'histoire ; renvoie les messages vus. */
function until(game: GameDriver, stage: string, seconds = 200) {
  return game.call((p, [want, max]) => {
    const seen = new Set<string>();
    for (let t = 0; t < max && p.state().story.stage !== want; t += 0.1) {
      p.step(0.1);
      seen.add(document.getElementById("message")!.textContent!);
    }
    return { stage: p.state().story.stage, seen: [...seen].join("\n") };
  }, [stage, seconds] as const);
}

/** Appuie sur F à un rythme donné, jusqu'à la fin de la lutte. */
function struggle(game: GameDriver, perSecond: number) {
  return game.call((p, rate) => {
    let t = 0;
    let next = 0;
    for (; t < 12 && !document.getElementById("black")!.classList.contains("visible"); t += 1 / 30) {
      if (t >= next) {
        window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyF" }));
        window.dispatchEvent(new KeyboardEvent("keyup", { code: "KeyF" }));
        next += 1 / rate;
      }
      p.step(1 / 30);
    }
    const text = document.getElementById("black")!.textContent!;
    p.step(6);
    return { seconds: t, text, stage: p.state().story.stage };
  }, perSecond);
}

/** Henri endormi puis réveillé, prêt à se battre. */
async function toFight(game: GameDriver) {
  await evening(game, 21);
  await game.press("KeyV");
  expect((await game.state()).sleeping).toBe(true);
  expect((await until(game, "lutte")).stage).toBe("lutte");
}

test.describe("15. La première nuit", () => {
  test("la garde : l'écran s'assombrit et Henri finit par s'endormir", async ({ game }) => {
    await evening(game);
    const r = await game.call((p) => {
      let darkest = 0;
      let t = 0;
      for (; t < 150 && !p.state().sleeping; t += 0.1) {
        p.step(0.1);
        if (!p.state().sleeping) darkest = Math.max(darkest, Number(document.getElementById("drowsy")!.style.opacity));
      }
      return { t, darkest, sleeping: p.state().sleeping };
    });
    expect(r.sleeping).toBe(true);
    expect(r.darkest).toBeGreaterThan(0.8);
    expect(r.t).toBeGreaterThan(30);
    expect(r.t).toBeLessThan(65);
  });

  test("nourrir le poêle retarde le sommeil, sans jamais l'empêcher", async ({ game }) => {
    await evening(game);
    const t = await game.call((p) => {
      let s = 0;
      for (; s < 240 && !p.state().sleeping; s += 0.1) {
        p.step(0.1);
        if (p.state().story.drowsy > 0.6) {
          p.setInventory({ wood: 6 });
          p.setFuel(50);
          window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyF" }));
          window.dispatchEvent(new KeyboardEvent("keyup", { code: "KeyF" }));
        }
      }
      return s;
    });
    expect(t).toBeGreaterThan(60);
    expect(t).toBeLessThan(130);
  });

  test("dormir de soi-même mène aussi au réveil, mais pas une sieste de jour", async ({ game }) => {
    await evening(game, 13);
    await game.press("KeyV");
    await game.call((p) => { for (let i = 0; i < 60; i++) p.step(0.05); });
    expect((await game.state()).story.stage).toBe("soiree");
    await game.press("KeyV"); // se lever
    await toFight(game);
  });

  test("dormir ailleurs que chez Vasile ne déclenche rien", async ({ game }) => {
    await evening(game, 21);
    await game.teleport(1.6, 1);
    await game.call((p) => p.setFuel(100));
    await game.press("KeyV");
    await game.call((p) => { for (let i = 0; i < 3000 && p.state().sleeping; i++) p.step(1 / 30); });
    const s = await game.state();
    expect(s.sleeping).toBe(false);
    expect(s.story.stage).toBe("soiree");
  });

  test("le réveil : l'heure s'arrête, Henri ne peut ni marcher ni agir", async ({ game }) => {
    await evening(game, 21);
    await game.press("KeyV");
    const r = await until(game, "lutte");
    expect(r.seen).toContain("Un bruit. Henri ouvre les yeux.");
    expect(r.seen).toContain("la sacoche à la main");
    expect(r.seen).toContain("Vous auriez dû dormir");
    const before = await game.state();
    await game.hold("KeyW", 1);
    await game.press("KeyR");
    await game.press("KeyG");
    const after = await game.state();
    expect(after.player.x).toBe(before.player.x);
    expect(after.time.now).toBe(before.time.now);
    expect(after.torch.lit).toBe(false);
    await expect(game.page.locator("#fight")).toBeVisible();
    await expect(game.page.locator("#fight")).toContainText("atteindre le couteau");
  });

  test("la lutte se gagne en appuyant vite", async ({ game }) => {
    await toFight(game);
    const r = await struggle(game, 5);
    expect(r.stage).toBe("mort");
    expect(r.text).toContain("Le couteau");
    expect(r.seconds).toBeGreaterThan(2.5);
    expect(r.seconds).toBeLessThan(9);
    const s = await game.state();
    expect(s.story.busy).toBe(false);
    expect(s.gauges.health).toBe(100);
    await expect(game.page.locator("#fight")).toBeHidden();
    await expect(game.prompt()).toContainText("fouiller Vasile");
  });

  test("perdre ramène au réveil, et devient plus facile à chaque essai", async ({ game }) => {
    await toFight(game);
    let r = await struggle(game, 2.5);
    expect(r.text).toContain("Tout devient noir");
    expect(r.stage).toBe("fouille");
    for (let i = 0; i < 6 && r.stage !== "mort"; i++) {
      expect((await until(game, "lutte")).stage).toBe("lutte");
      r = await struggle(game, 2.5);
    }
    expect(r.stage).toBe("mort"); // même un joueur lent finit par passer
  });

  test("fouiller Vasile donne la lettre et le sac de 12 bûches", async ({ game }) => {
    await evening(game, 23);
    await game.call((p) => { p.setStory("mort"); p.setInventory({ wood: 6 }); p.walkTo(-94.9, 6.1); p.step(4); });
    await expect(game.page.locator("#inventory")).toContainText("Bois 6/6");
    await expect(game.prompt()).toContainText("fouiller Vasile");
    await game.press("KeyF");
    await expect(game.page.locator("#inventory")).toContainText("Bois 6/12");
    const said = await game.call((p) => {
      const out = new Set<string>();
      for (let i = 0; i < 150; i++) { p.step(0.1); out.add(document.getElementById("message")!.textContent!); }
      return [...out].join("\n");
    });
    expect(said).toContain("L'homme au manteau gris");
    expect(said).toContain("le sac de Vasile");

    // De nuit, pas d'enterrement
    await expect(game.prompt()).toContainText("enterrer Vasile");
    await game.press("KeyF");
    await expect(game.message()).toContainText("attendra le jour");
    expect((await game.state()).story.stage).toBe("mort");

    // Le sac se remplit vraiment
    const wood = await game.call((p) => {
      p.setHour(11);
      for (const w of p.nearby(500, "wood").slice(0, 8)) {
        p.teleport(w.x, w.z);
        window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyF" }));
        window.dispatchEvent(new KeyboardEvent("keyup", { code: "KeyF" }));
      }
      return p.state().inventory.wood;
    });
    expect(wood).toBe(12);
  });

  test("on peut partir sans fouiller, et revenir chercher le sac", async ({ game }) => {
    await game.call((p) => { p.setHour(10); p.setStory("mort"); p.walkTo(-88, 0); p.step(8); });
    expect((await game.state()).inside).toBe(false);
    await game.call((p) => { p.advanceHours(3); p.walkTo(-94.9, 6.1); p.step(10); });
    await game.press("KeyF");
    const s = await game.state();
    expect(s.story.searched).toBe(true);
    expect(s.inventory.bag).toBe(true);
  });

  test("enterrer Vasile prend deux heures et laisse une tombe dehors", async ({ game }) => {
    await game.call((p) => { p.setHour(10); p.setStory("mort", true); p.setGauges({ energy: 60, food: 60 }); p.walkTo(-94.9, 6.1); p.step(4); });
    const before = await game.state();
    await game.press("KeyF");
    await expect(game.page.locator("#black")).toContainText("terre gelée");
    await game.step(6);
    const s = await game.state();
    expect(s.story.stage).toBe("enterre");
    expect(s.time.now - before.time.now).toBeGreaterThan(1.95);
    expect(s.time.now - before.time.now).toBeLessThan(2.3);
    expect(s.gauges.energy).toBeLessThan(47);
    expect(s.inside).toBe(false);
    // Henri n'est pas coincé, et la cabane reste son abri
    await game.call((p) => { const { entry } = p.forest(); p.walkTo(entry.x, entry.z); p.step(8); });
    expect((await game.state()).inside).toBe(true);
    expect(await game.call((p) => p.nearby(10, "body")[0].available)).toBe(false);
  });

  test("la cabane devient un abri : on y dort sans être réveillé", async ({ game }) => {
    await evening(game, 22);
    await game.call((p) => { p.setStory("mort", true); p.setFuel(100); const { stove } = p.forest(); p.walkTo(stove.x, stove.z - 1.4); p.step(4); p.spawnWolves(3); });
    await game.press("KeyV");
    await game.call((p) => { for (let i = 0; i < 3000 && p.state().sleeping; i++) p.step(1 / 30); });
    const s = await game.state();
    expect(s.gauges.energy).toBeGreaterThan(90);
    expect(s.gauges.health).toBeGreaterThan(99);
    expect(s.story.stage).toBe("mort");
  });

  test("le sac, le corps et la tombe survivent à un rechargement ; Vasile ne revient jamais", async ({ game }) => {
    const reload = async () => {
      await game.page.waitForTimeout(200);
      await game.load();
      await game.page.locator("#title h1").click();
      await game.step(0.2);
    };
    const nearStove = () => game.call((p) => { p.setFuel(90); const { stove } = p.forest(); p.walkTo(stove.x, stove.z - 1.4); p.step(14); });
    await game.call((p) => { p.setHour(10); p.setStory("mort", true); });
    await nearStove();
    await reload();
    let s = await game.state();
    expect(s.story).toMatchObject({ stage: "mort", searched: true });
    expect(s.inventory.bag).toBe(true);
    expect(s.inside).toBe(true);

    await game.call((p) => p.setStory("enterre", true));
    await nearStove();
    await reload();
    await game.call((p) => { p.teleport(4, 3); p.setHour(14.9); p.advanceHours(1); });
    s = await game.state();
    expect(s.story.stage).toBe("enterre");
    expect(s.story.vasile).toBeNull();
  });
});
