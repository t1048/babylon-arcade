/** 画面の文字とボタン（DOM）。台が使うのは big / toast / status / help / okLabel / gauge */
import type { Input, Key } from './input.ts';
import type { HelpLine } from './machines/machine.ts';
/** 画面の端から、文字やボタンで隠れている幅（px）。台のカメラはこの内側に収める */
export interface Insets { l: number; r: number; t: number; b: number }

const HTML = `
<div id="cross" hidden></div>
<div id="head" hidden>
  <div id="bar"><div id="medals">0</div><div class="gap"></div><button id="gear" class="small" aria-label="設定">設定</button><button id="guideBtn" class="small" hidden>攻略</button><button id="quit" class="small" hidden>やめる</button></div>
  <div id="help" hidden></div><div id="status"></div>
</div>
<div id="big"></div><div id="gauge" hidden><i></i></div>
<button id="prompt" hidden></button>
<div id="stick" hidden><i></i></div>
<div id="dpad"><i class="up">▲</i><i class="down">▼</i><i class="left">◀</i><i class="right">▶</i></div><button id="ok">決定</button>
<div id="toast"></div>
<div id="title" class="panel"><h1>メダルとクレーンの<br>ゲームセンター</h1>
<p>歩く: WASD・矢印 ／ 画面の左をなぞる<br>見回す: マウス ／ 画面の右をなぞる<br>台の前で「遊ぶ」を押す</p><button id="go" class="go">はじめる</button></div>
<div id="settings" class="panel" hidden><div class="card"><label><span>音量 <span id="volText"></span></span><input id="vol" type="range" min="0" max="100" step="5"></label><button id="close" class="go" style="font-size:18px;padding:10px">とじる</button></div></div>
<div id="guide" class="panel" hidden><div class="card"><h2 id="guideName"></h2><ul id="guideList"></ul><button id="guideClose" class="go" style="font-size:18px;padding:10px">とじる</button></div></div>`;

export class Ui {
  /** 画面のボタンを出すか（タッチ端末か、最後の入力がタッチ） */
  touch = false;
  insets: Insets = { l: 0, r: 0, t: 0, b: 0 };
  onStart: () => void = () => {}; onPrompt: () => void = () => {}; onQuit: () => void = () => {};
  onVolume: (v: number) => void = () => {}; onSettings: (open: boolean) => void = () => {}; onGuide: (open: boolean) => void = () => {};
  private el: (id: string) => HTMLElement; private root: HTMLElement; private coarse = matchMedia('(pointer: coarse)');
  private toastTimer = 0; private playing = false; private promptText = ''; private lastTap = -1e9;

  constructor(input: Input, volume: number) {
    this.root = document.getElementById('ui')!; this.root.innerHTML = HTML; this.el = (id) => document.getElementById(id)!;
    const vol = this.el('vol') as HTMLInputElement, show = () => { this.el('volText').textContent = vol.value + '%'; };
    vol.value = String(Math.round(volume * 100)); show();
    vol.addEventListener('input', () => { show(); this.onVolume(Number(vol.value) / 100); });
    this.click('go', () => this.onStart()); this.click('prompt', () => this.onPrompt()); this.click('quit', () => this.onQuit());
    this.click('gear', () => this.openSettings(true)); this.click('close', () => this.openSettings(false));
    this.click('guideBtn', () => this.openGuide(true)); this.click('guideClose', () => this.openGuide(false));
    this.el('guideClose').addEventListener('keydown', (e) => { if (e.repeat) e.preventDefault(); }); // 「遊ぶ」の決定を押したままでも、すぐ閉じない
    addEventListener('keydown', (e) => { if (e.code !== 'Escape') return; if (!this.el('settings').hidden) this.openSettings(false); if (!this.el('guide').hidden) this.openGuide(false); });
    this.bindPad(input);
    input.onKind = (t) => this.setTouch(this.coarse.matches || t); this.setTouch(this.coarse.matches);
    addEventListener('resize', () => this.measure()); this.el('go').focus();
  }
  // ---- 台から使う ----
  /** 画面中央の大きな文字。jackpot はいちばん大きい */
  big(text: string, kind: 'win' | 'jackpot' | 'lose' | 'info' = 'info', seconds = 1.4): void {
    const e = this.el('big'); e.className = ''; e.textContent = text; e.style.setProperty('--dur', seconds + 's'); void e.offsetWidth; e.className = `show ${kind}`;
  }
  /** 短い通知 */
  toast(text: string, seconds = 2.2): void { const e = this.el('toast'); e.textContent = text; e.classList.add('show'); clearTimeout(this.toastTimer); this.toastTimer = window.setTimeout(() => e.classList.remove('show'), seconds * 1000); }
  /** 上に出し続ける 1 行（残り時間、賭け枚数など）。空文字で消す */
  status(text: string): void { const e = this.el('status'); if (e.textContent !== text) e.textContent = text; }
  /** 操作の説明を入れ替える（始めたときは machine.help が自動で出る） */
  help(name: string, lines: readonly HelpLine[]): void {
    const e = this.el('help'); e.replaceChildren(); const add = (p: HTMLElement, tag: string, cls: string, text: string) => { const n = document.createElement(tag); n.className = cls; n.textContent = text; p.append(n); return n; };
    add(e, 'span', 'name', name); for (const [k, t] of lines) { const row = add(e, 'span', 'row', ''); add(row, 'kbd', '', k); row.append(t); } this.measure();
  }
  /** 攻略の中身を入れ替える。なければ「攻略」ボタンを隠す（始めたときは machine.guide が自動で入る） */
  guide(name: string, lines?: readonly string[]): void {
    const on = !!lines?.length; this.el('guideBtn').hidden = !on; this.root.classList.toggle('guided', on); this.el('guideName').textContent = `${name}の攻略`;
    this.el('guideList').replaceChildren(...(lines ?? []).map((s) => { const n = document.createElement('li'); n.textContent = s; return n; }));
  }
  /** 画面の決定ボタンの文字（4 文字くらいまで） */
  okLabel(text = '決定'): void { const e = this.el('ok'); if (e.textContent !== text) e.textContent = text; }
  /** 長押しの量（0〜1）。null で消す */
  gauge(v: number | null): void { const e = this.el('gauge'); e.hidden = v === null; if (v !== null) (e.firstElementChild as HTMLElement).style.width = `${Math.min(1, v) * 100}%`; }

