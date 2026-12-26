import { AbstractMesh, Scene, Vector3 } from "@babylonjs/core";
import { CABIN_DOOR, inCabin, VASILE_PLACE } from "./cabin";
import type { Navigator } from "./Navigator";
import { Player, VASILE } from "./Player";
import type { Terrain } from "./terrain";
import type { Collider } from "./world";

/**
 * Le fil de l'histoire avec Vasile :
 * seul → il approche → il parle → il guide → il attend à la cabane → le repas est pris.
 * « repart » : Henri ne l'a pas suivi, Vasile rentre et reviendra le lendemain.
 */
export type Stage = "seul" | "approche" | "parle" | "guide" | "repart" | "accueil" | "soiree";

export interface StorySave {
  stage: Stage;
  /** Jour à partir duquel Vasile vient chercher Henri. */
  visitDay: number;
}

export interface StoryHost {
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

const vasile = (text: string) => `Vasile : « ${text} »`;

export class Story {
  stage: Stage = "seul";
  visitDay = 1;
  readonly figure: Player;

  private lines: string[] = [];
  private lineIn = 0;
  /** Heures passées à attendre Henri, et temps avant de recalculer le chemin. */
  private waited = 0;
  private repathIn = 0;
  private waiting = false;
  private saidBush = false;
  private saidCargo = false;

  constructor(scene: Scene, terrain: Terrain, private nav: Navigator, private host: StoryHost) {
    this.figure = new Player(scene, terrain, CABIN_DOOR.x, CABIN_DOOR.z, VASILE);
    this.show(false);
  }

  get meshes(): AbstractMesh[] {
    return this.figure.meshes;
  }
  /** Vasile est dans le monde. */
  get present() {
    return this.figure.root.isEnabled();
  }
  get cabinOpen() {
    return this.stage === "accueil" || this.stage === "soiree";
  }
  /** Le repas attend sur la table, et Vasile est là pour le partager. */
  get mealReady() {
    return this.stage === "accueil" && inCabin(this.figure.position.x, this.figure.position.z);
  }

  save(): StorySave {
    return { stage: this.stage, visitDay: this.visitDay };
  }

  restore(s: StorySave) {
    this.visitDay = s.visitDay;
    if (s.stage === "accueil" || s.stage === "soiree") {
      this.stage = s.stage;
      this.saidCargo = true;
      this.show(true);
      this.figure.teleport(VASILE_PLACE.x, VASILE_PLACE.z);
      this.host.openCabin();
    } else this.stage = "seul"; // une rencontre interrompue recommence
  }

  /** `hours` : heures de jeu écoulées ; `ready` : Henri est éveillé et vivant. */
  update(dt: number, hours: number, day: number, time: number, henri: Vector3, ready: boolean, colliders: Collider[]) {
    this.speak(dt, ready);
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
  private tell(...lines: string[]) {
    this.lines.push(...lines);
  }

  private speak(dt: number, ready: boolean) {
    if (!ready) return; // rien ne se dit pendant qu'Henri dort
    this.lineIn -= dt;
    if (this.lineIn > 0 || !this.lines.length) return;
    this.host.say(this.lines.shift()!, LINE_TIME + 0.3);
    this.lineIn = LINE_TIME;
  }

  private show(visible: boolean) {
    this.figure.root.setEnabled(visible);
    this.figure.moveTarget = null;
  }
}
