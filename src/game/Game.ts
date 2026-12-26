import {
  AbstractEngine,
  AbstractMesh,
  Color3,
  Matrix,
  Mesh,
  MeshBuilder,
  StandardMaterial as StdMat,
  Scene,
  ShadowGenerator,
  StandardMaterial,
  Vector3,
} from "@babylonjs/core";
import { Sound } from "../audio/Sound";
import { DEV_TOOLS } from "../debug/devTools";
import { Hud } from "../ui/Hud";
import { CABIN_ENTRY, inCabin, STOVE, type Cabin } from "./cabin";
import { Campfire, FireLight } from "./Campfire";
import { DayNight } from "./DayNight";
import { Footprints } from "./Footprints";
import { buildInteractables, type Interactable } from "./Interactables";
import { IsoCamera } from "./IsoCamera";
import { Navigator } from "./Navigator";
import { Player } from "./Player";
import { SAVE_VERSION, type SaveData } from "./Save";
import { Snow } from "./Snow";
import { Story } from "./Story";
import { maxWood, Survival, type Gauge } from "./Survival";
import { CABIN_FIRE, CAMP, CLEARING, distanceToTrail, FOREST, Terrain } from "./terrain";
import { Flare, Torch, TORCH_RADIUS } from "./Tools";
import { clamp, radialTexture } from "./util";
import { BITE_DAMAGE, WolfPack, type PackEvents, type Wolf } from "./Wolves";
import { buildWorld, type Collider, type Tree } from "./world";

const MOVE_KEYS: Record<string, [number, number]> = {
  KeyW: [0, 1], ArrowUp: [0, 1],
  KeyS: [0, -1], ArrowDown: [0, -1],
  KeyA: [-1, 0], ArrowLeft: [-1, 0],
  KeyD: [1, 0], ArrowRight: [1, 0],
};

/** Un petit objet (fagot, églantier) se clique aussi juste à côté, à cette distance en pixels. */
const CLICK_MARGIN = 16;
const HIGHLIGHT = new Color3(1, 0.45, 0.05);

/** Près du feu, la partie s'enregistre toutes les SAVE_EVERY secondes ; on ne l'affiche pas plus souvent que SAVE_NOTICE. */
const SAVE_EVERY = 10;
const SAVE_NOTICE = 45;

/** Le soleil ne projette que les ombres à cette distance d'Henri : tout ce que l'écran peut montrer. */
const SHADOW_DISTANCE = 62;

/** Lieux dont la découverte s'annonce une seule fois par partie. */
const PLACES: { id: string; text: string; near: (x: number, z: number) => boolean }[] = [
  { id: "traces", text: "Des traces de raquettes. Quelqu'un est passé par ici.", near: (x, z) => distanceToTrail(x, z) < 2.5 },
  { id: "foret", text: "La forêt noire. Les traces continuent entre les sapins.", near: (x, z) => Math.hypot(x - FOREST.x, z - FOREST.z) < FOREST.r - 2 },
  { id: "cabane", text: "Une cabane de trappeur, avec un foyer devant la porte.", near: (x, z) => Math.hypot(x - CLEARING.x, z - CLEARING.z) < CLEARING.r + 1 },
];

const SLEEP_SPEED = 40; // le temps passe 40 fois plus vite pendant le sommeil
/** De la plus grave à la moins grave : c'est l'ordre d'affichage quand plusieurs alertes tombent ensemble. */
const WARNINGS: Record<Gauge, string> = {
  health: "Henri est au bord de l'épuisement.",
  warmth: "Henri grelotte. Il lui faut un feu.",
  food: "Henri a faim.",
  energy: "Henri tombe de fatigue.",
};

export class Game {
  readonly scene: Scene;
  private cam: IsoCamera;
  private terrain: Terrain;
  private dayNight: DayNight;
  private player: Player;
  /** Foyers du monde : le camp de l'épave, puis celui de la cabane. */
  private fires: Campfire[];
  private fireLight: FireLight;
  /** Foyer que la lumière éclaire, et temps écoulé pour la faire vaciller. */
  private litFire: Campfire | null = null;
  private flicker = 0;
  /** Rang du dernier foyer où Henri s'est réchauffé : il y reprend après sa mort. */
  private lastFire = 0;
  private found = new Set<string>();
  private snow: Snow;
  private prints: Footprints;
  /** Ce qui peut cacher Henri : sapins et cabane. */
  private occluders: Tree[];
  private colliders: Collider[];
  /** Obstacles d'Henri et de Vasile (la porte n'en est un que fermée à clé), et des loups (toujours). */
  private walkColliders: Collider[] = [];
  private wolfColliders: Collider[] = [];
  private nav = new Navigator();
  private cabin: Cabin;
  private story: Story;
  /** Henri est dans la cabane. */
  private inside = false;
  private sunShadow: ShadowGenerator;
  private casters: AbstractMesh[];
  /** Où se trouvait Henri quand la liste des ombres a été refaite. */
  private shadowCenter: Vector3 | null = null;
  private marker: Mesh;
  private markerLife = 0;

  readonly survival = new Survival();
  private hud = new Hud();
  private items: Interactable[];
  private meshToItem = new Map<AbstractMesh, Interactable>();
  private pending: Interactable | null = null;
  private warned = new Set<Gauge>();

  private keys = new Set<string>();
  private pointerHeld = false;
  /** Position de la souris sur le canevas, et objet cliquable qu'elle survole. */
  private mouse: { x: number; y: number } | null = null;
  private hovered: Interactable | null = null;
  private started = false;
  private fast = false;
  private sleeping = false;
  private sleptHours = 0;
  private dead = false;

