/** スロットの計算だけ（画面に依存しない）。
 *  回す前に役を抽選し、止める位置を最大 4 コマ滑らせて、当たった役だけをそろえる。
 *  ベルはどこで押してもそろい、ほかの役は絵柄のかたまりをねらわないとそろわない */
export const CELLS = 21, SLIP = 4, BELL = 3;
/** pay = 配当（賭け 1 枚あたり）、free = そろうと続く無料の回し */
export interface Role { name: string; pay: number; free: number; chance: number }
/** 並びの番号 = 絵柄の番号 */
export const ROLES: readonly Role[] = [
  { name: '7', pay: 0, free: 15, chance: 0.004 }, { name: 'BAR', pay: 0, free: 8, chance: 0.007 }, { name: 'スイカ', pay: 5, free: 0, chance: 0.03 }, { name: 'ベル', pay: 2, free: 0, chance: 0.18 }, { name: 'チェリー', pay: 2, free: 0, chance: 0.12 },
];
/** ボーナスなしでこの回数を回すと、次に必ず 7 が当たる */
export const CEILING = 100;
/** 無料の回しでベルがそろう確率 */
export const FREE_BELL = 0.85;
export const isBonus = (role: number) => role === 0 || role === 1;
/** 下から上への並び。ベルは 4〜5 コマおき、ほかはかたまりで置く */
export const REELS = ['404030032213211232243', '444344003202323441131', '121312103044304230223'].map((s) => [...s].map(Number));
/** 段は 1 = 上、0 = 中、-1 = 下。賭け 1 枚は最初の 1 本、2 枚は 3 本、3 枚は 5 本 */
export const LINES: readonly (readonly [number, number, number])[] = [[0, 0, 0], [1, 1, 1], [-1, -1, -1], [1, 0, -1], [-1, 0, 1]];
export const lineCount = (bet: number) => [0, 1, 3, 5][bet];
const wrap = (n: number) => ((n % CELLS) + CELLS) % CELLS;
export const symbolAt = (reel: number, pos: number, row = 0) => REELS[reel][wrap(pos + row)];
type Stops = readonly (number | null)[];

/** そろった線の一覧 */
export function hits(stops: readonly number[], bet: number): { line: number; role: number }[] {
  const out: { line: number; role: number }[] = [];
  for (let i = 0; i < lineCount(bet); i++) { const l = LINES[i], a = symbolAt(0, stops[0], l[0]); if (a === symbolAt(1, stops[1], l[1]) && a === symbolAt(2, stops[2], l[2])) out.push({ line: i, role: a }); }
  return out;
}
/** 同じ役が何本そろっても 1 回分 */
export const payout = (stops: readonly number[], bet: number) => { const h = hits(stops, bet); return h.length ? ROLES[h[0].role].pay * bet : 0; };
/** 止まったリールだけを見て、まだ role がそろう見込みがあるか */
export const alive = (stops: Stops, role: number, bet: number) => role >= 0 && LINES.slice(0, lineCount(bet)).some((l) => stops.every((s, i) => s === null || symbolAt(i, s, l[i]) === role));

/** この止まり方の良さ。まだ回っているリールは「どこで押されても最善に滑らせた」平均で見る。当たっていない役がそろう形は大きく引く */
const memo = new Map<number, number>();
function value(stops: Stops, flag: number, bet: number): number {
  const key = stops.reduce<number>((n, s) => n * 22 + (s ?? 21), (flag + 1) * 4 + bet), had = memo.get(key); if (had !== undefined) return had;
  let v = 0, open = 0;
  for (let r = 0; r < 3; r++) if (stops[r] === null) { open++; for (let p = 0; p < CELLS; p++) v += best(stops, r, p, flag, bet).v / CELLS; }
  if (open) v /= open; else { const h = hits(stops as number[], bet), good = h.filter((x) => x.role === flag).length; v = (good ? 100 : 0) - (h.length - good) * 1e5; }
  memo.set(key, v); return v;
}
function best(stops: Stops, reel: number, pressed: number, flag: number, bet: number): { pos: number; v: number } {
  let r = { pos: pressed, v: -Infinity };
  for (let s = 0; s <= SLIP; s++) { const pos = (pressed + s) % CELLS, v = value(stops.map((x, i) => (i === reel ? pos : x)), flag, bet) - s * 1e-4; if (v > r.v) r = { pos, v }; }
  return r;
}
/** 押された位置から、実際に止まる位置を決める。flag は当たっている役（なければ -1） */
export const chooseStop = (stops: Stops, reel: number, pressed: number, flag: number, bet: number): number => best(stops, reel, wrap(pressed), flag, bet).pos;
/** コマごとに、そこで押せば flag がそろう見込みが残るか。「いま！」の印はこれをそのまま出す */
export const goodPresses = (stops: Stops, reel: number, flag: number, bet: number): boolean[] =>
  Array.from({ length: CELLS }, (_, p) => { const s = [...stops]; s[reel] = chooseStop(stops, reel, p, flag, bet); return alive(s, flag, bet); });

