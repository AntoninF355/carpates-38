import { expect, test, type GameDriver } from "./game";
import { playDays } from "./joueurs";

/** Heures de jeu entre l'alerte (jauge à 25), la jauge vide et la mort, loin du feu et sans loups. */
function margin(game: GameDriver, gauge: "warmth" | "food" | "energy", hour: number) {
  return game.call((p, [gauge, hour]) => {
    document.getElementById("death")!.click(); // reprend après la mort de la mesure précédente
    const full = { warmth: 100, food: 100, energy: 100 };
    p.setHour(hour);
    p.teleport(0, 20);
    p.setGauges({ ...full, health: 100, [gauge]: 25 });
    let empty = Infinity;
    const start = p.state().time.now;
    for (let n = 0; n < 2000; n++) {
      const h = p.state().time.hour;
      if (h > 17 && h < 24) p.spawnWolves(0); // une meute vide : nuit sans loups
      p.setGauges({ ...full, [gauge]: p.state().gauges[gauge] });
      p.step(0.5);
      const s = p.state();
      const t = s.time.now - start;
      if (s.gauges[gauge] <= 0) empty = Math.min(empty, t);
      if (s.dead) return { empty, death: t };
    }
    return { empty, death: Infinity };
  }, [gauge, hour] as const);
}

/** Se couche à 21 h avec un feu donné et les loups autour. */
function sleepFrom21(game: GameDriver, fuel: number) {
  return game.call((p, fuel) => {
    p.setHour(21);
    p.teleport(1.4, 0.6);
    p.setFuel(fuel);
    p.setGauges({ warmth: 90, food: 90, energy: 30, health: 100 });
    window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyV" }));
    for (let i = 0; i < 3000 && p.state().sleeping; i++) p.step(1 / 30);
    return { ...p.state(), bites: p.sounds("snarl").length };
  }, fuel);
}

test.describe("10. Équilibrage de la survie", () => {
  test("après l'alerte, le joueur a le temps de réagir ; le froid tue avant la faim", async ({ game }) => {
    const coldNight = await margin(game, "warmth", 19);
    const coldDay = await margin(game, "warmth", 7);
    const hunger = await margin(game, "food", 10);
    const tired = await margin(game, "energy", 10);
    expect(coldNight.empty).toBeGreaterThan(1.6);
    expect(coldNight.death).toBeGreaterThan(6.5);
    expect(coldNight.death).toBeLessThan(13.5); // le froid reste une vraie menace
    expect(coldDay.death).toBeGreaterThan(coldNight.death);
    expect(hunger.death).toBeGreaterThan(coldDay.death * 1.3);
    expect(tired.empty).toBeGreaterThan(4);
    expect(tired.death).toBe(Infinity); // la fatigue ralentit, elle ne tue pas
  });

  test("un feu plein à 21 h tient jusqu'au matin, sans morsure", async ({ game }) => {
    const s = await sleepFrom21(game, 100);
    expect(s.time.hour).toBeGreaterThan(5.5);
    expect(s.time.hour).toBeLessThan(8);
    expect(s.fire.fuel).toBeGreaterThan(0);
    expect(s.gauges.energy).toBeGreaterThan(95);
    expect(s.bites).toBe(0);
  });

  test("un feu bas donne une nuit plus courte et moins reposante", async ({ game }) => {
    const s = await sleepFrom21(game, 30);
    expect(s.time.hour).toBeLessThan(5);
    expect(s.gauges.energy).toBeLessThan(80);
    expect(s.gauges.energy).toBeGreaterThan(45);
    expect(s.fire.fuel).toBeGreaterThan(5); // le froid le réveille à temps pour sauver le feu
    expect(s.bites).toBe(0);
    await expect(game.message()).toContainText("le feu va s'éteindre");
  });

  test("à durée égale, un grand feu repose mieux qu'un petit", async ({ game }) => {
    const rest = (fuel: number) => game.call((p, fuel) => {
      p.setHour(22);
      p.teleport(1.4, 0.6);
      p.setGauges({ warmth: 100, food: 100, energy: 10, health: 100 });
      p.setFuel(fuel);
      window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyV" }));
      const from = p.state().time.now;
      while (p.state().sleeping && p.state().time.now < from + 1) p.step(1 / 30);
      const gained = p.state().gauges.energy - 10;
      p.setFuel(0); // réveille Henri pour la mesure suivante
      p.step(0.1);
      return gained;
    }, fuel);
    const big = await rest(100);
    const small = await rest(25);
    expect(small).toBeGreaterThan(3);
    expect(big / small).toBeGreaterThan(1.5);
  });

  test("impossible de s'endormir près de braises", async ({ game }) => {
    await game.teleport(1.4, 0.6);
    await game.call((p) => p.setFuel(6));
    await game.setGauges({ energy: 20 });
    await game.press("KeyV");
    expect((await game.state()).sleeping).toBe(false);
    await expect(game.message()).toContainText("trop faible pour dormir");
  });

  test("une nuit de feu demande plusieurs bûches, mais moins qu'un chargement", async ({ game }) => {
    const burnt = await game.call((p) => {
      p.setFuel(100);
      p.advanceHours(1);
      return (100 - p.state().fire.fuel) * 12; // de 18 h à 6 h
    });
    expect(burnt / 25).toBeGreaterThan(3);
    expect(burnt / 25).toBeLessThan(5.5); // sur 6 portées : il en reste pour une torche
  });

  test("les églantiers couvrent la faim de justesse, et demandent de marcher", async ({ game }) => {
    const r = await game.call((p) => {
      p.teleport(1.4, 0.6);
      const bushes = p.nearby(99, "bush");
      p.setGauges({ food: 90 });
      p.advanceHours(2);
      const need = ((90 - p.state().gauges.food) / 2) * 24;
      return { distances: bushes.map((b) => b.distance), need };
    });
    const perDay = (r.distances.length * 3 * 15) / 2; // 3 cynorhodons à 15 points, repousse en 48 h
    expect(perDay / r.need).toBeGreaterThan(1);
    expect(perDay / r.need).toBeLessThan(1.5);
    expect(Math.min(...r.distances)).toBeGreaterThan(8);
  });

  for (const seed of [0, 1]) {
    test(`le joueur ordinaire passe trois jours sans être en danger (hasard ${seed})`, async ({ game }) => {
      const r = await game.call(playDays, { profile: "ordinaire", days: 3, wolves: true, seed });
      expect(r.died).toBe("");
      expect(r.min.health).toBeGreaterThan(70);
      expect(r.min.warmth).toBeGreaterThan(25);
      // Premier matin : l'alerte de faim n'est pas passée pendant le sommeil
      expect(r.mornings[0].food).toBeGreaterThan(25);
      for (const m of r.mornings) expect(m.energy).toBeGreaterThan(85);
    });
  }

  test("ne rien faire tue la première nuit, pas tout de suite", async ({ game }) => {
    const start = (await game.state()).time.now;
    const r = await game.call(playDays, { profile: "passif", days: 1, wolves: false });
    const hours = (await game.state()).time.now - start;
    expect(r.died).not.toBe("");
    expect(hours).toBeGreaterThan(8);
  });

  test("le négligent passe sa première nuit, mais la deuxième le met en danger", async ({ game }) => {
    const r = await game.call(playDays, { profile: "négligent", days: 2, wolves: true });
    expect(r.mornings.length).toBeGreaterThanOrEqual(1);
    expect(r.mornings[0].health).toBeGreaterThan(40);
    expect(r.min.health).toBeLessThan(60);
  });
});
