import { Mesh, MeshBuilder, Scene } from "@babylonjs/core";
import { CABIN, Terrain } from "./terrain";
import { lowPoly, mergeParts } from "./util";
import type { Collider } from "./world";

const WIDTH = 5.4; // le long de x
const DEPTH = 4.2; // le long de z ; la porte donne au sud, face à la caméra
const LOG = 0.32;
const ROWS = 8;

/** Devant la porte : là où Henri se tient pour frapper. */
export const CABIN_DOOR = { x: CABIN.x + 0.7, z: CABIN.z - DEPTH / 2 - 0.9 };

/** La cabane du trappeur : murs en rondins, toit à deux pans sous la neige, cheminée de pierre. */
export function buildCabin(scene: Scene, terrain: Terrain, colliders: Collider[]): Mesh {
  const parts: Mesh[] = [];
  const add = (m: Mesh, color: string, p: [number, number, number], r: [number, number, number] = [0, 0, 0]) => {
    m.position.set(...p);
    m.rotation.set(...r);
    parts.push(lowPoly(m, color));
  };
  const box = (w: number, h: number, d: number) => MeshBuilder.CreateBox("p", { width: w, height: h, depth: d }, scene);
  const log = (length: number) => MeshBuilder.CreateCylinder("log", { height: length, diameter: LOG * 1.12, tessellation: 6 }, scene);
  const browns = ["#5a3d28", "#634530", "#523722"];

  // Murs : les rondins se croisent aux angles
  for (let i = 0; i < ROWS; i++) {
    const y = LOG / 2 + i * LOG;
    for (const s of [-1, 1]) {
      add(log(WIDTH + 0.6), browns[i % 3], [0, y, (s * DEPTH) / 2], [0, 0, Math.PI / 2]);
      add(log(DEPTH + 0.6), browns[(i + 1) % 3], [(s * WIDTH) / 2, y + LOG / 2, 0], [Math.PI / 2, 0, 0]);
    }
  }
  const eave = ROWS * LOG;
  const rise = 1.7;
  // Pignons : des rondins de plus en plus courts
  for (let i = 0; i < 5; i++) {
    const length = DEPTH * (1 - (i + 0.5) / 5.3);
    for (const s of [-1, 1]) add(log(length), browns[i % 3], [(s * WIDTH) / 2, eave + LOG / 2 + i * LOG, 0], [Math.PI / 2, 0, 0]);
  }
  // Toit et neige
  const half = DEPTH / 2 + 0.3;
  const slope = Math.atan2(rise, DEPTH / 2);
  const length = half / Math.cos(slope);
  for (const s of [-1, 1]) {
    const y = eave + rise - (Math.tan(slope) * half) / 2;
    const tilt: [number, number, number] = [s * slope, 0, 0];
    add(box(WIDTH + 1, 0.12, length), "#3b2a1d", [0, y + 0.1, (s * half) / 2], tilt);
    add(box(WIDTH + 0.9, 0.2, length - 0.15), "#f0f5fa", [0, y + 0.26, (s * half) / 2], tilt);
  }
  add(box(0.8, eave + rise + 1, 0.7), "#6f757c", [-1.5, (eave + rise + 1) / 2, 0.9]);
  add(box(0.95, 0.16, 0.85), "#f2f6fa", [-1.5, eave + rise + 1.05, 0.9]);

  // Façade : porte, fenêtre aux volets clos, tas de bûches
  const front = -DEPTH / 2 - 0.2;
  add(box(1.15, 1.95, 0.1), "#2b1c12", [0.7, 0.97, front]);
  add(box(0.95, 1.8, 0.1), "#7a5a3a", [0.7, 0.9, front - 0.05]);
  add(box(0.95, 0.1, 0.06), "#3d2b1d", [0.7, 0.5, front - 0.12]);
  add(box(0.95, 0.1, 0.06), "#3d2b1d", [0.7, 1.4, front - 0.12]);
  add(box(0.08, 0.2, 0.08), "#2a2a2c", [1.05, 0.95, front - 0.13]);
  add(box(1.4, 0.14, 0.7), "#8a8f96", [0.7, 0.05, front - 0.4]);
  add(box(1.1, 0.85, 0.1), "#2b1c12", [-1.3, 1.3, front]);
  for (const s of [-1, 1]) add(box(0.48, 0.75, 0.08), "#6a4c31", [-1.3 + s * 0.26, 1.3, front - 0.06]);
  for (let row = 0; row < 3; row++) {
    for (let i = 0; i < 5 - row; i++) {
      const m = MeshBuilder.CreateCylinder("split", { height: 0.6, diameter: 0.24, tessellation: 6 }, scene);
      add(m, i % 2 ? "#7b5a3c" : "#6b4c32", [-2.1 + i * 0.25 + row * 0.125, 0.12 + row * 0.21, front - 0.35], [Math.PI / 2, 0, 0]);
    }
  }

  const cabin = mergeParts("cabin", parts, scene);
  cabin.position.set(CABIN.x, terrain.heightAt(CABIN.x, CABIN.z) - 0.1, CABIN.z);
  cabin.receiveShadows = true;
  for (const x of [-1.6, 0, 1.6]) for (const z of [-1.0, 1.0]) colliders.push({ x: CABIN.x + x, z: CABIN.z + z, r: 1.35 });
  return cabin;
}
