import { Color3, Color4, DirectionalLight, HemisphericLight, Scene, Vector3 } from "@babylonjs/core";
import { clamp, lerp, smoothstep } from "./util";

const SKY_DAY = Color3.FromHexString("#c3d0dd");
const SKY_NIGHT = Color3.FromHexString("#0a0f1c");
const SKY_DUSK = Color3.FromHexString("#d4977a");
const HEMI_DAY = Color3.FromHexString("#dde7f3");
const HEMI_NIGHT = Color3.FromHexString("#4a5f9a");
const GROUND_DAY = Color3.FromHexString("#7f8ea3");
const GROUND_NIGHT = Color3.FromHexString("#101420");
const SUN_LOW = Color3.FromHexString("#ff9a5a");
const SUN_HIGH = Color3.FromHexString("#fff1dc");

/** Cycle jour/nuit : soleil d'hiver bas, crépuscule orangé, nuits bleues très sombres. */
export class DayNight {
  /** Heure de la journée, de 0 à 24. */
  time = 9; // le matin : une journée pour se préparer avant la nuit
  day = 1;
  /** Durée d'une journée complète en secondes réelles. */
  secondsPerDay = 720; // 12 min : 30 s réelles par heure de jeu

  readonly sun: DirectionalLight;
  readonly hemi: HemisphericLight;
  daylight = 1;

  constructor(private scene: Scene) {
    this.hemi = new HemisphericLight("sky", new Vector3(0.2, 1, 0.1), scene);
    this.sun = new DirectionalLight("sun", new Vector3(-1, -1, -1), scene);
    scene.fogMode = Scene.FOGMODE_LINEAR;
  }

  advance(seconds: number) {
    this.addHours((seconds * 24) / this.secondsPerDay);
  }

  addHours(h: number) {
    this.time += h;
    while (this.time >= 24) {
      this.time -= 24;
      this.day++;
    }
  }

  get clock(): string {
    const h = Math.floor(this.time);
    const m = Math.floor((this.time - h) * 60);
    return `Jour ${this.day} · ${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  }

  /** `center` : le soleil suit Henri, pour que les ombres couvrent toujours ce qui l'entoure. */
  update(cameraRadius: number, center: Vector3) {
    const angle = ((this.time - 6) / 12) * Math.PI; // 0 à 6 h, π/2 à midi, π à 18 h
    const sinE = Math.sin(angle);
    const sunPos = new Vector3(Math.cos(angle), Math.max(sinE, 0.05) * 0.6, 0.7).normalize();
    this.sun.direction = sunPos.scale(-1);
    this.sun.position = center.add(sunPos.scale(70));

    this.daylight = smoothstep(-0.15, 0.25, sinE);
    const dusk = sinE > -0.25 ? 1 - smoothstep(0, 0.35, Math.abs(sinE + 0.03)) : 0;

    this.sun.intensity = 1.25 * smoothstep(-0.02, 0.2, sinE);
    this.sun.diffuse = Color3.Lerp(SUN_LOW, SUN_HIGH, smoothstep(0, 0.4, sinE));

    this.hemi.intensity = lerp(0.24, 0.7, this.daylight);
    this.hemi.diffuse = Color3.Lerp(HEMI_NIGHT, HEMI_DAY, this.daylight);
    this.hemi.groundColor = Color3.Lerp(GROUND_NIGHT, GROUND_DAY, this.daylight);

    const sky = Color3.Lerp(Color3.Lerp(SKY_NIGHT, SKY_DAY, this.daylight), SKY_DUSK, clamp(dusk * 0.45, 0, 1));
    this.scene.clearColor = new Color4(sky.r, sky.g, sky.b, 1);
    this.scene.fogColor = sky;
    // Brouillard linéaire calé sur la distance caméra : plus épais la nuit.
    this.scene.fogStart = cameraRadius + lerp(-8, 4, this.daylight);
    this.scene.fogEnd = cameraRadius + lerp(22, 45, this.daylight);

    return { daylight: this.daylight, sunUp: this.sun.intensity > 0.05 };
  }
}
