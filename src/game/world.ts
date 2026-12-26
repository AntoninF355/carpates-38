import { AbstractMesh, Mesh, MeshBuilder, Scene, TransformNode, Vector3 } from "@babylonjs/core";
import { Cabin } from "./cabin";
import { CAMP, CLEARING, distanceToTrail, FOREST, Terrain, TRAIL, WALK_RADIUS } from "./terrain";
import { flatMaterial, lowPoly, mergeParts, mulberry32, vcMaterial } from "./util";

export interface Collider {
  x: number;
  z: number;
  r: number;
}

export interface Tree {
  mesh: AbstractMesh;
  /** Autres maillages qui s'effacent avec lui (cabane). */
  parts?: AbstractMesh[];
  x: number;
  z: number;
  scale: number;
  /** Demi-largeur qui cache Henri, si elle ne suit pas l'échelle (cabane). */
  width?: number;
  /** Opacité actuelle (les arbres s'effacent quand ils cachent le joueur). */
  fade: number;
}

export const WRECK = { x: 10, z: -9 };

export interface World {
  /** Sapins du plateau. */
  trees: Tree[];
  forestTrees: Tree[];
  cabin: Cabin;
  colliders: Collider[];
  /** Objets qui projettent des ombres. */
  casters: AbstractMesh[];
  wreck: Mesh;
  /** Milieu du fuselage, là où Henri fouille l'épave. */
  wreckCenter: Vector3;
}

/** Un sapin ; ceux de la forêt noire sont plus sombres et portent moins de neige. */
function makeTreeTemplate(scene: Scene, greens = ["#2b463b", "#2f4d40", "#335445"], snow = 1): Mesh {
  const parts: Mesh[] = [];
  const trunk = MeshBuilder.CreateCylinder(
    "trunk",
    { height: 1.2, diameterTop: 0.25, diameterBottom: 0.35, tessellation: 6 },
    scene,
  );
  trunk.position.y = 0.6;
  parts.push(lowPoly(trunk, "#4a3526"));

  const tiers = [
    { y: 1.0, h: 1.8, d: 2.6, c: greens[0] },
    { y: 2.0, h: 1.6, d: 2.0, c: greens[1] },
    { y: 2.9, h: 1.3, d: 1.3, c: greens[2] },
  ];
  for (const t of tiers) {
    const cone = MeshBuilder.CreateCylinder(
      "tier",
      { height: t.h, diameterTop: 0, diameterBottom: t.d, tessellation: 7 },
      scene,
    );
    cone.position.y = t.y + t.h / 2;
    parts.push(lowPoly(cone, t.c));
    // Bordure de neige posée sur chaque étage
    const rim = MeshBuilder.CreateCylinder(
      "rim",
      { height: 0.18, diameterTop: t.d * 0.55 * snow, diameterBottom: t.d * 0.78 * snow, tessellation: 7 },
      scene,
    );
    rim.position.y = t.y + t.h * 0.28;
    parts.push(lowPoly(rim, "#e9f0f6"));
  }
  const cap = MeshBuilder.CreateCylinder(
    "cap",
    { height: 0.6, diameterTop: 0, diameterBottom: 0.75, tessellation: 7 },
    scene,
  );
  cap.position.y = 3.75 + 0.3;
  parts.push(lowPoly(cap, "#f2f6fa"));

  const tree = mergeParts("treeTemplate", parts, scene);
  tree.setEnabled(false);
  return tree;
}

