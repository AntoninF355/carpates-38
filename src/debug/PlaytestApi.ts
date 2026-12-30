import { Matrix, Ray, Vector3 } from "@babylonjs/core";
import type { SoundName } from "../audio/Sound";
import type { Game } from "../game/Game";
import type { InteractKind } from "../game/Interactables";
import { CABIN_DOOR, CABIN_ENTRY, STOVE, TABLE } from "../game/cabin";
import type { Stage } from "../game/Story";
import type { Gauge, Inventory } from "../game/Survival";
import { TRAIL, worldEdge } from "../game/terrain";
import type { Prologue } from "../prologue/Prologue";
import { groundAt, SUN } from "../prologue/landscape";
import { BEATS } from "../prologue/Storm";

/**
 * API de débogage, exposée sur `window.playtest` en développement et en mode test seulement.
 * Les accès `game["champ"]` lisent volontairement des membres privés : le jeu n'a rien à exposer pour les tests.
 */
const STEP = 1 / 30;

export interface SoundEvent {
  name: SoundName;
  pan: number;
  volume: number;
  /** Heure absolue de jeu (jour × 24 + heure). */
  at: number;
}

export interface NearbyItem {
  /** Rang stable de l'objet dans le monde. */
  id: number;
  kind: InteractKind;
  x: number;
  z: number;
  distance: number;
  reach: number;
  inReach: boolean;
  available: boolean;
}

