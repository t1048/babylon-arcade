/** UFO キャッチャーとクレーンに共通の部品: 筐体、加減速、ワイヤーの揺れ、爪の形、真下の印 */
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Kit } from '../world/kit.ts';
import type { V3 } from './machine.ts';

export const COST = 5;
/** 中の広さ（中心から）と、床・レールの高さ */
export const IN = { x: 0.63, z: 0.52, floor: 0.7, rail: 1.74 };
export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** 加速と減速のある 1 方向の動き */
export class Axis {
  p: number; v = 0; a = 0;
  constructor(p: number) { this.p = p; }
  /** 押している向き（-1・0・1）へ動かす。離すと短く滑って止まる */
  drive(dir: number, max: number, acc: number, lo: number, hi: number, dt: number): void {
    this.speed(dir * max, dir ? acc : acc * 1.6, dt); const p = this.p + this.v * dt; this.p = clamp(p, lo, hi); if (p !== this.p) this.v = 0;
  }
  /** 目的地へ動かす。着いたら true */
  go(to: number, max: number, acc: number, dt: number): boolean {
    const d = to - this.p; if (Math.abs(d) < 0.002 && Math.abs(this.v) < 0.08) { this.p = to; this.v = this.a = 0; return true; }
    this.speed(Math.sign(d) * Math.min(max, Math.sqrt(1.4 * acc * Math.abs(d))), acc * 1.5, dt); this.p += this.v * dt; return false;
  }
  stop(): void { this.v = this.a = 0; }
  private speed(want: number, acc: number, dt: number): void { const v = this.v; this.v += clamp(want - v, -acc * dt, acc * dt); this.a = (this.v - v) / dt; }
}

/** ワイヤーの揺れ。台車の加速と逆へ振れて、すぐ収まる。x・z は爪の横ずれ（m） */
export class Sway {
  x = 0; z = 0; private vx = 0; private vz = 0; private k: number;
  constructor(k: number) { this.k = k; }
  step(ax: number, az: number, dt: number): void {
    this.vx += (-ax * this.k - 90 * this.x - 4.5 * this.vx) * dt; this.vz += (-az * this.k - 90 * this.z - 4.5 * this.vz) * dt;
    this.x += this.vx * dt; this.z += this.vz * dt;
  }
  stop(): void { this.x = this.z = this.vx = this.vz = 0; }
}

/** 台車・レール・ワイヤー。爪の位置に合わせて動かす */
export class Gantry {
  private beam: Mesh; private car: Mesh; private wire: Mesh;
  constructor(kit: Kit, root: TransformNode) {
    this.beam = kit.box(root, [IN.x * 2, 0.03, 0.05], [0, IN.rail + 0.02, 0], '#aab4c8'); this.car = kit.box(root, [0.15, 0.06, 0.13], [0, IN.rail, 0], '#ffe14d');
    this.wire = kit.cyl(root, 0.012, 1, [0, 0, 0], '#f0f4ff', 'lit', { sides: 6 });
  }
  /** x・z は台車、hx・hy・hz は爪の付け根 */
  set(x: number, z: number, hx: number, hy: number, hz: number): void {
    this.beam.position.z = z; this.car.position.x = x; this.car.position.z = z; const len = IN.rail - hy;
    this.wire.position.set((x + hx) / 2, (IN.rail + hy) / 2, (z + hz) / 2); this.wire.scaling.y = len; this.wire.rotation.set(-(hz - z) / len, 0, (hx - x) / len);
  }
}

/** 爪の真下の印: 細い光の線と輪。奥行きをつかむため、当たる物の高さに出す */
export class Marker {
  private ring: Mesh; private dot: Mesh; private line: Mesh; private kit: Kit; private color = '';
  constructor(kit: Kit, root: TransformNode) {
    this.kit = kit; this.ring = kit.ring(root, 0.1, 0.01, [0, 0, 0], '#ff2f6e', 'glow'); this.dot = kit.cyl(root, 0.022, 0.006, [0, 0, 0], '#ff2f6e', 'glow'); this.line = kit.cyl(root, 0.004, 1, [0, 0, 0], '#ff2f6e', 'glow', { sides: 6 });
  }
  set(on: boolean, x = 0, z = 0, low = 0, high = 1, color = '#ff2f6e'): void {
    for (const m of [this.ring, this.dot, this.line]) m.setEnabled(on); if (!on) return;
    this.ring.position.set(x, low + 0.008, z); this.dot.position.set(x, low + 0.006, z); this.line.position.set(x, (low + high) / 2, z); this.line.scaling.y = Math.max(0.01, high - low);
    if (color !== this.color) { this.color = color; for (const m of [this.ring, this.dot, this.line]) this.kit.paint(m, color); }
  }
}

