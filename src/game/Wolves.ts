import { AbstractMesh, Color3, Mesh, MeshBuilder, Scene, StandardMaterial, TransformNode, Vector3 } from "@babylonjs/core";
import { Terrain, WALK_RADIUS } from "./terrain";
import { clamp, lowPoly, mergeParts } from "./util";
import type { Collider } from "./world";

const PROWL_SPEED = 3.4;
const CHARGE_SPEED = 5.8; // plus rapide qu'Henri (3.2) : on ne fuit pas un loup, on se protège
const FLEE_SPEED = 7;
const BITE_RANGE = 1.2;
/** Distance qu'un loup garde avec Henri quand il rôde : le temps de réagir à une charge. */
const PROWL_DISTANCE = 7;
/** Répit laissé à Henri entre deux attaques, en secondes. */
const ATTACK_PAUSE = 10;
/** De combien la ronde se resserre quand le feu de camp se meurt. */
const LOW_FIRE_APPROACH = 2.5;
/** Place qu'occupe un loup pour les autres : un corps mesure 2 unités, museau compris. */
const WOLF_RADIUS = 1.85;
/** Les loups en fuite ne vont pas plus loin : au-delà, le relief s'arrête. */
const FLEE_LIMIT = 60;
/** Une meute n'apparaît jamais plus près d'Henri. */
const MIN_SPAWN_DISTANCE = 20;
export const BITE_DAMAGE = 12;

type State = "prowl" | "charge" | "retreat" | "flee";

/** Ce que les loups savent du monde à chaque image. */
export interface PackContext {
  player: Vector3;
  /** Le joueur est à l'abri (près d'un feu allumé ou avec une torche). */
  playerSafe: boolean;
  /** Centre et rayon de la zone que la lumière du feu interdit (rayon 0 = feu éteint). */
  fire: Vector3;
  fireRadius: number;
  /** Rayon autour du joueur que la torche interdit (0 = pas de torche). */
  torchRadius: number;
  /** Les loups doivent fuir (jour levé, fusée). */
  scared: boolean;
  /** Le joueur dort : plus vulnérable, les loups attaquent plus tôt. */
  sleeping: boolean;
}

export interface PackEvents {
  onGrowl(w: Wolf): void;
  onBite(w: Wolf): void;
  onYelp(w: Wolf): void;
}

function makeWolfBody(scene: Scene): Mesh {
  const parts: Mesh[] = [];
  const box = (w: number, h: number, d: number, p: [number, number, number], c: string, r: [number, number, number] = [0, 0, 0]) => {
    const m = MeshBuilder.CreateBox("w", { width: w, height: h, depth: d }, scene);
    m.position.set(...p);
    m.rotation.set(...r);
    parts.push(lowPoly(m, c));
  };
  const grey = "#55585e";
  box(0.42, 0.42, 1.05, [0, 0.62, 0], grey); // corps
  box(0.46, 0.46, 0.42, [0, 0.68, 0.32], "#666a70"); // poitrail
  box(0.32, 0.3, 0.4, [0, 0.86, 0.68], grey); // tête
  box(0.16, 0.14, 0.26, [0, 0.8, 0.95], "#3f4146"); // museau
  for (const x of [-0.17, 0.17]) {
    const ear = MeshBuilder.CreateCylinder("ear", { height: 0.16, diameterTop: 0, diameterBottom: 0.1, tessellation: 4 }, scene);
    ear.position.set(x * 0.6, 1.07, 0.62);
    parts.push(lowPoly(ear, "#3f4146"));
  }
  for (const [x, z] of [[-0.14, 0.36], [0.14, 0.36], [-0.14, -0.36], [0.14, -0.36]]) {
    box(0.1, 0.45, 0.1, [x, 0.22, z], "#45484d");
  }
  box(0.1, 0.1, 0.55, [0, 0.62, -0.72], grey, [0.5, 0, 0]); // queue basse
  const body = mergeParts("wolf", parts, scene);
  body.setEnabled(false);
  return body;
}