function buildWreck(scene: Scene, terrain: Terrain, colliders: Collider[]): Mesh {
  const root = new TransformNode("wreckRoot", scene);
  root.position.set(WRECK.x, terrain.heightAt(WRECK.x, WRECK.z) - 0.15, WRECK.z);
  root.rotation.set(-0.08, 0.9, 0.22);

  const parts: Mesh[] = [];
  const add = (m: Mesh, color: string, p: [number, number, number], r: [number, number, number] = [0, 0, 0]) => {
    m.position.set(...p);
    m.rotation.set(...r);
    m.parent = root;
    parts.push(lowPoly(m, color));
  };
  const box = (w: number, h: number, d: number) => MeshBuilder.CreateBox("p", { width: w, height: h, depth: d }, scene);
  const red = "#6e2b22";
  const fabric = "#c2ad80";

  add(box(1.0, 1.0, 5.0), red, [0, 0.5, 0]); // fuselage
  add(box(0.7, 0.05, 0.9), "#1d1612", [0, 1.01, 0.3]); // cockpit
  add(MeshBuilder.CreateCylinder("cowl", { diameter: 1.05, height: 0.7, tessellation: 8 }, scene), "#5c5f63", [0, 0.5, 2.85], [Math.PI / 2, 0, 0]);
  add(box(0.12, 1.6, 0.08), "#3a2a1a", [0, 0.9, 3.25], [0, 0, 0.6]); // hélice tordue
  add(box(3.4, 0.1, 1.2), fabric, [-2.2, 0.2, 1.0]); // aile basse gauche
  add(box(1.4, 0.1, 1.2), fabric, [1.2, 0.2, 1.0]); // aile basse droite, cassée
  add(box(7.5, 0.1, 1.25), fabric, [0, 1.75, 1.1], [0, 0, 0.18]); // aile haute affaissée
  add(box(7.2, 0.06, 1.1), "#f2f6fa", [0, 1.83, 1.1], [0, 0, 0.18]); // neige sur l'aile
  add(MeshBuilder.CreateCylinder("strut", { diameter: 0.06, height: 1.5, tessellation: 5 }, scene), "#3a2a1a", [-2.4, 1.0, 1.1]);
  add(MeshBuilder.CreateCylinder("strut", { diameter: 0.06, height: 1.5, tessellation: 5 }, scene), "#3a2a1a", [2.0, 1.25, 1.1], [0, 0, 0.3]);
  add(box(0.08, 1.0, 0.9), red, [0, 1.2, -2.2]); // dérive
  add(box(2.2, 0.08, 0.7), red, [0, 0.9, -2.2]); // stabilisateur
  add(box(2.6, 0.1, 1.2), fabric, [4.2, 0.1, -0.5], [0.15, 0.7, 0.1]); // morceau d'aile arraché

  root.computeWorldMatrix(true);
  for (const p of parts) p.computeWorldMatrix(true);
  const world = root.getWorldMatrix();
  for (const [lz, lx, r] of [[-2, 0, 0.8], [0, 0, 0.9], [2, 0, 0.9], [-0.5, 4.2, 1.3]] as const) {
    const w = Vector3.TransformCoordinates(new Vector3(lx, 0, lz), world);
    colliders.push({ x: w.x, z: w.z, r });
  }

  const wreck = mergeParts("wreck", parts, scene);
  root.dispose();
  wreck.receiveShadows = true;
  return wreck;
}

export function buildWorld(scene: Scene, terrain: Terrain): World {
  const rng = mulberry32(1938);
  const colliders: Collider[] = [];
  const casters: AbstractMesh[] = [];
  const trees: Tree[] = [];

  const wreck = buildWreck(scene, terrain, colliders);
  casters.push(wreck);
  const mid = colliders[1];
  const wreckCenter = new Vector3(mid.x, terrain.heightAt(mid.x, mid.z), mid.z);

  const free = (x: number, z: number, campMin: number) =>
    Math.hypot(x - CAMP.x, z - CAMP.z) > campMin && Math.hypot(x - WRECK.x, z - WRECK.z) > 7;

  // Sapins
  const template = makeTreeTemplate(scene);
  for (let attempt = 0; attempt < 4000 && trees.length < 170; attempt++) {
    const x = (rng() * 2 - 1) * (WALK_RADIUS + 6);
    const z = (rng() * 2 - 1) * (WALK_RADIUS + 6);
    if (Math.hypot(x, z) > WALK_RADIUS + 6 || !free(x, z, 7)) continue;
    if (trees.some((t) => Math.hypot(t.x - x, t.z - z) < 1.7)) continue;
    const scale = 0.75 + rng() * 0.7;
    const mesh = template.clone(`tree${trees.length}`);
    mesh.setEnabled(true);
    mesh.position.set(x, terrain.heightAt(x, z) - 0.1, z);
    mesh.rotation.y = rng() * Math.PI * 2;
    mesh.scaling.setAll(scale);
    mesh.receiveShadows = true;
    mesh.isPickable = false;
    trees.push({ mesh, x, z, scale, fade: 1 });
    colliders.push({ x, z, r: 0.45 * scale });
    casters.push(mesh);
  }

  // Rochers
  const rockTemplate = lowPoly(
    MeshBuilder.CreateIcoSphere("rockTemplate", { radius: 1, subdivisions: 1, flat: true }, scene),
    "#7b828a",
  );
  rockTemplate.material = vcMaterial(scene);
  rockTemplate.setEnabled(false);
  let rocks = 0;
  for (let attempt = 0; attempt < 2000 && rocks < 35; attempt++) {
    const x = (rng() * 2 - 1) * WALK_RADIUS;
    const z = (rng() * 2 - 1) * WALK_RADIUS;
    if (Math.hypot(x, z) > WALK_RADIUS || !free(x, z, 6)) continue;
    if (colliders.some((c) => Math.hypot(c.x - x, c.z - z) < c.r + 1.5)) continue;
    const rock = rockTemplate.clone(`rock${rocks++}`);
    rock.setEnabled(true);
    const sx = 0.5 + rng() * 1.1;
    const sz = 0.5 + rng() * 1.0;
    rock.scaling.set(sx, 0.35 + rng() * 0.6, sz);
    rock.rotation.y = rng() * Math.PI * 2;
    rock.position.set(x, terrain.heightAt(x, z) - 0.1, z);
    rock.receiveShadows = true;
    rock.isPickable = false;
    colliders.push({ x, z, r: Math.max(sx, sz) * 0.9 });
    casters.push(rock);
  }

  const forestTrees = buildForest(scene, terrain, colliders, casters);
  const cabin = new Cabin(scene, terrain, colliders);
  casters.push(...cabin.meshes, cabin.table);
  buildTracks(scene, terrain);

  return { trees, forestTrees, cabin, colliders, casters, wreck, wreckCenter };
}

