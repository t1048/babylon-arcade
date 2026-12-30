/** メダル・景品・音量。変わるたびにその場で保存する（タブを閉じても失わない）。
 *  別のタブと同じ保存を使うので、変えるときは必ず読み直してから加減する */
import { isPrizeId, type PrizeId } from './world/prize-list.ts';
const KEY = 'babylon-arcade-v1', START = 100, LOW = 10, MAX = 9_999_999;
export type WalletChange = 'medals' | 'prizes' | 'volume';

export class Wallet {
  medals = START; volume = 0.6;
  /** 取った景品の数 */
  prizes: Partial<Record<PrizeId, number>> = {};
  private listeners: ((kind: WalletChange) => void)[] = [];
  /** 最後の保存に失敗した。保存の中身は古いので、読み直さず手元の値を正とする */
  private unsaved = false;

  constructor() {
    this.pull();
    // 別のタブが変えたとき、戻るボタンで復元されたとき、表に戻ったとき
    const sync = () => this.change(() => {}, false);
    addEventListener('storage', (e) => { if (e.key === KEY) sync(); });
    addEventListener('pageshow', (e) => { if (e.persisted) sync(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
  }
  onChange(f: (kind: WalletChange) => void): void { this.listeners.push(f); }
  /** 払う。足りなければ何もせず false */
  spend(n: number): boolean { let ok = false; this.change(() => { if (n >= 0 && this.medals >= n) { this.medals -= Math.floor(n); ok = true; } }); return ok; }
  earn(n: number): void { if (n > 0) this.change(() => { this.medals = Math.min(MAX, this.medals + Math.floor(n)); }); }
  addPrize(id: PrizeId): void { this.change(() => { this.prizes[id] = (this.prizes[id] ?? 0) + 1; }); }
  /** 両替機。10 枚未満なら 100 枚まで補充し、増えた枚数を返す。使えなければ 0 */
  exchange(): number { let n = 0; this.change(() => { if (this.medals < LOW) { n = START - this.medals; this.medals = START; } }); return n; }
  setVolume(v: number): void { this.change(() => { this.volume = Math.max(0, Math.min(1, v)); }); }

  /** 読み直す → 変える → 保存 → 変わったことを知らせる */
  private change(f: () => void, save = true): void {
    const medals = this.medals, volume = this.volume, prizes = JSON.stringify(this.prizes);
    this.pull(); f(); if (save) this.save();
    const tell = (kind: WalletChange) => { for (const l of this.listeners) l(kind); };
    if (this.medals !== medals) tell('medals'); if (JSON.stringify(this.prizes) !== prizes) tell('prizes'); if (this.volume !== volume) tell('volume');
  }
  /** 保存を読む。ない・壊れている・読めないときは、手元の値のまま続ける */
  private pull(): void {
    if (this.unsaved) return;
    try {
      const d: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null'); if (!d || typeof d !== 'object') return;
      const o = d as Record<string, unknown>, count = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
      if (count(o.medals)) this.medals = Math.min(MAX, Math.floor(o.medals));
      if (count(o.volume)) this.volume = Math.min(1, o.volume);
      if (o.prizes && typeof o.prizes === 'object' && !Array.isArray(o.prizes)) { this.prizes = {}; for (const [id, n] of Object.entries(o.prizes)) if (isPrizeId(id) && count(n) && n >= 1) this.prizes[id] = Math.floor(n); }
    } catch { /* 初期値か手元の値で遊べる */ }
  }
  private save(): void {
    try { localStorage.setItem(KEY, JSON.stringify({ medals: this.medals, volume: this.volume, prizes: this.prizes })); this.unsaved = false; } catch { this.unsaved = true; /* 保存できなくても遊べる */ }
  }
}
