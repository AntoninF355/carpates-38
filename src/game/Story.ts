import { AbstractMesh, Mesh, MeshBuilder, Scene, Vector3 } from "@babylonjs/core";
import { BESIDE_BODY, BESIDE_GRAVE, BODY, BUNK_SIDE, CABIN_DOOR, GRAVE, inCabin, SEARCH_PLACE, VASILE_PLACE } from "./cabin";
import type { Navigator } from "./Navigator";
import { Player, VASILE } from "./Player";
import type { Terrain } from "./terrain";
import { clamp, lowPoly, mergeParts } from "./util";
import type { Collider } from "./world";

/**
 * Le fil de l'histoire avec Vasile :
 * seul → il approche → il parle → il guide → il attend à la cabane → le repas est pris.
 * « repart » : Henri ne l'a pas suivi, Vasile rentre et reviendra le lendemain.
 * La première nuit : Henri veille puis s'endort → Vasile fouille ses affaires → la lutte → Vasile est mort → enterré, si Henri le veut.
 */
export type Stage =
  | "seul" | "approche" | "parle" | "guide" | "repart" | "accueil" | "soiree"
  | "fouille" | "lutte" | "mort" | "enterre";

export interface StorySave {
  stage: Stage;
  /** Jour à partir duquel Vasile vient chercher Henri. */
  visitDay: number;
  /** Henri a fouillé Vasile : il a lu la lettre et pris le sac. */
  searched: boolean;
}

export interface StoryContext {
  /** Heures de jeu écoulées. */
  hours: number;
  day: number;
  time: number;
  /** Henri est éveillé et vivant. */
  ready: boolean;
  sleeping: boolean;
  /** Henri est dans la cabane. */
  inside: boolean;
  colliders: Collider[];
}

export interface StoryHost {
  henri: Player;
  /** Henri s'endort sans l'avoir décidé. */
  fallAsleep(): void;
  /** Un bruit le réveille, sans message. */
  wakeUp(): void;
  /** Garnit le poêle au moins jusqu'à `fuel` : Vasile l'entretient. */
  tendStove(fuel: number): void;
  /** Laisse passer des heures d'un coup. */
  passHours(hours: number): void;
  thump(): void;
  say(text: string, seconds?: number): void;
  /** Déverrouille la porte de la cabane et allume le poêle. */
  openCabin(): void;
  /** Un églantier encore garni tout près : Vasile le montre au passage. */
  bushNear(p: Vector3): boolean;
}

/** Vasile vient dans l'après-midi, assez tôt pour rejoindre la cabane avant la nuit. */
const VISIT_FROM = 15;
const VISIT_UNTIL = 17;
/** Il n'attend plus un Henri qui ne vient pas après ce temps, en heures de jeu. */
const PATIENCE = 1.5;
const SPAWN_DISTANCE = 27;
const TALK_DISTANCE = 2.6;
/** Temps laissé à chaque réplique, en secondes. */
const LINE_TIME = 4.2;

/** La garde commence à WATCH_FROM ; sans rien faire, Henri tient environ une heure et demie de jeu (45 s). */
const WATCH_FROM = 20;
const NIGHT_END = 5;
const DROWSY_PER_HOUR = 0.5;
/** Une bûche au poêle le réveille un peu, de moins en moins. */
const STIR = 0.35;
/** Vasile attend qu'Henri dorme depuis ce temps, en heures. */
const DEEP_SLEEP = 1;
/** La lutte : FIGHT_TIME secondes pour amener la jauge à 1. Environ quatre appuis par seconde suffisent. */
const FIGHT_TIME = 10;
const GRIP_START = 0.3;
const GRIP_PRESS = 0.065;
const GRIP_LOSS = 0.15;

/** Une phrase prononcée par un personnage : elle s'affiche dans une bulle au-dessus de lui. */
export interface Speech {
  name: string;
  text: string;
}
/** Un texte simple est de la narration, affichée en bas de l'écran. */
type Line = string | Speech;

const vasile = (text: string): Speech => ({ name: "Vasile", text });

export class Story {
  stage: Stage = "seul";
  visitDay = 1;
  readonly figure: Player;

  private lines: Line[] = [];
  private spoken: { line: Speech; left: number } | null = null;
  private lineIn = 0;
  /** Heures passées à attendre Henri, et temps avant de recalculer le chemin. */
  private waited = 0;
  private repathIn = 0;
  private waiting = false;
  private saidBush = false;
  private saidCargo = false;

