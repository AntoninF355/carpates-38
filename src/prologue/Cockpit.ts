import {
  Color3, DynamicTexture, HemisphericLight, Mesh, MeshBuilder, Scene, StandardMaterial, TransformNode, Vector3,
} from "@babylonjs/core";
import { lowPoly, mergeParts, mulberry32 } from "../game/util";
import type { Stick } from "./Flight";

type V3 = [number, number, number];
type Paint = (c: CanvasRenderingContext2D, size: number) => void;

const RED = "#6e2b22";
const LEATHER = "#2b2320";
const WOOD = "#4a3324";
const FABRIC = "#c2ad80";
const INK = "#e9e0c8";

/** Ce que montrent les instruments ; dans la tempête, ce n'est plus la vérité. */
export interface Readings {
  speed: number;
  altitude: number;
  heading: number;
  bank: number;
  pitch: number;
  rpm: number;
}

/** Le biplan d'Henri vu de l'intérieur ; l'œil du pilote est à l'origine, l'avant vers +z. */
export class Cockpit {
  readonly root: TransformNode;
  /** Tête de Lucien, d'où partent ses bulles. */
  readonly lucien: TransformNode;
  private wheel: TransformNode;
  private propeller: TransformNode;
  private needles: Record<"speed" | "altitude" | "thousands" | "rpm", Mesh>;
  private compass: Mesh;
  private cabin: HemisphericLight;
  private horizon: { card: Mesh; tex: DynamicTexture };
  private satchel: TransformNode;
  private body!: TransformNode;
  /** Neige qui se pose sur Lucien. */
  private settled: Mesh[] = [];
  private frost: Mesh;
  private spin = 0;

  constructor(private scene: Scene) {
    this.root = new TransformNode("cockpit", scene);
    this.buildFrame();
    this.propeller = this.buildNose();
    this.wheel = this.buildWheel();
    this.lucien = this.buildLucien();
    this.satchel = this.buildSatchel();
    this.frost = this.buildFrost();

    const y = -0.415;
    const dial = (x: number, paint: Paint, r = 0.092) => this.dial(x, y, r, paint);
    dial(-0.45, scale("km/h", 0, 320, 40));
    this.horizon = this.buildHorizon(-0.225, y);
    dial(0, scale("m ×100", 0, 10, 1, true));
    this.compass = this.buildCompass(0.225, y);
    dial(0.45, scale("tr/min", 0, 24, 4));
    // Le jour qui entre par les vitres latérales : sans lui, tout ce qui fait face à Henri serait noir
    const cabin = new HemisphericLight("cabine", new Vector3(-0.35, 0.5, -1), scene);
    cabin.diffuse = Color3.FromHexString("#cdb6b4");
    cabin.groundColor = Color3.FromHexString("#3a3a4c");
    cabin.intensity = 0.75;
    cabin.parent = this.root;
    this.cabin = cabin;

    this.needles = {
      speed: this.needle(-0.45, y, 0.07),
      altitude: this.needle(0, y, 0.074),
      thousands: this.needle(0, y, 0.045, 0.012),
      rpm: this.needle(0.45, y, 0.07),
    };
    const meshes = this.root.getChildMeshes();
    cabin.includedOnlyMeshes = meshes;
    for (const m of meshes) m.renderingGroupId = 1; // toujours devant la neige, qui reste dehors
  }

  /** Givre sur la vitre, jour restant dans la cabine, et Lucien qui serre la sacoche : de 0 à 1. */
  setStorm(frost: number, light: number, clutch: number) {
    this.frost.setEnabled(frost > 0.01);
    this.frost.material!.alpha = frost;
    this.cabin.intensity = 0.75 * light;
    this.satchel.position.y = -0.62 + 0.24 * clutch;
    this.satchel.rotation.z = 0.12 - 0.3 * clutch;
  }

