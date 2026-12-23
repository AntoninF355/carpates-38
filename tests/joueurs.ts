import type { PlaytestApi } from "../src/debug/PlaytestApi";

export type Profile = "passif" | "négligent" | "ordinaire" | "prudent";

/**
 * Fait jouer un joueur simulé pendant `days` jours et renvoie ce qu'il a vécu.
 * Fonction autonome, exécutée dans la page : elle n'utilise rien d'extérieur.
 * - passif : ne fait rien ;
 * - négligent : 3 bûches par jour, ne réagit qu'aux alertes ;
 * - ordinaire : 6 bûches, 2 églantiers, mange et nourrit le feu avant de dormir ;
 * - prudent : fouille l'épave dès le premier soir et dort près d'un feu plein.
 */
export function playDays(p: PlaytestApi, o: { profile: Profile; days: number; wolves: boolean; seed?: number }) {
  for (let i = 0; i < (o.seed ?? 0); i++) Math.random(); // décale le hasard
  const careless = o.profile === "négligent";
  const careful = o.profile === "prudent";
  const eatBelow = careless ? 25 : 60;
  const r = {
    died: "", burnt: 0, rations: 0, berries: 0, bites: 0, fireOutHours: 0,
    /** Minimum de chaque jauge sur la partie. */
    min: { ...p.state().gauges } as Record<string, number>,
    nights: [] as string[],
    /** Énergie et nourriture à 6 h, chaque matin. */
    mornings: [] as { energy: number; food: number; health: number }[],
  };
  const start = p.state().time;
  const end = start.day * 24 + o.days * 24 + 8;
  const brief = () => {
    const s = p.state();
    const g = Object.entries(s.gauges).map(([k, v]) => `${k[0]}${v.toFixed(0)}`).join(" ");
    const t = new Date(s.time.hour * 3600e3).toISOString().slice(11, 16);
    return `J${s.time.day} ${t} ${g} feu ${s.fire.fuel.toFixed(0)} bois ${s.inventory.wood}`;
  };
  let last = start.now;
  let over = false;

  const tick = (seconds = 0.1) => {
    const t = p.state().time;
    if (!o.wolves && t.hour < 18 && t.hour > 17.5) p.spawnWolves(0); // une meute vide : nuit sans loups
    p.step(seconds);
    const s = p.state();
    for (const [k, v] of Object.entries(s.gauges)) r.min[k] = Math.min(r.min[k], v);
    if (s.fire.fuel <= 0) r.fireOutHours += s.time.now - last;
    if (Math.floor((last - 6) / 24) < Math.floor((s.time.now - 6) / 24)) r.mornings.push({ ...s.gauges });
    last = s.time.now;
    if (s.dead && !over) r.died = brief();
    over ||= s.dead || s.time.now >= end;
    return s;
  };
  const press = (code: string) => {
    window.dispatchEvent(new KeyboardEvent("keydown", { code }));
    window.dispatchEvent(new KeyboardEvent("keyup", { code }));
    return tick();
  };
  const go = (x: number, z: number, reach: number) => {
    for (let n = 0; n < 12 && !over; n++) {
      p.walkTo(x, z);
      for (let s = tick(); !over && s.player.walkingToTarget; s = tick()) {
        if (Math.hypot(s.player.x - x, s.player.z - z) > reach) continue;
        p.walkTo(s.player.x, s.player.z);
        tick();
        return true;
      }
      // Bloqué : un pas de côté, puis on repart.
      const { x: px, z: pz } = p.state().player;
      const a = Math.atan2(z - pz, x - px) + (n % 2 ? 1 : -1) * (1.2 + 0.1 * n);
      p.walkTo(px + Math.cos(a) * 2, pz + Math.sin(a) * 2);
      tick(1);
    }
    return false;
  };
  const home = () => [[1.3, 0.8], [1.3, -0.8], [-1.3, 0.8]].some(([x, z]) => go(x, z, 0.5));
  const unreachable = new Set<number>();
  const gather = (kind: "wood" | "bush" | "wreck") => {
    const item = p.nearby(80, kind).find((i) => i.available && !unreachable.has(i.id));
    if (!item) return false;
    if (go(item.x, item.z, item.reach * 0.9)) press("KeyF");
    else unreachable.add(item.id);
    return true;
  };
  const gatherWood = (count: number) => {
    while (!over && p.state().inventory.wood < count && gather("wood"));
  };
  const feed = (below: number) => {
    for (let s = p.state(); !over && s.inventory.wood > 0 && s.fire.fuel < below; ) {
      const wood = s.inventory.wood;
      s = press("KeyF");
      if (s.inventory.wood === wood) return;
      r.burnt++;
    }
  };
  const eat = () => {
    for (let s = p.state(); !over && s.gauges.food < eatBelow && s.inventory.rations + s.inventory.berries > 0; ) {
      const before = s.inventory;
      s = press("KeyR");
      r.rations += before.rations - s.inventory.rations;
      r.berries += before.berries - s.inventory.berries;
    }
  };
  const isDay = () => {
    const t = p.state().time;
    return t.hour >= 6 && t.hour < (t.day === start.day ? 18 : 17);
  };

  while (!over) {
    if (o.profile === "passif") {
      tick(0.5);
    } else if (isDay()) {
      // Arrivé au crépuscule, le premier soir ne laisse que le temps du bois.
      const firstEvening = p.state().time.day === start.day && start.hour >= 15;
      if (!firstEvening || careful) gather("wreck");
      eat();
      if (!firstEvening) for (let i = careless ? 1 : 2; i > 0; i--) gather("bush");
      gatherWood(careless ? 3 : 6);
      home();
      while (!over && isDay()) {
        const s = tick(1);
        eat();
        if (careless) {
          if (s.gauges.warmth < 25) feed(25);
          continue;
        }
        feed(25);
        if (s.inventory.wood < 6 && s.time.hour > 13) {
          gatherWood(6);
          home();
        }
      }
    } else {
      // Nuit : près du feu, on le nourrit et on dort à partir de 21 h.
      const { hour } = p.state().time;
      const bedtime = hour >= 21 || hour < 5;
      eat();
      feed(careless ? 50 : !bedtime ? 25 : careful ? 95 : 75);
      const s = p.state();
      if (bedtime && s.gauges.energy <= 85 && s.fire.heat > 0) {
        const from = brief();
        press("KeyV");
        while (!over && p.state().sleeping) tick(1 / 30);
        r.nights.push(`${from} -> ${brief()} ${document.getElementById("message")!.textContent}`);
      } else tick(1);
    }
  }
  r.bites = p.sounds("snarl").length;
  return r;
}
