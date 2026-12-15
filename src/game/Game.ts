import {
  AbstractEngine,
  Color3,
  Mesh,
  MeshBuilder,
  Scene,
  ShadowGenerator,
  StandardMaterial,
  Vector3,
} from "@babylonjs/core";
import { Campfire } from "./Campfire";
import { DayNight } from "./DayNight";
import { Footprints } from "./Footprints";
import { IsoCamera } from "./IsoCamera";
import { Player } from "./Player";
import { Snow } from "./Snow";
import { CAMP, Terrain } from "./terrain";
import { radialTexture } from "./util";
import { buildWorld, type Collider, type Tree } from "./world";

const MOVE_KEYS: Record<string, [number, number]> = {
  KeyW: [0, 1], ArrowUp: [0, 1],
  KeyS: [0, -1], ArrowDown: [0, -1],
  KeyA: [-1, 0], ArrowLeft: [-1, 0],
  KeyD: [1, 0], ArrowRight: [1, 0],
};

export class Game {
  readonly scene: Scene;
  private cam: IsoCamera;
  private terrain: Terrain;
  private dayNight: DayNight;
  private player: Player;
  private fire: Campfire;
  private snow: Snow;
  private prints: Footprints;
  private trees: Tree[];
  private colliders: Collider[];
  private sunShadow: ShadowGenerator;
  private marker: Mesh;
  private markerMat: StandardMaterial;
  private markerLife = 0;

  private keys = new Set<string>();
  private pointerHeld = false;
  private started = false;
  private fast = false;

  private clockEl = document.getElementById("clock")!;
  private vignetteEl = document.getElementById("vignette")!;
  private lastClock = "";

  constructor(engine: AbstractEngine, private canvas: HTMLCanvasElement) {
    const scene = (this.scene = new Scene(engine));
    scene.skipPointerMovePicking = true;

    this.cam = new IsoCamera(scene, engine);
    this.dayNight = new DayNight(scene);
    this.terrain = new Terrain(scene);
    const world = buildWorld(scene, this.terrain);
    this.trees = world.trees;
    this.colliders = world.colliders;

    const particleTex = radialTexture(scene, "soft");
    this.fire = new Campfire(scene, this.terrain, CAMP.x, CAMP.z, particleTex);
    this.colliders.push({ x: CAMP.x, z: CAMP.z, r: 0.75 });
    this.player = new Player(scene, this.terrain, 3.5, 2);
    this.prints = new Footprints(scene, this.terrain);
    this.snow = new Snow(scene, particleTex);

    // Ombres : le soleil le jour, le feu la nuit. Jamais les deux en même temps.
    this.sunShadow = new ShadowGenerator(2048, this.dayNight.sun);
    this.sunShadow.usePercentageCloserFiltering = true;
    this.sunShadow.bias = 0.001;
    this.sunShadow.normalBias = 0.02;
    for (const m of [...world.casters, ...this.player.meshes]) this.sunShadow.addShadowCaster(m);
    for (const m of world.casters) {
      if (Vector3.Distance(m.position, this.fire.position) < 20) this.fire.shadow.addShadowCaster(m);
    }
    for (const m of this.player.meshes) this.fire.shadow.addShadowCaster(m);

    // Repère de destination au clic
    this.marker = MeshBuilder.CreateTorus("marker", { diameter: 0.6, thickness: 0.05, tessellation: 20 }, scene);
    this.markerMat = new StandardMaterial("markerMat", scene);
    this.markerMat.emissiveColor = new Color3(1, 0.95, 0.85);
    this.markerMat.disableLighting = true;
    this.marker.material = this.markerMat;
    this.marker.isPickable = false;
    this.marker.setEnabled(false);

    this.bindInput();
    this.setupHint();
  }

  start() {
    this.started = true;
    this.canvas.focus();
  }

  onResize() {
    this.cam.updateOrtho();
  }

  update(dtRaw: number) {
    const dt = Math.min(dtRaw, 0.1);
    if (this.started) this.dayNight.advance(dt * (this.fast ? 10 : 1));
    const env = this.dayNight.update(this.cam.radius);

    this.dayNight.sun.shadowEnabled = env.sunUp && env.daylight > 0.5;
    this.fire.light.shadowEnabled = !this.dayNight.sun.shadowEnabled;

    if (this.started) {
      const moved = this.player.update(dt, this.keyboardDirection(), this.colliders);
      this.prints.advance(this.player.position.x, this.player.position.z, this.player.facing, moved);
    }

    this.cam.update(dt, this.player.position);
    this.fire.update(dt, env.daylight);
    this.snow.update(this.player.position, env.daylight);
    this.fadeOccludingTrees(dt);
    this.updateMarker(dt);

    const clock = this.dayNight.clock;
    if (clock !== this.lastClock) {
      this.clockEl.textContent = clock;
      this.lastClock = clock;
    }
    this.vignetteEl.style.opacity = String(0.35 + (1 - env.daylight) * 0.5);

    this.scene.render();
  }