  readonly sound = new Sound();
  private pack: WolfPack;
  private torch: Torch;
  private flare: Flare;
  /** Numéro de la nuit où la meute est déjà apparue. */
  private nightSpawned = -1;
  private spawnAt = Infinity;
  private nextHowlAt = Infinity;
  /** Heure absolue jusqu'à laquelle les loups ont peur (fusée, réveil). */
  private scaredUntil = 0;
  private metWolves = false;
  private bitten = false;

  /** Secondes avant la prochaine sauvegarde, et avant de pouvoir l'afficher de nouveau. */
  private saveIn = 0;
  private noticeIn = 0;
  private saveFailed = false;

  private clockEl = document.getElementById("clock")!;
  private vignetteEl = document.getElementById("vignette")!;
  private lastClock = "";
  private keyLabel = (_code: string, fallback: string) => fallback;

  constructor(
    engine: AbstractEngine,
    private canvas: HTMLCanvasElement,
    /** Enregistre la partie ; renvoie false en cas d'échec. */
    private onSave: (data: SaveData) => Promise<boolean>,
  ) {
    const scene = (this.scene = new Scene(engine));
    scene.skipPointerMovePicking = true;

    this.cam = new IsoCamera(scene, engine);
    this.dayNight = new DayNight(scene);
    this.terrain = new Terrain(scene);
    const world = buildWorld(scene, this.terrain);
    this.casters = world.casters;
    this.occluders = [
      ...world.trees,
      ...world.forestTrees,
      { mesh: world.cabin.meshes[0], parts: world.cabin.meshes, x: world.cabin.position.x, z: world.cabin.position.z, scale: 1.8, width: 4.5, fade: 1 },
    ];
    this.colliders = world.colliders;
    this.cabin = world.cabin;

    const particleTex = radialTexture(scene, "soft");
    this.fires = [
      new Campfire(scene, this.terrain, { ...CAMP, fuel: 60, wake: { x: CAMP.x + 2.2, z: CAMP.z + 1.2 } }, particleTex),
      // Éteints : à Henri d'apporter du bois au premier, Vasile allume le second
      new Campfire(scene, this.terrain, { ...CABIN_FIRE, fuel: 0, wake: { x: CABIN_FIRE.x + 2.2, z: CABIN_FIRE.z + 1.2 } }, particleTex),
      new Campfire(scene, this.terrain, { ...STOVE, fuel: 0, stove: true, wake: { x: STOVE.x, z: STOVE.z - 1.6 } }, particleTex),
    ];
    for (const f of this.fires) this.colliders.push({ x: f.position.x, z: f.position.z, r: f.place.stove ? 0.55 : 0.75 });
    this.player = new Player(scene, this.terrain, 3.5, 2);
    this.prints = new Footprints(scene, this.terrain);
    this.snow = new Snow(scene, particleTex);

    this.items = buildInteractables(scene, this.terrain, world, this.fires);
    for (const i of this.items) for (const m of i.meshes) this.meshToItem.set(m, i);
    this.wolfColliders = [...this.colliders, ...this.cabin.doorColliders];
    this.setWalkColliders(this.wolfColliders);
    this.story = new Story(scene, this.terrain, this.nav, {
      henri: this.player,
      fallAsleep: () => this.fallAsleep(),
      wakeUp: () => (this.sleeping = false),
      tendStove: (fuel) => (this.stove.fuel = Math.max(this.stove.fuel, fuel)),
      passHours: (hours) => this.passHours(hours),
      thump: () => this.sound.log(),
      say: (text, seconds) => this.hud.say(text, seconds),
      openCabin: () => this.openCabin(),
      bushNear: (p) => this.items.some((i) => i.kind === "bush" && i.available && Vector3.Distance(i.position, p) < 5),
    });

    // Le corps de Vasile : l'histoire le rend disponible, à sa place
    const body: Interactable = { kind: "body", position: this.story.figure.position, reach: 1.7, meshes: this.story.figure.meshes, available: false, respawnAt: Infinity };
    this.items.push(body);
    for (const m of body.meshes) this.meshToItem.set(m, body);

    // Ombres : le soleil le jour, le feu la nuit. Jamais les deux en même temps.
    this.sunShadow = new ShadowGenerator(2048, this.dayNight.sun);
    this.sunShadow.usePercentageCloserFiltering = true;
    this.sunShadow.bias = 0.001;
    this.sunShadow.normalBias = 0.02;
    this.fireLight = new FireLight(scene);
    this.updateFireLight(0, 1);
    this.updateShadowCasters();

    // Repère de destination au clic
    this.marker = MeshBuilder.CreateTorus("marker", { diameter: 0.6, thickness: 0.05, tessellation: 20 }, scene);
    const markerMat = new StandardMaterial("markerMat", scene);
    markerMat.emissiveColor = new Color3(1, 0.95, 0.85);
    markerMat.disableLighting = true;
    this.marker.material = markerMat;
    this.marker.isPickable = false;
    this.marker.setEnabled(false);

    this.pack = new WolfPack(scene, this.terrain);
    this.torch = new Torch(scene, this.player.root, particleTex);
    this.flare = new Flare(scene, particleTex);
    // Hémisphère, soleil, feu, torche et fusée peuvent éclairer en même temps.
    for (const m of scene.materials) if (m instanceof StdMat) m.maxSimultaneousLights = 6;

    this.bindInput();
    this.setupHint();
    document.getElementById("death")!.addEventListener("click", () => this.respawn());
  }

  /** Commence une partie, ou reprend celle qui est donnée. */
  start(save: SaveData | null = null) {
    if (save) this.restore(save);
    this.started = true;
    this.sound.unlock();
    this.canvas.focus();
    if (save) this.hud.say("Henri reprend ses esprits près du feu.");
    else {
      this.hud.say("Le blizzard s'est calmé. Il faudra garder ce feu en vie toute la nuit.", 6);
      this.save();
    }
  }

