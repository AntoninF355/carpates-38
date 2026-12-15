import type { Gauge, Inventory } from "../game/Survival";
import { MAX_WOOD } from "../game/Survival";

const GAUGES: { key: Gauge; label: string; color: string }[] = [
  { key: "warmth", label: "Chaleur", color: "#e8894a" },
  { key: "food", label: "Nourriture", color: "#c9a35c" },
  { key: "energy", label: "Énergie", color: "#8fb3d9" },
  { key: "health", label: "Santé", color: "#c8554b" },
];

const $ = (id: string) => document.getElementById(id)!;

/** Interface du jeu en HTML par-dessus le canevas. */
export class Hud {
  private bars = new Map<Gauge, { fill: HTMLElement; row: HTMLElement }>();
  private inv = $("inventory");
  private prompt = $("prompt");
  private message = $("message");
  private frost = $("frost");
  private sleepEl = $("sleep");
  private deathEl = $("death");
  private fireEl = $("fire-fuel");
  private hurtEl = $("hurt");
  private howlEl = $("howl");
  private howlTimer = 0;
  private messageTimer = 0;
  private lastInv = "";

  constructor() {
    const box = $("gauges");
    for (const g of GAUGES) {
      const row = document.createElement("div");
      row.className = "gauge";
      row.innerHTML = `<span class="label">${g.label}</span><span class="bar"><span class="fill"></span></span>`;
      const fill = row.querySelector(".fill") as HTMLElement;
      fill.style.background = g.color;
      box.appendChild(row);
      this.bars.set(g.key, { fill, row });
    }
  }

  setGauges(values: Record<Gauge, number>) {
    for (const [key, { fill, row }] of this.bars) {
      const v = values[key];
      fill.style.width = `${v}%`;
      row.classList.toggle("low", v < 25);
    }
    // Givre sur les bords de l'écran quand Henri a froid
    this.frost.style.opacity = String(Math.max(0, (40 - values.warmth) / 40));
  }

  setInventory(inv: Inventory, torchMinutes: number) {
    const torch = torchMinutes > 0 ? ` · Torche ${Math.ceil(torchMinutes / 60)} h` : "";
    const text = `Bois ${inv.wood}/${MAX_WOOD} · Rations ${inv.rations} · Cynorhodons ${inv.berries} · Fusées ${inv.flares}${torch}`;
    if (text !== this.lastInv) {
      this.inv.textContent = text;
      this.lastInv = text;
    }
  }

  setFireFuel(fuel: number, visible: boolean) {
    this.fireEl.style.display = visible ? "block" : "none";
    if (visible) this.fireEl.textContent = fuel > 0 ? `Feu : ${Math.round(fuel)} %` : "Feu éteint";
  }

  setPrompt(text: string | null) {
    this.prompt.style.display = text ? "block" : "none";
    if (text && this.prompt.textContent !== text) this.prompt.textContent = text;
  }

  /** Une pensée d'Henri, affichée quelques secondes. */
  say(text: string, seconds = 4.5) {
    this.message.textContent = text;
    this.message.classList.add("visible");
    this.messageTimer = seconds;
  }

  setSleeping(sleeping: boolean, clock = "") {
    this.sleepEl.classList.toggle("visible", sleeping);
    if (sleeping) this.sleepEl.querySelector(".clock")!.textContent = clock;
  }

  setDead(dead: boolean) {
    this.deathEl.classList.toggle("visible", dead);
  }

  /** Flash rouge quand Henri est mordu. */
  hurt() {
    this.hurtEl.classList.remove("flash");
    void this.hurtEl.offsetWidth; // relance l'animation CSS
    this.hurtEl.classList.add("flash");
  }

  /**
   * Indique au bord de l'écran d'où vient un hurlement.
   * angle : direction à l'écran en radians (0 = droite, sens horaire, l'axe y pointant vers le bas).
   */
  showHowl(angle: number) {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const rx = w / 2 - 60;
    const ry = h / 2 - 60;
    const x = w / 2 + Math.cos(angle) * rx;
    const y = h / 2 + Math.sin(angle) * ry;
    this.howlEl.style.left = `${x}px`;
    this.howlEl.style.top = `${y}px`;
    this.howlEl.style.transform = `translate(-50%, -50%) rotate(${angle}rad)`;
    this.howlEl.classList.add("visible");
    this.howlTimer = 3.5;
  }

  update(dt: number) {
    if (this.howlTimer > 0) {
      this.howlTimer -= dt;
      if (this.howlTimer <= 0) this.howlEl.classList.remove("visible");
    }
    if (this.messageTimer > 0) {
      this.messageTimer -= dt;
      if (this.messageTimer <= 0) this.message.classList.remove("visible");
    }
  }
}
