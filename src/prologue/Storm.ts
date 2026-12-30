import type { Sound } from "../audio/Sound";
import { clamp, lerp } from "../game/util";
import type { Readings } from "./Cockpit";
import type { Flight } from "./Flight";
import { CRASH } from "./landscape";
import type { Weather } from "./Weather";

type KeyLabel = (code: string, fallback: string) => string;

/** Un moment de la tempête. `followed` : le joueur a-t-il cru Lucien au doute précédent ? */
interface Beat {
  name: string;
  seconds: number;
  who?: "Lucien" | "Henri";
  text?: string | ((followed: boolean) => string);
  hint?: string | ((label: KeyLabel) => string);
  /** Visibilité, en mètres. */
  view: number;
  /** Lieu où se passe la suite : l'avion y est amené sans que rien ne se voie, au plus épais du blizzard. */
  place?: { x: number; z: number; altitude: number };
  /** Le joueur a-t-il suivi Lucien ? Jugé à la fin de ce moment. */
  trust?: (s: Watch) => boolean;
  /** Poussée du vent pendant ce moment. */
  push?: (followed: boolean) => { x: number; y: number };
}
/** Ce que le joueur a fait depuis le début du moment. */
interface Watch {
  /** Inclinaison moyenne, sans tenir compte du sens. */
  bank: number;
  /** Changement de cap, positif à droite. */
  turned: number;
  /** Manche tiré en moyenne. */
  pull: number;
}

const BLIND = 260;
const BREAK = 1900;

export const BEATS: Beat[] = [
  { name: "mur", seconds: 5, view: 5400, who: "Lucien", text: "Regarde devant. Ces nuages… ils n'étaient pas sur le bulletin." },
  { name: "dessus", seconds: 3, view: 4200, who: "Henri", text: "On passe au-dessus ?" },
  { name: "entrée", seconds: 5, view: BLIND, who: "Lucien", text: "Trop haut pour nous. Accroche-toi." },
  {
    name: "horizon", seconds: 7, view: BLIND, place: { x: 0, z: 3650, altitude: 2050 },
    who: "Lucien", text: "Ton horizon penche ? Il est givré ! On est droits. Ne touche à rien !",
    hint: "Qui croire : l'horizon artificiel, ou Lucien ?", trust: (w) => w.bank < 0.22,
  },
  {
    name: "trouée", seconds: 5.5, view: 5000, who: "Lucien",
    text: (ok) => (ok ? "Là, une trouée ! On était droits. Tu vois ?" : "Là, une trouée ! C'est l'horizon qui ment. Redresse !"),
  },
  { name: "givre", seconds: 3.5, view: BLIND, who: "Henri", text: "Le givre gagne les cadrans. Trouve-moi la vallée." },
  {
    name: "boussole", seconds: 7, view: BLIND, place: { x: 5040, z: 5600, altitude: 1900 },
    who: "Lucien", text: "D'après la carte, elle est à gauche. Vire à gauche !",
    hint: "Qui croire : la boussole, qui dit tout droit, ou Lucien ?", trust: (w) => w.turned < -0.2,
  },
  {
    name: "paroi", seconds: 5, view: BREAK, who: "Lucien",
    text: (ok) => (ok ? "Une paroi ! À droite, à droite ! Je me suis trompé…" : "Une paroi, à gauche… Tu as bien fait de ne pas m'écouter."),
    push: (ok) => ({ x: ok ? 0.75 : 0, y: ok ? 0.1 : 0 }),
  },
  { name: "affolée", seconds: 3.5, view: BLIND, who: "Henri", text: "La boussole tourne toute seule, maintenant." },
  {
    name: "altimètre", seconds: 6, view: BLIND, place: { x: 4400, z: 3360, altitude: 2070 },
    who: "Lucien", text: "2 600 mètres ? Ton altimètre est gelé ! La crête est devant, tire !",
    hint: "Qui croire : l'altimètre, ou Lucien ?", trust: (w) => w.pull > 0.3,
  },
  {
    name: "crête", seconds: 7, view: 1500, who: "Lucien",
    text: (ok) => (ok ? "La crête ! Continue… On passe !" : "La crête ! Tire, Henri, TIRE !"),
    push: (ok) => ({ x: 0, y: ok ? 0.06 : 0.22 }),
  },
  { name: "silence", seconds: 2.5, view: BLIND },
  { name: "moteur", seconds: 3.5, view: BLIND, who: "Lucien", text: "Le moteur ! Il givre !", place: { x: CRASH.x, z: CRASH.z - 1080, altitude: 1560 } },
  { name: "manche", seconds: 3.5, view: BLIND, who: "Henri", text: "Je ne le tiens plus !", hint: (k) => `${k("KeyS", "S")} ou ↓ : tirer` },
  { name: "sacoche", seconds: 4.5, view: 420, who: "Lucien", text: "Henri… La sacoche. Quoi qu'il arrive, la sacoche.", hint: (k) => `${k("KeyS", "S")} ou ↓ : tirer` },
  { name: "sapins", seconds: 3.5, view: 1300 },
];
const FALL = BEATS.findIndex((b) => b.name === "moteur");
export const FALL_SECONDS = BEATS.slice(FALL).reduce((t, b) => t + b.seconds, 0);

