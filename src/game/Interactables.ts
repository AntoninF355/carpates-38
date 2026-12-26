import { AbstractMesh, Mesh, MeshBuilder, Scene, Vector3 } from "@babylonjs/core";
import { CABIN_DOOR, TABLE } from "./cabin";
import type { Campfire } from "./Campfire";
import { CLEARING, CAMP, Terrain, worldEdge } from "./terrain";
import { lowPoly, mergeParts, mulberry32 } from "./util";
import type { World } from "./world";

export type InteractKind = "wood" | "bush" | "wreck" | "fire" | "cabin" | "meal" | "body";

export interface Interactable {
  kind: InteractKind;
  position: Vector3;
  /** Distance à laquelle Henri peut interagir. */
  reach: number;
  /** Maillages cliquables. */
  meshes: AbstractMesh[];
  available: boolean;
  /** Heure absolue de jeu (jour × 24 + heure) à laquelle l'objet réapparaît. */
  respawnAt: number;
}

/** Un fagot de branches mortes. */
function makeStickTemplate(scene: Scene): Mesh {
  const parts: Mesh[] = [];
  const specs: [number, number, number][] = [
    [0.9, 0.3, 0],
    [0.75, -0.5, 0.08],
    [0.6, 1.2, -0.06],
  ];
  for (const [len, yaw, dz] of specs) {
    const s = MeshBuilder.CreateCylinder("stick", { height: len, diameter: 0.07, tessellation: 5 }, scene);
    s.rotation.set(0, yaw, Math.PI / 2);
    s.position.set(0, 0.05, dz);
    parts.push(lowPoly(s, "#5a3d27"));
  }
  const tmpl = mergeParts("stickTemplate", parts, scene);
  tmpl.setEnabled(false);
  return tmpl;
}

/** Un églantier : touffe de branches brunes, et ses cynorhodons rouges (maillage séparé). */
function makeBush(scene: Scene, rng: () => number): { bush: Mesh; berries: Mesh } {
  const twigs: Mesh[] = [];
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + rng() * 0.4;
    const t = MeshBuilder.CreateCylinder("twig", { height: 0.9 + rng() * 0.4, diameterTop: 0.02, diameterBottom: 0.06, tessellation: 4 }, scene);
    t.rotation.set(0.6 + rng() * 0.3, a, 0);
    t.position.set(Math.sin(a) * 0.15, 0.35, Math.cos(a) * 0.15);
    twigs.push(lowPoly(t, i % 2 ? "#4b3324" : "#3d2a1e"));
  }
  const snow = MeshBuilder.CreateSphere("bushSnow", { diameter: 0.7, segments: 2, slice: 0.5 }, scene);
  snow.scaling.y = 0.35;
  twigs.push(lowPoly(snow, "#eef3f8"));
  const bush = mergeParts("bush", twigs, scene);

  const dots: Mesh[] = [];
  for (let i = 0; i < 12; i++) {
    const a = rng() * Math.PI * 2;
    const r = 0.2 + rng() * 0.3;
    const b = MeshBuilder.CreateIcoSphere("hip", { radius: 0.05, subdivisions: 1, flat: true }, scene);
    b.position.set(Math.sin(a) * r, 0.3 + rng() * 0.45, Math.cos(a) * r);
    dots.push(lowPoly(b, "#b3261e"));
  }
  const berries = mergeParts("berries", dots, scene);
  return { bush, berries };
}

