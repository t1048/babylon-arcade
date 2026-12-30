/** 音はすべてその場で合成する。start() は最初のタップの中で呼ぶ（iPhone 対策） */
export type Sfx =
  | 'coin'    // メダルの投入
  | 'button'  // ボタン・選択
  | 'start'   // 回転や爪の始まり
  | 'stop'    // リールなどが止まる
  | 'reach'   // あと 1 つでそろう
  | 'win'     // 小さい当たり
  | 'jackpot' // 大きい当たり・景品の獲得
  | 'lose'    // はずれ
  | 'drop'    // 物が落ちる
  | 'clink'   // メダル同士が当たる
  | 'tick';   // 球や針の小さい音
/** 鳴らし続ける音 */
export type LoopSfx = 'motor' | 'reel' | 'roll';

export class Sound {
  ctx: AudioContext | null = null;
  private master!: GainNode; private loopBus!: GainNode; private noise!: AudioBuffer; private volume: number;
  private loops = new Map<LoopSfx, () => void>(); private lastAt = new Map<Sfx, number>(); private nextBlip = 0;
  constructor(volume: number) {
    this.volume = volume;
    document.addEventListener('visibilitychange', () => { if (document.hidden) void this.ctx?.suspend(); else this.resume(); });
    for (const n of ['pointerup', 'touchend', 'click'] as const) addEventListener(n, () => this.resume());
  }
  start(): void {
    if (this.ctx) { this.resume(); return; }
    try {
      const c = (this.ctx = new AudioContext()), comp = c.createDynamicsCompressor();
      this.master = c.createGain(); this.master.gain.value = this.volume; this.master.connect(comp).connect(c.destination);
      this.loopBus = c.createGain(); this.loopBus.connect(this.master);
      this.noise = c.createBuffer(1, c.sampleRate * 3, c.sampleRate); const d = this.noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      // 店内のざわめき: 低いうなりと、人の声くらいの高さのゆれ
      this.hiss(260, 0.6, 0.02); const g = this.hiss(700, 0.9, 0.011), lfo = c.createOscillator(), amt = c.createGain();
      lfo.frequency.value = 0.23; amt.gain.value = 0.006; lfo.connect(amt).connect(g.gain); lfo.start(); this.resume();
    } catch { this.ctx = null; /* 音が出せなくても遊べる */ }
  }
  private resume(): void { if (this.ctx && this.ctx.state !== 'running') void this.ctx.resume().catch(() => {}); }
  setVolume(v: number): void { this.volume = v; if (this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02); }