/** 0 : feu bien nourri, ou Henri loin du camp. 1 : Henri près de braises ou d'un feu éteint. */
function lowFire(ctx: PackContext) {
  if (Math.hypot(ctx.player.x - ctx.fire.x, ctx.player.z - ctx.fire.z) > 8) return 0;
  return clamp((8 - ctx.fireRadius) / 3.25, 0, 1); // la lumière porte de 4,75 (braises) à 8 (feu plein)
}

export class Wolf {
  readonly root: TransformNode;
  readonly position: Vector3;
  state: State = "prowl";
  private heading = 0;
  private orbitAngle: number;
  private orbitDir: number;
  private orbitRadius: number;
  private timer: number;
  private bob = Math.random() * 10;
  /** Contournement d'obstacle : -1 / 1 = côté choisi, 0 = aucun. */
  private sidestep = 0;
  private sidestepTimer = 0;
  /** Vitesse actuelle, lissée pour éviter les à-coups. */
  private speed = 0;
  private startled = false;
  private visual: TransformNode;

  constructor(
    scene: Scene,
    template: Mesh,
    eyesTemplate: Mesh,
    private terrain: Terrain,
    x: number,
    z: number,
    player: Vector3,
  ) {
    this.root = new TransformNode("wolfRoot", scene);
    this.visual = new TransformNode("wolfVisual", scene);
    this.visual.parent = this.root;
    const body = template.clone("wolfBody");
    body.setEnabled(true);
    body.parent = this.visual;
    body.isPickable = false;
    const eyes = eyesTemplate.clone("wolfEyes");
    eyes.setEnabled(true);
    eyes.parent = this.visual;
    eyes.isPickable = false;
    this.position = new Vector3(x, terrain.heightAt(x, z), z);
    this.orbitAngle = Math.atan2(z - player.z, x - player.x);
    this.orbitDir = Math.random() < 0.5 ? -1 : 1;
    this.orbitRadius = 9 + Math.random() * 3.5;
    this.timer = 8 + Math.random() * 10;
    this.sync();
  }

  get meshes(): AbstractMesh[] {
    return this.visual.getChildMeshes();
  }

  /** Le loup fuira, avec un jappement, à la prochaine image. */
  scare() {
    this.startled = true;
  }

  /** Reprend sa ronde là où il se trouve, sans traverser le cercle. */
  private startProwl(player: Vector3, timer: number) {
    this.state = "prowl";
    this.timer = timer;
    this.orbitAngle = Math.atan2(this.position.z - player.z, this.position.x - player.x);
  }