/** La seconde partie du prologue : la tempête, trois moments de doute, puis la chute. Rien ne s'y perd ni ne s'y gagne. */
export class Storm {
  /** Moment en cours ; -1 avant la tempête. */
  index = -1;
  /** A cru Lucien, pour chaque doute déjà passé. */
  readonly choices: Record<string, boolean> = {};
  /** L'avion a touché les arbres. */
  crashed = false;
  /** Temps restant avant l'impact, ou null. */
  private falling: number | null = null;
  private followed = false;
  private time = 0;
  private clock = 0;
  private from = 0;
  private watch: Watch = { bank: 0, turned: 0, pull: 0 };
  private frozen = 0; // altitude affichée, une fois l'instrument gelé
  private lie = 0;
  private shown = 0;
  private spin = 0;
  private cough = 0;

  constructor(private flight: Flight, private weather: Weather, private sound: Sound) {}

  get beat(): Beat | undefined {
    return BEATS[this.index];
  }
  get started() {
    return this.index >= 0;
  }
  get line() {
    const b = this.beat;
    if (b && b.view > 1000 && this.index > 3 && this.time < 1.1) return null; // on laisse d'abord la trouée s'ouvrir
    if (!b?.who || !b.text || this.time > b.seconds - 0.3) return null;
    return { name: b.who, text: typeof b.text === "string" ? b.text : b.text(this.followed) };
  }
  hint(label: KeyLabel) {
    const h = this.beat?.hint;
    return !h ? "" : typeof h === "string" ? h : h(label);
  }
  /** Givre sur la vitre, de 0 à 1. */
  frost = 0;
  /** Secousses, de 0 à 1. */
  get shake() {
    return this.started ? 0.25 + 0.75 * this.weather.thickness : 0;
  }
  /** Avancée de la chute, de 0 à 1. */
  get fall() {
    return this.falling === null ? 0 : 1 - this.falling / FALL_SECONDS;
  }

  start() {
    this.weather.front = Math.max(this.weather.front, 0.5);
    this.enter(0);
  }

  /** Passe au moment demandé, en le préparant comme si le joueur y était arrivé. */
  enter(index: number) {
    const f = this.flight;
    if (this.beat?.trust) this.choices[this.beat.name] = this.followed = this.beat.trust(this.watch);
    this.index = index;
    this.time = 0;
    const b = BEATS[index];
    this.weather.target = b.view;
    if (index > 2) this.weather.front = 1;
    if (index === 3) this.frozen = f.altitude;
    if (b.place) {
      Object.assign(f, b.place, { heading: 0 });
      f.steady();
    }
    if (index >= FALL && this.falling === null) {
      this.falling = BEATS.slice(index).reduce((t, x) => t + x.seconds, 0);
      f.fall = { left: this.falling };
    }
    this.from = f.heading;
    this.watch = { bank: 0, turned: 0, pull: 0 };
  }

