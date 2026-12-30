import { clamp } from "../game/util";
import { groundAt } from "./landscape";

/** Manche : x de -1 (gauche) à 1 (droite), y de -1 (pousser, piquer) à 1 (tirer, monter). */
export interface Stick {
  x: number;
  y: number;
}

const GRAVITY = 9.81;
const CRUISE = 62; // m/s, environ 220 km/h
const MAX_BANK = 0.7;
const MAX_PITCH = 0.24;
/** Écart de cap toléré avant que le vent ne ramène l'avion, en radians. */
const DRIFT = 0.6;
const CEILING = 2750;
/** Hauteur au-dessus du sol sous laquelle Henri redresse de lui-même. */
const FLOOR = 170;

/** Vol simplifié : l'avion a de l'inertie et se remet à plat tout seul. On ne peut pas s'écraser. */
export class Flight {
  x = 0;
  z = 0;
  altitude = 2050;
  /** Angles en radians. Cap : 0 au départ, positif à droite. Roulis : positif à droite. Tangage : positif en montée. */
  heading = 0;
  bank = 0;
  pitch = 0;
  speed = CRUISE;
  /** Positions du manche, lissées : ce que montre le cockpit. */
  stick: Stick = { x: 0, y: 0 };
  /** Le relief ou le vent corrige la trajectoire. */
  tooLow = false;
  tooHigh = false;
  drifting = false;
  /** Le vent pousse l'avion : ajouté à l'inclinaison et au tangage voulus. */
  readonly push: Stick = { x: 0, y: 0 };
  /** Effet du manche, de 1 à 0. */
  grip = 1;
  /** La chute : secondes restantes avant les arbres. Plus rien ne protège l'avion. */
  fall: { left: number } | null = null;
  /** L'avion a touché la cime des arbres. */
  landed = false;
  private bankRate = 0;
  private pitchRate = 0;
  private clock = 0;

  /** Remet l'avion à plat, sans élan. */
  steady() {
    this.bank *= 0.3;
    this.pitch *= 0.3;
    this.bankRate = this.pitchRate = 0;
  }

  update(dt: number, input: Stick) {
    this.clock += dt;
    const ease = 1 - Math.exp(-dt * 7);
    this.stick.x += (input.x - this.stick.x) * ease;
    this.stick.y += (input.y - this.stick.y) * ease;

    // Le sol sous l'avion et un peu plus loin : la remontée commence avant la crête
    const reach = (t: number) => groundAt(this.x + Math.sin(this.heading) * this.speed * t, this.z + Math.cos(this.heading) * this.speed * t);
    const ground = Math.max(reach(0), reach(3), reach(6));
    const height = this.altitude - ground;
    this.tooLow = height < FLOOR;
    this.tooHigh = this.altitude > CEILING;
    this.drifting = Math.abs(this.heading) > DRIFT;

    let bank = this.stick.x * MAX_BANK * this.grip + this.push.x;
    let pitch = this.stick.y * MAX_PITCH * this.grip + this.push.y;
    if (this.fall) pitch -= 0.1 + 0.26 * clamp(1 - this.fall.left / 14, 0, 1);
    else if (this.tooLow) pitch = Math.max(pitch, 0.08 + 0.3 * clamp((FLOOR - height) / FLOOR, 0, 1));
    if (this.tooHigh) pitch = Math.min(pitch, -0.06);
    if (this.drifting) bank = clamp(bank - Math.sign(this.heading) * 3 * (Math.abs(this.heading) - DRIFT), -MAX_BANK, MAX_BANK);

    // De légers remous, pour que l'avion ne semble jamais posé sur un rail
    const t = this.clock;
    bank += 0.022 * Math.sin(t * 0.9) + 0.014 * Math.sin(t * 2.3 + 1);
    pitch += 0.007 * Math.sin(t * 0.7 + 2) + 0.005 * Math.sin(t * 1.9);

    this.bankRate += ((bank - this.bank) * 5 - this.bankRate * 3.6) * dt;
    this.pitchRate += ((pitch - this.pitch) * 6 - this.pitchRate * 4) * dt;
    this.bank += this.bankRate * dt;
    this.pitch += this.pitchRate * dt;

    this.speed += (CRUISE - 70 * this.pitch - this.speed) * (1 - Math.exp(-dt * 0.8));
    this.heading += (GRAVITY / this.speed) * Math.tan(this.bank) * 1.25 * dt;
    this.x += Math.sin(this.heading) * Math.cos(this.pitch) * this.speed * dt;
    this.z += Math.cos(this.heading) * Math.cos(this.pitch) * this.speed * dt;
    if (this.fall) {
      // La chute dure toujours le même temps, quoi que fasse le joueur
      const trees = reach(0) + 16;
      this.fall.left = Math.max(0, this.fall.left - dt);
      this.altitude -= Math.max(0, this.altitude - trees) * Math.min(1, dt / (this.fall.left + dt));
      this.landed = this.fall.left <= 0;
      return;
    }
    this.altitude = Math.max(reach(0) + 45, this.altitude + Math.sin(this.pitch) * this.speed * dt);
  }
}