  searched = false;
  /** Sommeil qui gagne Henri pendant la garde : à 1, il s'endort. */
  drowsy = 0;
  private watched = 0;
  private stirs = 0;
  private slept = 0;
  private wasSleeping = false;
  /** Temps écoulé dans la scène en cours (le réveil ou la lutte), et répliques déjà dites. */
  private clock = 0;
  private beat = 0;
  grip = 0;
  private defeats = 0;
  /** Écran noir : `then` se produit une fois la vue masquée. */
  private fade: { text: string; left: number; swapIn: number; then: () => void } | null = null;
  private grave: Mesh;

  constructor(scene: Scene, terrain: Terrain, private nav: Navigator, private host: StoryHost) {
    this.figure = new Player(scene, terrain, CABIN_DOOR.x, CABIN_DOOR.z, VASILE);
    this.grave = this.buildGrave(scene, terrain);
    host.henri.wear("satchel");
    this.figure.wear("bag");
    this.show(false);
  }

  get meshes(): AbstractMesh[] {
    return [...this.figure.meshes, this.grave];
  }
  /** Vasile est dans le monde, vivant. */
  get present() {
    return this.figure.root.isEnabled() && this.stage !== "mort";
  }
  /** L'histoire tient la scène : Henri ne peut ni marcher ni agir, et l'heure s'arrête. */
  get busy() {
    return this.stage === "fouille" || this.stage === "lutte" || this.fade !== null;
  }
  get fighting() {
    return this.stage === "lutte" && !this.fade;
  }
  /** Ce que Vasile est en train de dire. */
  get speech(): Speech | null {
    return this.present && !this.fade ? (this.spoken?.line ?? null) : null;
  }
  get blackText() {
    return this.fade?.text ?? null;
  }
  /** Le corps de Vasile est dans la cabane. */
  get bodyHere() {
    return this.stage === "mort";
  }
  /** Le repas attend sur la table, et Vasile est là pour le partager. */
  get mealReady() {
    return this.stage === "accueil" && inCabin(this.figure.position.x, this.figure.position.z);
  }

  save(): StorySave {
    // Une nuit interrompue reprend à la soirée
    const stage = this.stage === "fouille" || this.stage === "lutte" ? "soiree" : this.stage;
    return { stage, visitDay: this.visitDay, searched: this.searched };
  }

  restore(s: StorySave) {
    this.spoken = null;
    this.visitDay = s.visitDay;
    this.searched = s.searched;
    this.figure.lie(false);
    if (s.searched) this.giveBag();
    if (s.stage === "mort" || s.stage === "enterre") {
      this.host.openCabin();
      if (s.stage === "mort") this.layBody();
      else this.bury();
    } else if (s.stage === "accueil" || s.stage === "soiree") {
      this.stage = s.stage;
      this.saidCargo = true;
      this.show(true);
      this.figure.teleport(VASILE_PLACE.x, VASILE_PLACE.z);
      this.host.openCabin();
    } else this.stage = "seul"; // une rencontre interrompue recommence
  }

  update(dt: number, c: StoryContext) {
    const { hours, day, time, ready, colliders } = c;
    const henri = this.host.henri.position;
    if (this.fade) return this.updateFade(dt);
    this.speak(dt, ready);
    if (this.stage === "mort" || this.stage === "enterre") return;
    if (this.stage === "accueil" || this.stage === "soiree") this.updateNight(c);
    if (this.stage === "seul") {
      if (ready && day >= this.visitDay && time >= VISIT_FROM && time < VISIT_UNTIL) this.arrive(henri);
      return;
    }
    const me = this.figure;
    const distance = Math.hypot(me.position.x - henri.x, me.position.z - henri.z);
    this.repathIn -= dt;
    let pace = 1;
    switch (this.stage) {
      case "approche":
        this.waited += hours;
        pace = 1.15;
        if (distance < TALK_DISTANCE && ready) {
          this.stage = "parle";
          this.waited = 0;
          me.moveTarget = null;
          this.tell(
            vasile("Un aviateur, vivant ! J'ai vu la fumée. Moi, c'est Vasile."),
            vasile("J'ai une cabane plus bas, et de la soupe. Suivez-moi."),
            "Henri serre la sacoche contre lui.",
          );
        } else if (this.waited > PATIENCE) this.leave(day);
        else this.goTo(henri, 0.7);
        break;
      case "parle":
        this.face(henri, dt);
        if (!this.lines.length && this.lineIn <= 0) this.stage = "guide";
        break;
      case "guide":
        this.guide(henri, distance, hours, day);
        if (this.waiting) this.face(henri, dt);
        break;
      case "repart":
        this.goTo(CABIN_DOOR, 1);
        if (distance > SPAWN_DISTANCE + 6 || this.near(CABIN_DOOR, 0.6)) {
          this.show(false);
          this.stage = "seul";
        }
        break;
      case "fouille":
        this.updateWaking(dt, distance);
        pace = 1.5;
        break;
      case "lutte":
        this.updateFight(dt);
        break;
      default:
        if (!this.near(VASILE_PLACE, 0.4)) this.goTo(VASILE_PLACE, 1);
        else {
          me.moveTarget = null;
          this.face(henri, dt);
        }
    }
    me.update(dt, Vector3.Zero(), colliders, pace);
  }

