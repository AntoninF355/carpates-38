import { Color3, Effect, Mesh, MeshBuilder, Scene, ShaderMaterial, Vector3 } from "@babylonjs/core";
import { clamp, lerp, smoothstep } from "../game/util";
import { SUN } from "./landscape";

// Un front de nuages peint sur un grand cylindre autour de l'avion. Tout se joue dans la direction du regard :
// `el` est la hauteur au-dessus de l'horizon, `az` l'écart avec le cap de départ.
Effect.ShadersStore.cloudFrontVertexShader = `
precision highp float;
attribute vec3 position;
uniform mat4 worldViewProjection;
varying vec3 dir;
void main() { dir = position; gl_Position = worldViewProjection * vec4(position, 1.); }`;

Effect.ShadersStore.cloudFrontFragmentShader = `
precision highp float;
varying vec3 dir;
uniform float top;    // hauteur du sommet du front
uniform float near;   // 0 au loin, 1 tout près
uniform float time;
uniform float closed; // le blizzard a tout recouvert
uniform float sunAz;
uniform vec3 fog;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6. - 15.) + 10.);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { float a = .5, s = 0.; for (int i = 0; i < 5; i++) { s += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.; a *= .5; } return s; }
float puff(vec2 p) { float a = .5, s = 0.; for (int i = 0; i < 4; i++) { float v = 1. - abs(2. * noise(p) - 1.); s += a * v * v; p = mat2(1.6, 1.2, -1.2, 1.6) * p + 3.; a *= .48; } return s; }
float density(vec2 p) {
  vec2 q = vec2(fbm(p * .7 + time * .02), fbm(p * .7 + 5.2));
  return .55 * puff(p * .55 + 1.1 * q) + .6 * fbm(p * 1.3 + q - vec2(0., time * .03));
}
void main() {
  float el = dir.y / length(dir.xz), az = atan(dir.x, dir.z);
  float height = top - .05 * abs(az);
  if (el > height + .35) discard;
  vec2 p = vec2(az * 5., el * 7.) / mix(1., 1.7, near) + vec2(3., near * 2.);
  float n = density(p);
  float edge = height - el + (n - .5) * mix(.16, .40, near);
  float a = smoothstep(0., mix(.035, .09, near), edge);
  // Éclairé par le couchant, à gauche ; sombre en dessous
  float lit = clamp((n - density(p + vec2(-.13, .2))) * 2.2 + .45, 0., 1.);
  float rim = smoothstep(mix(.12, .3, near), 0., edge);
  float up = clamp(el / max(height, .05), 0., 1.);
  vec3 c = mix(vec3(.30, .33, .40), vec3(.60, .61, .67), lit * (.45 + .55 * up));
  c += rim * vec3(.34, .22, .10) * (.25 + .75 * smoothstep(1.2, 0., abs(az - sunAz))) * lit;
  c = mix(vec3(.55, .52, .55), c, smoothstep(-.12, .12, el));
  gl_FragColor = vec4(mix(c, fog, closed), a);
}`;

/** La tempête à l'horizon : une masse sombre derrière les crêtes, qui monte et finit par fermer le ciel. */
export class CloudFront {
  private mesh: Mesh;
  private material: ShaderMaterial;
  private time = 0;

  constructor(scene: Scene) {
    this.mesh = MeshBuilder.CreateCylinder("nuages", { diameter: 2, height: 4, tessellation: 64, cap: Mesh.NO_CAP, sideOrientation: Mesh.BACKSIDE }, scene);
    this.mesh.alwaysSelectAsActiveMesh = true;
    this.mesh.alphaIndex = 1;
    this.material = new ShaderMaterial("nuages", scene, "cloudFront", {
      attributes: ["position"],
      uniforms: ["worldViewProjection", "top", "near", "time", "closed", "sunAz", "fog"],
      needAlphaBlending: true,
    });
    this.material.disableDepthWrite = true;
    this.material.setFloat("sunAz", Math.atan2(SUN.x, SUN.z));
    this.mesh.material = this.material;
  }

  /** `front` de 0 (absent) à 1 (il entoure l'avion), `closed` : part déjà fondue dans le blizzard. */
  update(dt: number, p: Vector3, front: number, closed: number, fog: Color3) {
    this.mesh.setEnabled(front > 0 && closed < 1);
    this.time += dt;
    const near = smoothstep(0.1, 0.55, front);
    // Il pointe derrière les crêtes, puis monte de plus en plus vite
    const top = front < 0.15 ? lerp(-0.12, 0.12, front / 0.15) : front < 0.5 ? lerp(0.12, 0.4, (front - 0.15) / 0.35) : lerp(0.4, 1.5, clamp((front - 0.5) / 0.4, 0, 1));
    this.mesh.position.copyFrom(p);
    this.mesh.scaling.setAll(lerp(5200, 2300, near)); // les montagnes plus proches restent devant
    this.material.setFloat("top", top);
    this.material.setFloat("near", near);
    this.material.setFloat("time", this.time);
    this.material.setFloat("closed", closed);
    this.material.setColor3("fog", fog);
  }
}
