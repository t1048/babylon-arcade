/** キーボードとタッチを 1 つにまとめる。
 *  held = 押している間、pressed = 押したフレームだけ true。
 *  released = 指やキーを自分で離したフレームだけ true。中断（取り消し・フォーカス喪失・画面の切り替え）では true にならない。
 *  1 フレームより短いタップでも、pressed と held は必ず 1 フレーム true になる。 */
export type Key = 'up' | 'down' | 'left' | 'right' | 'ok' | 'back';
export type Keys = Readonly<Record<Key, boolean>>;
/** 台の update に渡るもの */
export interface MachineInput { readonly held: Keys; readonly pressed: Keys; readonly released: Keys }

const KEYS: readonly Key[] = ['up', 'down', 'left', 'right', 'ok', 'back'];
const CODES: Record<string, Key> = {
  ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
  Enter: 'ok', NumpadEnter: 'ok', Space: 'ok', KeyE: 'ok', Escape: 'back', Backspace: 'back',
};
const none = (): Record<Key, boolean> => ({ up: false, down: false, left: false, right: false, ok: false, back: false });
const STICK = 50; // スティックを倒しきる距離（px）

export class Input implements MachineInput {
  held = none(); pressed = none(); released = none();
  /** 歩行用: 左スティック（-1〜1、y は前が +）と、このフレームの視点の移動量（ラジアン） */
  move = { x: 0, y: 0 }; look = { x: 0, y: 0 };
  /** スティックの表示用。触れていなければ null */
  stick: { x: number; y: number; dx: number; dy: number } | null = null;
  /** 開始画面と設定画面では false。ブラウザ本来のキー操作に任せる */
  enabled = false;
  /** 歩いているときだけ、画面のドラッグとポインターロックを使う */
  walking = false;
  /** 最後の入力がタッチかどうかの変化を知らせる */
  onKind: (touch: boolean) => void = () => {};

  private sources = new Map<string, Key>(); // 押している元（キーや指）ごとの割り当て
  private queue = new Set<Key>(); private ups = new Set<Key>();
  private lookAcc = { x: 0, y: 0 };
  private stickId = -1; private lookId = -1; private last = { x: 0, y: 0 };
  private canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    addEventListener('keydown', (e) => {
      const k = CODES[e.code]; if (!k || !this.enabled || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault(); this.onKind(false); if (!e.repeat) this.down('k' + e.code, k);
    });
    addEventListener('keyup', (e) => this.up('k' + e.code));
    addEventListener('blur', () => this.releaseAll());
    document.addEventListener('visibilitychange', () => this.releaseAll());
    addEventListener('pointerdown', (e) => this.onKind(e.pointerType !== 'mouse'), true);
    addEventListener('resize', () => this.releaseAll());

    canvas.addEventListener('pointerdown', (e) => this.canvasDown(e));
    canvas.addEventListener('pointermove', (e) => this.canvasMove(e));
    for (const n of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) canvas.addEventListener(n, (e) => this.canvasUp(e.pointerId));
    // スクロール・拡大・長押しメニューを止める（音量のつまみだけは除く）
    document.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('gesturestart', (e) => e.preventDefault());
    document.addEventListener('dblclick', (e) => e.preventDefault());
    document.addEventListener('touchmove', (e) => { if (!(e.target instanceof HTMLInputElement)) e.preventDefault(); }, { passive: false });
  }

  /** 毎フレームの最初に 1 回呼ぶ */
  begin(): void {
    const down = new Set(this.sources.values());
    for (const k of KEYS) { this.pressed[k] = this.queue.has(k); this.held[k] = down.has(k) || this.pressed[k]; this.released[k] = !this.held[k] && this.ups.delete(k); }
    this.queue.clear(); // ups は、短いタップなら次のフレームで released になる
    this.look.x = this.lookAcc.x; this.look.y = this.lookAcc.y; this.lookAcc.x = this.lookAcc.y = 0;
    const s = this.stick;
    this.move.x = (this.held.right ? 1 : 0) - (this.held.left ? 1 : 0) + (s ? s.dx / STICK : 0);
    this.move.y = (this.held.up ? 1 : 0) - (this.held.down ? 1 : 0) - (s ? s.dy / STICK : 0);
    const l = Math.hypot(this.move.x, this.move.y); if (l > 1) { this.move.x /= l; this.move.y /= l; }
  }
  /** 同じ元が別のキーへ移ったとき（十字キーの上で指を滑らせたとき）も押し直しになる */
  down(source: string, k: Key): void { if (!this.enabled || this.sources.get(source) === k) return; this.up(source); this.sources.set(source, k); this.queue.add(k); this.ups.delete(k); }
  /** 自分で離した */
  up(source: string): void { const k = this.sources.get(source); if (k && this.cancel(source)) this.ups.add(k); }
  /** 中断された。released にしない。ほかに押している元がなくなったら true */
  cancel(source: string): boolean { const k = this.sources.get(source); return this.sources.delete(source) && ![...this.sources.values()].includes(k!); }
  /** 押した記録も含めて全部離す。場面の切り替えとフォーカスを失ったときに使う */
  releaseAll(): void { this.sources.clear(); this.queue.clear(); this.ups.clear(); this.stick = null; this.stickId = this.lookId = -1; this.lookAcc.x = this.lookAcc.y = 0; }

  lock(): void {
    if (document.pointerLockElement || !this.canvas.requestPointerLock) return;
    try { (this.canvas.requestPointerLock() as unknown as Promise<void> | undefined)?.catch?.(() => {}); } catch { /* 使えなくてもドラッグで見回せる */ }
  }
  unlock(): void { if (document.pointerLockElement) document.exitPointerLock(); }

  private canvasDown(e: PointerEvent): void {
    if (!this.walking || !this.enabled) return;
    if (e.pointerType === 'mouse') this.lock();
    try { this.canvas.setPointerCapture(e.pointerId); } catch { /* すでに離れた指 */ }
    if (e.pointerType !== 'mouse' && e.clientX < innerWidth * 0.45 && this.stickId < 0) { this.stickId = e.pointerId; this.stick = { x: e.clientX, y: e.clientY, dx: 0, dy: 0 }; }
    else if (this.lookId < 0) { this.lookId = e.pointerId; this.last = { x: e.clientX, y: e.clientY }; }
  }
  private canvasMove(e: PointerEvent): void {
    if (!this.walking || !this.enabled) return;
    if (document.pointerLockElement === this.canvas) { this.lookAcc.x += e.movementX * 0.0022; this.lookAcc.y += e.movementY * 0.0022; return; }
    if (e.pointerId === this.stickId && this.stick) {
      const s = this.stick, dx = e.clientX - s.x, dy = e.clientY - s.y, l = Math.max(1, Math.hypot(dx, dy) / STICK); s.dx = dx / l; s.dy = dy / l;
    } else if (e.pointerId === this.lookId) {
      const k = e.pointerType === 'mouse' ? 0.004 : 0.0062;
      this.lookAcc.x += (e.clientX - this.last.x) * k; this.lookAcc.y += (e.clientY - this.last.y) * k; this.last = { x: e.clientX, y: e.clientY };
    }
  }
  private canvasUp(id: number): void { if (id === this.stickId) { this.stickId = -1; this.stick = null; } if (id === this.lookId) this.lookId = -1; }
}