  /** Renvoie true quand le loup est assez loin pour disparaître. */
  update(dt: number, ctx: PackContext, colliders: Collider[], others: Collider[], canCharge: () => boolean, ev: PackEvents): boolean {
    const p = this.position;
    const toPlayer = ctx.player.subtract(p);
    toPlayer.y = 0;
    const dist = toPlayer.length();

    if ((ctx.scared || this.startled) && this.state !== "flee") {
      this.state = "flee";
      ev.onYelp(this);
    }

    let target: Vector3 | null = null;
    let speed = PROWL_SPEED;
    switch (this.state) {
      case "flee": {
        const away = dist > 0.01 ? toPlayer.scale(-1 / dist) : new Vector3(1, 0, 0);
        const r = Math.hypot(p.x, p.z);
        if (r > FLEE_LIMIT - 2) {
          // Au bord du monde, il file le long de la crête au lieu de buter contre la limite.
          const along = new Vector3(-p.z / r, 0, p.x / r);
          target = p.add(along.scale(Vector3.Dot(along, away) >= 0 ? 5 : -5));
        } else target = p.add(away.scale(5));
        speed = FLEE_SPEED;
        if (dist > 32) return true;
        break;
      }
      case "retreat": {
        this.timer -= dt;
        const away = toPlayer.scale(-1 / Math.max(dist, 0.01));
        target = p.add(away.scale(4));
        speed = CHARGE_SPEED * 0.8;
        if (this.timer <= 0 || dist > 9) {
          this.startProwl(ctx.player, 6 + Math.random() * 8);
        }
        break;
      }
      case "charge": {
        if (ctx.playerSafe) {
          this.startProwl(ctx.player, 4 + Math.random() * 6);
          ev.onYelp(this);
          break;
        }
        target = ctx.player.clone();
        speed = CHARGE_SPEED;
        if (dist < BITE_RANGE) {
          ev.onBite(this);
          this.state = "retreat";
          this.timer = 3;
        }
        break;
      }
      case "prowl": {
        this.timer -= dt * (ctx.sleeping ? 2.5 : 1);
        if (this.timer <= 0) {
          if (!ctx.playerSafe && canCharge()) {
            this.state = "charge";
            ev.onGrowl(this);
          } else {
            this.timer = 3 + Math.random() * 5;
            this.orbitDir *= -1;
          }
        }
        this.orbitAngle += (this.orbitDir * dt * PROWL_SPEED * 0.6) / this.orbitRadius;
        const r = Math.max(this.orbitRadius - LOW_FIRE_APPROACH * lowFire(ctx), ctx.torchRadius + 2);
        target = new Vector3(
          ctx.player.x + Math.cos(this.orbitAngle) * r,
          0,
          ctx.player.z + Math.sin(this.orbitAngle) * r,
        );
        break;
      }
    }

    // Zones interdites : autour d'Henri (torche, distance de ronde) et, plus forte encore, la lumière du feu.
    const zones: Collider[] = [];
    const aroundPlayer = this.state === "prowl" ? PROWL_DISTANCE : ctx.torchRadius;
    if (aroundPlayer > 0) zones.push({ x: ctx.player.x, z: ctx.player.z, r: aroundPlayer });
    if (ctx.fireRadius > 0) zones.push({ x: ctx.fire.x, z: ctx.fire.z, r: ctx.fireRadius });
    // Un loup qui charge ou qui quitte une zone interdite passe : ce sont les autres qui s'écartent.
    let pushesThrough = this.state === "charge";
    if (target && this.state !== "charge") {
      for (const z of zones) target = this.keepOut(target, z);
      for (const z of zones) {
        if (Math.hypot(p.x - z.x, p.z - z.z) > z.r - 0.05) continue;
        // Surpris dans la zone : il en sort en courant, puis reprend sa ronde de ce côté-là sans demi-tour.
        target = this.keepOut(p, z);
        speed = FLEE_SPEED;
        pushesThrough = true;
        this.orbitAngle = Math.atan2(p.z - ctx.player.z, p.x - ctx.player.x);
      }
    }

    let moving = false;
    if (target) {
      const d = target.subtract(p);
      d.y = 0;
      const len = d.length();
      if (len > 0.05) {
        moving = true;
        // Ralentit en approchant du but, au lieu de s'arrêter et repartir sans cesse.
        this.speed += (speed * Math.min(1, len / 0.8) - this.speed) * Math.min(1, dt * 8);
        const step = Math.min(len, this.speed * dt);
        let [dx, dz] = this.steer(target, d.x / len, d.z / len, zones);
        if (this.sidestep !== 0) {
          // Tourne de 70° pour longer l'obstacle
          const a = 1.2 * this.sidestep;
          const c = Math.cos(a);
          const sn = Math.sin(a);
          [dx, dz] = [dx * c - dz * sn, dx * sn + dz * c];
          this.sidestepTimer -= dt;
          if (this.sidestepTimer <= 0) this.sidestep = 0;
        }
        const bx = p.x;
        const bz = p.z;
        p.x += dx * step;
        p.z += dz * step;
        if (!pushesThrough) this.pushOut(others);
        this.pushOut(colliders);
        this.stayOutOfLight(bx, bz, ctx.fire, ctx.fireRadius, FLEE_SPEED * dt);
        const progress = Math.hypot(p.x - bx, p.z - bz);
        if (progress < step * 0.3 && this.sidestep === 0) {
          this.sidestep = Math.random() < 0.5 ? -1 : 1;
          this.sidestepTimer = 0.7;
        }
        const want = Math.atan2(dx, dz);
        let diff = want - this.heading;
        diff = Math.atan2(Math.sin(diff), Math.cos(diff));
        this.heading += diff * Math.min(1, dt * 8);
      }
    }
    if (!moving) {
      this.speed = 0;
      this.pushOut(others);
      this.pushOut(colliders);
    }
    p.y = this.terrain.heightAt(p.x, p.z);

    this.bob += dt * (moving ? this.speed * 2.4 : 1);
    this.visual.position.y = moving ? Math.abs(Math.sin(this.bob)) * 0.06 : 0;
    this.sync();
    return false;
  }