  // ---------------------------------------------------------------- sauvegarde

  /** Le foyer le plus proche d'Henri : le seul qui compte pour lui, car les foyers sont loin les uns des autres. */
  private get fire(): Campfire {
    if (this.inside) return this.stove; // les murs séparent le poêle des feux du dehors
    const d = (f: Campfire) => Math.hypot(f.position.x - this.player.position.x, f.position.z - this.player.position.z);
    return this.fires.filter((f) => !f.place.stove).reduce((a, b) => (d(b) < d(a) ? b : a));
  }

  private get stove() {
    return this.fires[this.fires.length - 1];
  }

  /** Henri ne peut rien faire : il dort, il est mort, ou l'histoire tient la scène. */
  private get idle() {
    return this.sleeping || this.dead || this.story.busy;
  }

  private setWalkColliders(colliders: Collider[]) {
    this.walkColliders = colliders;
    this.nav.setObstacles(colliders);
  }

  /** Vasile ouvre sa porte et allume le poêle. */
  private openCabin() {
    this.cabin.unlocked = true;
    this.setWalkColliders(this.colliders);
    this.stove.fuel = Math.max(this.stove.fuel, 80);
  }

  /** Mène Henri vers un point, en contournant ce qui barre la route. */
  private walkTo(p: Vector3) {
    this.player.follow(this.nav.path(this.player.position, p));
  }

  private updateCabin(dt: number) {
    const { x, z } = this.player.position;
    this.inside = inCabin(x, z);
    const v = this.story.present ? this.story.figure.position : null;
    const atDoor = (p: { x: number; z: number } | null) => !!p && Math.hypot(p.x - CABIN_ENTRY.x, p.z - CABIN_ENTRY.z + 1) < 1.8;
    this.cabin.update(dt, this.inside, this.cam.forwardXZ(), atDoor({ x, z }) || atDoor(v));
    for (const i of this.items) {
      if (i.kind === "meal") i.available = this.story.mealReady;
      if (i.kind === "body") i.available = this.story.bodyHere;
    }
  }

  private updateFireLight(dt: number, daylight: number) {
    const near = this.fire;
    if (near !== this.litFire) {
      this.litFire = near;
      this.fireLight.moveTo(near, [
        ...this.casters.filter((m) => Vector3.Distance(m.position, near.position) < 20),
        ...this.player.meshes,
        ...this.story.meshes,
      ]);
    }
    this.flicker += dt;
    this.fireLight.update(near, this.flicker, daylight);
  }

  /** Refait la liste des ombres quand Henri a marché : tout le monde à la fois serait lent et flou. */
  private updateShadowCasters() {
    const p = this.player.position;
    if (this.shadowCenter && Vector3.Distance(p, this.shadowCenter) < 6) return;
    this.shadowCenter = p.clone();
    this.sunShadow.getShadowMap()!.renderList = [
      ...this.casters.filter((m) => Math.hypot(m.position.x - p.x, m.position.z - p.z) < SHADOW_DISTANCE),
      ...this.player.meshes,
      ...this.story.meshes,
    ];
  }

  private updateDiscoveries() {
    const { x, z } = this.player.position;
    for (const place of PLACES) {
      if (this.found.has(place.id) || !place.near(x, z)) continue;
      this.found.add(place.id);
      if (!this.story.present) this.hud.say(place.text); // ne pas couper la parole à Vasile
    }
  }

  /** Un feu allumé assez proche pour réchauffer Henri : c'est là que la partie s'enregistre. */
  private updateSave(dt: number) {
    this.saveIn -= dt;
    this.noticeIn -= dt;
    if (this.saveIn > 0 || this.sleeping || this.story.busy || this.survival.dead || this.fire.heatAt(this.player.position) <= 0) return;
    this.save();
  }

  private save() {
    this.saveIn = SAVE_EVERY;
    const notice = this.noticeIn <= 0;
    if (notice) this.noticeIn = SAVE_NOTICE;
    void this.onSave(this.snapshot()).then((ok) => {
      if (ok && notice) this.hud.saved();
      if (!ok && !this.saveFailed) this.hud.say("Ce navigateur refuse d'enregistrer la partie.", 6);
      this.saveFailed = !ok;
    });
  }

  private snapshot(): SaveData {
    const s = this.survival;
    const packGone = !this.pack.active || this.pack.wolves.every((w) => w.state === "flee");
    return {
      version: SAVE_VERSION,
      day: this.dayNight.day,
      time: this.dayNight.time,
      player: { x: this.player.position.x, z: this.player.position.z },
      gauges: { warmth: s.warmth, food: s.food, energy: s.energy, health: s.health },
      inventory: { ...s.inventory },
      fuels: this.fires.map((f) => f.fuel),
      lastFire: this.lastFire,
      torchHours: this.torch.hoursLeft,
      items: this.items.map(({ available, respawnAt }) => ({ available, respawnAt })),
      packGoneNight: packGone ? this.nightSpawned : -1,
      metWolves: this.metWolves,
      bitten: this.bitten,
      found: [...this.found],
      story: this.story.save(),
    };
  }

  /** Une partie enregistrée dans un monde aux objets différents ne peut pas être reprise. */
  canRestore(d: SaveData) {
    return d.items.length === this.items.length;
  }