export function installPlaytestApi(game: Game, prologue: () => Prologue | null) {
  const sounds: SoundEvent[] = [];
  const now = () => game["dayNight"].day * 24 + game["dayNight"].time;
  game.sound.onPlay = (name, pan, volume) => {
    sounds.push({ name, pan, volume, at: now() });
    if (sounds.length > 20000) sounds.splice(0, 10000);
  };

  const distanceTo = (p: Vector3) =>
    Math.hypot(p.x - game["player"].position.x, p.z - game["player"].position.z);

  const api = {
    /** Photographie complète de l'état du jeu. */
    state() {
      const p = game["player"];
      const s = game.survival;
      const fire = game["fire"];
      const torch = game["torch"];
      const day = game["dayNight"];
      return {
        started: game["started"],
        paused: game.paused,
        sleeping: game["sleeping"],
        dead: game["dead"],
        time: { day: day.day, hour: day.time, now: now(), daylight: day.daylight },
        player: {
          x: p.position.x, y: p.position.y, z: p.position.z,
          facing: p.facing, walkingToTarget: p.moveTarget !== null,
        },
        gauges: { warmth: s.warmth, food: s.food, energy: s.energy, health: s.health } as Record<Gauge, number>,
        inventory: { ...s.inventory },
        fire: {
          x: fire.position.x, z: fire.position.z, fuel: fire.fuel, strength: fire.strength,
          heat: fire.heatAt(p.position), safeRadius: game["fireRadius"],
        },
        /** Tous les foyers : le camp, puis la cabane. `fire` est le plus proche d'Henri. */
        fires: game["fires"].map((f) => ({ x: f.position.x, z: f.position.z, fuel: f.fuel })),
        lastFire: game["lastFire"],
        inside: game["inside"],
        story: {
          stage: game["story"].stage,
          visitDay: game["story"].visitDay,
          searched: game["story"].searched,
          drowsy: game["story"].drowsy,
          grip: game["story"].grip,
          busy: game["story"].busy,
          vasile: game["story"].present ? { x: game["story"].figure.position.x, z: game["story"].figure.position.z } : null,
        },
        torch: { lit: torch.lit, hoursLeft: torch.hoursLeft },
        flareActive: game["flare"].active,
        audioReady: game.sound.ready,
      };
    },

    /** Objets interactifs, du plus proche au plus lointain. */
    nearby(radius = 10, kind?: InteractKind): NearbyItem[] {
      return game["items"]
        .map((i, id) => ({
          id, kind: i.kind, x: i.position.x, z: i.position.z, reach: i.reach, available: i.available,
          distance: distanceTo(i.position), inReach: distanceTo(i.position) <= i.reach,
        }))
        .filter((i) => i.distance <= radius && (!kind || i.kind === kind))
        .sort((a, b) => a.distance - b.distance);
    },

    wolves() {
      return game["pack"].wolves.map((w) => ({
        state: w.state, x: w.position.x, z: w.position.z, distance: distanceTo(w.position),
      }));
    },

    /** Un endroit dégagé sur `clearance` unités, assez loin du feu. */
    openSpot(clearance = 4.5) {
      const cs = game["colliders"];
      for (let r = 9; r < 34; r += 0.5) {
        for (let a = 0; a < Math.PI * 2; a += 0.15) {
          const x = Math.cos(a) * r;
          const z = Math.sin(a) * r;
          if (cs.every((c) => Math.hypot(c.x - x, c.z - z) - c.r > clearance)) return { x, z };
        }
      }
      throw new Error(`Aucun endroit dégagé sur ${clearance} unités`);
    },

    /** Reprend l'histoire à une étape, Henri dans la cabane. */
    setStory(stage: Stage, searched = false) {
      const { x, z } = CABIN_ENTRY;
      game["story"].restore({ stage, visitDay: 1, searched });
      game.survival.inventory.bag = searched;
      api.teleport(x, z);
    },

    /** Repères de la zone 2 : le sentier, la porte de la cabane, et la distance au bord du monde (négative à l'intérieur). */
    forest() {
      return { trail: TRAIL.map((p) => ({ ...p })), door: { ...CABIN_DOOR }, entry: { ...CABIN_ENTRY }, table: { ...TABLE }, stove: { ...STOVE } };
    },
    edgeDistance(x: number, z: number) {
      return worldEdge(x, z).distance;
    },

    /** Enferme un point derrière un anneau d'obstacles : Henri ne peut plus l'atteindre. */
    enclose(x: number, z: number, radius: number) {
      const ring = Array.from({ length: 24 }, (_, i) => {
        const a = (i / 24) * Math.PI * 2;
        return { x: x + Math.cos(a) * radius, z: z + Math.sin(a) * radius, r: 0.4 };
      });
      game["setWalkColliders"]([...game["walkColliders"], ...ring]);
    },

    /** Obstacles (troncs, rochers, épave, feu). */
    colliders() {
      return game["colliders"].map((c) => ({ ...c }));
    },

    /** Les textes à l'écran : l'indication ou la narration en bas, et la bulle de dialogue (vide si personne ne parle). */
    texts() {
      const bubble = document.getElementById("speech")!;
      return {
        message: document.getElementById("message")!.textContent!,
        speech: bubble.classList.contains("visible") ? bubble.textContent! : "",
      };
    },

    /** Le vol du prologue, ou null une fois à terre. */
    flight() {
      const p = prologue();
      if (!p) return null;
      const { x, z, altitude, heading, bank, pitch, speed, tooLow, drifting } = p.flight;
      return {
        step: p.step, x, z, altitude, heading, bank, pitch, speed, tooLow, drifting,
        ground: groundAt(x, z), readings: p.readings!, storm: p.storm.beat?.name ?? null, choices: { ...p.storm.choices },
        view: p["weather"].view, front: p["weather"].front, grip: p.flight.grip,
        farewell: p.farewell?.moment?.name ?? null, lucienAlive: p.farewell?.alive ?? true, crashed: p.storm.crashed, hint: document.getElementById("flight-hint")!.textContent!,
      };
    },
    /** Dans la direction du soleil : distance du relief qui le cache (null s'il est dégagé) et distance du soleil. */
    towardSun() {
      const p = prologue();
      if (!p) return null;
      p.scene.updateTransformMatrix(true);
      const ray = new Ray(new Vector3(p.flight.x, p.flight.altitude, p.flight.z), SUN, 50000);
      const hit = (name: string) => {
        for (const m of p.scene.meshes) if (m.name === name) m.computeWorldMatrix(true);
        const r = p.scene.pickWithRay(ray, (m) => m.name === name);
        return r?.hit ? r.distance : null;
      };
      return { ground: hit("relief"), sun: hit("soleil") };
    },
    /** Simule des secondes de vol ; s'arrête si le prologue se termine. */
    fly(seconds: number) {
      for (let i = Math.round(seconds / STEP); i > 0 && prologue(); i--) prologue()!.simulate(STEP);
    },
    /** Va droit à un moment de la tempête : "mur", "horizon", "boussole", "altimètre", "moteur"… */
    storm(beat = "mur") {
      const i = BEATS.findIndex((b) => b.name === beat);
      if (i < 0) throw new Error(`Moment inconnu : ${beat}`);
      prologue()?.skipToStorm(i);
    },
    /** Va droit à l'épave, juste après la chute. */
    farewell() {
      prologue()?.skipToFarewell();
    },
    /** Place l'avion pour essayer une situation. */
    setFlight(values: { x?: number; z?: number; altitude?: number; heading?: number }) {
      const p = prologue();
      if (p) Object.assign(p.flight, values);
    },

    sounds(name?: SoundName) {
      return sounds.filter((s) => !name || s.name === name);
    },
    clearSounds() {
      sounds.length = 0;
    },

    /** Fige ou relance l'horloge du jeu ; le rendu continue. */
    pause(value = true) {
      game.paused = value;
    },

    /** Simule des secondes réelles de jeu, aussi vite que possible. */
    step(seconds: number) {
      for (let i = Math.round(seconds / STEP); i > 0; i--) game.simulate(STEP);
    },

    /** Simule des heures de jeu éveillé : tout évolue (jauges, feu, loups). */
    advanceHours(hours: number) {
      api.step((hours * game["dayNight"].secondsPerDay) / 24);
    },

    /** Saute à une heure donnée (la prochaine occurrence), sans simuler l'intervalle. */
    setHour(hour: number) {
      const d = game["dayNight"];
      d.addHours((hour - d.time + 24) % 24);
      game.simulate(0);
    },

    teleport(x: number, z: number) {
      game["pending"] = null;
      game["player"].teleport(x, z);
      game["cam"].camera.target.set(x, game["player"].position.y + 0.8, z);
      game.simulate(0);
    },

    /** Fait marcher Henri vers un point, comme un clic au sol. */
    walkTo(x: number, z: number) {
      game["walkTo"](new Vector3(x, 0, z));
    },

    setGauges(values: Partial<Record<Gauge, number>>) {
      Object.assign(game.survival, values);
      game.simulate(0);
    },
    setInventory(values: Partial<Inventory>) {
      Object.assign(game.survival.inventory, values);
      game.simulate(0);
    },
    setFuel(fuel: number) {
      game["fire"].fuel = fuel;
      game.simulate(0);
    },

    /** Fait apparaître la meute de cette nuit tout de suite (1 à 4 loups) ; il n'en viendra pas d'autre avant demain. */
    spawnWolves(count = 2) {
      const d = game["dayNight"];
      game["spawnPack"](count - 1);
      game["nightSpawned"] = d.time >= 12 ? d.day : d.day - 1;
    },
    /** Place un loup et lui impose éventuellement un état. */
    setWolf(index: number, values: { x?: number; z?: number; state?: "prowl" | "charge" | "retreat" | "flee" }) {
      const w = game["pack"].wolves[index];
      if (values.x !== undefined) w.position.x = values.x;
      if (values.z !== undefined) w.position.z = values.z;
      if (values.state) w.state = values.state;
    },

    /** Position à l'écran (pixels CSS) d'un point du monde, pour cliquer dessus. */
    screenPoint(x: number, z: number, height = 0) {
      const scene = game.scene;
      const engine = scene.getEngine();
      const canvas = engine.getRenderingCanvas()!;
      const cam = game["cam"].camera;
      scene.updateTransformMatrix(true);
      const y = game["terrain"].heightAt(x, z) + height;
      const v = Vector3.Project(
        new Vector3(x, y, z), Matrix.Identity(), scene.getTransformMatrix(),
        cam.viewport.toGlobal(canvas.clientWidth, canvas.clientHeight),
      );
      return { x: v.x, y: v.y };
    },
  };

  (window as unknown as { playtest: typeof api }).playtest = api;
  return api;
}

export type PlaytestApi = ReturnType<typeof installPlaytestApi>;