  /** Ramène un point juste à l'extérieur d'une zone interdite. */
  private keepOut(t: Vector3, zone: Collider): Vector3 {
    const dx = t.x - zone.x;
    const dz = t.z - zone.z;
    const d = Math.hypot(dx, dz);
    const radius = zone.r + 1;
    if (d >= radius) return t;
    return d > 0.01
      ? new Vector3(zone.x + (dx / d) * radius, 0, zone.z + (dz / d) * radius)
      : new Vector3(zone.x + radius, 0, zone.z);
  }

  /** Direction à suivre pour contourner une zone interdite placée sur le trajet. */
  private steer(target: Vector3, dx: number, dz: number, zones: Collider[]): [number, number] {
    const p = this.position;
    for (const { x, z, r } of zones) {
      const cx = x - p.x;
      const cz = z - p.z;
      const d = Math.hypot(cx, cz);
      const along = cx * dx + cz * dz;
      const side = cx * dz - cz * dx;
      const beyond = (target.x - x) * dx + (target.z - z) * dz > 0;
      if (along <= 0 || !beyond || Math.abs(side) >= r || d < r - 0.1) continue;
      // Tangente au cercle, du côté le plus court
      const a = Math.asin(Math.min(1, r / d)) * (side >= 0 ? -1 : 1);
      const c = Math.cos(a) / d;
      const s = Math.sin(a) / d;
      [dx, dz] = [cx * c + cz * s, cz * c - cx * s];
    }
    return [dx, dz];
  }

  /** Le trajet non plus ne traverse pas la lumière : le loup en longe le bord. */
  private stayOutOfLight(fromX: number, fromZ: number, fire: Vector3, radius: number, maxStep: number) {
    if (radius <= 0) return;
    const p = this.position;
    const d = Math.hypot(p.x - fire.x, p.z - fire.z);
    if (d >= radius || d < 0.01) return;
    const before = Math.hypot(fromX - fire.x, fromZ - fire.z);
    // Surpris dans la lumière (bûche ajoutée) : il en sort en courant, sans se téléporter.
    const want = Math.min(radius, Math.max(d, before + maxStep));
    p.x = fire.x + ((p.x - fire.x) / d) * want;
    p.z = fire.z + ((p.z - fire.z) / d) * want;
  }

  private pushOut(colliders: Collider[]) {
    const p = this.position;
    for (const c of colliders) {
      const dx = p.x - c.x;
      const dz = p.z - c.z;
      const min = c.r + 0.35;
      const d2 = dx * dx + dz * dz;
      if (d2 < min * min && d2 > 1e-6) {
        const d = Math.sqrt(d2);
        p.x = c.x + (dx / d) * min;
        p.z = c.z + (dz / d) * min;
      }
    }
    // Les loups peuvent rôder un peu au-delà de la zone praticable, sauf quand ils fuient.
    const limit = this.state === "flee" ? FLEE_LIMIT : WALK_RADIUS + 6;
    const r = Math.hypot(p.x, p.z);
    if (r > limit) {
      p.x *= limit / r;
      p.z *= limit / r;
    }
  }

  private sync() {
    this.root.position.copyFrom(this.position);
    this.root.rotation.y = this.heading;
  }