  // ---- main から使う ----
  medals(n: number, up = false): void { const e = this.el('medals'); e.textContent = String(n); if (up) { e.classList.remove('up'); void e.offsetWidth; e.classList.add('up'); } }
  closeTitle(): void { this.el('title').hidden = true; this.el('head').hidden = false; this.el('cross').hidden = false; }
  setPlaying(on: boolean): void {
    this.playing = on; if (!on) this.guide(''); this.root.classList.toggle('play', on); this.el('quit').hidden = !on; this.el('help').hidden = !on; this.el('cross').hidden = on;
    this.status(''); this.okLabel(); this.gauge(null); this.measure();
  }
  prompt(text: string): void { if (text === this.promptText) return; this.promptText = text; const e = this.el('prompt'); e.hidden = !text; e.textContent = text; const k = document.createElement('kbd'); k.textContent = 'E'; e.append(k); }
  stick(s: Input['stick']): void { const e = this.el('stick'); e.hidden = !s; if (s) { e.style.left = s.x + 'px'; e.style.top = s.y + 'px'; (e.firstElementChild as HTMLElement).style.transform = `translate(${s.dx}px,${s.dy}px)`; } }
  openSettings(on: boolean): void { this.el('settings').hidden = !on; this.onSettings(on); }
  /** 知らせずに閉じる。開いていたら true */
  closeGuide(): boolean { const e = this.el('guide'), open = !e.hidden; e.hidden = true; return open; }
  openGuide(on: boolean): void { this.el('guide').hidden = !on; this.onGuide(on); if (on) this.el('guideClose').focus(); }

  setVolume(v: number): void { const e = this.el('vol') as HTMLInputElement; e.value = String(Math.round(v * 100)); this.el('volText').textContent = e.value + '%'; }

  /** ほかの指が触れていると click が出ないことがあるので、指とペンは離した時点で実行する。
   *  直後に来る click は、下から現れた別のボタンに当たることもあるので、全ボタンで無視する（キーボードの click は detail が 0） */
  private click(id: string, f: () => void): void {
    const e = this.el(id), run = () => { (document.activeElement as HTMLElement | null)?.blur(); f(); };
    e.addEventListener('pointerup', (p) => {
      if (p.pointerType === 'mouse') return; const r = e.getBoundingClientRect();
      if (p.clientX < r.left || p.clientX > r.right || p.clientY < r.top || p.clientY > r.bottom) return; // 外へずらして離したら取り消し
      this.lastTap = p.timeStamp; run();
    });
    e.addEventListener('click', (c) => { if (c.detail === 0 || c.timeStamp - this.lastTap > 700) run(); });
  }
  private setTouch(on: boolean): void { if (on === this.touch) return; this.touch = on; this.root.classList.toggle('touch', on); this.measure(); }
  private measure(): void {
    if (!this.playing) return;
    const box = (id: string) => this.el(id).getBoundingClientRect(), head = box('head');
    const i: Insets = { l: 0, r: 0, t: head.bottom + 4, b: 14 };
    if (this.touch) { const d = box('dpad'), o = box('ok'); if (innerWidth > innerHeight) { i.l = d.right; i.r = innerWidth - o.left; } else i.b = innerHeight - d.top + 6; }
    this.insets = i;
  }
  /** 十字キーは 1 枚の円として扱い、指を滑らせても向きが変わる */
  private bindPad(input: Input): void {
    const pad = this.el('dpad'), ok = this.el('ok'), marks = new Map<number, Element>();
    const clear = (id: number, cancelled = false) => { if (cancelled) input.cancel('p' + id); else input.up('p' + id); marks.get(id)?.classList.remove('on'); marks.delete(id); };
    const steer = (e: PointerEvent) => {
      const r = pad.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
      if (Math.hypot(x, y) < 0.1) { clear(e.pointerId); return; }
      const k: Key = Math.abs(x) > Math.abs(y) ? (x > 0 ? 'right' : 'left') : y > 0 ? 'down' : 'up', m = pad.querySelector('.' + k)!;
      if (marks.get(e.pointerId) !== m) { marks.get(e.pointerId)?.classList.remove('on'); marks.set(e.pointerId, m); m.classList.add('on'); }
      input.down('p' + e.pointerId, k);
    };
    const grab = (el: HTMLElement, e: PointerEvent) => { e.preventDefault(); try { el.setPointerCapture(e.pointerId); } catch { /* すでに離れた指 */ } };
    pad.addEventListener('pointerdown', (e) => { grab(pad, e); steer(e); });
    pad.addEventListener('pointermove', (e) => { if (pad.hasPointerCapture(e.pointerId)) steer(e); });
    ok.addEventListener('pointerdown', (e) => { grab(ok, e); marks.set(e.pointerId, ok); ok.classList.add('on'); input.down('p' + e.pointerId, 'ok'); });
    for (const el of [pad, ok]) for (const n of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) el.addEventListener(n, (e) => clear(e.pointerId, n !== 'pointerup'));
  }
}
