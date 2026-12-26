import {
  AbstractMesh,
  Color3,
  Color4,
  Mesh,
  MeshBuilder,
  ParticleSystem,
  PointLight,
  Scene,
  ShadowGenerator,
  StandardMaterial,
  Texture,
  Vector3,
} from "@babylonjs/core";
import { Terrain } from "./terrain";
import { lowPoly, mergeParts } from "./util";

/** Combustible brûlé par heure de jeu : un feu plein tient 14 h, une bûche 3 h 30. */
export const BURN_PER_HOUR = 7;

const BASE_INTENSITY = 2.4;

/**
 * La lumière du feu et ses ombres. Une seule pour tous les foyers : elle se tient au plus proche d'Henri.
 * Une lumière par foyer, allumée tour à tour, ferait recompiler les matériaux à chaque changement.
 */
export class FireLight {
  readonly light: PointLight;
  private shadow: ShadowGenerator;

  constructor(scene: Scene) {
    this.light = new PointLight("fireLight", Vector3.Zero(), scene);
    this.light.diffuse = new Color3(1, 0.58, 0.28);
    this.light.specular = new Color3(0.2, 0.1, 0.03);
    this.light.range = 17;
    this.light.intensity = BASE_INTENSITY;
    this.light.shadowMinZ = 0.1;
    this.light.shadowMaxZ = 25;

    this.shadow = new ShadowGenerator(1024, this.light);
    this.shadow.usePoissonSampling = true;
    this.shadow.bias = 0.004;
  }

  /** Déplace la lumière au foyer donné, avec les objets qui y projettent une ombre. */
  moveTo(fire: Campfire, casters: AbstractMesh[]) {
    this.light.position.set(fire.position.x, fire.position.y + (fire.place.stove ? 1.3 : 0.9), fire.position.z);
    this.shadow.getShadowMap()!.renderList = casters;
  }

  /** daylight : 1 en plein jour, 0 la nuit. Le feu se voit à peine en plein jour. */
  update(fire: Campfire, t: number, daylight: number) {
    const s = fire.strength;
    this.light.range = 8 + 9 * s;
    const n = 0.6 * Math.sin(t * 9.1) + 0.3 * Math.sin(t * 23.7 + 1.2) + 0.2 * Math.sin(t * 4.3);
    this.light.intensity = s > 0 ? BASE_INTENSITY * s * (1 - 0.8 * daylight) * (1 + 0.12 * n) + (Math.random() - 0.5) * 0.08 * s : 0;
    this.light.position.x = fire.position.x + 0.05 * Math.sin(t * 7.3);
    this.light.position.z = fire.position.z - (fire.place.stove ? 0.6 : 0) + 0.05 * Math.cos(t * 6.1);
  }
}

export interface FirePlace {
  x: number;
  z: number;
  /** Combustible au début de la partie. */
  fuel: number;
  /** Poêle de la cabane : il ne chauffe et n'éclaire que l'intérieur. */
  stove?: boolean;
  /** Où Henri reprend ses esprits après sa mort. */
  wake: { x: number; z: number };
}

/** Feu de camp ou poêle : foyer, flammes et combustible. */
export class Campfire {
  readonly position: Vector3;
  /** Maillages cliquables du feu. */
  readonly meshes: AbstractMesh[];
  /** Combustible, de 0 (éteint) à 100. */
  fuel: number;
  private flames: ParticleSystem;
  private sparks: ParticleSystem;
  private emberMat: StandardMaterial;
  private burning = true;