  private restore(d: SaveData) {
    this.dayNight.day = d.day;
    this.dayNight.time = d.time;
    this.player.teleport(d.player.x, d.player.z);
    this.inside = inCabin(d.player.x, d.player.z);
    this.cam.snapTo(this.player.position);
    Object.assign(this.survival, d.gauges);
    Object.assign(this.survival.inventory, d.inventory);
    this.fires.forEach((f, i) => (f.fuel = d.fuels[i]));
    this.lastFire = d.lastFire;
    this.found = new Set(d.found);
    const stoveFuel = d.fuels[d.fuels.length - 1];
    this.story.restore(d.story);
    this.stove.fuel = stoveFuel; // rouvrir la cabane ne regarnit pas le poêle
    if (d.torchHours > 0) this.torch.ignite(d.torchHours);
    this.items.forEach((item, i) => {
      Object.assign(item, d.items[i]);
      this.showItem(item);
    });
    this.nightSpawned = d.packGoneNight;
    this.metWolves = d.metWolves;
    this.bitten = d.bitten;
  }

  onResize() {
    this.cam.updateOrtho();
  }

  /** Heure absolue de jeu, pour les réapparitions. */
  private get now() {
    return this.dayNight.day * 24 + this.dayNight.time;
  }

  /** Horloge figée : seul simulate() fait avancer le jeu (tests automatiques). */
  paused = false;

  update(dtRaw: number) {
    if (!this.paused) this.simulate(dtRaw);
    this.scene.render();
  }

  /** Fait avancer toute la logique du jeu, sans dessiner. */
  simulate(dtRaw: number) {
    const dt = Math.min(dtRaw, 0.1);
    const running = this.started && !this.dead;
    const speed = this.sleeping ? SLEEP_SPEED : this.fast ? 10 : 1;
    const gameHours = running && !this.story.busy ? (dt * speed * 24) / this.dayNight.secondsPerDay : 0;
    this.dayNight.addHours(gameHours);
    const env = this.dayNight.update(this.cam.radius, this.player.position);

    this.dayNight.sun.shadowEnabled = env.sunUp && env.daylight > 0.5;
    this.updateShadowCasters();
    this.fireLight.light.shadowEnabled = !this.dayNight.sun.shadowEnabled && this.fire.strength > 0;

    let moved = 0;
    if (running && !this.idle) {
      const speedFactor = this.survival.exhausted ? 0.6 : 1;
      moved = this.player.update(dt, this.keyboardDirection(), this.walkColliders, speedFactor);
      if (!this.inside) this.prints.advance(this.player.position.x, this.player.position.z, this.player.facing, moved);
      this.checkPendingInteraction();
      this.updateDiscoveries();
    }

    if (running) {
      this.updateCabin(dt);
      const awake = !this.sleeping && !this.survival.dead;
      this.story.update(dt, {
        hours: gameHours, day: this.dayNight.day, time: this.dayNight.time,
        ready: awake, sleeping: this.sleeping, inside: this.inside, colliders: this.walkColliders,
      });
      for (const f of this.fires) f.burn(gameHours);
      if (this.fire.heatAt(this.player.position) > 0) this.lastFire = this.fires.indexOf(this.fire);
      this.updateWolves(dt, env.daylight);
      if (this.torch.update(dt, gameHours, env.daylight)) this.hud.say("La torche s'éteint.");
      this.survival.update(gameHours, {
        heat: Math.max(this.fire.heatAt(this.player.position), this.torch.lit ? 0.15 : 0),
        daylight: env.daylight,
        moving: moved > 0.001,
        sleeping: this.sleeping,
      });
      if (this.sleeping) this.updateSleep(gameHours, env.daylight);
      this.checkWarnings();
      this.respawnItems();
      if (this.survival.dead) this.die();
      this.updateSave(dt);
    }

    this.cam.update(dt, this.player.position);
    for (const f of this.fires) f.update();
    this.updateFireLight(dt, env.daylight);
    this.flare.update(dt);
    const fireDist = Vector3.Distance(this.player.position, this.fire.position);
    this.sound.update(dt, this.fire.strength * clamp(1 - fireDist / 12, 0, 1), 1 - env.daylight);
    this.snow.update(this.player.position, env.daylight);
    this.fadeOccludingTrees(dt);
    this.updateMarker(dt);
    this.updateHud(dt, env.daylight);
  }

  // ---------------------------------------------------------------- actions

  private nearestItem(available = true): Interactable | null {
    let best: Interactable | null = null;
    let bestD = Infinity;
    for (const i of this.items) {
      if (i.available !== available || (i.kind === "cabin" && this.cabin.unlocked)) continue;
      const d = Math.hypot(i.position.x - this.player.position.x, i.position.z - this.player.position.z);
      if (d <= i.reach && d < bestD) {
        best = i;
        bestD = d;
      }
    }
    return best;
  }

