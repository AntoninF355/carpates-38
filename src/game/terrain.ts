import { Mesh, MeshBuilder, Ray, Scene, Vector3, VertexBuffer } from "@babylonjs/core";
import { flatMaterial, smoothstep } from "./util";

export const WORLD_SIZE = 120;
/** Rayon praticable autour du centre ; au-delà, les pentes montent vers les crêtes. */
export const WALK_RADIUS = 40;
export const CAMP = { x: 0, z: 0 };

/** Relief de base : collines douces, zone plate autour du camp, crêtes en bordure. */
export function baseHeight(x: number, z: number): number {
  const hills =
    1.1 * Math.sin(x * 0.08 + 0.5) * Math.cos(z * 0.07) +
    0.5 * Math.sin(x * 0.21 + 1.3) * Math.sin(z * 0.17 + 0.4) +
    0.25 * Math.sin(x * 0.5) * Math.cos(z * 0.45);
  const flat = smoothstep(4, 12, Math.hypot(x - CAMP.x, z - CAMP.z));
  const d = Math.hypot(x, z);
  const ridge = Math.min(14, Math.pow(Math.max(0, d - 36), 1.5) * 0.12);
  return hills * flat + ridge;
}

export class Terrain {
  readonly mesh: Mesh;
  private ray = new Ray(Vector3.Zero(), new Vector3(0, -1, 0), 500);

  constructor(scene: Scene) {
    const ground = MeshBuilder.CreateGround(
      "terrain",
      { width: WORLD_SIZE, height: WORLD_SIZE, subdivisions: 70, updatable: true },
      scene,
    );
    const pos = Array.from(ground.getVerticesData(VertexBuffer.PositionKind) ?? []);
    for (let i = 0; i < pos.length; i += 3) pos[i + 1] = baseHeight(pos[i], pos[i + 2]);
    ground.updateVerticesData(VertexBuffer.PositionKind, pos);
    ground.convertToFlatShadedMesh();
    ground.material = flatMaterial(scene, "snowGround", "#eef3f8", 0.04);
    ground.receiveShadows = true;
    this.mesh = ground;
  }

  /** Hauteur exacte du sol (lancer de rayon sur les facettes). */
  heightAt(x: number, z: number): number {
    this.ray.origin.set(x, 200, z);
    const hit = this.mesh.intersects(this.ray, true);
    return hit.hit && hit.pickedPoint ? hit.pickedPoint.y : baseHeight(x, z);
  }
}
