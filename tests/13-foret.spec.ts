import { expect, GameDriver, test } from "./game";

/** Devant la cabane, près du foyer. */
const AT_FIRE = [-90.4, 0.5] as const;
const cabinFire = async (game: GameDriver) => (await game.state()).fires[1];

test.describe("13. La forêt noire et la cabane", () => {
  test("les traces de raquettes mènent du camp à la cabane en une heure de jeu", async ({ game }) => {
    const r = await game.call((p) => {
      const { trail } = p.forest();
      p.teleport(trail[0].x, trail[0].z);
      const start = p.state().time.now;
      const messages = new Set<string>();
      const arrived = trail.map(({ x, z }) => {
        p.walkTo(x, z);
        for (let i = 0; i < 300; i++) {
          p.step(0.1);
          messages.add(document.getElementById("message")!.textContent!);
          if (!p.state().player.walkingToTarget) break;
        }
        const me = p.state().player;
        return Math.hypot(me.x - x, me.z - z) < 0.6;
      });
      return { arrived, hours: p.state().time.now - start, messages: [...messages], y: p.state().player.y };
    });
    expect(r.arrived).not.toContain(false);
    expect(r.hours).toBeGreaterThan(0.6);
    expect(r.hours).toBeLessThan(1.2);
    expect(r.y).toBeLessThan(-5); // la forêt est en contrebas
    expect(r.messages.filter((m) => /raquettes|forêt noire|cabane/.test(m))).toHaveLength(3);
  });

  test("chaque lieu ne s'annonce qu'une fois, même après un chargement", async ({ game }) => {
    await game.teleport(...AT_FIRE);
    await game.call((p) => { p.setFuel(80); p.step(0.2); });
    await expect(game.message()).toContainText("cabane de trappeur");
    await game.step(12);
    await game.page.waitForTimeout(200); // l'écriture est asynchrone
    await game.load();
    await game.page.locator("#title h1").click();
    await game.step(0.2);
    await expect(game.message()).toContainText("reprend ses esprits");
  });

  test("Henri ne sort ni du passage ni de la forêt", async ({ game }) => {
    // Vers le nord et le sud du passage, puis de part et d'autre de la forêt
    const worst = await game.call((p) => {
      let max = -Infinity;
      for (const [x, z] of [[-45, 3], [-50, 3], [-55, 3], [-88, 30], [-88, -22], [-115, 4], [-110, 20]]) {
        for (const code of ["KeyW", "KeyS", "KeyA", "KeyD"]) {
          p.teleport(x, z);
          window.dispatchEvent(new KeyboardEvent("keydown", { code }));
          for (let i = 0; i < 80; i++) {
            p.step(0.1);
            const me = p.state().player;
            max = Math.max(max, p.edgeDistance(me.x, me.z));
          }
          window.dispatchEvent(new KeyboardEvent("keyup", { code }));
        }
      }
      return max;
    });
    expect(worst).toBeLessThan(0.01);
    expect(worst).toBeGreaterThan(-0.1); // le bord a bien été atteint
  });

  test("la forêt se traverse au clic jusqu'à presque tous ses fagots", async ({ game }) => {
    const r = await game.call((p) => {
      const wood = p.nearby(500, "wood").filter((i) => i.x < -56);
      const reached = wood.filter((w) => {
        p.teleport(-93, -3);
        p.walkTo(w.x, w.z);
        for (let i = 0; i < 400; i++) {
          p.step(0.1);
          const { player } = p.state();
          if (Math.hypot(player.x - w.x, player.z - w.z) <= w.reach) return true;
          if (!player.walkingToTarget) return false;
        }
        return false;
      });
      return { total: wood.length, reached: reached.length };
    });
    expect(r.total).toBe(30);
    expect(r.reached).toBeGreaterThanOrEqual(24);
  });

  test("un clic sur la cabane mène à la porte, verrouillée", async ({ game }) => {
    await game.teleport(-88, -1);
    await game.step(16); // les annonces des lieux découverts passent d'abord
    await game.clickWorld(-94, 7, 3); // le toit
    await game.step(4);
    await expect(game.message()).toContainText("la porte est verrouillée");
    await expect(game.prompt()).toContainText("frapper à la porte");
    const { player } = await game.state();
    const { door } = await game.call((p) => p.forest());
    expect(Math.hypot(player.x - door.x, player.z - door.z)).toBeLessThan(1.4);
  });

  test("on ne traverse pas les murs", async ({ game }) => {
    const inside = await game.call((p) => {
      let hits = 0;
      for (let a = 0; a < Math.PI * 2; a += 0.3) {
        p.teleport(-94 + Math.cos(a) * 6, 7 + Math.sin(a) * 6);
        for (let k = 0; k < 4; k++) {
          p.walkTo(-94, 7);
          p.step(1.5);
        }
        const me = p.state().player;
        if (Math.abs(me.x + 94) < 2.5 && Math.abs(me.z - 7) < 1.9) hits++;
      }
      return hits;
    });
    expect(inside).toBe(0);
  });

  test("le foyer de la cabane est éteint ; avec du bois, il s'allume et réchauffe sans toucher au camp", async ({ game }) => {
    await game.teleport(...AT_FIRE);
    expect((await cabinFire(game)).fuel).toBe(0);
    await expect(game.prompt()).toContainText("Il faut du bois");
    await game.setInventory({ wood: 2 });
    await game.setGauges({ warmth: 40 });
    const camp = (await game.state()).fires[0].fuel;
    await game.press("KeyF");
    await expect(game.message()).toContainText("Le feu repart");
    await game.hours(1);
    const s = await game.state();
    expect(s.fires[1].fuel).toBeCloseTo(25 - 7, 0);
    expect(s.gauges.warmth).toBeGreaterThan(42);
    expect(s.fires[0].fuel).toBeCloseTo(camp - 7, 0); // le camp brûle tout seul, au même rythme
  });

  test("la partie s'enregistre et reprend à la cabane", async ({ game }) => {
    await game.teleport(...AT_FIRE);
    await game.call((p) => p.setFuel(80));
    await game.step(12);
    await game.page.waitForTimeout(200);
    const before = await game.state();
    await game.load();
    await expect(game.page.locator("#title .start")).toHaveText("Cliquer pour reprendre au feu de camp");
    await game.page.locator("#title h1").click();
    await game.step(0.1);
    const after = await game.state();
    expect(Math.hypot(after.player.x - before.player.x, after.player.z - before.player.z)).toBeLessThan(0.1);
    for (const i of [0, 1]) expect(Math.abs(after.fires[i].fuel - before.fires[i].fuel)).toBeLessThan(4);
    expect(after.lastFire).toBe(1);
  });

  test("une partie d'une ancienne version est ignorée sans erreur", async ({ game }) => {
    await game.page.waitForTimeout(200);
    await game.page.evaluate(() => new Promise<void>((resolve, reject) => {
      const open = indexedDB.open("carpates-1938", 1);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const t = open.result.transaction("parties", "readwrite");
        t.objectStore("parties").put({ version: 1, day: 3, fuel: 50, items: [] }, "auto");
        t.oncomplete = () => { open.result.close(); resolve(); };
      };
    }));
    await game.load();
    await expect(game.page.locator("#title .start")).toHaveText("Cliquer pour commencer");
  });

  test("mort dans la forêt, Henri reprend au dernier feu où il s'est réchauffé", async ({ game }) => {
    // Sans jamais avoir allumé le foyer de la cabane : retour au camp
    await game.teleport(-75, 3);
    await game.setGauges({ health: 0 });
    await game.step(0.2);
    await game.page.locator("#death").click();
    await game.step(0.1);
    let { player } = await game.state();
    expect(Math.hypot(player.x, player.z)).toBeLessThan(4);

    await game.teleport(...AT_FIRE);
    await game.call((p) => { p.setFuel(10); p.step(1); });
    await game.teleport(-75, 3);
    await game.setGauges({ health: 0 });
    await game.step(0.2);
    await game.page.locator("#death").click();
    await game.step(0.1);
    ({ player } = await game.state());
    expect(Math.hypot(player.x + 92, player.z - 0.5)).toBeLessThan(4);
    expect((await cabinFire(game)).fuel).toBeGreaterThan(39);
  });

  for (const seed of [1, 2, 3]) {
    test(`la nuit, les loups rôdent autour du foyer de la cabane sans y entrer, puis fuient au jour (hasard ${seed})`, async ({ page }) => {
      const game = new GameDriver(page);
      await game.open(seed);
      const r = await game.call((p) => {
        p.setHour(21);
        p.teleport(-90.4, 0.5);
        p.setFuel(100);
        p.spawnWolves(3);
        const spawn = Math.min(...p.wolves().map((w) => w.distance));
        let closest = Infinity;
        let inLight = 0;
        for (let i = 0; i < 600; i++) {
          p.step(0.1);
          const { fire } = p.state();
          for (const w of p.wolves()) {
            closest = Math.min(closest, w.distance);
            if (Math.hypot(w.x - fire.x, w.z - fire.z) < fire.safeRadius - 0.3) inLight++;
          }
        }
        const bites = p.sounds("snarl").length;
        p.setHour(9);
        p.step(20);
        return { spawn, closest, inLight, bites, left: p.wolves().length };
      });
      expect(r.spawn).toBeGreaterThan(16);
      expect(r.closest).toBeLessThan(14);
      expect(r.inLight).toBe(0);
      expect(r.bites).toBe(0);
      expect(r.left).toBe(0);
      expect(game.errors).toEqual([]);
    });
  }

  test("loin du feu dans la forêt, les loups attaquent malgré les sapins", async ({ game }) => {
    const bites = await game.call((p) => {
      p.setHour(22);
      p.teleport(-76, 3);
      p.spawnWolves(3);
      p.step(60);
      return p.sounds("snarl").length;
    });
    expect(bites).toBeGreaterThan(0);
  });
});