  private interact(item: Interactable | null = this.nearestItem()) {
    if (this.idle) return;
    if (!item) return this.sayIfSpent(this.nearestItem(false));
    const inv = this.survival.inventory;
    switch (item.kind) {
      case "wood":
        if (inv.wood >= maxWood(inv)) return this.hud.reply("Henri ne peut pas porter plus de bois.");
        inv.wood++;
        this.sound.pickUp();
        this.hud.gain("+1 bois", this.toScreen(this.player.position, 2.1));
        this.hide(item, 24);
        break;
      case "bush":
        inv.berries += 3;
        this.sound.pickUp();
        this.hide(item, 48);
        this.hud.say("Quelques cynorhodons gelés. Mieux que rien.");
        break;
      case "wreck":
        inv.rations += 3;
        inv.flares += 2;
        item.available = false;
        this.hud.say("Trois rations et le pistolet lance-fusées, avec deux fusées.", 5);
        break;
      case "fire": {
        if (inv.wood <= 0) return this.hud.reply("Henri n'a pas de bois sec.");
        const fuelBefore = this.fire.fuel;
        const wasOut = fuelBefore <= 0;
        if (!this.fire.addWood()) return this.hud.reply("Le feu est bien nourri.");
        inv.wood--;
        this.sound.log();
        this.hud.gain(`Feu +${Math.round(this.fire.fuel - fuelBefore)} %`, this.toScreen(this.player.position, 2.1));
        if (wasOut) this.hud.say("Le feu repart.");
        if (this.inside) this.story.stir();
        break;
      }
      case "meal":
        this.survival.food = Math.min(100, this.survival.food + 50);
        this.survival.warmth = Math.min(100, this.survival.warmth + 15);
        this.sound.pickUp();
        this.story.eatMeal();
        break;
      case "body":
        if (!this.story.searched) {
          inv.bag = true;
          this.sound.pickUp();
          this.story.search();
        } else if (this.dayNight.daylight < 0.3) this.hud.reply("Pas dehors en pleine nuit. L'enterrer attendra le jour.");
        else this.story.startBurial();
        break;
      case "cabin":
        if (this.cabin.unlocked) break;
        this.hud.reply("Henri frappe. Personne ne répond, et la porte est verrouillée.");
        break;
    }
  }

  /** Un églantier déjà cueilli ou l'épave déjà fouillée : le dire plutôt que de rester muet. */
  private sayIfSpent(item: Interactable | null) {
    if (item?.kind === "bush") this.hud.reply("Il n'y a plus rien à cueillir ici.");
    if (item?.kind === "wreck") this.hud.reply("Henri a déjà fouillé l'épave.");
  }

  /** Masque un objet ramassé ; il réapparaît après `hours` heures de jeu. */
  private hide(item: Interactable, hours: number) {
    item.available = false;
    item.respawnAt = this.now + hours;
    this.showItem(item);
  }

  /** Montre ou masque un objet selon sa disponibilité : un fagot disparaît, un églantier perd ses fruits, l'épave reste. */
  private showItem(item: Interactable) {
    // meshes[0] : le fagot, ou les fruits de l'églantier
    if (item.kind === "wood" || item.kind === "bush") item.meshes[0].setEnabled(item.available);
  }

  private respawnItems() {
    for (const i of this.items) {
      if (i.available || i.respawnAt > this.now || i.kind === "wreck") continue;
      const d = Math.hypot(i.position.x - this.player.position.x, i.position.z - this.player.position.z);
      if (d < 10) continue; // pas sous les yeux du joueur
      i.available = true;
      this.showItem(i);
    }
  }

  private eat() {
    if (this.idle) return;
    const s = this.survival;
    if (s.food >= 98) return this.hud.reply("Henri n'a pas faim.");
    const what = s.eat();
    this.hud.reply(what ? `Henri mange ${what}.` : "Il n'y a plus rien à manger.");
  }

  private trySleep() {
    if (this.idle) return;
    if (this.fire.dying && this.fire.heatAt(this.player.position) > 0) return this.hud.say("Le feu est trop faible pour dormir.");
    if (this.fire.heatAt(this.player.position) <= 0)
      return this.hud.reply(this.fire.fuel > 0 ? "Pas question de dormir loin du feu." : "Dormir sans feu, c'est ne pas se réveiller.");
    if (this.survival.energy > 85) return this.hud.reply("Henri n'a pas sommeil.");
    this.fallAsleep();
  }

  private fallAsleep() {
    this.sleeping = true;
    this.sleptHours = 0;
    this.player.moveTarget = null;
    this.pending = null;
  }

  /** Des heures de travail pendant un écran noir : le temps, les feux et les forces d'Henri avancent d'un coup. */
  private passHours(hours: number) {
    this.dayNight.addHours(hours);
    for (const f of this.fires) f.burn(hours);
    this.survival.energy = Math.max(5, this.survival.energy - 15);
    this.survival.food = Math.max(5, this.survival.food - 8);
  }

  private updateSleep(hours: number, daylight: number) {
    this.sleptHours += hours;
    const s = this.survival;
    if (this.fire.dying) return this.wake("Le froid réveille Henri : le feu va s'éteindre.");
    if (s.warmth < 15) return this.wake("Le froid réveille Henri. Le feu s'est éteint ?");
    if (s.energy >= 99 && (daylight > 0.3 || this.sleptHours >= 9)) this.wake("Henri se réveille, engourdi.");
  }

  private wake(message: string) {
    this.sleeping = false;
    this.saveIn = 0; // la nuit passée est enregistrée tout de suite
    this.hud.say(message);
  }

  private die() {
    this.dead = true;
    this.sleeping = false;
    this.pending = null;
    this.hud.setDead(true);
  }

  private respawn() {
    if (!this.dead) return;
    this.dead = false;
    this.survival.reset();
    this.warned.clear();
    const fire = this.fires[this.lastFire];
    fire.fuel = Math.max(fire.fuel, 40);
    this.scaredUntil = this.now + 1;
    this.pack.scareAll();
    this.player.teleport(fire.place.wake.x, fire.place.wake.z);
    this.hud.setDead(false);
    this.hud.say("Henri reprend ses esprits près du feu.");
  }

  private checkWarnings() {
    if (this.sleeping || this.story.busy) return; // l'alerte attend le réveil
    const s = this.survival;
    for (const g of Object.keys(WARNINGS) as Gauge[]) {
      if (s[g] < 25 && !this.warned.has(g)) {
        this.warned.add(g);
        this.hud.warn(WARNINGS[g], () => s[g] <= 35);
      } else if (s[g] > 35) this.warned.delete(g);
    }
  }

