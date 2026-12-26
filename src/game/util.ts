import {
  Color3,
  DynamicTexture,
  Mesh,
  Scene,
  StandardMaterial,
  VertexBuffer,
} from "@babylonjs/core";

export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Générateur pseudo-aléatoire déterministe : le monde est le même à chaque partie. */
export function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function flatMaterial(scene: Scene, name: string, hex: string, specular = 0) {
  const m = new StandardMaterial(name, scene);
  m.diffuseColor = Color3.FromHexString(hex);
  m.specularColor = new Color3(specular, specular, specular);
  return m;
}

/** Matériau unique qui utilise les couleurs de sommets : un seul appel de dessin par objet. Un par scène. */
const vertexColorMats = new WeakMap<Scene, StandardMaterial>();
export function vcMaterial(scene: Scene) {
  let m = vertexColorMats.get(scene);
  if (!m) {
    m = new StandardMaterial("vertexColors", scene);
    m.diffuseColor = Color3.White();
    m.specularColor = Color3.Black();
    vertexColorMats.set(scene, m);
  }
  return m;
}

/** Facettes plates (look low-poly) et couleur unie appliquée aux sommets. */
export function lowPoly(mesh: Mesh, hex: string): Mesh {
  mesh.convertToFlatShadedMesh();
  const c = Color3.FromHexString(hex);
  const n = mesh.getTotalVertices();
  const cols = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) cols.set([c.r, c.g, c.b, 1], i * 4);
  mesh.setVerticesData(VertexBuffer.ColorKind, cols);
  return mesh;
}

/** Fusionne des pièces low-poly en un seul maillage. */
export function mergeParts(name: string, parts: Mesh[], scene: Scene): Mesh {
  const merged = Mesh.MergeMeshes(parts, true, true);
  if (!merged) throw new Error(`Fusion impossible : ${name}`);
  merged.name = name;
  merged.material = vcMaterial(scene);
  return merged;
}

/** Petite texture ronde et floue pour les particules (neige, flammes). */
export function radialTexture(scene: Scene, name: string, size = 64) {
  const tex = new DynamicTexture(name, { width: size, height: size }, scene, false);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.4, "rgba(255,255,255,0.8)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  tex.hasAlpha = true;
  tex.update();
  return tex;
}