  /** Le poste de pilotage après la chute : vitre fêlée, moteur arraché, neige à l'intérieur. */
  wreck() {
    this.propeller.setEnabled(false);
    this.setStorm(0.55, 0.85, 0);
    this.cabin.diffuse = Color3.FromHexString("#9eb8f0");
    this.needles.speed.rotation.z = this.needles.rpm.rotation.z = 0.75 * Math.PI;
    const lines: Vector3[][] = [];
    for (const [x, y] of [[0.72, 0.3], [0.2, 0.42]]) {
      for (let k = 0; k < 9; k++) { // des fêlures en étoile
        const a = k * 0.7 + x;
        const line = [new Vector3(x, y, 1.12)];
        for (let j = 1; j < 4; j++) {
          line.push(line[j - 1].add(new Vector3(Math.cos(a + j * (k % 2 ? 0.25 : -0.25)) * 0.09, Math.sin(a + j * 0.2) * 0.08, 0)));
        }
        lines.push(line);
      }
    }
    const cracks = MeshBuilder.CreateLineSystem("felures", { lines }, this.scene);
    cracks.color = Color3.FromHexString("#dbe5f2");
    cracks.parent = this.root;
    cracks.renderingGroupId = 1;
    this.drift(this.root, [1.1, 0.09, 0.25], [0.35, -0.22, 1]);
    this.drift(this.root, [0.6, 0.12, 0.25], [0.95, -0.2, 1]);
    this.settled = [
      this.drift(this.lucien, [0.2, 0.05, 0.2], [0, 0.13, 0]),
      this.drift(this.body, [0.2, 0.05, 0.16], [0.25, -0.24, 0]),
      this.drift(this.body, [0.2, 0.05, 0.16], [-0.22, -0.24, 0]),
    ];
    this.setLucien({ breath: 0, give: 0, slump: 0, snow: 0 });
  }

  /** Lucien blessé. Chaque valeur va de 0 à 1 : il tend la sacoche, sa tête tombe, la neige le couvre. */
  setLucien({ breath, give, slump, snow }: Record<"breath" | "give" | "slump" | "snow", number>) {
    const mix = (a: number, b: number) => a + (b - a) * slump;
    this.lucien.rotation.set(mix(-0.1 + 0.015 * breath, -0.62), mix(0.62, 1), mix(0.32, 0.5));
    this.lucien.position.set(mix(0.84, 0.81), mix(-0.1 + 0.004 * breath, -0.145), mix(0.92, 0.88));
    this.body.rotation.z = 0.1;
    this.satchel.position.set(0.66 - 0.2 * give, -0.4 + 0.05 * give - 0.08 * slump, 0.72 - 0.08 * give);
    this.satchel.rotation.set(-0.15, -0.6 + 0.25 * give, 0.1 + 0.12 * slump);
    for (const m of this.settled) {
      m.setEnabled(snow > 0.02);
      m.scaling.y = 0.05 * Math.max(0.02, snow);
    }
  }

  private drift(parent: TransformNode, size: V3, p: V3) {
    const m = MeshBuilder.CreateIcoSphere("neige posée", { radius: 0.5, subdivisions: 2 }, this.scene);
    const mat = new StandardMaterial("neige posée", this.scene);
    mat.diffuseColor = Color3.FromHexString("#ccd9f2");
    mat.emissiveColor = Color3.FromHexString("#4d576b");
    mat.specularColor = Color3.Black();
    mat.fogEnabled = false;
    m.material = mat;
    m.parent = parent;
    m.scaling.set(...size);
    m.position.set(...p);
    m.renderingGroupId = 1;
    return m;
  }

  /** `talking` : Lucien se tourne vers Henri quand il parle, et regarde devant sinon. */
  update(dt: number, f: Readings, stick: Stick, power: number, talking: boolean) {
    this.lucien.rotation.y += ((talking ? 0.85 : 2.5) - this.lucien.rotation.y) * (1 - Math.exp(-dt * 5));
    this.spin += dt * (7 + 40 * power); // assez vite pour brouiller les pales
    this.propeller.rotation.z = this.spin;
    this.wheel.rotation.z = -stick.x * 0.9;
    this.wheel.position.z = 0.72 - stick.y * 0.05;
    const turn = (v: number, min: number, max: number) => -(-0.75 + 1.5 * ((v - min) / (max - min))) * Math.PI;
    this.needles.speed.rotation.z = turn(f.speed * 3.6, 0, 320);
    this.needles.rpm.rotation.z = turn(f.rpm / 100, 0, 24);
    this.needles.altitude.rotation.z = (-f.altitude / 1000) * Math.PI * 2;
    this.needles.thousands.rotation.z = (-f.altitude / 10000) * Math.PI * 2;
    this.compass.rotation.z = f.heading + COURSE;
    this.horizon.card.rotation.z = f.bank;
    this.horizon.tex.vOffset = f.pitch * 0.55;
  }