  private checkPendingInteraction() {
    const p = this.pending;
    if (!p) return;
    const d = Math.hypot(p.position.x - this.player.position.x, p.position.z - this.player.position.z);
    if (d <= p.reach) {
      this.player.moveTarget = null;
      this.pending = null;
      this.interact(p);
    } else if (!this.player.moveTarget) {
      this.pending = null; // bloqué en chemin
      this.hud.reply("Henri n'arrive pas à l'atteindre d'ici.");
    }
  }

  // ---------------------------------------------------------------- loups

  /** Rayon que la lumière du feu interdit aux loups (0 si le feu est éteint). */
  private get fireRadius() {
    const s = this.fire.strength;
    return s > 0 ? 3 + 5 * s : 0;
  }

  private updateWolves(dt: number, daylight: number) {
    const now = this.now;
    const nightId = this.dayNight.time >= 12 ? this.dayNight.day : this.dayNight.day - 1;
    const dark = daylight < 0.25;

    if (!dark) this.spawnAt = Infinity;
    else if (this.nightSpawned !== nightId) {
      if (this.spawnAt === Infinity) this.spawnAt = now + 0.5 + Math.random() * 1.5;
      if (now >= this.spawnAt) this.spawnPack(nightId);
    }

    if (this.pack.active && dark && now >= this.nextHowlAt) {
      const w = this.pack.howler();
      if (w) this.howlFrom(w.position, 1 + Math.floor(Math.random() * 2));
      this.nextHowlAt = now + 1.5 + Math.random() * 2;
    }
    if (!this.pack.active) return;

    const p = this.player.position;
    const fireR = this.fireRadius;
    const nearFire = fireR > 0 && Math.hypot(p.x - this.fire.position.x, p.z - this.fire.position.z) < fireR;
    const ctx = {
      player: p,
      playerSafe: this.torch.lit || nearFire || this.inside,
      fire: this.fire.position,
      fireRadius: fireR,
      torchRadius: this.torch.lit ? TORCH_RADIUS : 0,
      scared: daylight > 0.4 || now < this.scaredUntil,
      sleeping: this.sleeping,
    };
    const ev: PackEvents = {
      onGrowl: (w) => {
        const { pan, vol } = this.spatial(w.position);
        this.sound.growl(pan, vol);
      },
      onBite: (w) => this.bite(w),
      onYelp: (w) => {
        const { pan, vol } = this.spatial(w.position);
        this.sound.yelp(pan, vol * 0.6);
      },
    };
    // Pendant le sommeil le temps file : les loups vivent plus vite eux aussi.
    const steps = this.sleeping ? 6 : 1;
    for (let i = 0; i < steps; i++) this.pack.update(dt, ctx, this.wolfColliders, ev, 1 - daylight);
  }

  private spawnPack(nightId: number) {
    this.nightSpawned = nightId;
    this.spawnAt = Infinity;
    const count = Math.min(4, 1 + nightId); // 2 loups la première nuit, jusqu'à 4
    const c = this.pack.spawn(count, this.player.position, this.fire.position, this.fireRadius);
    this.howlFrom(c, count);
    this.nextHowlAt = this.now + 1.5 + Math.random() * 1.5;
    if (!this.metWolves) {
      this.metWolves = true;
      this.hud.say("Des loups. Il ne faut pas s'éloigner du feu.", 5);
    }
  }

  private bite(w: Wolf) {
    this.survival.hurt(BITE_DAMAGE);
    this.hud.hurt();
    const { pan } = this.spatial(w.position);
    this.sound.snarl(pan);
    if (this.sleeping) {
      this.sleeping = false;
      this.hud.say("Un loup ! Henri se réveille en sursaut.");
    } else if (!this.bitten) {
      this.hud.say("Un loup a mordu Henri ! Vite, près du feu.");
    }
    this.bitten = true;
  }

  /** Position sonore et visuelle d'une source par rapport à Henri et à la caméra. */
  private spatial(pos: Vector3) {
    const p = this.player.position;
    const rx = pos.x - p.x;
    const rz = pos.z - p.z;
    const f = this.cam.forwardXZ();
    const r = Vector3.Cross(Vector3.Up(), f);
    const side = rx * r.x + rz * r.z;
    const ahead = rx * f.x + rz * f.z;
    const d = Math.hypot(rx, rz);
    return {
      pan: clamp(side / 14, -1, 1),
      vol: clamp(1.2 - d / 30, 0.15, 1),
      screenAngle: Math.atan2(-ahead, side),
    };
  }

  private howlFrom(pos: Vector3, voices: number) {
    const { pan, vol, screenAngle } = this.spatial(pos);
    for (let i = 0; i < voices; i++) {
      this.sound.howl(pan + (Math.random() - 0.5) * 0.3, vol, i * 0.7 + Math.random() * 0.3, 0.88 + Math.random() * 0.25);
    }
    this.hud.showHowl(screenAngle);
  }

  private lightTorch() {
    if (this.idle) return;
    if (this.torch.lit) return this.hud.reply("La torche brûle déjà.");
    const d = Vector3.Distance(this.player.position, this.fire.position);
    if (this.fire.strength <= 0 || d > 2.2) return this.hud.reply("Il faut allumer la torche au feu.");
    if (this.survival.inventory.wood <= 0) return this.hud.reply("Henri n'a pas de branche à allumer.");
    this.survival.inventory.wood--;
    this.torch.ignite();
    this.hud.reply("Henri allume une torche.");
  }

