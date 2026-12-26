import { expect, test, type GameDriver } from "./game";

/** Suit Vasile de la rencontre à la cabane, comme un joueur ; renvoie les messages affichés. */
function followToCabin(game: GameDriver, from: readonly [number, number]) {
  return game.call((p, [x, z]) => {
    p.setHour(14.95);
    p.teleport(x, z);
    const messages: string[] = [];
    const start = p.state().time.now;
    let steps = 0;
    for (; steps < 3000; steps++) {
      p.step(0.1);
      const { story } = p.state();
      const m = document.getElementById("message")!.textContent!;
      if (messages.at(-1) !== m) messages.push(m);
      if (story.stage === "guide" && steps % 5 === 0) p.walkTo(story.vasile!.x + 2, story.vasile!.z);
      if (story.stage === "accueil") break;
    }
    return { messages, stage: p.state().story.stage, hours: p.state().time.now - start };
  }, from);
}

/** Entre dans la cabane ouverte et s'approche de la table. */
async function toTable(game: GameDriver) {
  await game.call((p) => {
    const { table } = p.forest();
    p.walkTo(table.x - 0.2, table.z - 1.2);
    p.step(9);
  });
}

test.describe("14. Vasile", () => {
  for (const [name, x, z] of [["au camp", 4, 3], ["à l'autre bout du plateau", 30, -20], ["près de l'épave", 13, -5], ["dans la forêt", -75, -15], ["devant la cabane", -90, 0]] as const) {
    test(`vient chercher Henri ${name} et le mène à la cabane`, async ({ game }) => {
      const r = await followToCabin(game, [x, z]);
      expect(r.stage).toBe("accueil");
      expect(r.hours).toBeLessThan(3);
      expect(r.messages.join("\n")).toContain("Une silhouette approche");
      expect(r.messages.join("\n")).toContain("Suivez-moi");
      expect(r.messages.join("\n")).not.toContain("traces de raquettes"); // les lieux ne lui coupent pas la parole
    });
  }

  test("il apparaît hors de vue, jamais sous les yeux d'Henri", async ({ game }) => {
    const distances = await game.call((p) => {
      const out: number[] = [];
      for (const [x, z] of [[4, 3], [-20, 4], [-50, 2], [-70, 4], [-90, 0], [30, 20]]) {
        p.setHour(14.95);
        p.teleport(x, z);
        for (let i = 0; i < 100 && !p.state().story.vasile; i++) p.step(0.1);
        const v = p.state().story.vasile!;
        out.push(Math.hypot(v.x - x, v.z - z));
        // Henri s'éloigne : Vasile renonce, et la visite suivante est pour le lendemain
        p.teleport(x > -40 ? -110 : 35, 0);
        p.setGauges({ warmth: 100, food: 100, energy: 100 });
        for (let i = 0; i < 2500 && p.state().story.stage !== "seul"; i++) {
          p.teleport(x > -40 ? -110 : 35, 0);
          p.step(0.1);
        }
      }
      return out;
    });
    for (const d of distances) expect(d).toBeGreaterThan(20);
  });

  test("si Henri ne le suit pas, il repart et revient le lendemain", async ({ game }) => {
    const r = await game.call((p) => {
      p.setHour(14.95);
      p.teleport(4, 3);
      const stages: string[] = [];
      let leaving = "";
      for (let i = 0; i < 2400; i++) {
        p.step(0.1);
        const { stage } = p.state().story;
        if (stages.at(-1) !== stage) stages.push(stage);
        const m = document.getElementById("message")!.textContent!;
        if (m.includes("Je repasserai")) leaving = m;
        if (stage === "seul" && stages.length > 1) break;
      }
      const { story, time } = p.state();
      return { stages, leaving, story, day: time.day, hour: time.hour };
    });
    expect(r.stages).toEqual(["seul", "approche", "parle", "guide", "repart", "seul"]);
    expect(r.leaving).toContain("Je repasserai demain");
    expect(r.story).toMatchObject({ visitDay: 2, vasile: null });
    // Toujours fermée tant qu'il n'a pas ouvert
    await game.setGauges({ warmth: 90, food: 90, energy: 90 });
    const second = await followToCabin(game, [4, 3]);
    expect(second.stage).toBe("accueil");
    expect((await game.state()).time.day).toBe(2);
  });

  test("il attend Henri qui traîne, puis repart avec lui", async ({ game }) => {
    const r = await game.call((p) => {
      p.setHour(14.95);
      p.teleport(4, 3);
      for (let i = 0; i < 600 && p.state().story.stage !== "guide"; i++) p.step(0.1);
      p.step(10);
      const a = p.state().story.vasile!;
      p.step(5);
      const b = p.state().story.vasile!;
      const message = document.getElementById("message")!.textContent;
      p.walkTo(b.x + 2, b.z);
      p.step(8);
      const c = p.state().story.vasile!;
      return { still: Math.hypot(a.x - b.x, a.z - b.z), again: Math.hypot(c.x - b.x, c.z - b.z), message };
    });
    expect(r.still).toBeLessThan(0.1);
    expect(r.message).toContain("Par ici");
    expect(r.again).toBeGreaterThan(5);
  });

  test("dans la cabane : Henri entre d'un clic, partage la soupe et se réchauffe au poêle", async ({ game }) => {
    await followToCabin(game, [-88, 0]);
    await game.step(6);
    await game.setGauges({ food: 40, warmth: 40, energy: 50 });
    await game.clickWorld(-94, 7, 3.2); // le toit
    await game.step(8);
    expect((await game.state()).inside).toBe(true);
    await toTable(game);
    await expect(game.prompt()).toContainText("partager la soupe");
    await game.press("KeyF");
    const s = await game.state();
    expect(s.gauges.food).toBeGreaterThan(85);
    expect(s.story.stage).toBe("soiree");
    await expect(game.message()).toContainText("La soupe est brûlante");
    await expect(game.prompt()).toBeHidden(); // une seule fois
    const said = await game.call((p) => {
      const out = new Set<string>();
      for (let i = 0; i < 200; i++) { p.step(0.1); out.add(document.getElementById("message")!.textContent!); }
      return [...out].join("\n");
    });
    expect(said).toContain("Une sacoche scellée");
    expect(said).toContain("Reposez-vous");

    await game.hours(1);
    expect((await game.state()).gauges.warmth).toBeGreaterThan(s.gauges.warmth + 5);
  });

  test("on dort près du poêle et on ressort par la porte", async ({ game }) => {
    await followToCabin(game, [-88, 0]);
    await toTable(game);
    await game.press("KeyF");
    await game.call((p) => { const { stove } = p.forest(); p.walkTo(stove.x, stove.z - 1.3); p.step(5); p.setHour(21); p.setFuel(100); });
    await game.setGauges({ warmth: 90, food: 90, energy: 30 });
    await game.press("KeyV");
    expect((await game.state()).sleeping).toBe(true);
    await game.call((p) => { for (let i = 0; i < 3000 && p.state().sleeping; i++) p.step(1 / 30); });
    const s = await game.state();
    expect(s.gauges.energy).toBeGreaterThan(90);
    expect(s.gauges.health).toBeGreaterThan(99);
    await game.call((p) => { p.walkTo(-89, 0); p.step(8); });
    const out = await game.state();
    expect(out.inside).toBe(false);
    expect(Math.hypot(out.player.x + 89, out.player.z)).toBeLessThan(0.5);
  });

  test("les loups n'entrent pas dans la cabane, même poêle éteint", async ({ game }) => {
    await followToCabin(game, [-88, 0]);
    const r = await game.call((p) => {
      const { entry } = p.forest();
      p.walkTo(entry.x, entry.z);
      p.step(6);
      p.setHour(22);
      p.setFuel(0);
      p.spawnWolves(4);
      let entered = 0;
      for (let i = 0; i < 900; i++) {
        p.step(0.1);
        for (const w of p.wolves()) if (Math.abs(w.x + 94) < 3.3 && Math.abs(w.z - 7) < 2.5) entered++;
      }
      return { inside: p.state().inside, entered, bites: p.sounds("snarl").length };
    });
    expect(r).toEqual({ inside: true, entered: 0, bites: 0 });
  });

  test("la soirée survit à un rechargement ; une rencontre interrompue recommence", async ({ game }) => {
    const reload = async () => {
      await game.page.waitForTimeout(200); // l'écriture est asynchrone
      await game.load();
      await game.page.locator("#title h1").click();
      await game.step(0.2);
    };
    await game.call((p) => { p.setHour(14.95); p.teleport(2, 1); for (let i = 0; i < 600 && p.state().story.stage !== "parle"; i++) p.step(0.1); p.step(11); });
    await reload();
    expect(["approche", "parle"]).toContain((await game.state()).story.stage);

    await followToCabin(game, [-88, 0]);
    await toTable(game);
    await game.press("KeyF");
    await game.step(12);
    const before = await game.state();
    await reload();
    const after = await game.state();
    expect(after.story.stage).toBe("soiree");
    expect(after.story.vasile).not.toBeNull();
    expect(after.inside).toBe(true);
    expect(Math.abs(after.fires[2].fuel - before.fires[2].fuel)).toBeLessThan(4);
    await game.call((p) => { p.walkTo(-89, 0); p.step(8); });
    expect((await game.state()).inside).toBe(false); // la porte est restée ouverte
  });
});

test.describe("Chemins et caméra", () => {
  test("le clic mène à tous les fagots du monde", async ({ game }) => {
    const missed = await game.call((p) => p.nearby(500, "wood").filter((w) => {
      p.setGauges({ warmth: 100, food: 100, energy: 100, health: 100 });
      p.teleport(-34, 4);
      p.walkTo(w.x, w.z);
      for (let i = 0; i < 700; i++) {
        p.step(0.1);
        const { player } = p.state();
        if (Math.hypot(player.x - w.x, player.z - w.z) <= w.reach) return false;
        if (!player.walkingToTarget) return true;
      }
      return true;
    }).map((w) => [w.x, w.z]));
    expect(missed).toEqual([]);
  });

  test("la vue reste centrée sur Henri après une longue marche", async ({ game }) => {
    await game.call((p) => { p.teleport(4, 3); p.walkTo(-88, 0); p.step(40); });
    const { player } = await game.state();
    expect(Math.hypot(player.x + 88, player.z)).toBeLessThan(0.5);
    const at = await game.call((p) => { const s = p.state().player; return p.screenPoint(s.x, s.z, 0.8); });
    expect(Math.hypot(at.x - 640, at.y - 360)).toBeLessThan(15);
  });
});