  /** 効果音。gain は 1 が標準、pitch は高さの倍率。同じ音は 25 ms 以内に重ねない */
  play(name: Sfx, gain = 1, pitch = 1): void {
    const c = this.ctx; if (!c || c.state !== 'running') return;
    if (c.currentTime - (this.lastAt.get(name) ?? -1) < 0.025) return; this.lastAt.set(name, c.currentTime);
    const t = (f: number, at: number, len: number, vol: number, type: OscillatorType = 'triangle', to = f) => this.tone(f * pitch, at, len, vol * gain, type, to * pitch);
    const n = (f: number, at: number, len: number, vol: number) => this.burst(f * pitch, at, len, vol * gain);
    switch (name) {
      case 'coin': t(1850, 0, 0.09, 0.16, 'square', 2300); t(2790, 0.06, 0.28, 0.16); break;
      case 'button': t(620, 0, 0.06, 0.18, 'square', 760); break;
      case 'start': t(260, 0, 0.22, 0.2, 'sawtooth', 780); n(900, 0, 0.12, 0.15); break;
      case 'stop': t(190, 0, 0.1, 0.5, 'square', 90); n(1500, 0, 0.05, 0.4); break;
      case 'reach': for (let i = 0; i < 4; i++) t(i % 2 ? 1180 : 880, i * 0.09, 0.09, 0.2, 'square'); break;
      case 'win': [784, 988, 1175, 1568].forEach((f, i) => t(f, i * 0.08, 0.18, 0.24, 'square')); break;
      case 'jackpot': [523, 659, 784, 1047, 784, 1047, 1319, 1568].forEach((f, i) => { t(f, i * 0.12, 0.26, 0.24, 'square'); t(f / 2, i * 0.12, 0.3, 0.22); }); t(2093, 0.96, 0.8, 0.2); break;
      case 'lose': t(330, 0, 0.18, 0.16, 'triangle', 280); t(247, 0.16, 0.3, 0.16, 'triangle', 190); break;
      case 'drop': t(150, 0, 0.18, 0.6, 'sine', 55); n(420, 0, 0.12, 0.45); break;
      case 'clink': t(3100, 0, 0.07, 0.06, 'triangle', 2700); t(4300, 0, 0.05, 0.04); break;
      case 'tick': n(2600, 0, 0.025, 0.35); break;
    }
  }
  /** 鳴らし続ける音の入り切り。同じ状態で何度呼んでもよい */
  loop(name: LoopSfx, on: boolean): void {
    const c = this.ctx, stop = this.loops.get(name);
    if (!on) { stop?.(); this.loops.delete(name); return; }
    if (stop || !c) return;
    const out = c.createGain(); out.gain.setValueAtTime(0, c.currentTime); out.gain.linearRampToValueAtTime(1, c.currentTime + 0.08); out.connect(this.loopBus);
    const nodes: (OscillatorNode | AudioBufferSourceNode)[] = [];
    const osc = (type: OscillatorType, f: number, vol: number) => { const o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.value = f; g.gain.value = vol; o.connect(g).connect(out); o.start(); nodes.push(o); return g; };
    if (name === 'motor') { osc('sawtooth', 92, 0.05); osc('square', 184, 0.018); }
    else if (name === 'reel') { osc('triangle', 210, 0.05); const g = osc('triangle', 420, 0.03), l = c.createOscillator(), a = c.createGain(); l.frequency.value = 15; a.gain.value = 0.03; l.connect(a).connect(g.gain); l.start(); nodes.push(l); }
    else { const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(); s.buffer = this.noise; s.loop = true; f.type = 'bandpass'; f.frequency.value = 900; f.Q.value = 2; g.gain.value = 0.16; s.connect(f).connect(g).connect(out); s.start(); nodes.push(s); }
    this.loops.set(name, () => { out.gain.setTargetAtTime(0, c.currentTime, 0.03); for (const o of nodes) o.stop(c.currentTime + 0.2); });
  }
  /** 続き音をまとめて消す・戻す。台が 1 回だけ loop(名前, true) を呼んでいても、戻せば続きから鳴る */
  muteLoops(on: boolean): void { if (this.ctx) this.loopBus.gain.setTargetAtTime(on ? 0 : 1, this.ctx.currentTime, 0.02); }
  stopLoops(): void { for (const k of [...this.loops.keys()]) this.loop(k, false); }
  /** 遠くの台の電子音をときどき鳴らす */
  update(): void {
    const c = this.ctx; if (!c || c.state !== 'running' || c.currentTime < this.nextBlip) return;
    if (this.nextBlip) { const f = [523, 659, 784, 1047][Math.floor(Math.random() * 4)]; for (let i = 0; i < 3; i++) this.tone(f * (1 + i * 0.25), i * 0.11, 0.1, 0.012, 'square'); }
    this.nextBlip = c.currentTime + 1.5 + Math.random() * 4;
  }
  private tone(f: number, at: number, len: number, vol: number, type: OscillatorType, to = f): void {
    const c = this.ctx!, t = c.currentTime + at, o = c.createOscillator(), g = c.createGain(); o.type = type;
    o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(to, t + len);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g).connect(this.master); o.start(t); o.stop(t + len + 0.02);
  }
  private burst(f: number, at: number, len: number, vol: number): void {
    const c = this.ctx!, t = c.currentTime + at, s = c.createBufferSource(), b = c.createBiquadFilter(), g = c.createGain();
    s.buffer = this.noise; b.type = 'bandpass'; b.frequency.value = f; g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    s.connect(b).connect(g).connect(this.master); s.start(t, Math.random() * 2); s.stop(t + len + 0.02);
  }
  private hiss(f: number, q: number, vol: number): GainNode {
    const c = this.ctx!, s = c.createBufferSource(), b = c.createBiquadFilter(), g = c.createGain();
    s.buffer = this.noise; s.loop = true; b.type = 'bandpass'; b.frequency.value = f; b.Q.value = q; g.gain.value = vol; s.connect(b).connect(g).connect(this.master); s.start(); return g;
  }
}