  private fireFlare() {
    if (this.idle || this.flare.active) return;
    const inv = this.survival.inventory;
    if (inv.flares <= 0) return this.hud.say("Plus de fusées.");
    inv.flares--;
    this.flare.fire(this.player.position);
    this.sound.flare();
    this.scaredUntil = this.now + 2;
    if (this.pack.active) {
      this.pack.scareAll();
      this.hud.say("La fusée embrase la nuit. Les loups détalent.");
    } else this.hud.say("La fusée embrase la nuit.");
  }

  // ---------------------------------------------------------------- interface

  private updateHud(dt: number, daylight: number) {
    const s = this.survival;
    this.hud.setGauges({ warmth: s.warmth, food: s.food, energy: s.energy, health: s.health });
    this.hud.setInventory(s.inventory, this.torch.hoursLeft * 60);
    const nearFire = Vector3.Distance(this.player.position, this.fire.position) < 8;
    this.hud.setFireFuel(this.fire.fuel, nearFire && this.started);
    this.hud.setSleeping(this.sleeping, this.dayNight.clock);
    this.hud.setPrompt(this.started && !this.idle ? this.promptText() : null);
    this.hud.setDrowsy(this.inside && !this.sleeping && !this.dead ? this.story.drowsy : 0);
    this.hud.setBlack(this.story.blackText);
    this.updateSpeech();
    this.hud.setFight(this.story.fighting ? this.story.grip : null, `${this.keyLabel("KeyF", "F")}, vite : atteindre le couteau`);
    this.hud.update(dt);
    this.updateHover();

    const clock = this.dayNight.clock;
    if (clock !== this.lastClock) {
      this.clockEl.textContent = clock;
      this.lastClock = clock;
    }
    this.vignetteEl.style.opacity = String(0.35 + (1 - daylight) * 0.5);
  }

  private promptText(): string | null {
    const item = this.nearestItem();
    if (!item) return null;
    const F = this.keyLabel("KeyF", "F");
    const V = this.keyLabel("KeyV", "V");
    switch (item.kind) {
      case "wood":
        return this.survival.inventory.wood < maxWood(this.survival.inventory) ? `${F} : ramasser du bois` : "Impossible de porter plus de bois";
      case "bush":
        return `${F} : cueillir des cynorhodons`;
      case "wreck":
        return `${F} : fouiller l'épave`;
      case "cabin":
        return `${F} : frapper à la porte`;
      case "meal":
        return `${F} : partager la soupe`;
      case "body":
        return this.story.searched ? `${F} : enterrer Vasile` : `${F} : fouiller Vasile`;
      case "fire": {
        // Ne proposer que ce qui marchera vraiment
        const wood = this.survival.inventory.wood > 0;
        if (this.fire.fuel <= 0) return wood ? `${F} : rallumer le feu` : "Il faut du bois pour rallumer le feu";
        const parts: string[] = [];
        if (this.fire.fuel >= 95) parts.push("Le feu est bien nourri"); // même seuil que Campfire.addWood
        else parts.push(wood ? `${F} : ajouter une bûche` : "Il faut du bois pour le feu");
        if (wood && !this.torch.lit) parts.push(`${this.keyLabel("KeyG", "G")} : torche`);
        if (this.survival.energy <= 85 && !this.fire.dying) parts.push(`${V} : dormir`); // même règle que trySleep
        return parts.join(" · ");
      }
    }
  }

