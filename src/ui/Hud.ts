import type { Gauge, Inventory } from "../game/Survival";
import { maxWood } from "../game/Survival";

const GAUGES: { key: Gauge; label: string; color: string }[] = [
  { key: "warmth", label: "Chaleur", color: "#e8894a" },
  { key: "food", label: "Nourriture", color: "#c9a35c" },
  { key: "energy", label: "Énergie", color: "#8fb3d9" },
  { key: "health", label: "Santé", color: "#c8554b" },
];

/** Temps minimum pour lire un message avant de passer au suivant, en secondes. */
const READ_TIME = 2.5;
/** Au-delà, un évènement interrompu n'est plus d'actualité. */
const STALE_TIME = 10;

interface Message {
  text: string;
  seconds: number;
  /** Une simple réponse à une touche ou un clic : inutile de la remontrer si elle est interrompue. */
  reply: boolean;
  shown: number;
  age: number;
  /** Une alerte en attente est oubliée si elle n'est plus vraie. */
  stillTrue?: () => boolean;
}

interface Point {
  x: number;
  y: number;
}

/** Écart entre la bulle et le personnage, et marge au bord de l'écran, en pixels. */
const SPEECH_GAP = 16;
const SPEECH_MARGIN = 16;
/** Hauteur occupée en haut de l'écran par l'heure et les jauges. */
const SPEECH_TOP = 110;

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
  private current: Message | null = null;
  private waiting: Message[] = [];
  private gainEl = $("gain");
  private savedEl = $("saved");
  private drowsyEl = $("drowsy");
  private blackEl = $("black");
  private fightEl = $("fight");
  private gripEl = $("grip");
  private speechEl = $("speech");
  private speechTail = this.speechEl.querySelector(".tail") as HTMLElement;
  private bottomEl = $("bottom");
  private speechText = "";
  private speechBelow = false;
  private sleeping = false;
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
    const text = `Bois ${inv.wood}/${maxWood(inv)} · Rations ${inv.rations} · Cynorhodons ${inv.berries} · Fusées ${inv.flares}${torch}`;
    if (text !== this.lastInv) {
      this.inv.textContent = text;
      this.lastInv = text;
    }
  }

  setFireFuel(fuel: number, visible: boolean) {
    this.fireEl.style.visibility = visible ? "visible" : "hidden";
    if (visible) this.fireEl.textContent = fuel > 0 ? `Feu : ${Math.round(fuel)} %` : "Feu éteint";
  }

  setPrompt(text: string | null) {
    this.prompt.style.visibility = text ? "visible" : "hidden";
    if (text && this.prompt.textContent !== text) this.prompt.textContent = text;
  }

  /** Un évènement, affiché tout de suite ; s'il est interrompu avant d'être lu, il revient ensuite. */
  say(text: string, seconds = 4.5) {
    this.show({ text, seconds, reply: false, shown: 0, age: 0 });
  }

  /** Réponse immédiate à une action du joueur. */
  reply(text: string) {
    this.show({ text, seconds: 4.5, reply: true, shown: 0, age: 0 });
  }

  /** Une alerte : elle laisse le temps de lire le message en cours, puis s'affiche si elle est encore vraie. */
  warn(text: string, stillTrue: () => boolean) {
    const m: Message = { text, seconds: 4.5, reply: false, shown: 0, age: 0, stillTrue };
    if (this.current && this.current.shown < READ_TIME) this.waiting.push(m);
    else this.show(m);
  }

  private show(m: Message) {
    const old = this.current;
    if (old && old.text !== m.text && !old.reply && old.shown < READ_TIME) {
      old.shown = 0;
      this.waiting.unshift(old);
    }
    this.waiting = this.waiting.filter((w) => w.text !== m.text);
    this.current = m;
    this.message.textContent = m.text;
    this.message.classList.add("visible");
  }

  private updateMessages(dt: number) {
    if (this.sleeping) return; // rien n'est lisible sous l'écran de sommeil : tout attend le réveil
    for (const w of this.waiting) w.age += dt;
    this.waiting = this.waiting.filter((w) => (w.stillTrue ? w.stillTrue() : w.age < STALE_TIME));
    const m = this.current;
    if (!m) return;
    m.shown += dt;
    m.age += dt;
    if (m.shown < (this.waiting.length ? READ_TIME : m.seconds)) return;
    this.current = null;
    const next = this.waiting.shift();
    if (next) this.show(next);
    else this.message.classList.remove("visible");
  }

  /**
   * La bulle de celui qui parle, à rappeler à chaque image pour qu'elle le suive ; null quand il se tait.
   * Elle se place au-dessus de lui, ou en dessous si elle sort de l'écran ou cache Henri.
   */
  setSpeech(line: { name: string; text: string } | null, head?: Point, feet?: Point, henri?: Point) {
    const el = this.speechEl;
    el.classList.toggle("visible", line !== null);
    if (!line || !head || !feet) {
      this.speechText = "";
      return;
    }
    if (line.text !== this.speechText) {
      this.speechText = line.text;
      this.speechBelow = false;
      el.querySelector(".name")!.textContent = line.name;
      const text = el.querySelector(".text")!;
      text.textContent = `«\u00a0${line.text}\u00a0»`;
      // Une fois le texte passé à la ligne, la bulle se resserre autour de lui
      el.style.width = "";
      el.style.width = `${Math.ceil(text.getBoundingClientRect().width) + 36}px`;
    }
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const right = window.innerWidth - SPEECH_MARGIN - w;
    const bottom = this.bottomEl.getBoundingClientRect().top - SPEECH_MARGIN - h;
    const x = Math.max(SPEECH_MARGIN, Math.min(right, head.x - w / 2));
    const top = (below: boolean) => (below ? feet.y + SPEECH_GAP : head.y - SPEECH_GAP - h);
    const fits = (below: boolean) => {
      const y = top(below);
      const hidesHenri = !!henri && henri.x > x - 15 && henri.x < x + w + 15 && henri.y < y + h && henri.y + (feet.y - head.y) > y;
      return y >= SPEECH_TOP && y <= bottom && !hidesHenri;
    };
    // Elle ne change de côté que si l'autre est meilleur : pas de va-et-vient pendant la marche
    if (!fits(this.speechBelow) && fits(!this.speechBelow)) this.speechBelow = !this.speechBelow;
    const wanted = top(this.speechBelow);
    const y = Math.max(SPEECH_TOP, Math.min(bottom, wanted));
    el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    el.classList.toggle("below", this.speechBelow);
    // Au bord de l'écran, la pointe ne désignerait plus personne
    el.classList.toggle("away", Math.abs(y - wanted) > 1 || head.x < x + 14 || head.x > x + w - 14);
    this.speechTail.style.left = `${Math.round(head.x - x)}px`;
  }

  /** Petit texte qui s'élève au-dessus d'un point de l'écran : « +1 bois ». */
  gain(text: string, at: { x: number; y: number }) {
    this.gainEl.textContent = text;
    this.gainEl.style.left = `${at.x}px`;
    this.gainEl.style.top = `${at.y}px`;
    this.gainEl.classList.remove("rise");
    void this.gainEl.offsetWidth; // relance l'animation CSS
    this.gainEl.classList.add("rise");
  }

  setSleeping(sleeping: boolean, clock = "") {
    this.sleeping = sleeping;
    this.sleepEl.classList.toggle("visible", sleeping);
    if (sleeping) this.sleepEl.querySelector(".clock")!.textContent = clock;
  }

  /** L'écran s'assombrit quand Henri lutte contre le sommeil, de 0 à 1. */
  setDrowsy(level: number) {
    this.drowsyEl.style.opacity = level > 0 ? (level * level * 0.92).toFixed(3) : "0";
  }

  /** Écran noir entre deux moments de l'histoire, avec une phrase ; null pour rendre la vue. */
  /** `cut` : le noir tombe d'un coup, sans fondu. */
  setBlack(text: string | null, cut = false) {
    this.blackEl.classList.toggle("cut", cut);
    this.blackEl.classList.toggle("visible", text !== null);
    if (text !== null) this.blackEl.firstElementChild!.textContent = text;
  }

  /** La lutte : distance entre la main d'Henri et le couteau, de 0 à 1 ; null hors de la scène. */
  setFight(grip: number | null, label = "") {
    this.fightEl.classList.toggle("visible", grip !== null);
    if (grip === null) return;
    this.gripEl.style.width = `${grip * 100}%`;
    this.fightEl.firstElementChild!.textContent = label;
  }

  setDead(dead: boolean) {
    this.current = null;
    this.waiting = [];
    this.message.classList.remove("visible");
    this.deathEl.classList.toggle("visible", dead);
  }

  /** Mention discrète : la partie vient d'être enregistrée. */
  saved() {
    this.savedEl.classList.remove("show");
    void this.savedEl.offsetWidth; // relance l'animation CSS
    this.savedEl.classList.add("show");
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
    this.updateMessages(dt);
  }
}
