import { Color3, Mesh, MeshBuilder, Scene, StandardMaterial, Vector3, VertexBuffer, VertexData } from "@babylonjs/core";
import { lerp, mulberry32, smoothstep, vcMaterial } from "../game/util";

/** Le relief se répète tous les PERIOD mètres : une seule dalle, recopiée autour de l'avion. */
export const PERIOD = 6400;
const CELLS = 116;

/** Direction du soleil couchant, vue de l'avion au départ : devant, à gauche. */
export const SUN = new Vector3(-0.55, 0.1, 0.83).normalize();
export const HAZE = Color3.FromHexString("#c3a09b");

const LATTICE = 64;
const random = mulberry32(1938);
const values = Float32Array.from({ length: LATTICE * LATTICE }, () => random());

/** Bruit doux de 0 à 1, qui se raccorde au bout de `cells` cases. */
function noise(x: number, z: number, cells: number) {
  const u = (x / PERIOD) * cells;
  const v = (z / PERIOD) * cells;
  const i = Math.floor(u);
  const j = Math.floor(v);
  const at = (a: number, b: number) => values[(((b % cells) + cells) % cells) * LATTICE + (((a % cells) + cells) % cells)];
  const fx = smoothstep(0, 1, u - i);
  const fz = smoothstep(0, 1, v - j);
  return lerp(lerp(at(i, j), at(i + 1, j), fx), lerp(at(i, j + 1), at(i + 1, j + 1), fx), fz);
}
const ridge = (x: number, z: number, cells: number) => 1 - Math.abs(2 * noise(x, z, cells) - 1);

/** Altitude du sol, en mètres. La route de l'avion suit une vallée, de part et d'autre de x = 0. */
export function groundAt(x: number, z: number) {
  const dx = Math.abs(x - Math.round(x / PERIOD) * PERIOD - 160 * Math.sin((z / PERIOD) * Math.PI * 4));
  const walls = lerp(0.3, 1, smoothstep(150, 1300, dx));
  const relief = 0.72 * ridge(x, z, 7) ** 1.7 + 0.19 * ridge(x, z, 16) + 0.09 * noise(x, z, 41);
  return 850 + 1650 * relief * walls;
}

const SNOW = Color3.FromHexString("#eef3fa");
const ROCK = Color3.FromHexString("#5d5a63");
const WOODS = Color3.FromHexString("#24382f");

/** Là où l'avion tombe : un bas de vallée boisé. */
export const CRASH = { x: 720, z: 4640 };

function buildTile(scene: Scene): Mesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const step = PERIOD / CELLS;
  const corner = (i: number, j: number) => {
    // Des sommets un peu décalés cassent la grille ; les bords se raccordent
    const k = ((j % CELLS) * 31 + (i % CELLS)) % (LATTICE * LATTICE);
    const x = i * step + (values[k] - 0.5) * step * 0.6;
    const z = j * step + (values[(k * 7) % values.length] - 0.5) * step * 0.6;
    return new Vector3(x, groundAt(x, z), z);
  };
  const triangle = (a: Vector3, b: Vector3, c: Vector3, color: Color3 | null = null) => {
    const n = Vector3.Cross(b.subtract(a), c.subtract(a)).normalize(); // vers l'extérieur
    let col = color;
    if (!col) {
      const y = (a.y + b.y + c.y) / 3;
      const grain = noise(a.x, a.z, 61) * 220;
      const steep = 1 - n.y;
      col = Color3.Lerp(WOODS, SNOW, smoothstep(1080, 1330, y + grain));
      col = Color3.Lerp(col, ROCK, smoothstep(0.46, 0.62, steep) * 0.85);
    }
    for (const p of [a, c, b]) {
      indices.push(positions.length / 3);
      positions.push(p.x, p.y, p.z);
      normals.push(n.x, n.y, n.z);
      colors.push(col.r, col.g, col.b, 1);
    }
  };
  for (let j = 0; j < CELLS; j++) {
    for (let i = 0; i < CELLS; i++) {
      const a = corner(i, j);
      const b = corner(i + 1, j);
      const c = corner(i, j + 1);
      const d = corner(i + 1, j + 1);
      triangle(a, c, b);
      triangle(b, c, d);
    }
  }
  // Des sapins sur les pentes basses : ils donnent l'échelle et la vitesse
  const tree = Color3.FromHexString("#1d3129");
  const frosted = Color3.FromHexString("#7d929b");
  const WOOD_TREES = 420;
  for (let n = 0; n < 6500 + WOOD_TREES; n++) {
    const wood = n >= 6500; // une forêt serrée autour du lieu de la chute
    const x = wood ? CRASH.x + (random() - 0.5) * 520 : random() * PERIOD;
    const z = wood ? CRASH.z + (random() - 0.62) * 900 : random() * PERIOD;
    const y = groundAt(x, z);
    if (y > 1500 || (!wood && noise(x, z, 23) < 0.42)) continue;
    const h = 20 + random() * 16;
    const r = h * 0.3;
    const top = new Vector3(x, y + h, z);
    const foot = [0, 1, 2, 3].map((k) => {
      const t = (k / 4) * Math.PI * 2 + n;
      return new Vector3(x + Math.cos(t) * r, y - 6, z + Math.sin(t) * r);
    });
    for (let k = 0; k < 4; k++) triangle(top, foot[(k + 1) % 4], foot[k], k === n % 4 ? frosted : tree);
  }
  const mesh = new Mesh("relief", scene);
  const data = new VertexData();
  Object.assign(data, { positions, normals, colors, indices });
  data.applyToMesh(mesh);
  mesh.material = vcMaterial(scene);
  return mesh;
}

