import { AbstractMesh, Mesh, MeshBuilder, Scene, Vector3 } from "@babylonjs/core";
import { CABIN, Terrain } from "./terrain";
import { lowPoly, mergeParts } from "./util";
import type { Collider } from "./world";

const WIDTH = 7; // le long de x
const DEPTH = 5.4; // le long de z ; la porte donne au sud, face à la caméra
const LOG = 0.32;
const ROWS = 8;
/** Rangées du bas, toujours visibles : le reste s'efface côté caméra quand Henri est dedans. */
const LOW_ROWS = 2;
const DOOR_X = 1.6;
const DOOR_WIDTH = 1.5;

const at = (x: number, z: number) => ({ x: CABIN.x + x, z: CABIN.z + z });

/** Devant la porte : là où Henri se tient pour frapper. */
export const CABIN_DOOR = at(DOOR_X, -DEPTH / 2 - 0.9);
/** Juste passé le seuil. */
export const CABIN_ENTRY = at(DOOR_X, -DEPTH / 2 + 1);
export const STOVE = at(0, 1.9);
export const TABLE = at(2.5, 1.3);
/** Où se tient Vasile, entre le poêle et la table. */
export const VASILE_PLACE = at(1.25, 1.75);
/** La nuit : Henri se réveille près de la couchette, Vasile fouille devant la table. */
export const BUNK_SIDE = at(-1.8, -1.3);
export const SEARCH_PLACE = at(1.5, 0.3);
/** Après la lutte : le corps, et Henri à côté. */
export const BODY = at(0.4, -0.9);
export const BESIDE_BODY = at(-0.95, -0.9);
/** Au coin de la cabane, du côté que la caméra voit : la tombe, et Henri à côté. */
export const GRAVE = at(-5.8, -3.2);
export const BESIDE_GRAVE = at(-4.3, -4);

/** Vrai entre les quatre murs. */
export function inCabin(x: number, z: number) {
  return Math.abs(x - CABIN.x) < WIDTH / 2 && Math.abs(z - CABIN.z) < DEPTH / 2;
}

type Side = { mesh: Mesh; nx: number; nz: number };

/** La cabane du trappeur : murs en rondins, toit à deux pans sous la neige, une pièce avec poêle, table et couchettes. */
export class Cabin {
  readonly position: Vector3;
  /** Tous les maillages ; on y clique pour frapper ou entrer. */
  readonly meshes: AbstractMesh[];
  /** Table, à part : on y prend le repas. */
  readonly table: Mesh;
  /** Obstacles de la porte fermée. Les loups les respectent toujours. */
  readonly doorColliders: Collider[] = [];
  unlocked = false;

  private roof: Mesh;
  private sides: Side[];
  private door: Mesh;
  private opening = 0;

