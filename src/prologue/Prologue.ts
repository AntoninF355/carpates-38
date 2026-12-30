import {
  AbstractEngine, Color3, DirectionalLight, HemisphericLight, Matrix, Scene, TransformNode, UniversalCamera, Vector3,
} from "@babylonjs/core";
import type { Sound } from "../audio/Sound";
import { clamp } from "../game/util";
import type { Hud } from "../ui/Hud";
import { Cockpit, type Readings } from "./Cockpit";
import { Farewell } from "./Farewell";
import { Flight, type Stick } from "./Flight";
import { Landscape, SKY_DISTANCE, SUN } from "./landscape";
import { BEATS, Storm } from "./Storm";
import { Weather } from "./Weather";

const STICK_KEYS: Record<string, [number, number]> = {
  KeyW: [0, -1], ArrowUp: [0, -1], // on pousse le manche : l'avion pique
  KeyS: [0, 1], ArrowDown: [0, 1],
  KeyA: [-1, 0], ArrowLeft: [-1, 0],
  KeyD: [1, 0], ArrowRight: [1, 0],
};
/** Henri tourne la tête : la vue suit un peu la souris (en radians). */
const LOOK_X = 0.5;
const LOOK_Y = 0.16;
const LINE_GAP = 0.7;
const FOV = 1.02;

type KeyLabel = (code: string, fallback: string) => string;

interface Step {
  who?: "Lucien" | "Henri";
  text: string;
  /** Temps de lecture, en secondes. */
  seconds: number;
  /** Commande à essayer : son rappel reste affiché jusqu'à ce que `done` soit vrai, ou `patience` secondes. */
  hint?: (label: KeyLabel) => string;
  done?: (f: Flight) => boolean;
  patience?: number;
}

const SCRIPT: Step[] = [
  { who: "Lucien", text: "Le soleil est déjà bas. Encore une heure, et on dort au chaud.", seconds: 4.5 },
  {
    who: "Lucien", text: "Suis la vallée. Incline un peu à droite, pour voir.", seconds: 4,
    hint: (k) => `${k("KeyD", "D")} ou → : incliner à droite`, done: (f) => f.bank > 0.25, patience: 14,
  },
  {
    who: "Lucien", text: "Voilà. À gauche, maintenant, et on reprend le cap.", seconds: 3.5,
    hint: (k) => `${k("KeyA", "Q")} ou ← : incliner à gauche`, done: (f) => f.bank < -0.2, patience: 12,
  },
  {
    who: "Lucien", text: "Le relief monte devant. Tire sur le manche.", seconds: 3.5,
    hint: (k) => `${k("KeyS", "S")} ou ↓ : tirer, monter · ${k("KeyW", "Z")} ou ↑ : pousser, descendre`, done: (f) => f.pitch > 0.14, patience: 14,
  },
  { who: "Lucien", text: "Tu as vu les scellés, sur cette sacoche ? Trois cachets, et pas un nom.", seconds: 5 },
  { who: "Henri", text: "On la remet à l'aérodrome, et on n'y pense plus.", seconds: 4 },
  { who: "Lucien", text: "Un type en manteau gris m'a demandé notre route, ce matin. Deux fois.", seconds: 5 },
  { who: "Henri", text: "Et tu lui as répondu ?", seconds: 3 },
  { who: "Lucien", text: "Que c'était les Carpates. C'est grand, les Carpates.", seconds: 4.5 },
  { who: "Lucien", text: "Tiens… La station de la vallée ne répond plus.", seconds: 4.5 },
];

const OPENING = "Décembre 1938, au-dessus des Carpates";

/** Remarques de Lucien quand le vol s'égare ; une seule fois chacune. */
const REMARKS: { when: (f: Flight) => boolean; text: string }[] = [
  { when: (f) => f.tooLow, text: "Trop bas, Henri ! Remonte." },
  { when: (f) => f.drifting, text: "On s'écarte de la vallée. Reviens au cap." },
  { when: (f) => f.tooHigh, text: "Pas plus haut, on va geler sur place." },
];

/** Le prologue : le dernier vol d'Henri et Lucien, vu du poste de pilotage. */
export class Prologue {
  readonly scene: Scene;
  readonly flight = new Flight();
  /** Ce que montrent les cadrans. */
  readings: Readings | null = null;
  /** Étape en cours du dialogue. */
  step = -1;
  private plane: TransformNode;
  private camera: UniversalCamera;
  private cockpit: Cockpit;
  private landscape: Landscape;
  private weather: Weather;
  readonly storm: Storm;
  private keys = new Set<string>();
  private look = { x: 0, y: 0 };
  private wantedLook = { x: 0, y: 0 };
  private clock = 0;
  /** Temps passé sur l'étape en cours, et consigne suivie. */
  private stepTime = 0;
  private obeyed = false;
  private remark: { text: string; left: number } | null = null;
  private remarked = new Set<string>();
  /** Après la chute. */
  farewell: Farewell | null = null;
  private over = false;
  private listeners = new AbortController();
  private hintEl = document.getElementById("flight-hint")!;