  private keyboardDirection(): Vector3 {
    let x = 0;
    let y = 0;
    for (const k of this.keys) {
      const v = MOVE_KEYS[k];
      if (v) {
        x += v[0];
        y += v[1];
      }
    }
    if (x === 0 && y === 0) return Vector3.Zero();
    this.player.moveTarget = null;
    const f = this.cam.forwardXZ();
    const r = Vector3.Cross(Vector3.Up(), f);
    return f.scale(y).add(r.scale(x)).normalize();
  }

  private setTargetFromPointer(px: number, py: number, showMarker: boolean) {
    const pick = this.scene.pick(px, py, (m) => m === this.terrain.mesh);
    if (pick?.hit && pick.pickedPoint) {
      this.player.moveTarget = pick.pickedPoint.clone();
      if (showMarker) {
        this.marker.position.copyFrom(pick.pickedPoint).addInPlaceFromFloats(0, 0.05, 0);
        this.marker.setEnabled(true);
        this.markerLife = 1;
      }
    }
  }

  private bindInput() {
    window.addEventListener("keydown", (e) => {
      if (!this.started) return;
      this.keys.add(e.code);
      if (e.repeat) return;
      if (e.code === "KeyQ") this.cam.rotate(-1);
      if (e.code === "KeyE") this.cam.rotate(1);
      if (e.code === "KeyN") this.dayNight.addHours(3);
      if (e.code === "KeyT") this.fast = !this.fast;
    });
    window.addEventListener("keyup", (e) => this.keys.delete(e.code));
    window.addEventListener("blur", () => {
      this.keys.clear();
      this.pointerHeld = false;
    });

    this.canvas.addEventListener("pointerdown", (e) => {
      if (!this.started || e.button !== 0) return;
      this.pointerHeld = true;
      this.setTargetFromPointer(e.offsetX, e.offsetY, true);
    });
    this.canvas.addEventListener("pointermove", (e) => {
      if (this.pointerHeld) this.setTargetFromPointer(e.offsetX, e.offsetY, false);
    });
    window.addEventListener("pointerup", () => (this.pointerHeld = false));
    this.canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        this.cam.zoomBy(Math.sign(e.deltaY) * 0.1);
      },
      { passive: false },
    );
  }

  /** Affiche les vraies touches du clavier de l'utilisateur (AZERTY ou QWERTY). */
  private async setupHint() {
    const hint = document.getElementById("hint")!;
    let label = (code: string, fallback: string) => fallback;
    const kb = (navigator as unknown as { keyboard?: { getLayoutMap(): Promise<Map<string, string>> } }).keyboard;
    if (kb?.getLayoutMap) {
      try {
        const map = await kb.getLayoutMap();
        label = (code, fallback) => (map.get(code) ?? fallback).toUpperCase();
      } catch {
        /* on garde les libellés par défaut */
      }
    }
    const move = kb ? ["KeyW", "KeyA", "KeyS", "KeyD"].map((c) => label(c, "")).join("") : "ZQSD / WASD";
    hint.textContent =
      `${move || "ZQSD / WASD"} ou clic : marcher · ${label("KeyQ", "A")} / ${label("KeyE", "E")} : tourner la caméra · ` +
      `molette : zoom · ${label("KeyN", "N")} : avancer de 3 h · ${label("KeyT", "T")} : temps accéléré`;
  }

  private fadeOccludingTrees(dt: number) {
    const f = this.cam.forwardXZ();
    const p = this.player.position;
    const k = Math.min(1, dt * 8);
    for (const t of this.trees) {
      const dx = t.x - p.x;
      const dz = t.z - p.z;
      let target = 1;
      if (Math.abs(dx) < 10 && Math.abs(dz) < 10) {
        const along = -(dx * f.x + dz * f.z); // > 0 : l'arbre est entre le joueur et la caméra
        const lateral = Math.abs(dx * f.z - dz * f.x);
        if (along > -0.3 && along < 6 * t.scale && lateral < 1.4 * t.scale) target = 0.3;
      }
      if (Math.abs(target - t.fade) > 0.001) {
        t.fade += (target - t.fade) * k;
        t.mesh.visibility = t.fade > 0.995 ? 1 : t.fade;
      }
    }
  }

  private updateMarker(dt: number) {
    if (this.markerLife <= 0) return;
    this.markerLife -= dt * 1.5;
    if (this.markerLife <= 0) {
      this.marker.setEnabled(false);
      return;
    }
    this.marker.scaling.setAll(1 + (1 - this.markerLife) * 0.6);
    this.marker.visibility = this.markerLife;
  }
}
