import { AbstractMesh, Mesh, MeshBuilder, Scene, TransformNode, Vector3 } from "@babylonjs/core";
import { keepInWorld, Terrain } from "./terrain";
import { lowPoly, mergeParts, vcMaterial } from "./util";
import type { Collider } from "./world";

const SPEED = 3.2; // unités par seconde, marche dans la neige
const RADIUS = 0.35;

/** Couleurs et accessoires d'un personnage. */
export interface Outfit {
  coat: string; legs: string; cap: string; scarf: string;
  goggles?: boolean;
  beard?: string;
  /** Manteau qui descend aux genoux. */
  long?: boolean;
  /** La sacoche scellée, à la hanche. */
  satchel?: boolean;
}
export const HENRI: Outfit = { coat: "#6a4428", legs: "#3a3f45", cap: "#3d2b1d", scarf: "#e8e2d0", goggles: true, satchel: true };
export const VASILE: Outfit = { coat: "#8b7a5e", legs: "#40382e", cap: "#4d4a48", scarf: "#5b6650", beard: "#8c867c", long: true };

/** Un personnage qui marche (Henri ou Vasile) : modèle low-poly provisoire, déplacement et collisions simples. */
export class Player {
  readonly root: TransformNode;
  readonly meshes: AbstractMesh[] = [];
  readonly position: Vector3;
  facing = 0;
  private target: Vector3 | null = null;
  /** Points de passage suivants, une fois la cible atteinte. */
  private route: Vector3[] = [];

  private visual: TransformNode;
  private armL: Mesh;
  private armR: Mesh;
  private phase = 0;
  private walk = 0;
  /** Plus courte distance atteinte vers la cible, et temps passé sans s'en rapprocher. */
  private bestDist = Infinity;
  private stalled = 0;
  private lastTarget: Vector3 | null = null;

  constructor(scene: Scene, private terrain: Terrain, x: number, z: number, outfit = HENRI) {
    this.root = new TransformNode("player", scene);
    this.visual = new TransformNode("playerVisual", scene);
    this.visual.parent = this.root;

    const cyl = (h: number, dt: number, db: number, y: number, c: string) => {
      const m = MeshBuilder.CreateCylinder("p", { height: h, diameterTop: dt, diameterBottom: db, tessellation: 6 }, scene);
      m.position.y = y;
      return lowPoly(m, c);
    };
    const boots = cyl(0.18, 0.44, 0.44, 0.09, "#241a12");
    const legs = cyl(0.62, 0.42, 0.38, 0.49, outfit.legs);
    const torso = outfit.long ? cyl(1.0, 0.5, 0.74, 1.0, outfit.coat) : cyl(0.7, 0.5, 0.6, 1.15, outfit.coat);
    const scarf = MeshBuilder.CreateTorus("scarf", { diameter: 0.42, thickness: 0.13, tessellation: 8 }, scene);
    scarf.position.y = 1.5;
    lowPoly(scarf, outfit.scarf);
    const head = MeshBuilder.CreateSphere("head", { diameter: 0.38, segments: 3 }, scene);
    head.position.y = 1.72;
    lowPoly(head, "#d6a47c");
    const cap = MeshBuilder.CreateSphere("cap", { diameter: 0.42, segments: 3, slice: 0.55 }, scene);
    cap.position.y = 1.74;
    lowPoly(cap, outfit.cap);
    const extras: Mesh[] = [];
    const extra = (w: number, h: number, d: number, p: [number, number, number], color: string) => {
      const m = MeshBuilder.CreateBox("extra", { width: w, height: h, depth: d }, scene);
      m.position.set(...p);
      extras.push(lowPoly(m, color));
    };
    if (outfit.goggles) extra(0.3, 0.08, 0.08, [0, 1.82, 0.17], "#9b8650");
    if (outfit.beard) extra(0.26, 0.24, 0.14, [0, 1.6, 0.16], outfit.beard);
    if (outfit.satchel) extra(0.14, 0.26, 0.34, [-0.36, 0.86, -0.06], "#7d5632");

    const body = mergeParts("henri", [boots, legs, torso, scarf, head, cap, ...extras], scene);
    body.parent = this.visual;

    const arm = (side: number) => {
      const a = MeshBuilder.CreateBox("arm", { width: 0.14, height: 0.62, depth: 0.16 }, scene);
      lowPoly(a, outfit.coat);
      a.material = vcMaterial(scene);
      a.setPivotPoint(new Vector3(0, 0.28, 0));
      a.position.set(side * 0.34, 1.15, 0);
      a.parent = this.visual;
      return a;
    };
    this.armL = arm(-1);
    this.armR = arm(1);

    this.meshes.push(body, this.armL, this.armR);
    for (const m of this.meshes) m.isPickable = false;

    this.position = new Vector3(x, terrain.heightAt(x, z), z);
    this.root.position.copyFrom(this.position);
  }