/** 折れ線（x, y）の爪 1 本を作る箱。中心・長さ・向き */
export type Point = readonly [number, number];
export const segments = (pts: readonly Point[]) => pts.slice(1).map(([x, y], i) => { const [a, b] = pts[i]; return { x: (a + x) / 2, y: (b + y) / 2, len: Math.hypot(x - a, y - b), rot: Math.atan2(y - b, x - a) }; });
export function drawArm(kit: Kit, node: TransformNode, pts: readonly Point[], thick: number, depth: number, color: string, tip: string): void {
  const s = segments(pts); s.forEach(({ x, y, len, rot }, i) => { kit.box(node, [len + thick * 0.7, thick, depth], [x, y, 0], i === s.length - 1 ? tip : color).rotation.z = rot; });
}

/** 筐体。hole があれば、床の左手前にその大きさの穴（取り出し口）を開ける */
export function cabinet(kit: Kit, body: TransformNode, color: string, trim: string, title: string, note: string, floor: string, hole?: { x: number; z: number; depth: number }): void {
  const X = 0.7, Z = 0.6, F = IN.floor, dark = '#241838', box = (size: V3, pos: V3, c: string, look: 'lit' | 'glow' | 'glass' = 'lit') => kit.box(body, size, pos, c, look);
  if (!hole) { box([X * 2, F, Z * 2], [0, F / 2, 0], color); box([IN.x * 2, 0.01, IN.z * 2], [0, F + 0.003, 0], floor); }
  else {
    const { x, z, depth } = hole, w = X - x, d = Z - z;           // 穴の右側・奥側・外側の壁・底
    box([w, F, Z * 2], [x + w / 2, F / 2, 0], color); box([X + x, F, d], [(x - X) / 2, F / 2, z + d / 2], color);
    box([X + x, F, Z - IN.z], [(x - X) / 2, F / 2, -(Z + IN.z) / 2], color); box([X - IN.x, F, Z + z], [-(X + IN.x) / 2, F / 2, (z - Z) / 2], color);
    box([X + x, F - depth, Z + z], [(x - X) / 2, (F - depth) / 2, (z - Z) / 2], dark);
    box([IN.x - x, 0.01, IN.z * 2], [(IN.x + x) / 2, F + 0.003, 0], floor); box([IN.x + x, 0.01, IN.z - z], [(x - IN.x) / 2, F + 0.003, (IN.z + z) / 2], floor);
  }
  // 操作盤と景品の出口
  box([1.3, 0.07, 0.12], [0, F - 0.05, -Z + 0.03], trim); box([0.42, 0.26, 0.02], [-0.4, 0.26, -Z - 0.002], dark); box([0.36, 0.2, 0.02], [-0.4, 0.26, -Z - 0.008], '#5a6a8a');
  kit.sign(body, 0.74, 0.3, [0.25, 0.28, -Z - 0.012], note, '#ffffff', '#3a2370');
  for (const x of [-1, 1]) for (const [z, t] of [[-1, 0.022], [1, 0.05]]) box([t, 1.1, t], [x * (X - t / 2), F + 0.55, z * (Z - t / 2)], color); // 手前の柱は、中が隠れないように細く
  box([X * 2, 0.32, Z * 2], [0, 1.94, 0], color); box([X * 2 + 0.02, 0.03, Z * 2 + 0.02], [0, 1.795, 0], trim, 'glow'); kit.sign(body, 1.3, 0.25, [0, 1.95, -Z - 0.012], title, '#ffffff', dark);
  box([IN.x * 2, 0.02, 0.1], [0, 1.772, -0.4], '#fff6e0', 'glow');                                         // 中の明かり
  for (const x of [-1, 1]) box([0.006, 1.08, Z * 2 - 0.1], [x * (X - 0.02), F + 0.55, 0], '#bfe8ff', 'glass');
  box([X * 2 - 0.1, 1.08, 0.01], [0, F + 0.55, Z - 0.02], '#3c4f9a');                                      // 奥の板
  // 正面のガラスは、見えにくくならないように光の筋だけ
  for (const [x, w] of [[0.5, 0.05], [0.57, 0.02]]) box([w, 0.24, 0.002], [x, 1.62, -Z + 0.02], '#ffffff', 'glass').rotation.z = -0.5;
}