/** La forêt noire : trois fois plus dense que le plateau, percée par le sentier et la clairière. */
function buildForest(scene: Scene, terrain: Terrain, colliders: Collider[], casters: AbstractMesh[]): Tree[] {
  const rng = mulberry32(1939);
  const template = makeTreeTemplate(scene, ["#1b3029", "#1f362d", "#243d33"], 0.85);
  const trees: Tree[] = [];
  for (let attempt = 0; attempt < 8000 && trees.length < 250; attempt++) {
    const x = FOREST.x + (rng() * 2 - 1) * (FOREST.r + 6);
    const z = FOREST.z + (rng() * 2 - 1) * (FOREST.r + 6);
    const scale = 1 + rng() * 0.7;
    if (Math.hypot(x - FOREST.x, z - FOREST.z) > FOREST.r + 6) continue;
    if (Math.hypot(x - CLEARING.x, z - CLEARING.z) < CLEARING.r || distanceToTrail(x, z) < 2.2) continue;
    // Assez d'écart pour qu'Henri passe toujours entre deux troncs
    if (trees.some((t) => Math.hypot(t.x - x, t.z - z) < 2.5)) continue;
    const mesh = template.clone(`forestTree${trees.length}`);
    mesh.setEnabled(true);
    mesh.position.set(x, terrain.heightAt(x, z) - 0.1, z);
    mesh.rotation.y = rng() * Math.PI * 2;
    mesh.scaling.setAll(scale);
    mesh.receiveShadows = true;
    mesh.isPickable = false;
    trees.push({ mesh, x, z, scale, fade: 1 });
    colliders.push({ x, z, r: 0.45 * scale });
    casters.push(mesh);
  }
  return trees;
}

/** Traces de raquettes le long du sentier : le seul repère pour trouver la forêt. */
function buildTracks(scene: Scene, terrain: Terrain) {
  const prints: Mesh[] = [];
  let side = 1;
  for (let i = 1; i < TRAIL.length; i++) {
    const a = TRAIL[i - 1];
    const b = TRAIL[i];
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    const dx = (b.x - a.x) / length;
    const dz = (b.z - a.z) / length;
    for (let d = 0; d < length; d += 0.75) {
      side = -side;
      const x = a.x + dx * d + dz * 0.2 * side;
      const z = a.z + dz * d - dx * 0.2 * side;
      const m = MeshBuilder.CreateDisc("track", { radius: 0.16, tessellation: 8 }, scene);
      m.rotation.set(Math.PI / 2, Math.atan2(dx, dz), 0);
      m.scaling.y = 1.9;
      m.position.set(x, terrain.heightAt(x, z) + 0.03, z);
      prints.push(m);
    }
  }
  const tracks = Mesh.MergeMeshes(prints, true)!;
  tracks.name = "tracks";
  const mat = flatMaterial(scene, "trackMat", "#75869f");
  mat.backFaceCulling = false;
  tracks.material = mat;
  tracks.receiveShadows = true;
  tracks.isPickable = false;
}