  constructor(private scene: Scene, terrain: Terrain, colliders: Collider[]) {
    this.position = new Vector3(CABIN.x, terrain.heightAt(CABIN.x, CABIN.z) - 0.1, CABIN.z);
    const browns = ["#5a3d28", "#634530", "#523722"];
    const alongX = (length: number) => this.log(length, [0, 0, Math.PI / 2]);
    const alongZ = (length: number) => this.log(length, [Math.PI / 2, 0, 0]);

    const low: Mesh[] = [];
    const front: Mesh[] = [];
    const back: Mesh[] = [];
    const west: Mesh[] = [];
    const east: Mesh[] = [];
    const left = DOOR_X - DOOR_WIDTH / 2;
    const right = DOOR_X + DOOR_WIDTH / 2;
    const end = WIDTH / 2 + 0.3;
    for (let i = 0; i < ROWS; i++) {
      const y = LOG / 2 + i * LOG;
      const isLow = i < LOW_ROWS;
      const c = browns[i % 3];
      this.add(isLow ? low : back, alongX(WIDTH + 0.6), c, [0, y, DEPTH / 2]);
      // La façade s'interrompt à la porte, sauf au-dessus du linteau
      if (i < 6) {
        this.add(isLow ? low : front, alongX(left + end), c, [(left - end) / 2, y, -DEPTH / 2]);
        this.add(isLow ? low : front, alongX(end - right), c, [(right + end) / 2, y, -DEPTH / 2]);
      } else this.add(front, alongX(WIDTH + 0.6), c, [0, y, -DEPTH / 2]);
      for (const s of [-1, 1]) {
        this.add(isLow ? low : s < 0 ? west : east, alongZ(DEPTH + 0.6), browns[(i + 1) % 3], [(s * WIDTH) / 2, y + LOG / 2, 0]);
      }
    }
    // Façade : seuil, fenêtre aux volets clos, tas de bûches
    const face = -DEPTH / 2 - 0.2;
    this.add(low, this.box(1.7, 0.14, 0.7), "#8a8f96", [DOOR_X, 0.05, face - 0.35]);
    this.add(front, this.box(1.1, 0.85, 0.1), "#2b1c12", [-1.5, 1.45, face]);
    for (const s of [-1, 1]) this.add(front, this.box(0.48, 0.75, 0.08), "#6a4c31", [-1.5 + s * 0.26, 1.45, face - 0.06]);
    for (let row = 0; row < 3; row++) {
      for (let i = 0; i < 6 - row; i++) {
        const m = MeshBuilder.CreateCylinder("split", { height: 0.6, diameter: 0.24, tessellation: 6 }, scene);
        this.add(low, m, i % 2 ? "#7b5a3c" : "#6b4c32", [-2.7 + i * 0.25 + row * 0.125, 0.12 + row * 0.21, face - 0.35], [Math.PI / 2, 0, 0]);
      }
    }
    this.furnish(low);

    const base = this.merge("cabinBase", low);
    this.sides = [
      { mesh: this.merge("cabinFront", front), nx: 0, nz: -1 },
      { mesh: this.merge("cabinBack", back), nx: 0, nz: 1 },
      { mesh: this.merge("cabinWest", west), nx: -1, nz: 0 },
      { mesh: this.merge("cabinEast", east), nx: 1, nz: 0 },
    ];
    this.roof = this.buildRoof(browns);
    this.door = this.buildDoor(left);
    this.table = this.buildTable();
    this.meshes = [base, this.roof, this.door, ...this.sides.map((s) => s.mesh)];
    for (const m of [...this.meshes, this.table]) {
      m.position.addInPlace(this.position);
      m.receiveShadows = true;
    }

    // Murs : une rangée serrée de petits obstacles, interrompue à la porte
    const wall = (x: number, z: number, into = colliders) => into.push({ ...at(x, z), r: 0.25 });
    for (let x = -WIDTH / 2; x <= WIDTH / 2 + 0.01; x += 0.35) {
      wall(x, DEPTH / 2);
      const inDoor = x > left - 0.24 && x < right + 0.24;
      wall(x, -DEPTH / 2, inDoor ? this.doorColliders : colliders);
    }
    for (let z = -DEPTH / 2 + 0.36; z < DEPTH / 2; z += 0.36) for (const s of [-1, 1]) wall((s * WIDTH) / 2, z);
    colliders.push({ ...TABLE, r: 0.6 });
    for (const z of [-1.45, 1.35]) for (const d of [-0.5, 0.5]) colliders.push({ ...at(-2.8, z + d), r: 0.5 });
  }

  /** Façade et toit s'effacent quand Henri est dedans ; la porte s'ouvre devant quelqu'un. */
  update(dt: number, inside: boolean, forward: Vector3, someoneAtDoor: boolean) {
    this.roof.isVisible = !inside;
    for (const s of this.sides) s.mesh.isVisible = !inside || s.nx * forward.x + s.nz * forward.z > 0;
    this.door.isVisible = this.sides[0].mesh.isVisible;
    const want = this.unlocked && someoneAtDoor ? 1 : 0;
    this.opening += (want - this.opening) * Math.min(1, dt * 6);
    this.door.rotation.y = -1.7 * this.opening;
  }

  private log(length: number, r: [number, number, number]) {
    const m = MeshBuilder.CreateCylinder("log", { height: length, diameter: LOG * 1.12, tessellation: 6 }, this.scene);
    m.rotation.set(...r);
    return m;
  }
  private box(w: number, h: number, d: number) {
    return MeshBuilder.CreateBox("p", { width: w, height: h, depth: d }, this.scene);
  }
  private add(parts: Mesh[], m: Mesh, color: string, p: [number, number, number], r?: [number, number, number]) {
    m.position.set(...p);
    if (r) m.rotation.set(...r);
    parts.push(lowPoly(m, color));
  }
  private merge(name: string, parts: Mesh[]) {
    return mergeParts(name, parts, this.scene);
  }