  /** Point vers lequel il marche. En donner un remplace tout l'itinéraire. */
  get moveTarget() {
    return this.target;
  }
  set moveTarget(p: Vector3 | null) {
    this.target = p;
    this.route = [];
  }

  /** Suit un itinéraire, point par point. */
  follow(path: Vector3[]) {
    this.target = path[0] ?? null;
    this.route = path.slice(1);
  }

  /** Avance le personnage ; renvoie la distance parcourue. */
  update(dt: number, inputDir: Vector3, colliders: Collider[], speedFactor = 1): number {
    let dir = inputDir;
    // Les points de passage n'ont pas besoin d'être atteints au centimètre
    while (this.target && this.route.length && Math.hypot(this.target.x - this.position.x, this.target.z - this.position.z) < 0.25) {
      this.target = this.route.shift()!;
    }
    if (dir.lengthSquared() === 0 && this.moveTarget) {
      const d = this.moveTarget.subtract(this.position);
      d.y = 0;
      const dist = d.length();
      if (this.moveTarget !== this.lastTarget || dist < this.bestDist - 0.05) {
        this.bestDist = dist;
        this.stalled = 0;
        this.lastTarget = this.moveTarget;
      } else this.stalled += dt;
      // Contourner peut éloigner un moment ; au-delà de 2 s sans progrès, Henri renonce.
      if (dist < 0.15 || this.stalled > 2) this.moveTarget = null;
      else dir = this.steer(this.moveTarget, d.scale(1 / dist), dist, colliders);
    }

    const moving = dir.lengthSquared() > 0;
    const before = this.position.clone();
    if (moving) {
      this.position.x += dir.x * SPEED * speedFactor * dt;
      this.position.z += dir.z * SPEED * speedFactor * dt;
      this.resolveCollisions(colliders);
      const want = Math.atan2(dir.x, dir.z);
      let diff = want - this.facing;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      this.facing += diff * Math.min(1, dt * 12);
    }
    this.position.y = this.terrain.heightAt(this.position.x, this.position.z);

    // Animation de marche très simple : balancement des bras et léger rebond.
    this.walk += ((moving ? 1 : 0) - this.walk) * Math.min(1, dt * 8);
    this.phase += dt * SPEED * 3.2 * this.walk;
    this.visual.position.y = Math.abs(Math.sin(this.phase)) * 0.06 * this.walk;
    this.armL.rotation.x = Math.sin(this.phase) * 0.55 * this.walk;
    this.armR.rotation.x = -Math.sin(this.phase) * 0.55 * this.walk;

    this.root.position.copyFrom(this.position);
    this.root.rotation.y = this.facing;

    const moved = Math.hypot(this.position.x - before.x, this.position.z - before.z);
    if (moving && moved < SPEED * dt * 0.05) this.moveTarget = null; // bloqué contre un obstacle
    return moved;
  }

  /** Dévie la marche au clic pour longer le premier obstacle qui barre la route. */
  private steer(target: Vector3, dir: Vector3, dist: number, colliders: Collider[]): Vector3 {
    const p = this.position;
    let first: Collider | null = null;
    let firstAlong = Math.min(dist, 3);
    for (const c of colliders) {
      const min = c.r + RADIUS;
      const cx = c.x - p.x;
      const cz = c.z - p.z;
      const along = cx * dir.x + cz * dir.z;
      if (along <= 0 || along >= firstAlong) continue;
      if (Math.abs(cx * dir.z - cz * dir.x) >= min) continue;
      if (Math.hypot(c.x - target.x, c.z - target.z) < min) continue; // on vise l'obstacle lui-même
      first = c;
      firstAlong = along;
    }
    if (!first) return dir;
    const cx = first.x - p.x;
    const cz = first.z - p.z;
    const d = Math.hypot(cx, cz);
    // Tangente au cercle de l'obstacle, du côté déjà le plus dégagé
    const side = cx * dir.z - cz * dir.x >= 0 ? -1 : 1;
    const a = Math.asin(Math.min(1, (first.r + RADIUS + 0.08) / d)) * side;
    const ux = cx / d;
    const uz = cz / d;
    return new Vector3(ux * Math.cos(a) + uz * Math.sin(a), 0, uz * Math.cos(a) - ux * Math.sin(a));
  }

  /** Place Henri à un endroit précis (réapparition). */
  teleport(x: number, z: number) {
    this.position.set(x, this.terrain.heightAt(x, z), z);
    this.moveTarget = null;
    this.root.position.copyFrom(this.position);
  }

  private resolveCollisions(colliders: Collider[]) {
    const p = this.position;
    for (const c of colliders) {
      const dx = p.x - c.x;
      const dz = p.z - c.z;
      const min = c.r + RADIUS;
      const d2 = dx * dx + dz * dz;
      if (d2 < min * min && d2 > 1e-6) {
        const d = Math.sqrt(d2);
        p.x = c.x + (dx / d) * min;
        p.z = c.z + (dz / d) * min;
      }
    }
    keepInWorld(p);
  }
}