  constructor(
    engine: AbstractEngine,
    private canvas: HTMLCanvasElement,
    private hud: Hud,
    private sound: Sound,
    private label: KeyLabel,
    private onEnd: () => void,
  ) {
    const scene = (this.scene = new Scene(engine));
    scene.skipPointerMovePicking = true;
    const sky = new HemisphericLight("ciel", new Vector3(0, 1, 0), scene);
    sky.intensity = 1;
    sky.diffuse = Color3.FromHexString("#8f9cc4");
    sky.groundColor = Color3.FromHexString("#4d4a5e");
    const sun = new DirectionalLight("soleil", new Vector3(-SUN.x, -0.32, -SUN.z), scene);
    sun.intensity = 1.3;
    sun.diffuse = Color3.FromHexString("#ffb27a");

    this.plane = new TransformNode("avion", scene);
    this.cockpit = new Cockpit(scene);
    this.cockpit.root.parent = this.plane;
    this.landscape = new Landscape(scene);
    this.weather = new Weather(scene, this.plane);
    this.storm = new Storm(this.flight, this.weather, sound);
    this.camera = new UniversalCamera("pilote", Vector3.Zero(), scene);
    this.camera.parent = this.plane;
    this.camera.fov = FOV;
    this.camera.minZ = 0.2; // les gants d'Henri sont à 40 cm ; plus près, le lointain manquerait de précision
    this.camera.maxZ = SKY_DISTANCE * 1.1;

    document.body.classList.add("flying");
    this.hud.setBlack(OPENING);
    this.sound.unlock();
    this.sound.startEngine();
    this.bindInput();
    this.simulate(0);
  }

  private bindInput() {
    const { signal } = this.listeners;
    window.addEventListener("keydown", (e) => {
      if (e.metaKey || e.ctrlKey) return this.keys.clear();
      if (e.code === "Enter" && !e.repeat) return this.finish();
      if (e.code.startsWith("Arrow")) e.preventDefault();
      this.keys.add(e.code);
    }, { signal });
    window.addEventListener("keyup", (e) => this.keys.delete(e.code), { signal });
    window.addEventListener("blur", () => this.keys.clear(), { signal });
    window.addEventListener("pointermove", (e) => {
      this.wantedLook.x = clamp((e.clientX / window.innerWidth) * 2 - 1, -1, 1);
      this.wantedLook.y = clamp((e.clientY / window.innerHeight) * 2 - 1, -1, 1);
    }, { signal });
    document.getElementById("skip-flight")!.addEventListener("click", () => this.finish(), { signal });
    this.canvas.focus();
  }

  private get input(): Stick {
    let x = 0;
    let y = 0;
    for (const k of this.keys) {
      const m = STICK_KEYS[k];
      if (m) {
        x += m[0];
        y += m[1];
      }
    }
    return { x: clamp(x, -1, 1), y: clamp(y, -1, 1) };
  }

  render() {
    this.scene.render();
  }

  /** Fait avancer le vol, sans dessiner. */
  simulate(dtRaw: number) {
    if (this.over) return;
    const dt = Math.min(dtRaw, 0.1);
    this.clock += dt;
    if (this.farewell) return this.updateFarewell(dt);
    const f = this.flight;
    this.storm.update(dt);
    f.update(dt, this.input);

    this.plane.position.set(f.x, f.altitude, f.z);
    this.plane.rotation.set(-f.pitch, f.heading, -f.bank);
    const { power, shake, fall } = this.storm;
    const rpm = (1850 + 260 * f.stick.y - 500 * f.pitch + 12 * Math.sin(this.clock * 3)) * (0.35 + 0.65 * power);
    this.readings = this.storm.readings(dt, { speed: f.speed, altitude: f.altitude, heading: f.heading, bank: f.bank, pitch: f.pitch, rpm });
    this.cockpit.update(dt, this.readings, f.stick, power, this.line?.name === "Lucien");
    this.cockpit.setStorm(this.storm.frost, 1 - 0.45 * this.weather.dark - 0.25 * this.weather.thickness, clamp(fall * 3, 0, 1));
    this.weather.update(dt, this.plane.position, f.speed);
    this.landscape.update(this.plane.position);
    this.updateHead(dt, shake + fall);
    this.sound.setEngine(rpm, power);

    if (this.clock > 3.2) this.hud.setBlack(null);
    if (this.clock > 4.2) this.updateScript(dt);
    this.updateBubble();
  }

  private followMouse(dt: number) {
    const k = 1 - Math.exp(-dt * 5);
    this.look.x += (this.wantedLook.x - this.look.x) * k;
    this.look.y += (this.wantedLook.y - this.look.y) * k;
  }