  /** Henri partage le repas. */
  eatMeal() {
    this.stage = "soiree";
    this.tell(
      "La soupe est brûlante. Henri n'avait rien mangé d'aussi bon depuis des jours.",
      vasile("Une sacoche scellée… Ça doit valoir cher, pour voler par ce temps."),
      "Vasile se détourne et murmure quelques mots dans une langue qu'Henri ne comprend pas.",
      vasile("Reposez-vous. Demain, je vous montrerai le chemin du col."),
    );
  }

  // ---------------------------------------------------------------- la première nuit

  /** La garde : le sommeil gagne Henri, il finit toujours par s'endormir. Vasile attend ce moment. */
  private updateNight({ hours, time, ready, sleeping, inside }: StoryContext) {
    const night = time >= WATCH_FROM || time < NIGHT_END;
    if (sleeping && inside) {
      if (!this.wasSleeping) this.slept = 0;
      this.wasSleeping = true;
      this.slept += hours;
      this.host.tendStove(40);
      if (night && this.slept >= DEEP_SLEEP) this.startWaking();
      return;
    }
    if (this.wasSleeping) this.drowsy = Math.min(this.drowsy, 0.5);
    this.wasSleeping = false;
    if (!night) {
      this.drowsy = this.watched = this.stirs = 0;
      return;
    }
    if (!ready) return;
    if (!inside) {
      this.drowsy = Math.max(0, this.drowsy - hours * 2); // l'air glacé réveille
      return;
    }
    if (this.lines.length) return; // la soirée n'est pas finie
    if (this.watched === 0) this.tell("Henri veut veiller, la sacoche contre lui. Nourrir le poêle l'aide à garder les yeux ouverts.");
    const before = this.drowsy;
    this.watched += Math.max(hours, 1e-6);
    this.drowsy += DROWSY_PER_HOUR * (1 + 0.6 * this.watched) * hours;
    if (before < 0.7 && this.drowsy >= 0.7) this.tell("Ses paupières tombent.");
    if (this.drowsy >= 1) {
      this.host.tendStove(60);
      this.host.fallAsleep();
    }
  }

  /** Henri vient de nourrir le poêle. */
  stir() {
    if (this.drowsy <= 0) return;
    this.drowsy = Math.max(0, this.drowsy - STIR * 0.75 ** this.stirs++);
  }

  /** Un bruit réveille Henri : Vasile a la sacoche dans les mains. */
  private startWaking() {
    const henri = this.host.henri;
    this.stage = "fouille";
    this.clock = this.beat = this.drowsy = 0;
    this.lines = [];
    this.spoken = null;
    this.host.wakeUp();
    henri.teleport(BUNK_SIDE.x, BUNK_SIDE.z);
    this.figure.teleport(SEARCH_PLACE.x, SEARCH_PLACE.z);
    this.figure.lookAt(VASILE_PLACE);
    henri.lookAt(SEARCH_PLACE);
    henri.wear("satchel", false);
    this.figure.wear("satchel");
  }

  private updateWaking(dt: number, distance: number) {
    this.clock += dt;
    const beats: [number, () => void][] = [
      [0.3, () => this.host.say("Un bruit. Henri ouvre les yeux.")],
      [3, () => this.host.say("Vasile est penché sur ses affaires, la sacoche à la main.")],
      [6.2, () => {
        this.figure.lookAt(BUNK_SIDE);
        this.say(vasile("Vous auriez dû dormir, l'aviateur."));
      }],
      [8.6, () => (this.figure.moveTarget = this.host.henri.position.clone())],
    ];
    while (this.beat < beats.length && this.clock >= beats[this.beat][0]) beats[this.beat++][1]();
    if (this.beat < beats.length || (distance > 0.95 && this.clock < 12)) return;
    this.figure.moveTarget = null;
    this.host.thump();
    this.spoken = null; // la jauge de la lutte prend sa place
    this.host.say("Vasile se jette sur lui. Le couteau est dans sa poche !", 6);
    this.stage = "lutte";
    this.clock = 0;
    this.grip = GRIP_START;
  }