  private part(parts: Mesh[], m: Mesh, color: string, p: V3, r: V3 = [0, 0, 0]) {
    m.position.set(...p);
    m.rotation.set(...r);
    parts.push(lowPoly(m, color));
  }
  private box = (w: number, h: number, d: number) => MeshBuilder.CreateBox("p", { width: w, height: h, depth: d }, this.scene);
  private tube = (d: number, h: number, t = 6) => MeshBuilder.CreateCylinder("p", { diameter: d, height: h, tessellation: t }, this.scene);
  private join(name: string, parts: Mesh[], parent: TransformNode = this.root) {
    const m = mergeParts(name, parts, this.scene);
    m.parent = parent;
    return m;
  }

  private buildFrame() {
    const p: Mesh[] = [];
    const { box, tube } = this;
    // Tableau de bord, casquette de cuir et bas de caisse
    this.part(p, box(2.7, 0.5, 0.06), WOOD, [0, -0.52, 1.05]);
    this.part(p, box(2.7, 0.04, 0.2), LEATHER, [0, -0.25, 1.02], [0.06, 0, 0]);
    this.part(p, box(2.7, 0.3, 0.3), "#1c1716", [0, -0.86, 1.0]);
    for (const x of [-0.62, 0.62]) for (const y of [-0.33, -0.47]) this.part(p, tube(0.022, 0.02), "#b59b58", [x, y, 1.015], [Math.PI / 2, 0, 0]);
    // Encadrement du pare-brise
    for (const s of [-1, 1]) this.part(p, box(0.03, 0.98, 0.04), RED, [s * 0.5, 0.22, 1.14], [-0.1, 0, s * 0.04]);
    this.part(p, box(3.2, 0.07, 0.07), RED, [0, 0.66, 1.08]);
    for (const s of [-1, 1]) {
      this.part(p, box(0.06, 1.05, 0.06), RED, [s * 1.02, 0.2, 1.05], [-0.1, 0, s * 0.08]);
      this.part(p, box(0.06, 0.08, 1.6), RED, [s * 1.2, -0.27, 0.35]);
      this.part(p, box(0.05, 0.6, 1.6), "#3b211b", [s * 1.22, -0.6, 0.35]);
      this.part(p, box(0.06, 0.07, 1.6), RED, [s * 1.14, 0.66, 0.35]);
    }
    // Ailes, mâts et haubans du biplan
    this.part(p, box(12, 0.12, 1.3), FABRIC, [0, 1.32, 2.75]);
    this.part(p, box(12, 0.12, 1.3), FABRIC, [0, -1.25, 2.4]);
    for (const s of [-1, 1]) {
      for (const [x, z] of [[2.05, 2.3], [2.15, 3.1]]) this.part(p, tube(0.07, 2.4), WOOD, [s * x, 0, z]);
      this.part(p, tube(0.014, 3.05, 4), "#8e8a84", [s * 1.25, -0.02, 2.7], [0, 0, s * 0.62]);
    }
    this.join("cabine", p);
  }

  private buildNose() {
    const p: Mesh[] = [];
    this.part(p, this.tube(1.2, 1.9, 12), RED, [0, -0.86, 2.3], [Math.PI / 2, 0, 0]);
    this.part(p, this.tube(1.26, 0.55, 12), "#5c5f63", [0, -0.86, 3.4], [Math.PI / 2, 0, 0]);
    this.join("capot", p);
    const hub = new TransformNode("helice", this.scene);
    hub.parent = this.root;
    hub.position.set(0, -0.86, 3.75);
    const blade = MeshBuilder.CreateDisc("pales", { radius: 1.5, tessellation: 40, sideOrientation: Mesh.DOUBLESIDE }, this.scene);
    const tex = new DynamicTexture("pales", 256, this.scene, true);
    const c = tex.getContext() as unknown as CanvasRenderingContext2D;
    c.clearRect(0, 0, 256, 256);
    c.fillStyle = "rgba(60,50,44,0.05)";
    c.beginPath();
    c.arc(128, 128, 126, 0, 7);
    c.fill();
    for (let k = 0; k < 16; k++) { // deux pales étirées par la vitesse
      c.fillStyle = "rgba(40,30,24,0.014)";
      for (const a of [0, Math.PI]) {
        c.beginPath();
        c.moveTo(128, 128);
        c.arc(128, 128, 126, a - 0.05 - k * 0.04, a + 0.05 + k * 0.04);
        c.fill();
      }
    }
    tex.hasAlpha = true;
    tex.update();
    const m = new StandardMaterial("pales", this.scene);
    m.diffuseTexture = tex;
    m.useAlphaFromDiffuseTexture = true;
    m.specularColor = Color3.Black();
    m.emissiveColor = new Color3(0.4, 0.4, 0.4);
    m.disableDepthWrite = true;
    blade.material = m;
    blade.parent = hub;
    return hub;
  }

