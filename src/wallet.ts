/** メダル・景品・音量。変わるたびにその場で保存する（タブを閉じても失わない） */
import { isPrizeId, type PrizeId } from './world/prize-list.ts';
const KEY = 'babylon-arcade-v1', START = 100, LOW = 10, MAX = 9_999_999;

export class Wallet {
  medals = START; volume = 0.6;
  /** 取った景品の数 */
  prizes: Partial<Record<PrizeId, number>> = {};
  private listeners: ((kind: 'medals' | 'prizes') => void)[] = [];

  constructor() {
    try {
      const d: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null'); if (!d || typeof d !== 'object') return;
      const o = d as Record<string, unknown>, count = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
      if (count(o.medals)) this.medals = Math.min(MAX, Math.floor(o.medals));
      if (count(o.volume)) this.volume = Math.min(1, o.volume);
      if (o.prizes && typeof o.prizes === 'object') for (const [id, n] of Object.entries(o.prizes)) if (isPrizeId(id) && count(n) && n >= 1) this.prizes[id] = Math.floor(n);
    } catch { /* 壊れた保存や保存できない環境では、初期値で始める */ }
  }
  onChange(f: (kind: 'medals' | 'prizes') => void): void { this.listeners.push(f); }
  /** 払う。足りなければ何もせず false */
  spend(n: number): boolean { if (!(n >= 0) || this.medals < n) return false; this.medals -= Math.floor(n); this.changed('medals'); return true; }
  earn(n: number): void { if (!(n > 0)) return; this.medals = Math.min(MAX, this.medals + Math.floor(n)); this.changed('medals'); }
  addPrize(id: PrizeId): void { this.prizes[id] = (this.prizes[id] ?? 0) + 1; this.changed('prizes'); }
  /** 両替機。10 枚未満なら 100 枚まで補充し、増えた枚数を返す。使えなければ 0 */
  exchange(): number { if (this.medals >= LOW) return 0; const n = START - this.medals; this.earn(n); return n; }
  setVolume(v: number): void { this.volume = Math.max(0, Math.min(1, v)); this.save(); }
  private changed(kind: 'medals' | 'prizes'): void { this.save(); for (const f of this.listeners) f(kind); }
  private save(): void { try { localStorage.setItem(KEY, JSON.stringify({ medals: this.medals, volume: this.volume, prizes: this.prizes })); } catch { /* 保存できなくても遊べる */ } }
}