  constructor(scene: Scene, terrain: Terrain, readonly place: FirePlace, tex: Texture) {
    const { x, z, stove } = place;
    this.fuel = place.fuel;
    const y = terrain.heightAt(x, z);
    this.position = new Vector3(x, y, z);

    const parts: Mesh[] = [];
    if (stove) {
      const iron = (m: Mesh, color: string, dy: number, dz = 0) => {
        m.position.set(x, y + dy, z + dz);
        parts.push(lowPoly(m, color));
      };
      iron(MeshBuilder.CreateBox("body", { width: 0.8, height: 0.75, depth: 0.65 }, scene), "#33343a", 0.5);
      iron(MeshBuilder.CreateBox("top", { width: 0.9, height: 0.08, depth: 0.75 }, scene), "#4a4c54", 0.9);
      iron(MeshBuilder.CreateBox("mouth", { width: 0.42, height: 0.34, depth: 0.04 }, scene), "#141416", 0.48, -0.33);
      iron(MeshBuilder.CreateCylinder("pipe", { height: 1.7, diameter: 0.2, tessellation: 7 }, scene), "#3b3d44", 1.75, 0.15);
    }
    for (let i = 0; !stove && i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      const s = MeshBuilder.CreateIcoSphere("stone", { radius: 0.17, subdivisions: 1, flat: true }, scene);
      s.position.set(x + Math.cos(a) * 0.6, y + 0.05, z + Math.sin(a) * 0.6);
      s.scaling.set(1, 0.7, 1.2);
      s.rotation.y = a;
      parts.push(lowPoly(s, i % 2 ? "#6f757c" : "#868c93"));
    }
    for (let i = 0; !stove && i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.4;
      const log = MeshBuilder.CreateCylinder("log", { height: 0.9, diameter: 0.13, tessellation: 6 }, scene);
      log.rotation.set(0.9, a, 0);
      log.position.set(x - Math.sin(a) * 0.2, y + 0.25, z - Math.cos(a) * 0.2);
      parts.push(lowPoly(log, "#4a3020"));
    }
    const ring = mergeParts(stove ? "stove" : "campfire", parts, scene);
    ring.receiveShadows = true;
    ring.isPickable = false;

    const embers = MeshBuilder.CreateDisc("embers", { radius: 0.32, tessellation: 8 }, scene);
    embers.rotation.x = Math.PI / 2;
    embers.position.set(x, y + 0.04, z);
    if (stove) {
      // Les braises se voient par la gueule du poêle
      embers.rotation.x = 0;
      embers.scaling.setAll(0.45);
      embers.position.set(x, y + 0.46, z - 0.36);
    }
    const emberMat = new StandardMaterial("emberMat", scene);
    emberMat.emissiveColor = new Color3(1, 0.35, 0.05);
    emberMat.disableLighting = true;
    embers.material = emberMat;
    this.emberMat = emberMat;
    embers.isPickable = false;
    this.meshes = [ring, embers];

    const flames = new ParticleSystem("flames", 400, scene);
    flames.particleTexture = tex;
    flames.emitter = stove ? new Vector3(x, y + 0.4, z - 0.4) : new Vector3(x, y + 0.2, z);
    const spread = stove ? 0.08 : 0.18;
    flames.minEmitBox = new Vector3(-spread, 0, -spread);
    flames.maxEmitBox = new Vector3(spread, 0.1, stove ? 0 : spread);
    flames.color1 = new Color4(1, 0.8, 0.35, 1);
    flames.color2 = new Color4(1, 0.45, 0.1, 1);
    flames.colorDead = new Color4(0.3, 0.05, 0, 0);
    flames.minSize = 0.25;
    flames.maxSize = 0.6;
    flames.minLifeTime = 0.3;
    flames.maxLifeTime = 0.75;
    flames.emitRate = 140;
    flames.blendMode = ParticleSystem.BLENDMODE_ADD;
    flames.gravity = new Vector3(0, stove ? 0.4 : 2.2, 0);
    flames.direction1 = new Vector3(-0.15, 1, -0.15);
    flames.direction2 = new Vector3(0.15, 1, 0.15);
    flames.minEmitPower = 0.3;
    flames.maxEmitPower = stove ? 0.3 : 0.8;
    flames.start();
    this.flames = flames;

    const sparks = new ParticleSystem("sparks", 80, scene);
    sparks.particleTexture = tex;
    sparks.emitter = new Vector3(x, y + (stove ? 2.6 : 0.5), z);
    sparks.color1 = new Color4(1, 0.7, 0.3, 1);
    sparks.color2 = new Color4(1, 0.5, 0.2, 1);
    sparks.colorDead = new Color4(1, 0.3, 0, 0);
    sparks.minSize = 0.04;
    sparks.maxSize = 0.08;
    sparks.minLifeTime = 0.8;
    sparks.maxLifeTime = 1.8;
    sparks.emitRate = 10;
    sparks.blendMode = ParticleSystem.BLENDMODE_ADD;
    sparks.gravity = new Vector3(0, 0.6, 0);
    sparks.direction1 = new Vector3(-0.4, 1.5, -0.4);
    sparks.direction2 = new Vector3(0.4, 2.5, 0.4);
    sparks.start();
    this.sparks = sparks;
  }

  /** Intensité du feu : 0 éteint, de 0.35 (braises) à 1 (bien nourri). */
  get strength() {
    return this.fuel > 0 ? 0.35 + 0.65 * (this.fuel / 100) : 0;
  }

  /** Le feu est près de s'éteindre : trop faible pour dormir à côté. */
  get dying() {
    return this.fuel <= 8;
  }

  /** Rayon dans lequel le feu réchauffe. */
  get heatRadius() {
    return 4.5 * (0.6 + 0.4 * this.strength);
  }

  /** Chaleur reçue à une position : 0 loin du feu, jusqu'à 1 collé à un feu plein. */
  heatAt(p: Vector3): number {
    const s = this.strength;
    if (s <= 0) return 0;
    const d = Math.hypot(p.x - this.position.x, p.z - this.position.z);
    const r = this.heatRadius;
    if (d >= r) return 0;
    return s * Math.min(1, (r - d) / (r * 0.6));
  }

  /** Ajoute une bûche. Renvoie false si le feu est déjà plein. */
  addWood(amount = 25): boolean {
    if (this.fuel >= 95) return false;
    this.fuel = Math.min(100, this.fuel + amount);
    return true;
  }

  /** Le feu consomme son combustible : un feu plein dure 14 heures, soit toute une nuit. */
  burn(hours: number) {
    this.fuel = Math.max(0, this.fuel - BURN_PER_HOUR * hours);
  }

  /** Flammes, étincelles et braises suivent la force du feu. */
  update() {
    const s = this.strength;
    const lit = s > 0;
    if (lit !== this.burning) {
      this.burning = lit;
      if (lit) {
        this.flames.start();
        this.sparks.start();
      } else {
        this.flames.stop();
        this.sparks.stop();
      }
    }
    this.flames.emitRate = 40 + 120 * s;
    const size = this.place.stove ? 0.4 : 1;
    this.flames.minSize = 0.25 * size;
    this.flames.maxSize = (0.3 + 0.35 * s) * size;
    this.sparks.emitRate = 12 * s;
    this.emberMat.emissiveColor.set(0.15 + 0.85 * s, 0.05 + 0.3 * s, 0.02 + 0.03 * s);
  }
}