/** Le ciel et le soleil sont plus loin que tout relief capable de les cacher : au-delà, les sommets ne dépassent plus la brume. */
export const SKY_DISTANCE = 12000;

/** Ciel du crépuscule : bleu en haut, orangé à l'horizon, plus clair autour du soleil. */
function buildSky(scene: Scene): Mesh {
  const sky = MeshBuilder.CreateSphere("ciel", { diameter: SKY_DISTANCE * 2, segments: 24, sideOrientation: Mesh.BACKSIDE }, scene);
  const top = Color3.FromHexString("#263a68");
  const middle = Color3.FromHexString("#7484a8");
  const glow = Color3.FromHexString("#ffd9a0");
  const p = sky.getVerticesData(VertexBuffer.PositionKind)!;
  const colors: number[] = [];
  for (let i = 0; i < p.length; i += 3) {
    const d = new Vector3(p[i], p[i + 1], p[i + 2]).normalize();
    let c = Color3.Lerp(HAZE, middle, smoothstep(0.03, 0.2, d.y));
    c = Color3.Lerp(c, top, smoothstep(0.15, 0.55, d.y));
    c = Color3.Lerp(c, glow, smoothstep(0.72, 1, Vector3.Dot(d, SUN)) * 0.85);
    colors.push(c.r, c.g, c.b, 1);
  }
  sky.setVerticesData(VertexBuffer.ColorKind, colors);
  const m = new StandardMaterial("ciel", scene);
  m.disableLighting = true;
  m.emissiveColor = Color3.White();
  m.fogEnabled = false;
  sky.material = m;

  const sun = MeshBuilder.CreateDisc("soleil", { radius: SKY_DISTANCE * 0.0217, tessellation: 24 }, scene);
  const sm = new StandardMaterial("soleil", scene);
  sm.disableLighting = true;
  sm.emissiveColor = Color3.FromHexString("#fff0cf");
  sm.fogEnabled = false;
  sun.material = sm;
  sun.position = SUN.scale(SKY_DISTANCE * 0.96);
  sun.billboardMode = Mesh.BILLBOARDMODE_ALL;
  sun.parent = sky;
  return sky;
}

/** Montagnes sans fin sous l'avion. */
export class Landscape {
  private tiles: { mesh: { position: Vector3 }; i: number; j: number }[] = [];
  private sky: Mesh;

  constructor(scene: Scene) {
    const tile = buildTile(scene);
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        this.tiles.push({ mesh: i || j ? tile.createInstance("relief") : tile, i, j });
      }
    }
    this.sky = buildSky(scene);
  }

  update(p: Vector3) {
    const ci = Math.floor(p.x / PERIOD);
    const cj = Math.floor(p.z / PERIOD);
    for (const t of this.tiles) t.mesh.position.set((ci + t.i) * PERIOD, 0, (cj + t.j) * PERIOD);
    this.sky.position.copyFrom(p);
  }
}