  /** Plancher et deux couchettes contre le mur ouest. */
  private furnish(parts: Mesh[]) {
    for (let i = 0; i < 9; i++) {
      this.add(parts, this.box(WIDTH, 0.06, DEPTH / 9 - 0.03), i % 2 ? "#6d5137" : "#644a32", [0, 0.1, -DEPTH / 2 + (i + 0.5) * (DEPTH / 9)]);
    }
    for (const [z, blanket] of [[-1.45, "#7a3b30"], [1.35, "#4f5a4a"]] as const) {
      this.add(parts, this.box(0.95, 0.4, 2), "#4b3423", [-2.8, 0.33, z]);
      this.add(parts, this.box(0.85, 0.14, 1.45), blanket, [-2.8, 0.58, z - 0.2]);
      this.add(parts, this.box(0.6, 0.16, 0.35), "#cfc4ab", [-2.8, 0.6, z + 0.75]);
    }
  }

  private buildTable() {
    const parts: Mesh[] = [];
    this.add(parts, this.box(1.0, 0.08, 1.0), "#7a5a3a", [0, 0.78, 0]);
    for (const x of [-0.42, 0.42]) for (const z of [-0.42, 0.42]) this.add(parts, this.box(0.09, 0.7, 0.09), "#4b3423", [x, 0.42, z]);
    for (const x of [-0.22, 0.24]) {
      const bowl = MeshBuilder.CreateCylinder("bowl", { height: 0.12, diameterTop: 0.3, diameterBottom: 0.18, tessellation: 8 }, this.scene);
      this.add(parts, bowl, "#a88a5c", [x, 0.88, x * 0.6]);
    }
    const table = this.merge("cabinTable", parts);
    table.position.set(TABLE.x - CABIN.x, 0.05, TABLE.z - CABIN.z);
    return table;
  }

  private buildDoor(hinge: number) {
    const parts: Mesh[] = [];
    const w = DOOR_WIDTH - 0.08;
    this.add(parts, this.box(w, 1.85, 0.1), "#7a5a3a", [w / 2, 0.97, 0]);
    for (const y of [0.5, 1.45]) this.add(parts, this.box(w - 0.05, 0.12, 0.06), "#3d2b1d", [w / 2, y, -0.07]);
    this.add(parts, this.box(0.08, 0.2, 0.08), "#2a2a2c", [w - 0.15, 0.98, -0.08]);
    const door = this.merge("cabinDoor", parts);
    door.position.set(hinge + 0.04, 0.02, -DEPTH / 2 - 0.05);
    return door;
  }

  private buildRoof(browns: string[]) {
    const parts: Mesh[] = [];
    const eave = ROWS * LOG;
    const rise = 1.9;
    // Pignons : des rondins de plus en plus courts
    for (let i = 0; i < 5; i++) {
      const length = DEPTH * (1 - (i + 0.5) / 5.6);
      for (const s of [-1, 1]) this.add(parts, this.log(length, [Math.PI / 2, 0, 0]), browns[i % 3], [(s * WIDTH) / 2, eave + LOG / 2 + i * LOG, 0]);
    }
    const half = DEPTH / 2 + 0.3;
    const slope = Math.atan2(rise, DEPTH / 2);
    const length = half / Math.cos(slope);
    const y = eave + rise - (Math.tan(slope) * half) / 2;
    for (const s of [-1, 1]) {
      const tilt: [number, number, number] = [s * slope, 0, 0];
      this.add(parts, this.box(WIDTH + 1, 0.12, length), "#3b2a1d", [0, y + 0.1, (s * half) / 2], tilt);
      this.add(parts, this.box(WIDTH + 0.9, 0.2, length - 0.15), "#f0f5fa", [0, y + 0.26, (s * half) / 2], tilt);
    }
    this.add(parts, this.box(0.7, 2.2, 0.7), "#6f757c", [0, eave + rise - 0.1, 1.9]);
    this.add(parts, this.box(0.85, 0.16, 0.85), "#f2f6fa", [0, eave + rise + 1.05, 1.9]);
    return this.merge("cabinRoof", parts);
  }
}