  private buildWheel() {
    const node = new TransformNode("volant", this.scene);
    node.parent = this.root;
    node.position.set(0, -0.485, 0.72);
    const p: Mesh[] = [];
    const ring = MeshBuilder.CreateTorus("p", { diameter: 0.3, thickness: 0.026, tessellation: 18 }, this.scene);
    this.part(p, ring, "#191413", [0, 0, 0], [Math.PI / 2, 0, 0]);
    this.part(p, this.box(0.3, 0.025, 0.02), "#7c7d80", [0, 0, 0]);
    this.part(p, this.tube(0.05, 0.03, 8), "#7c7d80", [0, 0, 0], [Math.PI / 2, 0, 0]);
    for (const s of [-1, 1]) { // les gants d'Henri
      this.part(p, this.box(0.055, 0.1, 0.07), "#5d3a22", [s * 0.148, 0.01, -0.012], [0, 0, s * 0.15]);
      this.part(p, this.box(0.07, 0.03, 0.03), "#6b4528", [s * 0.125, 0.045, -0.04], [0, 0, s * 0.3]);
      this.part(p, this.box(0.09, 0.09, 0.24), "#6a4428", [s * 0.17, -0.07, -0.13], [0.5, s * -0.2, 0]);
    }
    this.join("volant", p, node);
    return node;
  }

  private buildLucien() {
    const body = new TransformNode("lucien", this.scene);
    body.parent = this.root;
    body.position.set(0.84, -0.1, 0.92);
    body.rotation.y = 2.6;
    this.body = body;
    const node = new TransformNode("tete", this.scene);
    node.parent = this.root;
    node.position.copyFrom(body.position);
    node.rotation.y = 2.5; // tourné vers Henri et sa carte
    const coat = "#3f4a55";
    const trunk: Mesh[] = [];
    this.part(trunk, this.box(0.44, 0.5, 0.26), coat, [0, -0.42, 0]);
    this.part(trunk, this.box(0.3, 0.09, 0.24), "#8d8371", [0, -0.17, 0]); // col de mouton
    for (const s of [-1, 1]) this.part(trunk, this.box(0.1, 0.34, 0.12), coat, [s * 0.25, -0.42, -0.06], [0.5, 0, s * 0.1]);
    this.join("lucien", trunk, body);
    const p: Mesh[] = [];
    this.part(p, this.box(0.17, 0.21, 0.19), "#d3a17c", [0, -0.03, 0]);
    this.part(p, this.box(0.19, 0.11, 0.21), "#4a2f1f", [0, 0.075, 0]); // casque de cuir
    this.part(p, this.box(0.18, 0.2, 0.06), "#4a2f1f", [0, -0.01, 0.08]);
    for (const s of [-1, 1]) {
      this.part(p, this.box(0.035, 0.13, 0.12), "#4a2f1f", [s * 0.092, -0.01, 0.01]);
      this.part(p, this.tube(0.062, 0.03, 8), "#a88d4d", [s * 0.045, 0.085, -0.115], [Math.PI / 2, 0, 0]);
      this.part(p, this.box(0.022, 0.014, 0.01), "#221a15", [s * 0.042, -0.01, -0.097]);
    }
    this.part(p, this.box(0.035, 0.05, 0.035), "#c48f6b", [0, -0.04, -0.105]);
    this.part(p, this.box(0.09, 0.016, 0.014), "#4d3524", [0, -0.078, -0.098]); // moustache
    this.join("tete", p, node);
    return node;
  }

