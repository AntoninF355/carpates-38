import { Color4, ParticleSystem, Scene, Texture, Vector3 } from "@babylonjs/core";
import { lerp } from "./util";

/** Chute de neige qui suit le joueur. Les particules ne sont pas éclairées : on les assombrit la nuit. */
export class Snow {
  private ps: ParticleSystem;
  private emitter = new Vector3();

  constructor(scene: Scene, tex: Texture) {
    const ps = new ParticleSystem("snow", 2500, scene);
    ps.particleTexture = tex;
    ps.emitter = this.emitter;
    ps.minEmitBox = new Vector3(-28, 12, -28);
    ps.maxEmitBox = new Vector3(28, 16, 28);
    ps.direction1 = new Vector3(-0.6, -1, -0.2);
    ps.direction2 = new Vector3(0.2, -1, 0.3);
    ps.minEmitPower = 1.5;
    ps.maxEmitPower = 2.5;
    ps.minLifeTime = 7;
    ps.maxLifeTime = 9;
    ps.minSize = 0.07;
    ps.maxSize = 0.16;
    ps.emitRate = 320;
    ps.color1 = new Color4(1, 1, 1, 0.9);
    ps.color2 = new Color4(0.9, 0.95, 1, 0.7);
    ps.colorDead = new Color4(1, 1, 1, 0);
    ps.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    ps.preWarmCycles = 300;
    ps.preWarmStepOffset = 5;
    ps.start();
    this.ps = ps;
  }

  update(center: Vector3, daylight: number) {
    this.emitter.copyFrom(center);
    const v = lerp(0.3, 1, daylight);
    this.ps.color1.set(v, v, Math.min(1, v * 1.08), 0.9);
    this.ps.color2.set(v * 0.9, v * 0.95, v, 0.7);
  }
}
