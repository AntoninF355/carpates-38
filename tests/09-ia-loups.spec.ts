import { expect, test, type GameDriver } from "./game";

const DARK_SPOTS = [[-14, 10], [15, 15], [-20, -12], [22, -4]] as const;
const KEYS = ["KeyW", "KeyD", "KeyS", "KeyA"];

/** Henri marche 5 s dans chaque direction ; renvoie la plus petite distance à un rôdeur et les délais grognement-morsure. */
async function walkAround(game: GameDriver) {
  let closest = Infinity;
  const reactions: number[] = [];
  for (const key of KEYS) {
    await game.page.keyboard.down(key);
    const r = await game.call((p) => {
      let closest = Infinity;
      const reactions: number[] = [];
      let growls = p.sounds("growl").length;
      let bites = p.sounds("snarl").length;
      let growlAt = -1;
      for (let i = 0; i < 150; i++) {
        p.setGauges({ health: 100, warmth: 100, food: 100, energy: 100 });
        p.step(1 / 30);
        for (const w of p.wolves()) if (w.state === "prowl") closest = Math.min(closest, w.distance);
        // La morsure d'abord : un autre loup peut grogner à l'image même où le premier mord.
        if (p.sounds("snarl").length > bites && growlAt >= 0) reactions.push((i - growlAt) / 30);
        if (p.sounds("growl").length > growls) growlAt = i;
        growls = p.sounds("growl").length;
        bites = p.sounds("snarl").length;
      }
      return { closest, reactions };
    });
    await game.page.keyboard.up(key);
    closest = Math.min(closest, r.closest);
    reactions.push(...r.reactions);
  }
  return { closest, reactions };
}

