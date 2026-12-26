import { Vector3 } from "@babylonjs/core";
import { worldEdge } from "./terrain";
import type { Collider } from "./world";

const CELL = 0.5;
const WEST = -122;
const SOUTH = -42;
const COLS = 328;
const ROWS = 168;
/** Espace gardé autour des obstacles : le rayon d'un marcheur, plus une petite marge. */
const CLEARANCE = 0.45;

const NEIGHBOURS = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2],
] as const;

/** Trouve un chemin entre les obstacles : ligne droite si possible, sinon A* sur une grille, puis lissage. */
export class Navigator {
  private outside = new Uint8Array(COLS * ROWS);
  private blocked = new Uint8Array(COLS * ROWS);
  private cost = new Float64Array(COLS * ROWS);
  private from = new Int32Array(COLS * ROWS);
  private colliders: Collider[] = [];

  constructor() {
    for (let i = 0; i < this.outside.length; i++) {
      const c = this.center(i);
      if (worldEdge(c.x, c.z).distance > 0) this.outside[i] = 1;
    }
  }

  /** À rappeler quand les obstacles changent (une porte qui s'ouvre). */
  setObstacles(colliders: Collider[]) {
    this.colliders = colliders;
    this.blocked.set(this.outside);
    for (const c of colliders) {
      const r = c.r + CLEARANCE;
      const col0 = Math.max(0, Math.floor((c.x - r - WEST) / CELL));
      const col1 = Math.min(COLS - 1, Math.floor((c.x + r - WEST) / CELL));
      const row0 = Math.max(0, Math.floor((c.z - r - SOUTH) / CELL));
      const row1 = Math.min(ROWS - 1, Math.floor((c.z + r - SOUTH) / CELL));
      for (let row = row0; row <= row1; row++) {
        for (let col = col0; col <= col1; col++) {
          const i = row * COLS + col;
          const p = this.center(i);
          if (Math.hypot(p.x - c.x, p.z - c.z) < r) this.blocked[i] = 1;
        }
      }
    }
  }

  /** Points de passage jusqu'à la cible, qui est toujours le dernier. */
  path(from: { x: number; z: number }, to: { x: number; z: number }): Vector3[] {
    const goal = new Vector3(to.x, 0, to.z);
    if (this.clear(from, goal)) return [goal];
    const start = this.freeCell(from);
    const end = this.freeCell(to);
    if (start < 0 || end < 0) return [goal];

    const cells = this.search(start, end).map((i) => this.center(i));
    // Lissage : ne garder que les points où il faut vraiment tourner
    const points: Vector3[] = [];
    let at: { x: number; z: number } = from;
    for (let i = 0; i < cells.length; ) {
      let next = i;
      for (let j = cells.length - 1; j > i; j--) {
        if (this.clear(at, cells[j])) {
          next = j;
          break;
        }
      }
      points.push(cells[next]);
      at = cells[next];
      i = next + 1;
    }
    points.push(goal);
    return points;
  }

  private center(i: number) {
    return new Vector3(WEST + ((i % COLS) + 0.5) * CELL, 0, SOUTH + (Math.floor(i / COLS) + 0.5) * CELL);
  }

  /** La maille libre la plus proche d'un point, -1 si tout est bouché alentour. */
  private freeCell(p: { x: number; z: number }): number {
    const col = Math.floor((p.x - WEST) / CELL);
    const row = Math.floor((p.z - SOUTH) / CELL);
    let best = -1;
    let bestD = Infinity;
    for (let dr = -8; dr <= 8; dr++) {
      for (let dc = -8; dc <= 8; dc++) {
        const c = col + dc;
        const r = row + dr;
        if (c < 0 || r < 0 || c >= COLS || r >= ROWS || this.blocked[r * COLS + c]) continue;
        const q = this.center(r * COLS + c);
        const d = Math.hypot(q.x - p.x, q.z - p.z);
        if (d < bestD) {
          bestD = d;
          best = r * COLS + c;
        }
      }
    }
    return best;
  }

  /** Aucun obstacle sur le segment. Ceux qui touchent déjà le départ ou l'arrivée ne comptent pas. */
  private clear(a: { x: number; z: number }, b: { x: number; z: number }): boolean {
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.01) return true;
    for (let d = 1; d < len; d += 1) if (worldEdge(a.x + (dx * d) / len, a.z + (dz * d) / len).distance > 0) return false;
    for (const c of this.colliders) {
      const r = c.r + CLEARANCE;
      const along = ((c.x - a.x) * dx + (c.z - a.z) * dz) / len;
      if (along <= 0 || along >= len) continue;
      if (Math.abs((c.x - a.x) * dz - (c.z - a.z) * dx) / len >= r - 0.01) continue;
      if (Math.hypot(c.x - b.x, c.z - b.z) < c.r) continue; // la cible est l'obstacle lui-même
      return false;
    }
    return true;
  }

  /** A* ; si la cible est inaccessible, mène au plus près. */
  private search(start: number, end: number): number[] {
    this.cost.fill(Infinity);
    this.cost[start] = 0;
    this.from[start] = -1;
    const ec = end % COLS;
    const er = Math.floor(end / COLS);
    const guess = (i: number) => {
      const dc = Math.abs((i % COLS) - ec);
      const dr = Math.abs(Math.floor(i / COLS) - er);
      return Math.max(dc, dr) + (Math.SQRT2 - 1) * Math.min(dc, dr);
    };
    // Tas binaire de [priorité, coût, maille]
    const heap: [number, number, number][] = [[guess(start), 0, start]];
    let best = start;
    let bestGuess = guess(start);
    while (heap.length) {
      const [, cost, i] = pop(heap);
      if (cost > this.cost[i]) continue; // une meilleure route a été trouvée entre-temps
      if (i === end) {
        best = end;
        break;
      }
      const h = guess(i);
      if (h < bestGuess) {
        bestGuess = h;
        best = i;
      }
      const col = i % COLS;
      const row = Math.floor(i / COLS);
      for (const [dc, dr, step] of NEIGHBOURS) {
        const c = col + dc;
        const r = row + dr;
        if (c < 0 || r < 0 || c >= COLS || r >= ROWS) continue;
        const j = r * COLS + c;
        // En diagonale, ne pas couper le coin d'un obstacle
        if (this.blocked[j] || this.blocked[row * COLS + c] || this.blocked[r * COLS + col]) continue;
        const next = cost + step;
        if (next >= this.cost[j] - 1e-3) continue;
        this.cost[j] = next;
        this.from[j] = i;
        push(heap, [next + guess(j), next, j]);
      }
    }
    const cells: number[] = [];
    for (let i = best; i >= 0; i = this.from[i]) cells.push(i);
    return cells.reverse();
  }
}

function push(heap: [number, number, number][], item: [number, number, number]) {
  let i = heap.push(item) - 1;
  while (i > 0) {
    const parent = (i - 1) >> 1;
    if (heap[parent][0] <= item[0]) break;
    heap[i] = heap[parent];
    i = parent;
  }
  heap[i] = item;
}

function pop(heap: [number, number, number][]): [number, number, number] {
  const top = heap[0];
  const last = heap.pop()!;
  if (heap.length) {
    let i = 0;
    for (;;) {
      let child = 2 * i + 1;
      if (child >= heap.length) break;
      if (child + 1 < heap.length && heap[child + 1][0] < heap[child][0]) child++;
      if (heap[child][0] >= last[0]) break;
      heap[i] = heap[child];
      i = child;
    }
    heap[i] = last;
  }
  return top;
}