  private updateFight(dt: number) {
    this.clock += dt;
    this.grip = clamp(this.grip - GRIP_LOSS * dt, 0, 1);
    const { henri } = this.host;
    henri.lookAt(this.figure.position);
    this.figure.lookAt(henri.position);
    if (this.clock < FIGHT_TIME) return;
    this.defeats++;
    this.startFade("Tout devient noir…", 3, () => this.startWaking());
  }

  /** Un appui pendant la lutte. Chaque défaite rend la suivante un peu plus facile. */
  struggle() {
    if (!this.fighting) return;
    this.grip = Math.min(1, this.grip + GRIP_PRESS + 0.015 * this.defeats);
    if (this.grip < 1) return;
    this.host.thump();
    this.startFade("Le couteau. Puis plus rien, que le vent.", 5, () => {
      this.layBody();
      this.host.henri.teleport(BESIDE_BODY.x, BESIDE_BODY.z);
      this.host.henri.lookAt(BODY);
      this.tell("Vasile ne bouge plus. Henri est seul.");
    });
  }

  private layBody() {
    this.stage = "mort";
    this.host.henri.wear("satchel");
    this.figure.wear("satchel", false);
    this.figure.wear("bag", !this.searched);
    this.show(true);
    this.figure.teleport(BODY.x, BODY.z);
    this.figure.lie(true);
  }

  private giveBag() {
    this.host.henri.wear("bag");
    this.figure.wear("bag", false);
  }

  /** Henri fouille le corps : la lettre et le sac. */
  search() {
    this.searched = true;
    this.giveBag();
    this.tell(
      "Dans son manteau, une lettre : « Un avion passera avant la fin du mois. Rapportez-moi la sacoche, le pilote importe peu. »",
      "Pas de signature. Au dos, d'une autre main : « L'homme au manteau gris paiera à l'aérodrome. »",
      "Henri prend le sac de Vasile. Il pourra porter deux fois plus de bois.",
    );
  }

  /** Deux heures de travail dans la terre gelée. */
  startBurial() {
    this.lines = [];
    this.startFade("Henri creuse longtemps la terre gelée.", 4.5, () => {
      this.host.passHours(2);
      this.bury();
      this.host.henri.teleport(BESIDE_GRAVE.x, BESIDE_GRAVE.z);
      this.host.henri.lookAt(GRAVE);
      this.tell("Une croix de branches. Il avait partagé sa soupe, quand même.");
    });
  }

  private bury() {
    this.stage = "enterre";
    this.show(false);
    this.grave.setEnabled(true);
  }

  private startFade(text: string, seconds: number, then: () => void) {
    this.fade = { text, left: seconds, swapIn: 1, then };
  }

  private updateFade(dt: number) {
    const f = this.fade!;
    f.left -= dt;
    f.swapIn -= dt;
    if (f.swapIn <= 0 && f.swapIn + dt > 0) f.then();
    if (f.left <= 0) this.fade = null;
  }

  private buildGrave(scene: Scene, terrain: Terrain) {
    const box = (w: number, h: number, d: number, y: number, z: number, color: string) => {
      const m = MeshBuilder.CreateBox("grave", { width: w, height: h, depth: d }, scene);
      m.position.set(0, y, z);
      return lowPoly(m, color);
    };
    const mound = MeshBuilder.CreateSphere("mound", { diameter: 1, segments: 3, slice: 0.5 }, scene);
    mound.scaling.set(1, 0.7, 2);
    const grave = mergeParts("grave", [
      lowPoly(mound, "#5b4a3b"),
      box(0.09, 1.15, 0.09, 0.55, 1.1, "#4b3423"),
      box(0.62, 0.09, 0.09, 0.8, 1.1, "#5a3d27"),
    ], scene);
    grave.position.set(GRAVE.x, terrain.heightAt(GRAVE.x, GRAVE.z), GRAVE.z);
    grave.receiveShadows = true;
    grave.isPickable = false;
    grave.setEnabled(false);
    return grave;
  }