export function buildInteractables(
  scene: Scene,
  terrain: Terrain,
  { trees, forestTrees, colliders, wreck, wreckCenter, cabin }: World,
  fires: Campfire[],
): Interactable[] {
  const rng = mulberry32(38);
  const items: Interactable[] = [];
  const blocked = (x: number, z: number, margin: number) =>
    colliders.some((c) => Math.hypot(c.x - x, c.z - z) < c.r + margin) ||
    items.some((i) => Math.hypot(i.position.x - x, i.position.z - z) < 1.2);

  // Bois mort au pied des sapins
  const stick = makeStickTemplate(scene);
  for (let attempt = 0; attempt < 1500 && items.length < 45; attempt++) {
    const t = trees[Math.floor(rng() * trees.length)];
    const a = rng() * Math.PI * 2;
    const d = 1.0 + rng() * 1.2;
    const x = t.x + Math.sin(a) * d;
    const z = t.z + Math.cos(a) * d;
    if (Math.hypot(x, z) > 38 || blocked(x, z, 0.4)) continue;
    const m = stick.clone(`wood${items.length}`);
    m.setEnabled(true);
    m.position.set(x, terrain.heightAt(x, z) + 0.02, z);
    m.rotation.y = rng() * Math.PI * 2;
    items.push({ kind: "wood", position: m.position.clone(), reach: 1.3, meshes: [m], available: true, respawnAt: 0 });
  }
  // Quelques branches près du camp pour démarrer
  for (const [x, z] of [[3.2, -2.5], [-2.8, 3.1], [-3.5, -1.8]] as const) {
    const m = stick.clone("woodCamp");
    m.setEnabled(true);
    m.position.set(CAMP.x + x, terrain.heightAt(CAMP.x + x, CAMP.z + z) + 0.02, CAMP.z + z);
    m.rotation.y = rng() * Math.PI * 2;
    items.push({ kind: "wood", position: m.position.clone(), reach: 1.3, meshes: [m], available: true, respawnAt: 0 });
  }

  // Églantiers : rares, ils couvrent à peine la faim si on les visite presque tous
  let bushes = 0;
  for (let attempt = 0; attempt < 1500 && bushes < 5; attempt++) {
    const x = (rng() * 2 - 1) * 34;
    const z = (rng() * 2 - 1) * 34;
    if (Math.hypot(x - CAMP.x, z - CAMP.z) < 8 || blocked(x, z, 1.2)) continue;
    const { bush, berries } = makeBush(scene, rng);
    const y = terrain.heightAt(x, z);
    for (const m of [bush, berries]) {
      m.position.set(x, y - 0.05, z);
      m.receiveShadows = true;
    }
    colliders.push({ x, z, r: 0.45 });
    items.push({ kind: "bush", position: new Vector3(x, y, z), reach: 1.6, meshes: [berries, bush], available: true, respawnAt: 0 });
    bushes++;
  }

  items.push({ kind: "wreck", position: wreckCenter.clone(), reach: 4.8, meshes: [wreck], available: true, respawnAt: Infinity });
  for (const f of fires) {
    items.push({ kind: "fire", position: f.position.clone(), reach: 2.0, meshes: f.meshes, available: true, respawnAt: 0 });
  }
  items.push({
    kind: "cabin",
    position: new Vector3(CABIN_DOOR.x, terrain.heightAt(CABIN_DOOR.x, CABIN_DOOR.z), CABIN_DOOR.z),
    reach: 1.3, meshes: cabin.meshes, available: true, respawnAt: 0,
  });
  // Le repas de Vasile : l'histoire le rend disponible
  items.push({
    kind: "meal",
    position: new Vector3(TABLE.x, terrain.heightAt(TABLE.x, TABLE.z), TABLE.z),
    reach: 1.5, meshes: [cabin.table], available: false, respawnAt: Infinity,
  });

  // La forêt donne beaucoup de bois mort, dont un peu autour de la clairière
  let sticks = 0;
  for (let attempt = 0; attempt < 1500 && sticks < 30; attempt++) {
    const t = forestTrees[Math.floor(rng() * forestTrees.length)];
    const a = rng() * Math.PI * 2;
    const d = 1.1 + rng() * 1.2;
    const x = t.x + Math.sin(a) * d;
    const z = t.z + Math.cos(a) * d;
    if (sticks < 5 && Math.hypot(x - CLEARING.x, z - CLEARING.z) > CLEARING.r + 1) continue;
    if (worldEdge(x, z).distance > -2 || blocked(x, z, 0.4)) continue;
    const m = stick.clone(`forestWood${sticks++}`);
    m.setEnabled(true);
    m.position.set(x, terrain.heightAt(x, z) + 0.02, z);
    m.rotation.y = rng() * Math.PI * 2;
    items.push({ kind: "wood", position: m.position.clone(), reach: 1.3, meshes: [m], available: true, respawnAt: 0 });
  }

  for (const i of items) for (const m of i.meshes) m.isPickable = true;
  return items;
}