/** 1 回ごとの抽選と、ボーナスの持ち越し・天井・無料の回し。
 *  賭け枚数ごとに 1 つ持つ（1 枚で天井まで進めて 3 枚で当てる、という抜け道を作らないため） */
export class Lottery {
  /** そろうまで持ち越しているボーナス（なければ -1） */
  carry = -1;
  /** 天井まであと何回か */
  left = CEILING;
  /** 無料の回しの残り */
  free = 0;
  /** 今回そろえてよい役（なければ -1）。無料の回しなら残りを 1 減らす */
  draw(r = Math.random()): number {
    if (this.free > 0) { this.free--; return r < FREE_BELL ? BELL : -1; }
    let role = -1; for (let i = 0; i < ROLES.length; i++) { r -= ROLES[i].chance; if (r < 0) { role = i; break; } }
    if (this.carry < 0) { this.left--; if (isBonus(role)) this.carry = role; else if (this.left <= 0) this.carry = 0; }
    return role < 0 || isBonus(role) ? this.carry : role;
  }
  /** 止まった結果を反映し、払う枚数を返す */
  settle(stops: readonly number[], bet: number): number {
    if (this.carry >= 0 && hits(stops, bet).some((h) => h.role === this.carry)) { this.free = ROLES[this.carry].free; this.carry = -1; this.left = CEILING; }
    return payout(stops, bet);
  }
}

/** 計算だけで、払う回しを n 回まわす。miss = null はでたらめに押す人、数字は「押せる範囲」の真ん中から最大 miss コマずれる人。
 *  back = 戻り、lost = そろえ損ねた割合（ベルを除く当たりのうち）、stray = 当たっていない役がそろった数、bellLost = ベルを逃した数 */
export function simulate(n: number, bet: number, miss: number | null): { back: number; lost: number; stray: number; bellLost: number; bonus: number } {
  const lot = new Lottery(), rnd = (k: number) => Math.floor(Math.random() * k); let paid = 0, stray = 0, bellLost = 0, aimed = 0, lost = 0, bonus = 0;
  for (let i = 0; i < n || lot.free > 0;) {
    if (!lot.free) i++;
    const flag = lot.draw(), stops: (number | null)[] = [null, null, null], order = [0, 1, 2].sort(() => Math.random() - 0.5);
    for (const r of order) {
      let p = rnd(CELLS);
      if (miss !== null && flag >= 0 && flag !== BELL) { const c = center(stops, r, flag, bet); if (c >= 0) p = c + rnd(miss * 2 + 1) - miss; }
      stops[r] = chooseStop(stops, r, p, flag, bet);
    }
    const s = stops as number[], h = hits(s, bet), ok = h.some((x) => x.role === flag); if (h.some((x) => x.role !== flag)) stray++;
    if (flag === BELL) { if (!ok) bellLost++; } else if (flag >= 0) { aimed++; if (!ok) lost++; else if (isBonus(flag)) bonus++; }
    paid += lot.settle(s, bet);
  }
  return { back: paid / (n * bet), lost: lost / aimed, stray, bellLost, bonus: n / bonus };
}
/** いちばん長く続く「押せる範囲」の真ん中（なければ -1） */
const centers = new Map<string, number>();
function center(stops: Stops, reel: number, flag: number, bet: number): number {
  const key = `${stops.join()}|${reel}|${flag}|${bet}`, had = centers.get(key); if (had !== undefined) return had;
  const g = goodPresses(stops, reel, flag, bet); let len = 0, at = -1;
  for (let p = 0; p < CELLS; p++) { let k = 0; while (k < CELLS && g[(p + k) % CELLS]) k++; if (k > len) { len = k; at = p + Math.floor((k - 1) / 2); } }
  centers.set(key, at); return at;
}
