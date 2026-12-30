import {
  Color3, Color4, Mesh, MeshBuilder, Scene, StandardMaterial, TransformNode, Vector3, type Light,
} from "@babylonjs/core";
import { clamp, lerp, mulberry32, smoothstep } from "../game/util";
import { CloudFront } from "./cloudFront";
import { HAZE } from "./landscape";

const CLEAR = 5400; // m : visibilité par beau temps
const VEIL = 5600;
const BLIZZARD = Color3.FromHexString("#8a919d");
const DUSK = Color3.FromHexString("#4d5563");
/** Longueur du volume de neige, répété devant l'avion. */
const FLURRY = 36;

/** Le front de nuages, le voile de brume et la neige du prologue. */
export class Weather {
  /** Le front monte à l'horizon : 0 (absent) à 1 (il se referme sur l'avion). */
  front = 0;
  /** Visibilité voulue, en mètres. */
  target = CLEAR;
  /** Visibilité actuelle. */
  view = CLEAR;
  /** Tombée du jour, de 0 à 1. */
  dark = 0;
  private clouds: CloudFront;
  private veil: Mesh;
  private snow: Mesh;
  private lights: { light: Light; full: number }[];
  private color = new Color3();
  private run = 0;

  constructor(private scene: Scene, plane: TransformNode) {
    scene.fogMode = Scene.FOGMODE_LINEAR;
    this.lights = scene.lights.map((light) => ({ light, full: light.intensity }));

    this.clouds = new CloudFront(scene);
    const random = mulberry32(12);

    this.veil = MeshBuilder.CreateSphere("voile", { diameter: VEIL * 2, segments: 12, sideOrientation: Mesh.BACKSIDE }, scene);
    const v = new StandardMaterial("voile", scene);
    v.disableLighting = true;
    v.fogEnabled = false;
    this.veil.material = v;
    this.veil.alphaIndex = 0;

    // Les flocons, étirés par la vitesse ; le volume est doublé pour pouvoir défiler sans fin
    const flakes: Mesh[] = [];
    for (let k = 0; k < 420; k++) {
      const x = lerp(-9, 9, random());
      const y = lerp(-5, 6, random());
      const z = random() * FLURRY;
      if (Math.hypot(x, y) < 1.4) continue; // sinon un flocon géant frôlerait l'œil d'Henri
      for (const d of [0, FLURRY]) {
        const f = MeshBuilder.CreateBox("p", { width: 0.02, height: 0.02, depth: 0.75 }, scene);
        f.position.set(x, y, z + d);
        flakes.push(f);
      }
    }
    this.snow = Mesh.MergeMeshes(flakes, true, true)!;
    this.snow.name = "neige";
    const s = new StandardMaterial("neige", scene);
    s.disableLighting = true;
    s.emissiveColor = Color3.FromHexString("#e6ebf3");
    s.fogEnabled = false;
    this.snow.material = s;
    this.snow.alphaIndex = 2;
    this.snow.parent = plane;
    this.snow.alwaysSelectAsActiveMesh = true;
    this.update(0, Vector3.Zero(), 60);
  }

  /** Part du blizzard dans l'air : 0 par beau temps, 1 quand on ne voit plus rien. */
  get thickness() {
    return clamp(Math.log(CLEAR / this.view) / Math.log(CLEAR / 260), 0, 1);
  }

  update(dt: number, p: Vector3, speed: number) {
    // La visibilité change en proportion : 5 000 à 500 m prend le même temps que 500 à 50
    this.view *= (this.target / this.view) ** (1 - Math.exp(-dt * 1.5));
    const thick = this.thickness;
    const closed = smoothstep(0.75, 1, this.front);
    Color3.LerpToRef(HAZE, Color3.Lerp(BLIZZARD, DUSK, this.dark), Math.max(closed, smoothstep(0, 0.5, thick)), this.color);
    this.scene.fogColor.copyFrom(this.color);
    this.scene.clearColor = Color4.FromColor3(this.color, 1);
    this.scene.fogEnd = this.view;
    this.scene.fogStart = this.view * lerp(0.17, 0.04, thick);
    for (const { light, full } of this.lights) light.intensity = full * (1 - 0.35 * closed) * (1 - 0.35 * this.dark);

    const veil = this.veil.material as StandardMaterial;
    veil.emissiveColor.copyFrom(this.color);
    veil.alpha = closed;
    this.veil.setEnabled(closed > 0);
    this.veil.position.copyFrom(p);

    this.clouds.update(dt, p, this.front, closed, this.color);

    const flakes = clamp(smoothstep(0.6, 1, this.front) * 0.5 + thick * 0.5, 0, 0.85);
    this.snow.setEnabled(flakes > 0.01);
    this.snow.material!.alpha = flakes;
    this.run = (this.run + dt * speed * 0.7) % FLURRY;
    this.snow.position.z = -this.run;
  }
}