  update(dt: number) {
    const f = this.flight;
    const w = this.weather;
    if (!this.started || this.crashed) return;
    this.clock += dt;
    this.time += dt;
    const b = this.beat!;
    const share = dt / Math.max(this.time, dt);
    this.watch.bank += (Math.abs(f.bank) - this.watch.bank) * share;
    this.watch.pull += (f.stick.y - this.watch.pull) * share;
    this.watch.turned = f.heading - this.from;

    w.front = Math.min(1, w.front + dt / 22);
    w.dark = clamp((this.index - 3) / (FALL - 3), 0, 1);
    this.frost = lerp(this.frost, clamp((this.index - 3) / 7, 0, 1), 1 - Math.exp(-dt * 0.5));

    // Les rafales : de courtes poussées irrégulières, plus fortes au cœur du blizzard
    const t = this.clock;
    const gust = Math.sin(t * 1.7) * Math.sin(t * 0.61 + 1) + 0.5 * Math.sin(t * 3.1 + 2) * Math.sin(t * 0.9);
    const wind = b.push?.(this.followed) ?? { x: 0, y: 0 };
    const doubt = b.name === "horizon" ? 0.35 : 1; // ici, l'avion doit vraiment rester droit
    f.push.x = wind.x + 0.2 * this.shake * gust * doubt;
    f.push.y = wind.y + 0.045 * this.shake * Math.sin(t * 2.2) * Math.sin(t * 0.7);

    if (this.falling !== null) {
      this.falling = Math.max(0, this.falling - dt);
      f.grip = clamp(1 - this.fall * 1.25, 0, 1); // il ne reste rien au dernier cinquième
      f.push.x += 0.32 * this.fall * Math.sin(t * 1.3);
      if (f.landed) this.crashed = true;
    }
    // Le moteur tousse, puis s'éteint aux deux tiers de la chute
    this.cough = this.falling === null ? 0 : clamp(this.fall * 1.6, 0, 1) * (Math.sin(t * 9) * Math.sin(t * 3.7) > 0.1 - this.fall ? 1 : 0.2);
    if (this.fall > 0.62) this.cough = 1;

    if (this.time >= b.seconds) {
      if (this.index + 1 < BEATS.length) this.enter(this.index + 1);
      else if (this.falling !== null) this.crashed = true;
    }
    this.sound.setStorm(clamp(w.front * 0.35 + w.thickness * 0.65, 0, 1));
  }

  /** Puissance du moteur, de 0 à 1. */
  get power() {
    return 1 - this.cough;
  }

  /** Ce que montrent les cadrans : la vérité, déréglée un instrument après l'autre. */
  readings(dt: number, truth: Readings): Readings {
    const at = (name: string) => this.index >= BEATS.findIndex((b) => b.name === name);
    const r = { ...truth };
    const t = this.clock;
    const ease = 1 - Math.exp(-dt * 0.9);
    if (at("horizon")) {
      this.frozen += (2600 - this.frozen) * ease * 0.6;
      r.altitude = this.frozen + 3 * Math.sin(t * 11);
      const wanted = !at("givre") ? 0.5 : 0.65 * Math.sin(t * 0.5);
      this.lie += (wanted - this.lie) * ease;
      r.bank = truth.bank + this.lie;
      r.pitch = truth.pitch + 0.2 * this.lie;
    }
    // La boussole amortit les sauts d'un lieu à l'autre, puis tourne sans fin
    this.shown = this.started ? this.shown + (truth.heading - this.shown) * (1 - Math.exp(-dt * 2)) : truth.heading;
    if (at("affolée")) this.spin += dt * (2.4 + 2 * Math.sin(t * 0.8));
    r.heading = this.shown + this.spin;
    if (at("moteur")) r.speed = truth.speed * (0.7 + 0.3 * Math.sin(t * 5));
    return r;
  }
}