  /** La tête compense une partie de l'inclinaison, tremble avec le moteur et suit la souris. */
  private updateHead(dt: number, shake: number) {
    this.followMouse(dt);
    const t = this.clock;
    const f = this.flight;
    const jolt = 0.007 * shake;
    this.camera.position.set(
      0.0012 * Math.sin(t * 61) + jolt * Math.sin(t * 13) * Math.sin(t * 2.7),
      0.0016 * Math.sin(t * 47) + 0.004 * Math.sin(t * 1.9) + jolt * Math.sin(t * 17 + 1) * Math.sin(t * 3.3),
      0,
    );
    this.camera.rotation.set(0.07 + this.look.y * LOOK_Y, this.look.x * LOOK_X, f.bank * 0.18 + 0.4 * jolt * Math.sin(t * 9));
  }

  private updateScript(dt: number) {
    if (this.storm.started) {
      if (this.storm.crashed) return this.crash();
      return this.showHint(this.storm.hint(this.label));
    }
    // Les nuages montent à l'horizon pendant que les deux hommes parlent d'autre chose
    if (this.step >= 5) this.weather.front = Math.min(0.5, this.weather.front + dt / 44);
    const f = this.flight;
    if (this.remark && (this.remark.left -= dt) <= 0) this.remark = null;
    const step = SCRIPT[this.step];
    this.stepTime += dt;
    if (!step?.done || step.done(f) || this.stepTime > (step.patience ?? 0)) this.obeyed = true;
    const read = !step || this.stepTime > step.seconds + LINE_GAP;
    if (read && !step?.hint && !this.remark) {
      // Entre deux phrases, jamais au milieu d'une consigne
      const r = REMARKS.find((x) => !this.remarked.has(x.text) && x.when(f));
      if (r) {
        this.remarked.add(r.text);
        this.remark = { text: r.text, left: 3.2 };
      }
    }
    if (read && this.obeyed && !this.remark) {
      this.step++;
      this.obeyed = false;
      this.stepTime = 0;
      if (this.step >= SCRIPT.length) this.storm.start();
    }
    const now = SCRIPT[this.step];
    this.showHint(now?.hint && !this.obeyed ? now.hint(this.label) : "");
  }

  private showHint(hint: string) {
    if (this.hintEl.textContent !== hint) this.hintEl.textContent = hint;
  }

  private get line() {
    if (this.farewell) return this.farewell.line;
    if (this.storm.started) return this.storm.line;
    if (this.remark) return { name: "Lucien", text: this.remark.text };
    const s = SCRIPT[this.step];
    if (!s?.who) return null;
    // La consigne reste lisible tant qu'elle n'est pas suivie
    return this.stepTime < s.seconds || !!(s.done && !this.obeyed) ? { name: s.who, text: s.text } : null;
  }

  private updateBubble() {
    const line = this.line;
    if (!line) return this.hud.setSpeech(null);
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (line.name === "Henri") { // il est derrière la caméra : sa bulle part du bas de l'écran
      const at = { x: w * 0.36, y: h * 0.62 };
      return this.hud.setSpeech(line, at, at);
    }
    this.scene.updateTransformMatrix(true);
    const head = this.cockpit.lucien.getAbsolutePosition();
    const up = this.plane.getDirection(Vector3.Up());
    const p = Vector3.Project(head.add(up.scale(0.16)), Matrix.Identity(), this.scene.getTransformMatrix(), this.camera.viewport.toGlobal(w, h));
    this.hud.setSpeech(line, { x: p.x, y: p.y }, { x: p.x, y: p.y + 160 });
  }

  /** Les arbres : le noir tombe d'un coup, puis il ne reste que le vent. */
  private crash() {
    this.showHint("");
    this.hud.setBlack("", true);
    this.sound.fadeEngine(0.1);
    this.sound.crash();
    this.sound.setStorm(0.4);
    this.farewell = new Farewell(this.scene, this.cockpit, this.plane, this.camera, this.hud);
  }

  private updateFarewell(dt: number) {
    const scene = this.farewell!;
    this.followMouse(dt);
    scene.update(dt, this.look);
    this.updateBubble();
    if (scene.over) this.finish();
  }

  /** Va droit à l'épave (développement et tests). */
  skipToFarewell() {
    this.skipToStorm(BEATS.length - 1);
    this.weather.front = this.weather.dark = 1;
    this.weather.update(5, this.plane.position, 60); // le temps de s'assombrir comme après une vraie chute
    if (!this.farewell) this.crash();
  }

  /** Va droit à un moment de la tempête (développement et tests). */
  skipToStorm(index = 0) {
    this.clock = Math.max(this.clock, 5);
    this.step = SCRIPT.length;
    this.storm.start();
    if (index > 0) this.storm.enter(index);
  }

  /** Quitte le prologue, à la fin ou parce que le joueur le passe. */
  finish() {
    if (this.over) return;
    this.over = true;
    this.listeners.abort();
    this.sound.fadeEngine(0.4);
    this.hintEl.textContent = "";
    this.hud.setSpeech(null);
    document.body.classList.remove("flying");
    this.scene.dispose();
    this.onEnd();
  }
}