  /** La sacoche scellée, sur les genoux de Lucien. */
  private buildSatchel() {
    const node = new TransformNode("sacoche", this.scene);
    node.parent = this.root;
    node.position.set(0.7, -0.62, 0.74);
    node.rotation.set(-0.1, -0.55, 0.12);
    const p: Mesh[] = [];
    this.part(p, this.box(0.32, 0.22, 0.08), "#6b4023", [0, 0, 0]);
    this.part(p, this.box(0.33, 0.12, 0.09), "#56321b", [0, 0.055, -0.004]);
    this.part(p, this.box(0.04, 0.23, 0.095), "#3a2313", [-0.09, 0, -0.002]);
    this.part(p, this.box(0.04, 0.23, 0.095), "#3a2313", [0.09, 0, -0.002]);
    for (const x of [-0.045, 0, 0.045]) this.part(p, this.tube(0.032, 0.012, 7), "#a3281f", [x, -0.01, -0.05], [Math.PI / 2, 0, 0]);
    this.join("sacoche", p, node);
    return node;
  }

  /** Le givre part des bords de la vitre. */
  private buildFrost() {
    const pane = MeshBuilder.CreatePlane("givre", { width: 2.1, height: 1 }, this.scene);
    pane.parent = this.root;
    pane.position.set(0, 0.2, 1.16);
    const w = 512;
    const h = 256;
    const tex = new DynamicTexture("givre", { width: w, height: h }, this.scene, true);
    const c = tex.getContext() as unknown as CanvasRenderingContext2D;
    const random = mulberry32(7);
    c.clearRect(0, 0, w, h);
    c.fillStyle = "rgba(226,234,244,0.05)";
    c.fillRect(0, 0, w, h);
    for (let k = 0; k < 1500; k++) {
      // Des éclats anguleux, serrés au bord et rares au centre
      const x = random() * w;
      const y = random() * h;
      const edge = Math.max(Math.abs(x / w - 0.5), Math.abs(y / h - 0.5)) * 2;
      if (random() > edge ** 3.2) continue;
      const r = 6 + random() * 22 * edge;
      const a = random() * 7;
      c.fillStyle = `rgba(${225 + random() * 25},${233 + random() * 18},246,${0.12 + 0.3 * edge * random()})`;
      c.beginPath();
      for (const [d, q] of [[0, 1], [2.3, 0.7], [3.6, 0.9]]) c.lineTo(x + Math.cos(a + d) * r * q, y + Math.sin(a + d) * r * q);
      c.fill();
    }
    tex.hasAlpha = true;
    tex.update();
    const m = new StandardMaterial("givre", this.scene);
    m.diffuseTexture = tex;
    m.useAlphaFromDiffuseTexture = true;
    m.specularColor = Color3.Black();
    m.fogEnabled = false;
    m.disableDepthWrite = true;
    pane.material = m;
    pane.setEnabled(false);
    return pane;
  }

  // ---------------------------------------------------------------- instruments

  private face(name: string, x: number, y: number, z: number, r: number, paint: Paint) {
    const size = 256;
    const tex = new DynamicTexture(name, size, this.scene, true);
    const c = tex.getContext() as unknown as CanvasRenderingContext2D;
    c.setTransform(1, 0, 0, -1, 0, size); // les disques de Babylon affichent leur texture tête en bas
    paint(c, size);
    tex.update();
    const m = new StandardMaterial(name, this.scene);
    m.disableLighting = true;
    m.emissiveTexture = tex;
    const disc = MeshBuilder.CreateDisc(name, { radius: r, tessellation: 40 }, this.scene);
    disc.material = m;
    disc.parent = this.root;
    disc.position.set(x, y, z);
    return { disc, tex };
  }

  private rim(x: number, y: number, r: number) {
    const p: Mesh[] = [];
    this.part(p, MeshBuilder.CreateTorus("p", { diameter: r * 2.06, thickness: 0.018, tessellation: 28 }, this.scene), "#a08a52", [x, y, 1.012], [Math.PI / 2, 0, 0]);
    this.join("cerclage", p);
  }

