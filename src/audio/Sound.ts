/**
 * Sons générés en direct avec la Web Audio API : aucun fichier audio.
 * Le navigateur n'autorise le son qu'après une action du joueur : appeler unlock() au premier clic.
 */
export type SoundName = "howl" | "growl" | "snarl" | "yelp" | "flare" | "crackle" | "pickUp" | "log" | "crash";

export class Sound {
  /** Appelé à chaque son réellement joué (utilisé par les tests). */
  onPlay: ((name: SoundName, pan: number, volume: number) => void) | null = null;
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private reverb!: ConvolverNode;
  private noise!: AudioBuffer;
  private windGain!: GainNode;
  private fireGain!: GainNode;
  private engine: { gain: GainNode; tones: { o: OscillatorNode; ratio: number }[]; sources: AudioScheduledSourceNode[] } | null = null;
  private crackleTimer = 0;
  private fireLevel = 0;

  get ready() {
    return this.ctx !== null;
  }

  unlock() {
    if (this.ctx) return;
    const ctx = (this.ctx = new AudioContext());
    this.master = ctx.createGain();
    this.master.gain.value = 0.8;
    this.master.connect(ctx.destination);

    // Bruit blanc réutilisé par le vent, le feu et les grognements
    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    // Réverbération de montagne : réponse impulsionnelle de bruit qui décroît
    this.reverb = ctx.createConvolver();
    const irLen = ctx.sampleRate * 2.8;
    const ir = ctx.createBuffer(2, irLen, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      for (let i = 0; i < irLen; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / irLen, 3);
    }
    this.reverb.buffer = ir;
    const wet = ctx.createGain();
    wet.gain.value = 0.35;
    this.reverb.connect(wet).connect(this.master);

    this.startWind();
    this.startFire();
  }

  private loopNoise(): AudioBufferSourceNode {
    const src = this.ctx!.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    src.start();
    return src;
  }

  private startWind() {
    const ctx = this.ctx!;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = 450;
    filter.Q.value = 0.8;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 250;
    lfo.connect(lfoGain).connect(filter.frequency);
    lfo.start();
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0.05;
    this.loopNoise().connect(filter).connect(this.windGain).connect(this.master);
  }

  private startFire() {
    const ctx = this.ctx!;
    const low = ctx.createBiquadFilter();
    low.type = "lowpass";
    low.frequency.value = 180;
    this.fireGain = ctx.createGain();
    this.fireGain.gain.value = 0;
    this.loopNoise().connect(low).connect(this.fireGain).connect(this.master);
  }