  dispose() {
    this.root.dispose();
  }
}

/** Meute : apparaît la nuit, rôde, attaque quand Henri n'est pas protégé, fuit au lever du jour. */
export class WolfPack {
  wolves: Wolf[] = [];
  /** Temps restant avant que la meute puisse attaquer de nouveau. */
  private pause = 0;
  private template: Mesh;
  private eyesTemplate: Mesh;
  private eyeMat: StandardMaterial;

  constructor(private scene: Scene, private terrain: Terrain) {
    this.template = makeWolfBody(scene);
    this.eyeMat = new StandardMaterial("wolfEyeMat", scene);
    this.eyeMat.disableLighting = true;
    this.eyeMat.emissiveColor = new Color3(1, 0.85, 0.3);
    const eyes: Mesh[] = [];
    for (const x of [-0.09, 0.09]) {
      const e = MeshBuilder.CreateSphere("eye", { diameter: 0.11, segments: 4 }, scene);
      e.position.set(x * 1.1, 0.93, 0.88);
      eyes.push(e);
    }
    this.eyesTemplate = Mesh.MergeMeshes(eyes, true)!;
    this.eyesTemplate.material = this.eyeMat;
    this.eyesTemplate.setEnabled(false);
  }

  get active() {
    return this.wolves.length > 0;
  }

  /** Un loup de la meute au hasard, pour hurler depuis sa vraie position. Ceux qui fuient se taisent. */
  howler(): Wolf | null {
    const calm = this.wolves.filter((w) => w.state !== "flee");
    return calm[Math.floor(Math.random() * calm.length)] ?? null;
  }

  spawn(count: number, player: Vector3, fire: Vector3, fireRadius: number): Vector3 {
    let angle = Math.random() * Math.PI * 2;
    let cx = 0;
    let cz = 0;
    for (let tries = 0; tries < 20; tries++) {
      cx = player.x + Math.cos(angle) * 24;
      cz = player.z + Math.sin(angle) * 24;
      const r = Math.hypot(cx, cz);
      if (r > WALK_RADIUS + 5) {
        cx *= (WALK_RADIUS + 5) / r;
        cz *= (WALK_RADIUS + 5) / r;
      }
      const farFromFire = Math.hypot(cx - fire.x, cz - fire.z) > fireRadius + 4;
      if (farFromFire && Math.hypot(cx - player.x, cz - player.z) > MIN_SPAWN_DISTANCE) break;
      angle += 0.7;
    }
    for (let i = 0; i < count; i++) {
      const x = cx + (Math.random() - 0.5) * 4;
      const z = cz + (Math.random() - 0.5) * 4;
      this.wolves.push(new Wolf(this.scene, this.template, this.eyesTemplate, this.terrain, x, z, player));
    }
    return new Vector3(cx, 0, cz);
  }

  update(dt: number, ctx: PackContext, colliders: Collider[], ev: PackEvents, darkness: number) {
    // Un seul loup charge à la fois, et la meute souffle entre deux attaques.
    const charging = () => this.wolves.some((w) => w.state === "charge");
    const wasCharging = charging();
    const canCharge = () => this.pause <= 0 && !wasCharging && !charging();
    this.pause -= dt;
    this.wolves = this.wolves.filter((w) => {
      const others = this.wolves
        .filter((o) => o !== w)
        .map((o) => ({ x: o.position.x, z: o.position.z, r: WOLF_RADIUS }));
      const gone = w.update(dt, ctx, colliders, others, canCharge, ev);
      if (gone) w.dispose();
      return !gone;
    });
    if (wasCharging && !charging()) this.pause = ATTACK_PAUSE;
    // Les yeux brillent dans le noir, presque invisibles en plein jour.
    const k = 0.25 + 0.75 * darkness;
    this.eyeMat.emissiveColor.set(k, 0.85 * k, 0.3 * k);
  }

  scareAll() {
    for (const w of this.wolves) w.scare();
  }
}
