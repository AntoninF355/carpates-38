import { InstancedMesh, MeshBuilder, Scene } from "@babylonjs/core";
import { Terrain } from "./terrain";
import { flatMaterial } from "./util";

const STRIDE = 0.5;

/** Empreintes dans la neige : un réservoir d'instances recyclées, la plus ancienne disparaît. */
export class Footprints {
  private pool: InstancedMesh[] = [];
  private next = 0;
  private left = false;
  private acc = 0;

  constructor(scene: Scene, private terrain: Terrain, count = 140) {
    const src = MeshBuilder.CreateDisc("print", { radius: 0.1, tessellation: 8 }, scene);
    src.rotation.x = Math.PI / 2;
    src.bakeCurrentTransformIntoVertices();
    const mat = flatMaterial(scene, "printMat", "#a9b6c6");
    mat.backFaceCulling = false;
    src.material = mat;
    src.receiveShadows = true;
    src.isPickable = false;
    src.position.y = -1000;
    for (let i = 0; i < count; i++) {
      const inst = src.createInstance(`print${i}`);
      inst.isPickable = false;
      inst.position.y = -1000;
      this.pool.push(inst);
    }
  }

  advance(x: number, z: number, angle: number, distance: number) {
    this.acc += distance;
    while (this.acc >= STRIDE) {
      this.acc -= STRIDE;
      this.left = !this.left;
      const side = this.left ? -0.13 : 0.13;
      const px = x + Math.cos(angle) * side;
      const pz = z - Math.sin(angle) * side;
      const p = this.pool[this.next];
      this.next = (this.next + 1) % this.pool.length;
      p.position.set(px, this.terrain.heightAt(px, pz) + 0.03, pz);
      p.rotation.y = angle;
      p.scaling.set(1, 1, 1.7);
    }
  }
}
