import {
  Color3,
  Color4,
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

/** Feu de camp : la seule source de lumière (et d'ombres) la nuit. */
export class Campfire {
  readonly light: PointLight;
  readonly shadow: ShadowGenerator;
  readonly position: Vector3;
  private t = 0;
  private base = 1.9;

  constructor(scene: Scene, terrain: Terrain, x: number, z: number, tex: Texture) {
    const y = terrain.heightAt(x, z);
    this.position = new Vector3(x, y, z);

    const parts = [];
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      const s = MeshBuilder.CreateIcoSphere("stone", { radius: 0.17, subdivisions: 1, flat: true }, scene);
      s.position.set(x + Math.cos(a) * 0.6, y + 0.05, z + Math.sin(a) * 0.6);
      s.scaling.set(1, 0.7, 1.2);
      s.rotation.y = a;
      parts.push(lowPoly(s, i % 2 ? "#6f757c" : "#868c93"));
    }
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.4;
      const log = MeshBuilder.CreateCylinder("log", { height: 0.9, diameter: 0.13, tessellation: 6 }, scene);
      log.rotation.set(0.9, a, 0);
      log.position.set(x - Math.sin(a) * 0.2, y + 0.25, z - Math.cos(a) * 0.2);
      parts.push(lowPoly(log, "#4a3020"));
    }
    const ring = mergeParts("campfire", parts, scene);
    ring.receiveShadows = true;
    ring.isPickable = false;

    const embers = MeshBuilder.CreateDisc("embers", { radius: 0.32, tessellation: 8 }, scene);
    embers.rotation.x = Math.PI / 2;
    embers.position.set(x, y + 0.04, z);
    const emberMat = new StandardMaterial("emberMat", scene);
    emberMat.emissiveColor = new Color3(1, 0.35, 0.05);
    emberMat.disableLighting = true;
    embers.material = emberMat;
    embers.isPickable = false;

    this.light = new PointLight("fireLight", new Vector3(x, y + 0.9, z), scene);
    this.light.diffuse = new Color3(1, 0.58, 0.28);
    this.light.specular = new Color3(0.2, 0.1, 0.03);
    this.light.range = 17;
    this.light.intensity = this.base;
    this.light.shadowMinZ = 0.1;
    this.light.shadowMaxZ = 25;

    this.shadow = new ShadowGenerator(1024, this.light);
    this.shadow.usePoissonSampling = true;
    this.shadow.bias = 0.004;

    const flames = new ParticleSystem("flames", 400, scene);
    flames.particleTexture = tex;
    flames.emitter = new Vector3(x, y + 0.2, z);
    flames.minEmitBox = new Vector3(-0.18, 0, -0.18);
    flames.maxEmitBox = new Vector3(0.18, 0.1, 0.18);
    flames.color1 = new Color4(1, 0.8, 0.35, 1);
    flames.color2 = new Color4(1, 0.45, 0.1, 1);
    flames.colorDead = new Color4(0.3, 0.05, 0, 0);
    flames.minSize = 0.25;
    flames.maxSize = 0.6;
    flames.minLifeTime = 0.3;
    flames.maxLifeTime = 0.75;
    flames.emitRate = 140;
    flames.blendMode = ParticleSystem.BLENDMODE_ADD;
    flames.gravity = new Vector3(0, 2.2, 0);
    flames.direction1 = new Vector3(-0.15, 1, -0.15);
    flames.direction2 = new Vector3(0.15, 1, 0.15);
    flames.minEmitPower = 0.3;
    flames.maxEmitPower = 0.8;
    flames.start();

    const sparks = new ParticleSystem("sparks", 80, scene);
    sparks.particleTexture = tex;
    sparks.emitter = new Vector3(x, y + 0.5, z);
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
  }

  /** daylight : 1 en plein jour, 0 la nuit. Le feu se voit à peine en plein jour. */
  update(dt: number, daylight: number) {
    this.t += dt;
    const t = this.t;
    const n = 0.6 * Math.sin(t * 9.1) + 0.3 * Math.sin(t * 23.7 + 1.2) + 0.2 * Math.sin(t * 4.3);
    this.light.intensity = this.base * (1 - 0.8 * daylight) * (1 + 0.12 * n) + (Math.random() - 0.5) * 0.08;
    this.light.position.x = this.position.x + 0.05 * Math.sin(t * 7.3);
    this.light.position.z = this.position.z + 0.05 * Math.cos(t * 6.1);
  }
}