test.describe("9. L'IA des loups", () => {
  for (const seed of [1, 2, 3]) {
    test(`les loups rôdent au bord de la lumière, sans y entrer, se chevaucher ni piétiner (graine ${seed})`, async ({ game }) => {
      if (seed > 1) await game.open(seed);
      const r = await game.call((p) => {
        p.setHour(21);
        p.teleport(1.4, 0.6);
        p.spawnWolves(4);
        p.step(5);
        let overlaps = 0;
        let inLight = 0;
        let edge = 0;
        let stops = 0;
        let samples = 0;
        let longestStop = 0;
        const still = [0, 0, 0, 0];
        let before = p.wolves();
        for (let i = 0; i < 1200; i++) {
          // Pas à chaque image : setFuel ajoute un pas de durée nulle qui fausse les mesures d'arrêt.
          if (i % 30 === 0) p.setFuel(70);
          p.step(1 / 30);
          const w = p.wolves();
          const { x, z, safeRadius } = p.state().fire;
          for (let a = 0; a < w.length; a++) {
            samples++;
            const fromEdge = Math.hypot(w[a].x - x, w[a].z - z) - safeRadius;
            edge += fromEdge;
            if (fromEdge < -0.1) inLight++;
            if (Math.hypot(w[a].x - before[a].x, w[a].z - before[a].z) * 30 < 0.2) {
              stops++;
              longestStop = Math.max(longestStop, ++still[a] / 30);
            } else still[a] = 0;
            for (let b = a + 1; b < w.length; b++) if (Math.hypot(w[a].x - w[b].x, w[a].z - w[b].z) < 1.5) overlaps++;
          }
          before = w;
        }
        return { overlaps, inLight, edge: edge / samples, stopped: stops / samples, longestStop };
      });
      expect(r.overlaps).toBe(0);
      expect(r.inLight).toBe(0);
      expect(r.edge, "distance moyenne au bord de la lumière").toBeLessThan(7);
      expect(r.stopped, "part des images à l'arrêt").toBeLessThan(0.1);
      expect(r.longestStop, "secondes coincé sur place").toBeLessThan(3);
    });

    test(`Henri qui marche n'est jamais frôlé par un rôdeur et entend venir la charge (graine ${seed})`, async ({ game }) => {
      if (seed > 1) await game.open(seed);
      await game.call((p) => { p.setHour(21); p.setFuel(0); p.teleport(-14, 10); p.spawnWolves(4); });
      for (const [x, z] of DARK_SPOTS) {
        await game.teleport(x, z);
        await game.step(5);
        const r = await walkAround(game);
        expect(r.closest).toBeGreaterThan(4);
        for (const t of r.reactions) expect(t, "secondes entre grognement et morsure").toBeGreaterThan(0.5);
      }
    });

    test(`la torche tient les loups à distance d'Henri en marche (graine ${seed})`, async ({ game }) => {
      if (seed > 1) await game.open(seed);
      await game.call((p) => { p.setHour(21); p.teleport(1.4, 0.6); p.spawnWolves(4); });
      for (const [x, z] of DARK_SPOTS) {
        await game.call((p) => { p.setFuel(60); p.teleport(1.4, 0.6); p.setInventory({ wood: 1 }); });
        await game.press("KeyG");
        await game.teleport(x, z);
        await game.step(5);
        const r = await walkAround(game);
        expect((await game.state()).torch.lit).toBe(true);
        expect(r.closest).toBeGreaterThan(3.5);
        expect(r.reactions).toEqual([]);
        await game.step(6); // la torche s'éteint avant l'endroit suivant
      }
    });
  }

  test("dans le cercle de lumière, même tout au bord, Henri n'est pas mordu", async ({ game }) => {
    const bites = await game.call((p) => {
      p.setHour(21);
      p.spawnWolves(1);
      p.setFuel(70);
      const radius = p.state().fire.safeRadius;
      p.clearSounds();
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        for (const inside of [0.1, 0.3, 0.45]) {
          const r = radius - inside;
          p.teleport(Math.cos(a) * r, Math.sin(a) * r);
          p.setWolf(0, { x: Math.cos(a) * (r + 8), z: Math.sin(a) * (r + 8), state: "charge" });
          for (let i = 0; i < 30; i++) { p.setFuel(70); p.step(0.1); }
        }
      }
      return p.sounds("snarl").length;
    });
    expect(bites).toBe(0);
  });

  test("Henri revient dans la lumière pendant une charge : le loup renonce et jappe", async ({ game }) => {
    const r = await game.call((p) => {
      p.setHour(21);
      p.setFuel(70);
      p.teleport(-14, 10);
      p.spawnWolves(1);
      p.setWolf(0, { x: -20, z: 14, state: "charge" });
      p.step(0.3);
      p.clearSounds();
      p.teleport(-4, 3);
      p.step(0.1);
      const state = p.wolves()[0].state;
      p.step(3);
      return { state, yelps: p.sounds("yelp").length, bites: p.sounds("snarl").length };
    });
    expect(r).toEqual({ state: "prowl", yelps: 1, bites: 0 });
  });

  test("un loup qui charge contourne le feu sans s'y bloquer", async ({ game }) => {
    const times = await game.call((p) => {
      p.setHour(21);
      p.spawnWolves(1);
      const times: number[] = [];
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2;
        const x = Math.cos(a) * 12;
        const z = Math.sin(a) * 12;
        p.setFuel(100);
        p.setGauges({ health: 100 });
        p.teleport(x, z);
        p.setWolf(0, { x: -x, z: -z, state: "charge" });
        p.clearSounds();
        let t = 0;
        while (t < 20 && !p.sounds("snarl").length) { p.step(1 / 30); t += 1 / 30; }
        times.push(t);
      }
      return times.sort((a, b) => a - b);
    });
    expect(times[6], "temps médian").toBeLessThan(6.2);
    expect(times[11], "temps le plus long").toBeLessThan(14);
  });

  test("la meute n'apparaît pas sur Henri, et disparaît vite en fuyant, même au bord du monde", async ({ game }) => {
    const r = await game.call((p) => {
      let nearest = Infinity;
      let slowest = 0;
      for (const d of [5, 30, 39]) {
        for (let k = 0; k < 8; k++) {
          const a = (k / 8) * Math.PI * 2;
          const x = Math.cos(a) * d;
          const z = Math.sin(a) * d;
          p.setHour(21);
          p.teleport(x, z);
          p.spawnWolves(4);
          for (const w of p.wolves()) nearest = Math.min(nearest, w.distance);
          // Juste derrière Henri, côté crête : le pire cas pour fuir
          for (let i = 0; i < 4; i++) p.setWolf(i, { x: x * 1.1 + (i % 2 ? 3 : -3), z: z * 1.1 + (i > 1 ? 3 : -3) });
          p.setHour(8);
          let t = 0;
          while (t < 30 && p.wolves().length) { p.step(0.1); t += 0.1; }
          slowest = Math.max(slowest, t);
        }
      }
      return { nearest, slowest };
    });
    expect(r.nearest).toBeGreaterThan(17); // 20, moins la dispersion de la meute
    expect(r.slowest, "secondes pour disparaître").toBeLessThan(10);
  });

  test("les hurlements viennent d'un vrai loup, pas du milieu de la meute", async ({ game }) => {
    const pans = await game.call((p) => {
      p.setHour(21);
      p.teleport(1.4, 0.6);
      p.spawnWolves(4);
      p.clearSounds();
      const me = p.state().player;
      const o = p.screenPoint(me.x, me.z);
      const dx = p.screenPoint(me.x + 1, me.z).x - o.x;
      const dz = p.screenPoint(me.x, me.z + 1).x - o.x;
      const n = Math.hypot(dx, dz);
      // Deux loups à gauche, deux à droite : le centre de la meute tombe sur Henri.
      for (let i = 0; i < 2400; i++) { // 240 s, soit 8 h de jeu : plusieurs hurlements
        p.setFuel(70);
        for (let k = 0; k < 4; k++) {
          const s = k % 2 ? 11 : -11;
          const q = k > 1 ? 2 : -2;
          p.setWolf(k, { x: me.x + (dx * s - dz * q) / n, z: me.z + (dz * s + dx * q) / n });
        }
        p.step(0.1);
      }
      return p.sounds("howl").map((h) => h.pan);
    });
    expect(pans.length).toBeGreaterThan(1);
    for (const pan of pans) expect(Math.abs(pan)).toBeGreaterThan(0.4);
  });

  test("chaque loup jappe une fois quand la fusée part", async ({ game }) => {
    await game.call((p) => { p.setHour(21); p.teleport(-14, 10); p.spawnWolves(4); p.step(3); p.clearSounds(); });
    await game.setInventory({ flares: 1 });
    await game.press("KeyX");
    await game.step(1);
    expect(await game.call((p) => p.sounds("yelp").length)).toBe(4);
  });

  test("Henri dort sans être mordu tant que le feu brûle", async ({ game }) => {
    await game.call((p) => { p.setHour(21); p.teleport(1.4, 0.6); p.setFuel(100); p.spawnWolves(4); p.step(5); });
    await game.setGauges({ warmth: 100, food: 100, energy: 10, health: 100 });
    await game.press("KeyV");
    const r = await game.call((p) => {
      const asleep = p.state().sleeping;
      let inside = 0;
      for (let i = 0; i < 300 && p.state().sleeping; i++) {
        p.setFuel(80);
        p.step(1 / 30);
        const { x, z, safeRadius } = p.state().fire;
        for (const w of p.wolves()) if (Math.hypot(w.x - x, w.z - z) < safeRadius - 0.5) inside++;
      }
      return { asleep, inside, bites: p.sounds("snarl").length };
    });
    expect(r).toEqual({ asleep: true, inside: 0, bites: 0 });
  });

  test("la meute laisse un répit entre deux attaques", async ({ game }) => {
    const r = await game.call((p) => {
      const o = p.openSpot();
      p.setHour(22);
      p.teleport(o.x, o.z);
      p.spawnWolves(4);
      const bites: number[] = [];
      let seen = 0;
      for (let t = 0; t < 90; t += 0.1) {
        if (t % 5 < 0.1) p.setGauges({ health: 100, warmth: 100, food: 100 });
        p.step(0.1);
        const n = p.sounds("snarl").length;
        if (n > seen) bites.push(t);
        seen = n;
      }
      return bites;
    });
    const gaps = r.slice(1).map((t, i) => t - r[i]);
    expect(r.length).toBeGreaterThan(4); // la nuit sans feu reste dangereuse
    expect(Math.min(...gaps)).toBeGreaterThan(10); // ATTACK_PAUSE, plus la charge
  });

  test("les loups se rapprochent un peu quand le feu faiblit, sans entrer dans la lumière", async ({ game }) => {
    const r = await game.call((p) => {
      p.setHour(19.5);
      p.teleport(1.4, 0.6);
      p.spawnWolves(4);
      let inside = 0;
      // Même meute, feu plein puis feu bas, 17 s de mesure après 8 s d'adaptation
      const mean = (fuel: number) => {
        let sum = 0, n = 0;
        for (let i = 0; i < 250; i++) {
          if (i % 10 === 0) p.setFuel(fuel);
          p.step(0.1);
          if (i < 80) continue;
          const f = p.state().fire;
          for (const w of p.wolves()) {
            sum += w.distance;
            n++;
            if (Math.hypot(w.x - f.x, w.z - f.z) < f.safeRadius - 0.15) inside++;
          }
        }
        return sum / n;
      };
      const high = mean(100);
      const low = mean(10);
      return { high, low, inside, wolves: p.wolves().length };
    });
    expect(r.wolves).toBe(4);
    expect(r.high - r.low).toBeGreaterThan(1);
    expect(r.high - r.low).toBeLessThan(3);
    expect(r.low).toBeGreaterThan(7.5);
    expect(r.inside).toBe(0);
  });
});