  /** À appeler à chaque image. fire : 0 à 1 selon la proximité et la force du feu. */
  update(dt: number, fire: number, night: number) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.fireLevel = fire;
    this.fireGain.gain.setTargetAtTime(fire * 0.35, t, 0.2);
    this.windGain.gain.setTargetAtTime(0.04 + night * 0.04, t, 1);
    this.crackleTimer -= dt;
    if (fire > 0.05 && this.crackleTimer <= 0) {
      this.crackle(fire);
      this.crackleTimer = 0.03 + Math.random() * 0.15 / Math.max(0.2, fire);
    }
  }

  private crackle(level: number) {
    this.onPlay?.("crackle", 0, level);
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 1500 + Math.random() * 2500;
    const g = ctx.createGain();
    const peak = level * (0.05 + Math.random() * 0.12);
    g.gain.setValueAtTime(peak, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.01 + Math.random() * 0.03);
    src.connect(hp).connect(g).connect(this.master);
    src.start(t, Math.random() * 1.5, 0.05);
  }

  /** Branche une source spatialisée : pan de -1 (gauche) à 1 (droite). */
  private out(pan: number, volume: number, reverb = 0.6): AudioNode {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    g.gain.value = volume;
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    g.connect(p);
    p.connect(this.master);
    const send = ctx.createGain();
    send.gain.value = reverb;
    p.connect(send).connect(this.reverb);
    return g;
  }

  /** Moteur d'avion : un grondement au rythme des cylindres, et le souffle de l'hélice. */
  startEngine() {
    if (!this.ctx || this.engine) return;
    const ctx = this.ctx;
    const gain = ctx.createGain();
    gain.gain.value = 0.0001;
    gain.connect(this.master);
    const low = ctx.createBiquadFilter();
    low.type = "lowpass";
    low.frequency.value = 420;
    low.connect(gain);
    const tones = ([["sawtooth", 1, 0.3], ["square", 0.5, 0.22], ["sawtooth", 1.51, 0.1]] as const).map(([type, ratio, level]) => {
      const o = ctx.createOscillator();
      o.type = type;
      const g = ctx.createGain();
      g.gain.value = level;
      o.connect(g).connect(low);
      o.start();
      return { o, ratio };
    });
    const air = ctx.createBiquadFilter();
    air.type = "bandpass";
    air.frequency.value = 700;
    air.Q.value = 0.5;
    const airGain = ctx.createGain();
    airGain.gain.value = 0.16;
    const noise = this.loopNoise();
    noise.connect(air).connect(airGain).connect(gain);
    this.engine = { gain, tones, sources: [noise, ...tones.map((t) => t.o)] };
  }

  /** Régime du moteur en tours par minute, et volume de 0 à 1. */
  setEngine(rpm: number, level: number) {
    if (!this.ctx || !this.engine) return;
    const t = this.ctx.currentTime;
    this.engine.gain.gain.setTargetAtTime(0.3 * level, t, level < 1 ? 0.05 : 0.6);
    for (const { o, ratio } of this.engine.tones) o.frequency.setTargetAtTime((rpm / 60) * 2 * ratio, t, 0.15);
  }

  /** Le blizzard autour de l'avion, de 0 à 1. */
  setStorm(level: number) {
    if (this.ctx) this.windGain.gain.setTargetAtTime(0.05 + 0.4 * level, this.ctx.currentTime, 0.5);
  }

  /** L'avion dans les arbres : des branches, un choc sourd, des débris. */
  crash() {
    if (!this.ctx) return;
    this.onPlay?.("crash", 0, 1);
    for (let i = 0; i < 6; i++) this.knock(i * 0.07, 700 + 350 * (i % 3), 0.09, 0.35);
    this.knock(0.3, 90, 0.9, 1.6);
    this.knock(0.34, 260, 0.5, 0.8);
    for (let i = 0; i < 7; i++) this.knock(0.6 + i * 0.13, 1500 + 420 * (i % 4), 0.07, 0.18 - i * 0.02);
  }

  /** Le moteur s'éloigne et se tait. */
  fadeEngine(seconds: number) {
    if (!this.ctx || !this.engine) return;
    const { gain, sources } = this.engine;
    const t = this.ctx.currentTime;
    gain.gain.cancelScheduledValues(t);
    gain.gain.setTargetAtTime(0.0001, t, seconds / 4);
    for (const s of sources) s.stop(t + seconds + 0.2);
    this.engine = null;
  }

  /** Hurlement de loup : montée, tenue avec vibrato, descente. */
  howl(pan: number, volume: number, delay = 0, pitch = 1) {
    if (!this.ctx) return;
    this.onPlay?.("howl", pan, volume);
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const dur = 2.6 + Math.random() * 1.2;
    const dest = this.out(pan, volume, 0.9);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(0.25, t + 0.45);
    env.gain.setValueAtTime(0.25, t + dur - 0.9);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const bp = ctx.createBiquadFilter();
    bp.type = "lowpass";
    bp.frequency.value = 1600;
    env.connect(bp).connect(dest);

    const base = 360 * pitch;
    const vib = ctx.createOscillator();
    vib.frequency.value = 5 + Math.random();
    const vibGain = ctx.createGain();
    vibGain.gain.setValueAtTime(0, t);
    vibGain.gain.linearRampToValueAtTime(9 * pitch, t + 1.2);
    vib.connect(vibGain);

    for (const [mult, type, level] of [[1, "sine", 1], [2, "triangle", 0.18]] as const) {
      const o = ctx.createOscillator();
      o.type = type;
      const f = o.frequency;
      f.setValueAtTime(base * mult, t);
      f.exponentialRampToValueAtTime(base * 1.65 * mult, t + 0.8);
      f.setValueAtTime(base * 1.65 * mult, t + dur - 1.0);
      f.exponentialRampToValueAtTime(base * 1.1 * mult, t + dur);
      vibGain.connect(f);
      const lg = ctx.createGain();
      lg.gain.value = level;
      o.connect(lg).connect(env);
      o.start(t);
      o.stop(t + dur + 0.1);
    }
    vib.start(t);
    vib.stop(t + dur + 0.1);
  }

  /** Grondement sourd d'un loup qui approche. */
  growl(pan: number, volume: number) {
    if (this.ctx) this.onPlay?.("growl", pan, volume);
    this.rough(pan, volume, 1.3, 260, 24, 0.12);
  }

  /** Attaque : bref et violent. */
  snarl(pan: number) {
    if (this.ctx) this.onPlay?.("snarl", pan, 1);
    this.rough(pan, 1, 0.5, 900, 38, 0.3);
  }

  private rough(pan: number, volume: number, dur: number, cutoff: number, rate: number, level: number) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const dest = this.out(pan, volume, 0.3);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(level, t + 0.08);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    // Modulation rapide de l'amplitude : le côté « râpeux »
    const am = ctx.createGain();
    am.gain.value = 0.5;
    const lfo = ctx.createOscillator();
    lfo.type = "square";
    lfo.frequency.value = rate;
    const lfoG = ctx.createGain();
    lfoG.gain.value = 0.5;
    lfo.connect(lfoG).connect(am.gain);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = cutoff;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const saw = ctx.createOscillator();
    saw.type = "sawtooth";
    saw.frequency.value = 75;
    const sawG = ctx.createGain();
    sawG.gain.value = 0.4;
    src.connect(lp);
    saw.connect(sawG).connect(lp);
    lp.connect(am).connect(env).connect(dest);
    src.start(t, Math.random());
    src.stop(t + dur);
    saw.start(t);
    saw.stop(t + dur);
    lfo.start(t);
    lfo.stop(t + dur);
  }

  /** Tir de fusée : souffle qui monte puis éclatement. */
  flare() {
    if (!this.ctx) return;
    this.onPlay?.("flare", 0, 1);
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const dest = this.out(0, 1, 0.8);
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.Q.value = 2;
    bp.frequency.setValueAtTime(400, t);
    bp.frequency.exponentialRampToValueAtTime(3000, t + 0.9);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5, t + 0.05);
    g.gain.exponentialRampToValueAtTime(0.05, t + 0.9);
    g.gain.setValueAtTime(0.8, t + 0.95);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.8);
    src.connect(bp).connect(g).connect(dest);
    src.start(t);
    src.stop(t + 2);
  }

  /** Branche ramassée : deux petits craquements de bois. */
  pickUp() {
    if (!this.ctx) return;
    this.onPlay?.("pickUp", 0, 1);
    this.knock(0, 900, 0.05, 0.16);
    this.knock(0.07, 1250, 0.04, 0.1);
  }

  /** Bûche posée dans le feu : un choc sourd, puis les braises remuent. */
  log() {
    if (!this.ctx) return;
    this.onPlay?.("log", 0, 1);
    this.knock(0, 220, 0.14, 0.4);
    for (let i = 0; i < 4; i++) this.knock(0.08 + i * 0.06, 2200 + i * 300, 0.03, 0.08);
  }

  /** Choc bref : du bruit filtré autour d'une fréquence. */
  private knock(delay: number, freq: number, dur: number, level: number) {
    const ctx = this.ctx!;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.Q.value = 3;
    bp.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(level, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(bp).connect(g).connect(this.out(0, 1, 0.15));
    src.start(t, Math.random());
    src.stop(t + dur);
  }

  /** Un loup blessé ou effrayé : glapissement court. */
  yelp(pan: number, volume: number) {
    if (!this.ctx) return;
    this.onPlay?.("yelp", pan, volume);
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const dest = this.out(pan, volume, 0.5);
    const o = ctx.createOscillator();
    o.type = "triangle";
    o.frequency.setValueAtTime(900, t);
    o.frequency.exponentialRampToValueAtTime(500, t + 0.25);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.2, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + 0.35);
  }

  get fire() {
    return this.fireLevel;
  }
}
