import {
  Color3,
  Color4,
  Mesh,
  MeshBuilder,
  ParticleSystem,
  PointLight,
  Scene,
  Texture,
  TransformNode,
  Vector3,
} from "@babylonjs/core";
import { lowPoly, vcMaterial } from "./util";

/** Durée d'une torche, en heures de jeu (une heure = 15 s réelles). */
export const TORCH_HOURS = 2;
/** Distance que les loups gardent face à une torche. */
export const TORCH_RADIUS = 5;

/** Torche tenue par Henri : éclaire, réchauffe un peu, tient les loups à distance. */
export class Torch {
  hoursLeft = 0;
  private stick: Mesh;
  private light: PointLight;
  private flames: ParticleSystem;
  private t = 0;

  constructor(scene: Scene, parent: TransformNode, tex: Texture) {
    const holder = new TransformNode("torchHolder", scene);
    holder.parent = parent;
    holder.position.set(0.38, 1.0, 0.2);

    this.stick = MeshBuilder.CreateCylinder("torch", { height: 0.7, diameterTop: 0.08, diameterBottom: 0.05, tessellation: 5 }, scene);
    lowPoly(this.stick, "#4a3020");
    this.stick.material = vcMaterial(scene);
    this.stick.parent = holder;
    this.stick.position.y = 0.3;
    this.stick.rotation.x = 0.25;
    this.stick.isPickable = false;

    // Petit maillage invisible : point d'émission des flammes, qui suit la main d'Henri.
    const tip = MeshBuilder.CreateBox("torchTip", { size: 0.01 }, scene);
    tip.isVisible = false;
    tip.isPickable = false;
    tip.parent = holder;
    tip.position.set(0, 0.68, 0.09);

    this.light = new PointLight("torchLight", Vector3.Zero(), scene);
    this.light.parent = tip;
    this.light.diffuse = new Color3(1, 0.62, 0.3);
    this.light.specular = Color3.Black();
    this.light.range = 8;
    this.light.intensity = 0;

    const f = new ParticleSystem("torchFlames", 150, scene);
    f.particleTexture = tex;
    f.emitter = tip;
    f.minEmitBox = new Vector3(-0.04, 0, -0.04);
    f.maxEmitBox = new Vector3(0.04, 0.05, 0.04);
    f.color1 = new Color4(1, 0.8, 0.35, 1);
    f.color2 = new Color4(1, 0.45, 0.1, 1);
    f.colorDead = new Color4(0.3, 0.05, 0, 0);
    f.minSize = 0.1;
    f.maxSize = 0.28;
    f.minLifeTime = 0.2;
    f.maxLifeTime = 0.45;
    f.emitRate = 70;
    f.blendMode = ParticleSystem.BLENDMODE_ADD;
    f.gravity = new Vector3(0, 2, 0);
    f.direction1 = new Vector3(-0.1, 1, -0.1);
    f.direction2 = new Vector3(0.1, 1, 0.1);
    f.minEmitPower = 0.2;
    f.maxEmitPower = 0.5;
    this.flames = f;
    this.setVisible(false);
  }

  get lit() {
    return this.hoursLeft > 0;
  }

  ignite(hours = TORCH_HOURS) {
    this.hoursLeft = hours;
    this.setVisible(true);
  }

  private setVisible(v: boolean) {
    this.stick.setEnabled(v);
    if (v) this.flames.start();
    else this.flames.stop();
    if (!v) this.light.intensity = 0;
  }

  /** Renvoie true au moment où la torche s'éteint. */
  update(dt: number, hours: number, daylight: number): boolean {
    if (!this.lit) return false;
    this.hoursLeft -= hours;
    this.t += dt;
    if (this.hoursLeft <= 0) {
      this.hoursLeft = 0;
      this.setVisible(false);
      return true;
    }
    const fading = Math.min(1, this.hoursLeft / 0.3);
    this.light.intensity = (1.4 + 0.15 * Math.sin(this.t * 13)) * (1 - 0.8 * daylight) * fading;
    return false;
  }
}

/** Fusée éclairante : monte, éclaire tout en rouge, puis retombe en s'éteignant. */
export class Flare {
  private light: PointLight;
  private ball: Mesh;
  private trail: ParticleSystem;
  private age = -1;
  private origin = new Vector3();

  constructor(scene: Scene, tex: Texture) {
    this.light = new PointLight("flareLight", Vector3.Zero(), scene);
    this.light.diffuse = new Color3(1, 0.25, 0.2);
    this.light.specular = Color3.Black();
    this.light.range = 60;
    this.light.intensity = 0;

    this.ball = MeshBuilder.CreateSphere("flare", { diameter: 0.25, segments: 4 }, scene);
    const mat = vcMaterial(scene).clone("flareMat");
    mat.emissiveColor = new Color3(1, 0.4, 0.3);
    mat.disableLighting = true;
    this.ball.material = mat;
    this.ball.isPickable = false;
    this.ball.setEnabled(false);

    const p = new ParticleSystem("flareTrail", 300, scene);
    p.particleTexture = tex;
    p.emitter = this.ball;
    p.color1 = new Color4(1, 0.5, 0.4, 1);
    p.color2 = new Color4(1, 0.25, 0.2, 1);
    p.colorDead = new Color4(0.4, 0.1, 0.1, 0);
    p.minSize = 0.15;
    p.maxSize = 0.4;
    p.minLifeTime = 0.4;
    p.maxLifeTime = 1.2;
    p.emitRate = 120;
    p.blendMode = ParticleSystem.BLENDMODE_ADD;
    p.gravity = new Vector3(0, -1, 0);
    this.trail = p;
  }

  get active() {
    return this.age >= 0;
  }

  fire(from: Vector3) {
    this.origin.copyFrom(from);
    this.age = 0;
    this.ball.setEnabled(true);
    this.trail.start();
  }

  update(dt: number) {
    if (this.age < 0) return;
    this.age += dt;
    const a = this.age;
    const height = a < 1 ? 2 + 16 * (1 - (1 - a) * (1 - a)) : 18 - (a - 1) * 1.2;
    this.ball.position.set(this.origin.x + a * 0.6, this.origin.y + height, this.origin.z + a * 0.4);
    this.light.position.copyFrom(this.ball.position);
    const glow = a < 1 ? a : Math.max(0, 1 - (a - 1) / 6);
    this.light.intensity = 3.5 * glow;
    if (a > 7) {
      this.age = -1;
      this.light.intensity = 0;
      this.ball.setEnabled(false);
      this.trail.stop();
    }
  }
}
