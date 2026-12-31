/** 景品の一覧（3D に依存しない部分）。size は物理用のおおよその幅・高さ・奥行き（m）、原点は中心 */
export interface PrizeInfo { name: string; kind: 'plush' | 'box' | 'sweet'; size: { w: number; h: number; d: number } }
const plush = (name: string, w = 0.2, h = 0.26, d = 0.18): PrizeInfo => ({ name, kind: 'plush', size: { w, h, d } });
const box = (name: string, w: number, h: number, d: number): PrizeInfo => ({ name, kind: 'box', size: { w, h, d } });
const sweet = (name: string, w: number, h: number, d: number): PrizeInfo => ({ name, kind: 'sweet', size: { w, h, d } });
export const PRIZES = {
  bear: plush('くま'), rabbit: plush('うさぎ', 0.2, 0.32), cat: plush('ねこ'), penguin: plush('ペンギン'), chick: plush('ひよこ', 0.21, 0.22, 0.2), frog: plush('かえる', 0.22, 0.24),
  robot: box('ロボの箱', 0.34, 0.24, 0.16), candy: box('おかしの箱', 0.36, 0.2, 0.14), figure: box('フィギュアの箱', 0.3, 0.26, 0.18), car: box('ミニカーの箱', 0.38, 0.18, 0.18),
  ame: sweet('あめ', 0.09, 0.056, 0.056), choco: sweet('チョコ', 0.085, 0.028, 0.06), gum: sweet('ガム', 0.09, 0.034, 0.034), ramune: sweet('ラムネ', 0.046, 0.08, 0.046), caramel: sweet('キャラメル', 0.056, 0.046, 0.056), cookie: sweet('クッキー缶', 0.15, 0.07, 0.15),
} satisfies Record<string, PrizeInfo>;
export type PrizeId = keyof typeof PRIZES;
export const PRIZE_IDS = Object.keys(PRIZES) as PrizeId[];
export const PLUSH_IDS = PRIZE_IDS.filter((id) => PRIZES[id].kind === 'plush');
export const BOX_IDS = PRIZE_IDS.filter((id) => PRIZES[id].kind === 'box');
export const SWEET_IDS = PRIZE_IDS.filter((id) => PRIZES[id].kind === 'sweet');
export const isPrizeId = (s: string): s is PrizeId => Object.hasOwn(PRIZES, s);
