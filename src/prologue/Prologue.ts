import {
  AbstractEngine, Color3, Color4, DirectionalLight, HemisphericLight, Matrix, Scene, TransformNode, UniversalCamera, Vector3,
} from "@babylonjs/core";
import type { Sound } from "../audio/Sound";
import { clamp } from "../game/util";
import type { Hud } from "../ui/Hud";
import { Cockpit } from "./Cockpit";
import { Flight, type Stick } from "./Flight";
import { HAZE, Landscape, SKY_DISTANCE, SUN } from "./landscape";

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
const ENDING = "Le blizzard les prit au passage du col.";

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
  /** Étape en cours du dialogue. */
  step = -1;
  private plane: TransformNode;
  private camera: UniversalCamera;
  private cockpit: Cockpit;
  private landscape: Landscape;
  private keys = new Set<string>();
  private look = { x: 0, y: 0 };
  private wantedLook = { x: 0, y: 0 };
  private clock = 0;
  /** Temps passé sur l'étape en cours, et consigne suivie. */
  private stepTime = 0;
  private obeyed = false;
  private remark: { text: string; left: number } | null = null;
  private remarked = new Set<string>();
  private endingIn = -1;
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
    scene.clearColor = Color4.FromColor3(HAZE, 1);
    scene.fogMode = Scene.FOGMODE_LINEAR;
    scene.fogColor = HAZE;
    scene.fogStart = 900;
    scene.fogEnd = 5400;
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
    const f = this.flight;
    f.update(dt, this.input);

    this.plane.position.set(f.x, f.altitude, f.z);
    this.plane.rotation.set(-f.pitch, f.heading, -f.bank);
    const rpm = 1850 + 260 * f.stick.y - 500 * f.pitch + 12 * Math.sin(this.clock * 3);
    this.cockpit.update(dt, f, rpm, this.line?.name === "Lucien");
    this.landscape.update(this.plane.position);
    this.updateHead(dt);
    this.sound.setEngine(rpm, 1);

    if (this.clock > 3.2 && this.endingIn < 0) this.hud.setBlack(null);
    if (this.clock > 4.2) this.updateScript(dt);
    this.updateBubble();
    if (this.endingIn >= 0 && (this.endingIn -= dt) <= 0) this.finish();
  }

  /** La tête compense une partie de l'inclinaison, tremble avec le moteur et suit la souris. */
  private updateHead(dt: number) {
    const k = 1 - Math.exp(-dt * 5);
    this.look.x += (this.wantedLook.x - this.look.x) * k;
    this.look.y += (this.wantedLook.y - this.look.y) * k;
    const t = this.clock;
    const f = this.flight;
    this.camera.position.set(0.0012 * Math.sin(t * 61), 0.0016 * Math.sin(t * 47) + 0.004 * Math.sin(t * 1.9), 0);
    this.camera.rotation.set(0.07 + this.look.y * LOOK_Y, this.look.x * LOOK_X, f.bank * 0.18);
  }

  private updateScript(dt: number) {
    if (this.endingIn >= 0) return;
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
      if (this.step >= SCRIPT.length) this.end();
    }
    const now = SCRIPT[this.step];
    const hint = now?.hint && !this.obeyed ? now.hint(this.label) : "";
    if (this.hintEl.textContent !== hint) this.hintEl.textContent = hint;
  }

  private get line() {
    if (this.endingIn >= 0) return null;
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

  /** Fin du vol calme. La tempête et la chute viendront ici. */
  private end() {
    this.endingIn = 4.5;
    this.hintEl.textContent = "";
    this.hud.setBlack(ENDING);
    this.sound.fadeEngine(3.5);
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