  private guide(henri: Vector3, distance: number, hours: number, day: number) {
    const me = this.figure;
    if (this.near(CABIN_DOOR, 0.6)) {
      this.stage = "accueil";
      this.host.openCabin();
      this.askCargo();
      this.tell(vasile("Entrez vous réchauffer. La soupe est sur la table."));
      return;
    }
    // Il s'arrête dès qu'Henri traîne, et repart quand il revient
    if (this.waiting ? distance < 6 : distance < 10) {
      this.waiting = false;
      this.waited = 0;
      this.goTo(CABIN_DOOR, 2);
    } else {
      if (!this.waiting) this.tell(vasile("Par ici ! Ne traînez pas, la nuit vient vite."));
      this.waiting = true;
      this.waited += hours;
      me.moveTarget = null;
      if (this.waited > PATIENCE) return this.leave(day);
    }
    if (!this.saidBush && this.host.bushNear(me.position)) {
      this.saidBush = true;
      this.tell(vasile("Les fruits rouges, là. Même gelés, ça se mange."));
    }
    if (me.position.x < -58) this.askCargo();
  }

  private askCargo() {
    if (this.saidCargo) return;
    this.saidCargo = true;
    this.tell(vasile("Et votre cargaison ? Elle a brûlé avec l'avion ?"));
  }

  /** Il vient de la cabane par le sentier, ou du plateau si Henri est déjà tout près de chez lui. */
  private arrive(henri: Vector3) {
    let path = this.nav.path(CABIN_DOOR, henri);
    let from = new Vector3(CABIN_DOOR.x, 0, CABIN_DOOR.z);
    if (Vector3.Distance(from, new Vector3(henri.x, 0, henri.z)) < SPAWN_DISTANCE) {
      from = new Vector3(-50, 0, 2);
      path = this.nav.path(from, henri);
    }
    // Le point du chemin où il entre tout juste hors de la vue d'Henri
    const points = [from, ...path];
    let spot = from;
    search: for (let i = 1; i < points.length; i++) {
      const length = Vector3.Distance(points[i - 1], points[i]);
      for (let d = 0; d < length; d += 0.5) {
        const p = Vector3.Lerp(points[i - 1], points[i], d / length);
        if (Math.hypot(p.x - henri.x, p.z - henri.z) < SPAWN_DISTANCE) break search;
        spot = p;
      }
    }
    this.figure.teleport(spot.x, spot.z);
    this.show(true);
    this.stage = "approche";
    this.waited = 0;
    this.repathIn = 0;
    this.waiting = false;
    this.tell("Une silhouette approche entre les arbres.");
  }

  private leave(day: number) {
    this.stage = "repart";
    this.visitDay = day + 1;
    this.lines = [];
    this.repathIn = 0;
    this.tell(vasile("Comme vous voudrez. Je repasserai demain."));
  }

  private goTo(p: { x: number; z: number }, every: number) {
    if (this.repathIn > 0) return;
    this.repathIn = every;
    this.figure.follow(this.nav.path(this.figure.position, p));
  }

  private near(p: { x: number; z: number }, d: number) {
    return Math.hypot(this.figure.position.x - p.x, this.figure.position.z - p.z) < d;
  }

  private face(p: Vector3, dt: number) {
    const me = this.figure;
    const diff = Math.atan2(p.x - me.position.x, p.z - me.position.z) - me.facing;
    me.facing += Math.atan2(Math.sin(diff), Math.cos(diff)) * Math.min(1, dt * 6);
  }

  /** Les répliques passent l'une après l'autre. */
  private tell(...lines: Line[]) {
    this.lines.push(...lines);
  }

  private speak(dt: number, ready: boolean) {
    if (!ready) return; // rien ne se dit pendant qu'Henri dort
    if (this.spoken && (this.spoken.left -= dt) <= 0) this.spoken = null;
    this.lineIn -= dt;
    if (this.lineIn > 0 || !this.lines.length) return;
    this.say(this.lines.shift()!);
    this.lineIn = LINE_TIME;
  }

  private say(line: Line) {
    if (typeof line === "string") this.host.say(line, LINE_TIME + 0.3);
    else this.spoken = { line, left: LINE_TIME + 0.3 };
  }

  private show(visible: boolean) {
    this.figure.root.setEnabled(visible);
    this.figure.moveTarget = null;
  }
}
