import { clamp } from "./util";

/**
 * Jauges de survie d'Henri, de 0 à 100 (100 = tout va bien).
 * Tous les taux sont exprimés par heure de jeu.
 */
export const RATES = {
  /** Perte de chaleur dehors : le jour, la nuit. */
  coldDay: 6,
  coldNight: 12,
  /** Gain de chaleur maximum, collé à un feu bien nourri. */
  fireHeat: 40,
  /** La marche réchauffe un peu. */
  walkHeat: 2,
  hunger: 4,
  tiredAwake: 4,
  tiredWalking: 6,
  /** Repos près d'un feu plein ; multiplié par la chaleur reçue, un feu mourant repose mal. */
  sleepRest: 14,
  /** Dégâts sur la santé quand une jauge est vide. */
  freezeDamage: 15,
  starveDamage: 8,
  heal: 3,
};

export const FOOD = {
  ration: { label: "une ration", value: 45 },
  berries: { label: "des cynorhodons", value: 15 },
};

export interface Inventory {
  wood: number;
  rations: number;
  berries: number;
  flares: number;
  /** Le sac de Vasile : il double la charge de bois. */
  bag: boolean;
}

/** Bûches qu'Henri peut porter, avec ou sans le sac. */
export const maxWood = (inv: Inventory) => (inv.bag ? 12 : 6);

export interface SurvivalContext {
  /** 0 = loin de tout feu, 1 = collé à un feu au maximum. */
  heat: number;
  daylight: number;
  moving: boolean;
  sleeping: boolean;
}

export type Gauge = "warmth" | "food" | "energy" | "health";

export class Survival {
  warmth = 70;
  food = 80;
  energy = 70;
  health = 100;
  inventory: Inventory = { wood: 0, rations: 0, berries: 0, flares: 0, bag: false };

  get dead() {
    return this.health <= 0;
  }

  get exhausted() {
    return this.energy <= 0;
  }

  update(hours: number, ctx: SurvivalContext) {
    const cold = RATES.coldNight + (RATES.coldDay - RATES.coldNight) * ctx.daylight;
    const warm = ctx.heat * RATES.fireHeat + (ctx.moving ? RATES.walkHeat : 0);
    this.warmth = clamp(this.warmth + (warm - cold * (1 - ctx.heat)) * hours, 0, 100);

    this.food = clamp(this.food - RATES.hunger * hours, 0, 100);

    let tired = ctx.moving ? RATES.tiredWalking : RATES.tiredAwake;
    if (ctx.sleeping) tired = -RATES.sleepRest * ctx.heat;
    this.energy = clamp(this.energy - tired * hours, 0, 100);

    let dh = 0;
    if (this.warmth <= 0) dh -= RATES.freezeDamage;
    if (this.food <= 0) dh -= RATES.starveDamage;
    if (dh === 0 && this.warmth > 40 && this.food > 25) dh = RATES.heal;
    this.health = clamp(this.health + dh * hours, 0, 100);
  }

  /** Mange la meilleure nourriture disponible. Renvoie ce qui a été mangé, ou null. */
  eat(): string | null {
    if (this.food >= 98) return null;
    const kind = this.inventory.berries > 0 && this.food > 70 ? "berries" : this.inventory.rations > 0 ? "rations" : this.inventory.berries > 0 ? "berries" : null;
    if (!kind) return null;
    this.inventory[kind]--;
    const f = kind === "rations" ? FOOD.ration : FOOD.berries;
    this.food = clamp(this.food + f.value, 0, 100);
    return f.label;
  }

  /** Morsure de loup. */
  hurt(amount: number) {
    this.health = clamp(this.health - amount, 0, 100);
  }

  reset() {
    this.warmth = 60;
    this.food = 60;
    this.energy = 60;
    this.health = 60;
  }
}
