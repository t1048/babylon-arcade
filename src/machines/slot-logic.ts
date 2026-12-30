/** スロットの計算だけ（画面に依存しない）。
 *  回す前に役を抽選し、止める位置を最大 4 コマ滑らせて、当たった役だけをそろえる。ボーナスはそろうまで持ち越す */
export const CELLS = 21, SLIP = 4;
export interface Role { name: string; pay: number; chance: number }
/** 並びの番号 = 絵柄の番号。配当は賭け 1 枚あたり */
export const ROLES: readonly Role[] = [
  { name: '7', pay: 50, chance: 0.003 }, { name: 'BAR', pay: 20, chance: 0.008 }, { name: 'スイカ', pay: 8, chance: 0.018 }, { name: 'ベル', pay: 4, chance: 0.05 }, { name: 'チェリー', pay: 2, chance: 0.14 },
];
export const isBonus = (role: number) => role === 0 || role === 1;
/** 下から上への並び。小役はどこで押しても 4 コマ以内に来る間隔で置く */
export const REELS = ['342341203421034230412', '124320431204312430234', '032431024324310243214'].map((s) => [...s].map(Number));
/** 段は 1 = 上、0 = 中、-1 = 下。賭け 1 枚は最初の 1 本、2 枚は 3 本、3 枚は 5 本 */
export const LINES: readonly (readonly [number, number, number])[] = [[0, 0, 0], [1, 1, 1], [-1, -1, -1], [1, 0, -1], [-1, 0, 1]];
export const lineCount = (bet: number) => [0, 1, 3, 5][bet];
export const symbolAt = (reel: number, pos: number, row = 0) => REELS[reel][(((pos + row) % CELLS) + CELLS) % CELLS];
type Stops = readonly (number | null)[];

/** そろった線の一覧 */
export function hits(stops: readonly number[], bet: number): { line: number; role: number }[] {
  const out: { line: number; role: number }[] = [];
  for (let i = 0; i < lineCount(bet); i++) { const l = LINES[i], a = symbolAt(0, stops[0], l[0]); if (a === symbolAt(1, stops[1], l[1]) && a === symbolAt(2, stops[2], l[2])) out.push({ line: i, role: a }); }
  return out;
}
export const payout = (stops: readonly number[], bet: number) => hits(stops, bet).reduce((n, h) => n + ROLES[h.role].pay * bet, 0);

/** この止まり方の良さ。まだ回っているリールは「どこで押されても最善に滑らせた」平均で見る */
const memo = new Map<string, number>();
function value(stops: Stops, flag: number, bet: number): number {
  const key = `${stops.join()}|${flag}|${bet}`, had = memo.get(key); if (had !== undefined) return had;
  const next = stops.indexOf(null); let v = 0;
  if (next < 0) { const h = hits(stops as number[], bet), good = h.filter((x) => x.role === flag).length; v = (good ? 101 - good : 0) - (h.length - good) * 1000; }
  else for (let p = 0; p < CELLS; p++) v += best(stops, next, p, flag, bet).v / CELLS;
  memo.set(key, v); return v;
}
function best(stops: Stops, reel: number, pressed: number, flag: number, bet: number): { pos: number; v: number } {
  let r = { pos: pressed, v: -Infinity };
  for (let s = 0; s <= SLIP; s++) { const pos = (pressed + s) % CELLS, v = value(stops.map((x, i) => (i === reel ? pos : x)), flag, bet) - s * 0.01; if (v > r.v) r = { pos, v }; }
  return r;
}
/** 押された位置から、実際に止まる位置を決める。flag は当たっている役（なければ -1） */
export const chooseStop = (stops: Stops, reel: number, pressed: number, flag: number, bet: number): number => best(stops, reel, ((pressed % CELLS) + CELLS) % CELLS, flag, bet).pos;

/** 1 回ごとの抽選と、ボーナスの持ち越し */
export class Lottery {
  /** そろうまで持ち越しているボーナス（なければ -1） */
  carry = -1;
  /** 今回そろえてよい役（なければ -1） */
  draw(r = Math.random()): number {
    let role = -1; for (let i = 0; i < ROLES.length; i++) { r -= ROLES[i].chance; if (r < 0) { role = i; break; } }
    if (isBonus(role)) { if (this.carry < 0) this.carry = role; role = -1; }
    return role < 0 ? this.carry : role;
  }
  settle(stops: readonly number[], bet: number): number { if (hits(stops, bet).some((h) => h.role === this.carry)) this.carry = -1; return payout(stops, bet); }
}

/** 計算だけで n 回まわす。aim = true はボーナスを狙って押す人、false はでたらめに押す人 */
export function simulate(n: number, bet: number, aim: boolean): { back: number; hit: number; stray: number; missed: number } {
  const lot = new Lottery(); let paid = 0, hit = 0, stray = 0, missed = 0;
  for (let i = 0; i < n; i++) {
    const flag = lot.draw(), stops: (number | null)[] = [null, null, null];
    for (let r = 0; r < 3; r++) {
      let p = Math.floor(Math.random() * CELLS);
      if (aim && isBonus(flag)) { let top = -Infinity; for (let q = 0; q < CELLS; q++) { const v = best(stops, r, q, flag, bet).v; if (v > top) { top = v; p = q; } } }
      stops[r] = chooseStop(stops, r, p, flag, bet);
    }
    const s = stops as number[], h = hits(s, bet); if (h.some((x) => x.role !== flag)) stray++; if (flag >= 2 && !h.some((x) => x.role === flag)) missed++;
    const pay = lot.settle(s, bet); paid += pay; if (pay) hit++;
  }
  return { back: paid / (n * bet), hit: hit / n, stray, missed };
}
