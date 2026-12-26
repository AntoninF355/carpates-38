import { Mesh, MeshBuilder, Scene, VertexBuffer } from "@babylonjs/core";
import { flatMaterial, smoothstep } from "./util";

/** Rayon praticable du plateau de l'épave, autour du centre. */
export const WALK_RADIUS = 40;
export const CAMP = { x: 0, z: 0 };

/** Zone 2 : la forêt noire, en contrebas à l'ouest du plateau. */
export const FOREST = { x: -88, z: 4, r: 32 };
/** Clairière de la cabane, avec son foyer devant la porte. */
export const CLEARING = { x: -93, z: 3, r: 10 };
export const CABIN = { x: -94, z: 7 };
export const CABIN_FIRE = { x: -92, z: 0.5 };
/** Sentier du plateau à la cabane : il commence en vue du camp et traverse le passage. */
export const TRAIL = [
  { x: -14, z: 4 }, { x: -27, z: 5 }, { x: -34, z: 5 }, { x: -42, z: 3 }, { x: -52, z: 1 }, { x: -64, z: 5 }, { x: -76, z: 3 }, { x: -88, z: 2.8 },
];

/** Un disque étiré entre deux points : le monde praticable est la réunion de ces formes. */
interface Area {
  x1: number; z1: number; x2: number; z2: number; r: number;
}
const AREAS: Area[] = [
  { x1: 0, z1: 0, x2: 0, z2: 0, r: WALK_RADIUS },
  { x1: -34, z1: 4, x2: -62, z2: 3, r: 9 },
  { x1: FOREST.x, z1: FOREST.z, x2: FOREST.x, z2: FOREST.z, r: FOREST.r },
];

/** Point le plus proche sur un segment. */
function onSegment(x: number, z: number, x1: number, z1: number, x2: number, z2: number) {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const len2 = dx * dx + dz * dz;
  const t = len2 > 0 ? Math.min(1, Math.max(0, ((x - x1) * dx + (z - z1) * dz) / len2)) : 0;
  return { x: x1 + dx * t, z: z1 + dz * t };
}

/** Bord du monde le plus proche : distance (négative à l'intérieur) et direction vers l'extérieur. */
export function worldEdge(x: number, z: number) {
  let best = { distance: Infinity, nx: 1, nz: 0 };
  for (const a of AREAS) {
    const c = onSegment(x, z, a.x1, a.z1, a.x2, a.z2);
    const d = Math.hypot(x - c.x, z - c.z);
    if (d - a.r < best.distance) best = { distance: d - a.r, nx: d > 0 ? (x - c.x) / d : 1, nz: d > 0 ? (z - c.z) / d : 0 };
  }
  return best;
}

/** Ramène un point dans le monde praticable, élargi de `margin`. */
export function keepInWorld(p: { x: number; z: number }, margin = 0) {
  const e = worldEdge(p.x, p.z);
  const over = e.distance - margin;
  if (over <= 0) return;
  p.x -= e.nx * over;
  p.z -= e.nz * over;
}

export function distanceToTrail(x: number, z: number) {
  let best = Infinity;
  for (let i = 1; i < TRAIL.length; i++) {
    const a = TRAIL[i - 1];
    const b = TRAIL[i];
    const c = onSegment(x, z, a.x, a.z, b.x, b.z);
    best = Math.min(best, Math.hypot(x - c.x, z - c.z));
  }
  return best;
}

/** Relief de base : collines douces, zones plates autour des feux, descente vers la forêt, crêtes en bordure. */
export function baseHeight(x: number, z: number): number {
  const hills =
    1.1 * Math.sin(x * 0.08 + 0.5) * Math.cos(z * 0.07) +
    0.5 * Math.sin(x * 0.21 + 1.3) * Math.sin(z * 0.17 + 0.4) +
    0.25 * Math.sin(x * 0.5) * Math.cos(z * 0.45);
  const flat =
    smoothstep(4, 12, Math.hypot(x - CAMP.x, z - CAMP.z)) *
    smoothstep(CLEARING.r - 2, CLEARING.r + 6, Math.hypot(x - CLEARING.x, z - CLEARING.z));
  const descent = -7 * smoothstep(42, 70, -x);
  const ridge = Math.min(14, Math.pow(Math.max(0, worldEdge(x, z).distance + 4), 1.5) * 0.12);
  return hills * flat + descent + ridge;
}

/** Grille du sol : des mailles carrées, chacune coupée en deux facettes. */
const CELL = 120 / 70;
const CELLS_X = 117;
const CELLS_Z = 70;
const EAST = 60;
const WEST = EAST - CELLS_X * CELL;
const NORTH = 60;

export class Terrain {
  readonly mesh: Mesh;
  /** Hauteurs aux nœuds de la grille, rangée par rangée depuis le nord. */
  private heights: number[] = [];

  constructor(scene: Scene) {
    const ground = MeshBuilder.CreateGround(
      "terrain",
      { width: CELLS_X * CELL, height: CELLS_Z * CELL, subdivisionsX: CELLS_X, subdivisionsY: CELLS_Z, updatable: true },
      scene,
    );
    const pos = Array.from(ground.getVerticesData(VertexBuffer.PositionKind) ?? []);
    for (let i = 0; i < pos.length; i += 3) {
      pos[i] += (EAST + WEST) / 2;
      pos[i + 1] = baseHeight(pos[i], pos[i + 2]);
      this.heights.push(pos[i + 1]);
    }
    ground.updateVerticesData(VertexBuffer.PositionKind, pos);
    ground.convertToFlatShadedMesh();
    ground.refreshBoundingInfo();
    ground.material = flatMaterial(scene, "snowGround", "#eef3f8", 0.04);
    ground.receiveShadows = true;
    this.mesh = ground;
  }

  /** Hauteur exacte du sol, lue sur la facette qui contient le point. */
  heightAt(x: number, z: number): number {
    const u = (x - WEST) / CELL;
    const v = (NORTH - z) / CELL;
    const col = Math.floor(u);
    const row = Math.floor(v);
    if (col < 0 || row < 0 || col >= CELLS_X || row >= CELLS_Z) return baseHeight(x, z);
    const fu = u - col;
    const fv = v - row;
    const i = row * (CELLS_X + 1) + col;
    const h00 = this.heights[i];
    const h10 = this.heights[i + 1];
    const h01 = this.heights[i + CELLS_X + 1];
    const h11 = this.heights[i + CELLS_X + 2];
    // Babylon coupe chaque maille du coin nord-ouest au coin sud-est
    return fu >= fv ? h00 + (h10 - h00) * fu + (h11 - h10) * fv : h00 + (h01 - h00) * fv + (h11 - h01) * fu;
  }
}