  // ---------------------------------------------------------------- entrées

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
    this.pending = null;
    const f = this.cam.forwardXZ();
    const r = Vector3.Cross(Vector3.Up(), f);
    return f.scale(y).add(r.scale(x)).normalize();
  }

  /** Position à l'écran (pixels CSS) d'un point du monde, relevé de `height`. */
  /** La bulle suit celui qui parle, sans cacher Henri. */
  private updateSpeech() {
    const line = this.started && !this.sleeping && !this.dead ? this.story.speech : null;
    if (!line) return this.hud.setSpeech(null);
    const p = this.story.figure.position;
    this.scene.updateTransformMatrix(true); // la caméra vient de bouger : sans cela, la bulle a une image de retard
    this.hud.setSpeech(line, this.toScreen(p, 1.9), this.toScreen(p), this.toScreen(this.player.position, 1.9));
  }

  private toScreen(p: Vector3, height = 0) {
    const viewport = this.cam.camera.viewport.toGlobal(this.canvas.clientWidth, this.canvas.clientHeight);
    return Vector3.Project(p.add(new Vector3(0, height, 0)), Matrix.Identity(), this.scene.getTransformMatrix(), viewport);
  }

  /** Objet sous la souris, même épuisé ; à défaut, le petit objet le plus proche du curseur. */
  private itemAt(px: number, py: number): Interactable | null {
    const pick = this.scene.pick(px, py, (m) => {
      const item = m.isEnabled() && m.isVisible && this.meshToItem.get(m);
      return !!item && !(item.kind === "body" && !item.available) && !(this.inside && item.kind === "cabin");
    });
    if (pick?.pickedMesh) return this.meshToItem.get(pick.pickedMesh)!;
    let best: Interactable | null = null;
    let bestD = CLICK_MARGIN;
    for (const i of this.items) {
      if (i.kind !== "bush" && !(i.kind === "wood" && i.available)) continue;
      const s = this.toScreen(i.position);
      const d = Math.hypot(s.x - px, s.y - py);
      if (d < bestD) {
        best = i;
        bestD = d;
      }
    }
    return best;
  }

  /** Curseur en forme de main et objet éclairci quand un clic déclencherait une action. */
  private updateHover() {
    const active = this.mouse && this.started && !this.idle;
    const under = active ? this.itemAt(this.mouse!.x, this.mouse!.y) : null;
    const item = under?.available ? under : null;
    if (item === this.hovered) return;
    for (const m of this.hovered?.meshes ?? []) m.renderOverlay = false;
    for (const m of item?.meshes ?? []) {
      m.overlayColor = HIGHLIGHT;
      m.overlayAlpha = 0.5;
      m.renderOverlay = true;
    }
    this.hovered = item;
    this.canvas.style.cursor = item ? "pointer" : "";
  }

  private onPointer(px: number, py: number, isPress: boolean) {
    if (this.idle) return;
    const item = isPress ? this.itemAt(px, py) : null;
    if (item?.kind === "cabin" && this.cabin.unlocked) {
      const entry = new Vector3(CABIN_ENTRY.x, this.player.position.y, CABIN_ENTRY.z);
      this.pending = null;
      this.pointerHeld = false;
      this.walkTo(entry);
      return this.showMarker(entry);
    }
    if (item?.available) {
      this.pending = item;
      this.pointerHeld = false; // un tremblement de la souris ne doit pas faire repartir Henri
      this.walkTo(item.position);
      this.showMarker(item.position);
      return;
    }
    this.sayIfSpent(item);
    if (isPress) this.pending = null;
    const pick = this.scene.pick(px, py, (m) => m === this.terrain.mesh);
    if (!pick?.hit || !pick.pickedPoint) return;
    this.walkTo(pick.pickedPoint);
    if (isPress) this.showMarker(pick.pickedPoint);
  }

  private showMarker(p: Vector3) {
    this.marker.position.copyFrom(p).addInPlaceFromFloats(0, 0.05, 0);
    this.marker.setEnabled(true);
    this.markerLife = 1;
  }

  private bindInput() {
    window.addEventListener("keydown", (e) => {
      if (!this.started) return;
      // Raccourcis du navigateur (Cmd+S…) : sur Mac la touche relâchée n'est jamais signalée, Henri marcherait sans fin.
      if (e.metaKey || e.ctrlKey) return this.keys.clear();
      this.keys.add(e.code);
      if (e.repeat) return;
      switch (e.code) {
        case "KeyQ": this.cam.rotate(-1); break;
        case "KeyE": this.cam.rotate(1); break;
        case "KeyF": this.story.fighting ? this.story.struggle() : this.interact(); break;
        case "KeyR": this.eat(); break;
        case "KeyV": this.sleeping ? this.wake("Henri se force à se lever.") : this.trySleep(); break;
        case "KeyG": this.lightTorch(); break;
        case "KeyX": this.fireFlare(); break;
      }
      // Touches de triche, pour le développement seulement
      if (DEV_TOOLS && e.code === "KeyN") this.dayNight.addHours(3);
      if (DEV_TOOLS && e.code === "KeyT") this.fast = !this.fast;
    });
    window.addEventListener("keyup", (e) => this.keys.delete(e.code));
    window.addEventListener("blur", () => {
      this.keys.clear();
      this.pointerHeld = false;
    });

    this.canvas.addEventListener("pointerdown", (e) => {
      if (!this.started || e.button !== 0) return;
      this.pointerHeld = true;
      this.onPointer(e.offsetX, e.offsetY, true);
    });
    this.canvas.addEventListener("pointerleave", () => (this.mouse = null));
    this.canvas.addEventListener("pointermove", (e) => {
      this.mouse = { x: e.offsetX, y: e.offsetY };
      if (this.pointerHeld && !this.pending) this.onPointer(e.offsetX, e.offsetY, false);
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
    const kb = (navigator as unknown as { keyboard?: { getLayoutMap(): Promise<Map<string, string>> } }).keyboard;
    if (kb?.getLayoutMap) {
      try {
        const map = await kb.getLayoutMap();
        this.keyLabel = (code, fallback) => (map.get(code) ?? fallback).toUpperCase();
      } catch {
        /* on garde les libellés par défaut */
      }
    }
    const L = this.keyLabel;
    const move = kb ? ["KeyW", "KeyA", "KeyS", "KeyD"].map((c) => L(c, "")).join("") : "";
    const text =
      `${move || "ZQSD / WASD"} ou clic : marcher · ${L("KeyF", "F")} : agir · ${L("KeyR", "R")} : manger · ` +
      `${L("KeyV", "V")} : dormir · ${L("KeyG", "G")} : torche · ${L("KeyX", "X")} : fusée · ` +
      `${L("KeyQ", "A")} / ${L("KeyE", "E")} : caméra` +
      (DEV_TOOLS ? ` · ${L("KeyN", "N")} : +3 h · ${L("KeyT", "T")} : temps rapide` : "");
    document.getElementById("wake-hint")!.textContent = `${L("KeyV", "V")} : se réveiller`;
    // On ne va à la ligne qu'entre deux commandes, jamais au milieu
    hint.textContent = text.split(" · ").map((t) => t.replaceAll(" ", "\u00a0")).join(" · ");
  }

  private fadeOccludingTrees(dt: number) {
    const f = this.cam.forwardXZ();
    const p = this.player.position;
    const k = Math.min(1, dt * 8);
    for (const t of this.occluders) {
      const dx = t.x - p.x;
      const dz = t.z - p.z;
      let target = 1;
      if (Math.abs(dx) < 10 && Math.abs(dz) < 10 && !(t.parts && this.inside)) {
        const along = -(dx * f.x + dz * f.z); // > 0 : l'arbre est entre le joueur et la caméra
        const lateral = Math.abs(dx * f.z - dz * f.x);
        if (along > -0.3 && along < 6 * t.scale && lateral < (t.width ?? 1.4 * t.scale)) target = 0.3;
      }
      if (Math.abs(target - t.fade) > 0.001) {
        t.fade += (target - t.fade) * k;
        for (const m of t.parts ?? [t.mesh]) m.visibility = t.fade > 0.995 ? 1 : t.fade;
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
