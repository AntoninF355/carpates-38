import { expect, test, type GameDriver } from "./game";
import { playDays } from "./joueurs";

/** Secondes réelles entre l'alerte (jauge à 25), la jauge vide et la mort, loin du feu et sans loups. */
function margin(game: GameDriver, gauge: "warmth" | "food" | "energy", hour: number) {
  return game.call((p, [gauge, hour]) => {
    document.getElementById("death")!.click(); // reprend après la mort de la mesure précédente
    const full = { warmth: 100, food: 100, energy: 100 };
    p.setHour(hour);
    p.teleport(0, 20);
    p.setGauges({ ...full, health: 100, [gauge]: 25 });
    let empty = Infinity;
    for (let t = 0.5; t <= 400; t += 0.5) {
      const h = p.state().time.hour;
      if (h > 17 && h < 24) p.spawnWolves(0); // une meute vide : nuit sans loups
      p.setGauges({ ...full, [gauge]: p.state().gauges[gauge] });
      p.step(0.5);
      const s = p.state();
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
    expect(coldNight.empty).toBeGreaterThan(25);
    expect(coldNight.death).toBeGreaterThan(100);
    expect(coldNight.death).toBeLessThan(200); // le froid reste une vraie menace
    expect(coldDay.death).toBeGreaterThan(coldNight.death);
    expect(hunger.death).toBeGreaterThan(coldDay.death * 1.3);
    expect(tired.empty).toBeGreaterThan(60);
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

  test("un feu à moitié plein donne une nuit plus courte et moins reposante", async ({ game }) => {
    const s = await sleepFrom21(game, 50);
    expect(s.time.hour).toBeLessThan(5);
    expect(s.gauges.energy).toBeLessThan(92);
    expect(s.gauges.energy).toBeGreaterThan(60);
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

  test("le négligent souffre, mais survit au moins à sa première nuit", async ({ game }) => {
    const r = await game.call(playDays, { profile: "négligent", days: 1, wolves: true });
    expect(r.died).toBe("");
    expect(r.min.health).toBeLessThan(95);
    expect(r.min.health).toBeGreaterThan(40);
  });
});
