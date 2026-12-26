import { AbstractEngine, ArcRotateCamera, Camera, Scene, Vector3 } from "@babylonjs/core";
import { clamp } from "./util";

/** Élévation isométrique classique (~35°) exprimée depuis la verticale. */
const ISO_BETA = Math.acos(1 / Math.sqrt(3));
const RADIUS = 60;

/** Caméra orthographique à angle fixe, qui suit le joueur et tourne par quarts de tour. */
export class IsoCamera {
  readonly camera: ArcRotateCamera;
  private zoom = 13;
  private zoomTarget = 13;
  private alphaTarget: number;
  private alpha: number;

  constructor(scene: Scene, private engine: AbstractEngine) {
    this.alpha = this.alphaTarget = -Math.PI * 0.75;
    this.camera = new ArcRotateCamera("iso", this.alphaTarget, ISO_BETA, RADIUS, Vector3.Zero(), scene);
    this.camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    this.camera.minZ = 1;
    this.camera.maxZ = 250;
    this.updateOrtho();
  }

  get radius() {
    return RADIUS;
  }

  rotate(step: number) {
    this.alphaTarget += (step * Math.PI) / 2;
  }

  zoomBy(delta: number) {
    this.zoomTarget = clamp(this.zoomTarget * (1 + delta), 7, 24);
  }

  /** Direction « vers l'avant » de l'écran, projetée au sol. */
  forwardXZ(): Vector3 {
    return new Vector3(-Math.cos(this.alpha), 0, -Math.sin(this.alpha));
  }

  /** Place la caméra sur un point sans transition. */
  snapTo(p: Vector3) {
    this.aim(p.add(new Vector3(0, 0.8, 0)));
  }

  /** Changer la cible fait recalculer à Babylon l'angle et la distance depuis l'ancienne position : on les rétablit. */
  private aim(target: Vector3) {
    this.camera.target = target;
    this.camera.alpha = this.alpha;
    this.camera.beta = ISO_BETA;
    this.camera.radius = RADIUS;
  }

  update(dt: number, follow: Vector3) {
    const k = 1 - Math.exp(-dt * 6);
    this.alpha += (this.alphaTarget - this.alpha) * (1 - Math.exp(-dt * 8));
    this.aim(Vector3.Lerp(this.camera.target, follow.add(new Vector3(0, 0.8, 0)), k));
    this.zoom += (this.zoomTarget - this.zoom) * (1 - Math.exp(-dt * 8));
    this.updateOrtho();
  }

  updateOrtho() {
    const aspect = this.engine.getRenderWidth() / Math.max(1, this.engine.getRenderHeight());
    this.camera.orthoTop = this.zoom;
    this.camera.orthoBottom = -this.zoom;
    this.camera.orthoLeft = -this.zoom * aspect;
    this.camera.orthoRight = this.zoom * aspect;
  }
}