  private dial(x: number, y: number, r: number, paint: Paint) {
    this.face("cadran", x, y, 1.014, r, paint);
    this.rim(x, y, r);
  }

  private needle(x: number, y: number, length: number, width = 0.007) {
    const n = MeshBuilder.CreateBox("aiguille", { width, height: length, depth: 0.002 }, this.scene);
    n.setPivotPoint(new Vector3(0, -length / 2 + 0.008, 0));
    n.position.set(x, y + length / 2 - 0.008, 1.006);
    const m = new StandardMaterial("aiguille", this.scene);
    m.disableLighting = true;
    m.emissiveColor = Color3.FromHexString("#f2e8cc");
    n.material = m;
    n.parent = this.root;
    return n;
  }

  private buildCompass(x: number, y: number) {
    const { disc } = this.face("boussole", x, y, 1.014, 0.092, (c, s) => {
      background(c, s);
      const names = ["N", "30", "60", "E", "120", "150", "S", "210", "240", "O", "300", "330"];
      c.translate(s / 2, s / 2);
      names.forEach((n, i) => {
        c.save();
        c.rotate((i / 12) * Math.PI * 2);
        c.fillRect(-2, -s * 0.47, 4, 16);
        c.font = `bold ${n.length === 1 ? 40 : 24}px Georgia`;
        c.fillStyle = n === "N" ? "#e2735a" : INK;
        c.fillText(n, 0, -s * 0.31);
        c.fillStyle = INK;
        c.restore();
      });
    });
    this.rim(x, y, 0.092);
    const mark = this.needle(x, y + 0.058, 0.03, 0.006); // ligne de foi, fixe
    (mark.material as StandardMaterial).emissiveColor = Color3.FromHexString("#e2735a");
    return disc;
  }

  private buildHorizon(x: number, y: number) {
    const { disc, tex } = this.face("horizon", x, y, 1.014, 0.092, (c, s) => {
      c.fillStyle = "#5b7f9e";
      c.fillRect(0, 0, s, s / 2);
      c.fillStyle = "#4c3626";
      c.fillRect(0, s / 2, s, s / 2);
      c.fillStyle = INK;
      c.fillRect(0, s / 2 - 2, s, 4);
      for (const d of [-44, -22, 22, 44]) c.fillRect(s / 2 - 22, s / 2 + d - 1, 44, 2);
    });
    tex.wrapV = 0; // au-delà du bord, la couleur continue
    this.rim(x, y, 0.092);
    for (const [dx, w] of [[-0.035, 0.036], [0.035, 0.036], [0, 0.008]]) { // la maquette de l'avion, fixe
      const bar = this.needle(x + dx, y, 0.006, w);
      bar.position.y = y;
      (bar.material as StandardMaterial).emissiveColor = Color3.FromHexString("#f0a848");
    }
    return { card: disc, tex };
  }
}

/** Cap affiché au départ : l'avion vole vers le sud-est. */
export const COURSE = (120 * Math.PI) / 180;

function background(c: CanvasRenderingContext2D, s: number) {
  c.fillStyle = "#16130f";
  c.fillRect(0, 0, s, s);
  c.fillStyle = INK;
  c.textAlign = "center";
  c.textBaseline = "middle";
}

/** Un cadran gradué sur trois quarts de tour, ou sur un tour complet comme une montre. */
function scale(unit: string, min: number, max: number, every: number, full = false): Paint {
  return (c, s) => {
    background(c, s);
    c.font = "20px Georgia";
    c.fillText(unit, s / 2, s * 0.77);
    c.font = "bold 25px Georgia";
    for (let v = min; full ? v < max : v <= max; v += every) {
      const part = (v - min) / (max - min);
      const a = full ? part * 2 * Math.PI : (-0.75 + 1.5 * part) * Math.PI;
      const sin = Math.sin(a);
      const cos = Math.cos(a);
      c.lineWidth = 4;
      c.strokeStyle = INK;
      c.beginPath();
      c.moveTo(s / 2 + sin * s * 0.47, s / 2 - cos * s * 0.47);
      c.lineTo(s / 2 + sin * s * 0.41, s / 2 - cos * s * 0.41);
      c.stroke();
      c.fillText(String(v), s / 2 + sin * s * 0.32, s / 2 - cos * s * 0.32);
    }
  };
}
