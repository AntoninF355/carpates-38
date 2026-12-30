import { Color3, Mesh, MeshBuilder, Scene, StandardMaterial, TransformNode, UniversalCamera } from "@babylonjs/core";
import { lerp, mulberry32, smoothstep } from "../game/util";
import type { Hud } from "../ui/Hud";
import type { Cockpit } from "./Cockpit";
import { CRASH, groundAt } from "./landscape";

interface Moment {
  name: string;
  seconds: number;
  who?: "Lucien" | "Henri";
  text?: string;
}

const MOMENTS: Moment[] = [
  { name: "noir", seconds: 3 },
  { name: "yeux", seconds: 3.6 },
  { name: "appel", seconds: 3, who: "Henri", text: "Lucien… Lucien, tu m'entends ?" },
  { name: "jambes", seconds: 3.4, who: "Lucien", text: "Je ne sens plus mes jambes." },
  { name: "sortir", seconds: 3, who: "Henri", text: "Ne bouge pas. Je vais te sortir de là." },
  { name: "gris", seconds: 5, who: "Lucien", text: "Non… Écoute. Le type en gris viendra la chercher. Ne la donne à personne." },
  { name: "sacoche", seconds: 4.4, who: "Lucien", text: "Prends-la, Henri. Et fais du feu… Vite." },
  { name: "mort", seconds: 3.6 },
  { name: "adieu", seconds: 3.4, who: "Henri", text: "Lucien ?… Lucien !" },
  { name: "silence", seconds: 2.6 },
  { name: "fin", seconds: 4.4 },
];
const at = (name: string) => MOMENTS.findIndex((m) => m.name === name);
const ENDING = "Henri prit la sacoche, et fit du feu.";
/** Hauteur du volume de flocons, répété pour tomber sans fin. */
const FALL = 6;

/** Après la chute : Henri rouvre les yeux dans l'épave, et Lucien meurt à côté de lui. */
export class Farewell {
  index = 0;
  over = false;
  private time = 0;
  private clock = 0;
  private flakes: Mesh;

  constructor(scene: Scene, private cockpit: Cockpit, private plane: TransformNode, private camera: UniversalCamera, private hud: Hud) {
    const x = CRASH.x + 20;
    const z = CRASH.z - 60;
    plane.position.set(x, groundAt(x, z) + 9, z);
    plane.rotation.set(0.05, 0.3, -0.16);
    cockpit.wreck();
    scene.fogStart = 10;
    scene.fogEnd = 320;
    scene.getMeshByName("neige")?.setEnabled(false); // celle du vol, étirée par la vitesse

    const random = mulberry32(24);
    const parts: Mesh[] = [];
    for (let k = 0; k < 150; k++) {
      const px = lerp(-3, 9, random());
      const pz = lerp(1.6, 11, random());
      const y = random() * FALL;
      for (const d of [0, FALL]) {
        const f = MeshBuilder.CreateBox("p", { size: 0.022 }, scene);
        f.position.set(px, y + d, pz);
        parts.push(f);
      }
    }
    this.flakes = Mesh.MergeMeshes(parts, true, true)!;
    const m = new StandardMaterial("flocons", scene);
    m.disableLighting = true;
    m.emissiveColor = Color3.FromHexString("#c9d3e2");
    this.flakes.material = m;
    this.flakes.parent = plane;
    this.flakes.alwaysSelectAsActiveMesh = true;
  }

  get moment() {
    return MOMENTS[this.index];
  }
  /** Lucien vit encore. */
  get alive() {
    return this.index < at("mort");
  }
  get line() {
    const m = this.moment;
    return m?.who && m.text && this.time < m.seconds - 0.3 ? { name: m.who, text: m.text } : null;
  }

  update(dt: number, look: { x: number; y: number }) {
    if (this.over) return;
    this.time += dt;
    this.clock += dt;
    if (this.time >= this.moment.seconds) {
      this.time = 0;
      if (++this.index >= MOMENTS.length) {
        this.over = true;
        return;
      }
    }
    const t = this.clock;
    const { name } = this.moment;
    /** Avancée d'un geste qui commence avec un moment et dure `seconds`. */
    const since = (m: string, seconds: number, delay = 0) =>
      this.index < at(m) ? 0 : this.index > at(m) ? 1 : smoothstep(delay, delay + seconds, this.time);

    // Henri rouvre les yeux, les referme, puis les garde ouverts
    if (name === "noir") this.hud.setBlack("", true);
    else if (name === "fin") this.hud.setBlack(this.time > 1 ? ENDING : "");
    else this.hud.setBlack(name === "yeux" && this.time > 0.8 && this.time < 1.5 ? "" : null);

    const turn = since("yeux", 2, 1.6); // il tourne la tête vers Lucien
    this.camera.position.set(0, 0.02 + 0.004 * Math.sin(t * 1.5), -0.12 * turn);
    this.camera.rotation.set(
      lerp(0.24, 0.12, turn) + look.y * 0.1,
      lerp(-0.05, 0.66, turn) + look.x * 0.25,
      lerp(0.02, 0.1, turn) + 0.006 * Math.sin(t * 0.8),
    );
    this.cockpit.setLucien({
      breath: this.alive ? Math.sin(t * 2.1) : 0,
      give: since("sacoche", 1.6, 0.5),
      slump: since("mort", 1.3, 1),
      snow: since("adieu", 3),
    });
    this.flakes.position.y = -2.4 - ((t * 0.55) % FALL);
  }
}
