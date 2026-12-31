/** 店の建物・飾り・両替機・景品棚。台の置き場所は SPOTS */
import type { InstancedMesh } from '@babylonjs/core/Meshes/instancedMesh';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import type { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FONT, drawSign, type Kit } from './kit.ts';
import { PRIZES, PRIZE_IDS, SWEET_IDS, makePrize } from './prizes.ts';
import type { Rect } from '../player.ts';
import type { Wallet } from '../wallet.ts';
import type { MachineId } from '../machines/machine.ts';

export const ROOM = { x: 7.4, z: 5.2, h: 3.4 };
/** 台の中心。ゆるい弧に並べる。最大の大きさは 1 台あたり幅 2.4・奥行き 1.6 */
export const SPOTS: Record<MachineId, { x: number; z: number }> = {
  slot: { x: -5.3, z: 0.9 }, ufo: { x: -2.6, z: 3.0 }, pusher: { x: 0, z: 3.5 }, crane: { x: 2.6, z: 3.0 }, roulette: { x: 5.2, z: 0.9 },
  sweets: { x: 0, z: -0.35 }, // 店の中央。四方から遊べる
};
export const EXCHANGE = { x: -6.95, z: -2.4 };
const SHELF = { x: 7.05, z: -2.5 };

/** 棚の段ごとの景品と、列の横の位置 */
const OTHERS = PRIZE_IDS.filter((id) => !SWEET_IDS.includes(id)), ROWS = [OTHERS.slice(0, 5), OTHERS.slice(5), SWEET_IDS];
const colX = (row: number, i: number) => (i - (ROWS[row].length - 1) / 2) * (2.9 / ROWS[row].length);

export class Hall {
  /** 台以外の当たり */
  walls: Rect[] = [{ x: EXCHANGE.x, z: EXCHANGE.z, w: 0.8, d: 1 }, { x: SHELF.x, z: SHELF.z, w: 0.7, d: 3 }];
  private kit: Kit; private wallet: Wallet; private shown: InstancedMesh[] = []; private shelf; private labels; private waiting = false;

  constructor(kit: Kit, wallet: Wallet) {
    this.kit = kit; this.wallet = wallet; const s = kit.scene;
    const sky = new HemisphericLight('sky', new Vector3(0, 1, -0.3), s); sky.intensity = 1.05; sky.diffuse = new Color3(1, 0.96, 1); sky.groundColor = new Color3(0.62, 0.54, 0.74);
    const sun = new DirectionalLight('sun', new Vector3(0.35, -1, 0.7), s); sun.intensity = 0.55; sun.diffuse = new Color3(1, 0.93, 0.8);

    // 床のじゅうたん: 濃い紫に星と丸
    const carpet = kit.picture(512, 512, (g, w, h) => {
      g.fillStyle = '#3a2370'; g.fillRect(0, 0, w, h); const c = ['#ff5fa8', '#ffc928', '#36c5f0', '#5fd38f', '#8a5cf0'];
      for (let i = 0; i < 26; i++) { const x = (i * 197) % w, y = (i * 331) % h; g.fillStyle = g.strokeStyle = c[i % 5]; g.lineWidth = 7; g.globalAlpha = 0.75; g.beginPath(); if (i % 3 === 0) { g.arc(x, y, 15, 0, 7); g.stroke(); } else if (i % 3 === 1) { g.moveTo(x - 20, y); g.lineTo(x, y - 14); g.lineTo(x + 20, y); g.lineTo(x + 38, y - 14); g.stroke(); } else { g.arc(x, y, 8, 0, 7); g.fill(); } }
      g.globalAlpha = 1;
    }).mat;
    const floor = CreateGround('floor', { width: ROOM.x * 2, height: ROOM.z * 2 }, s), tex = carpet.emissiveTexture as DynamicTexture; tex.uScale = 6; tex.vScale = 4.2; tex.wrapU = tex.wrapV = 1; // 1 = 繰り返し
   
    carpet.emissiveColor = new Color3(0, 0, 0); floor.material = carpet; kit.freeze(floor);

    const b = kit.node('hall', null), X = ROOM.x, Z = ROOM.z, H = ROOM.h;
    kit.box(b, [X * 2, 0.1, Z * 2], [0, H + 0.05, 0], '#7a63c8');
    for (const z of [-Z - 0.05, Z + 0.05]) { kit.box(b, [X * 2 + 0.2, H, 0.1], [0, H / 2, z], '#6b46b8'); kit.box(b, [X * 2, 0.9, 0.04], [0, 0.45, z - Math.sign(z) * 0.06], '#3c2a86'); }
    for (const x of [-X - 0.05, X + 0.05]) { kit.box(b, [0.1, H, Z * 2], [x, H / 2, 0], '#5a3ca6'); kit.box(b, [0.04, 0.9, Z * 2], [x - Math.sign(x) * 0.06, 0.45, 0], '#3c2a86'); }
    // ネオンの線と天井の明かり
    const neon = ['#ff3d9a', '#36e0ff', '#ffe14d'];
    neon.forEach((c, i) => {
      const y = 2.72 + i * 0.14; for (const z of [-Z + 0.03, Z - 0.03]) kit.box(b, [X * 2, 0.035, 0.03], [0, y, z], c, 'glow'); for (const x of [-X + 0.03, X - 0.03]) kit.box(b, [0.03, 0.035, Z * 2], [x, y, 0], c, 'glow');
    });
    for (const x of [-4.8, 0, 4.8]) for (const z of [-2.8, 0.8]) { kit.box(b, [2.2, 0.05, 0.3], [x, H - 0.03, z], '#fff6e0', 'glow'); kit.box(b, [2.36, 0.04, 0.46], [x, H - 0.015, z], '#8a5cf0'); }
    const flags = ['#ff5fa8', '#ffc928', '#36c5f0', '#5fd38f'];
    for (let i = 0; i < 30; i++) { const f = kit.cyl(b, 0.2, 0.2, [-X + 0.25 + i * 0.5, 2.98 - Math.sin(((i % 10) / 9) * Math.PI) * 0.14, -1], flags[i % 4], 'lit', { top: 0, sides: 3 }); f.rotation.x = Math.PI; f.scaling.z = 0.1; }
    kit.sign(b, 4.4, 0.62, [0, 2.93, Z - 0.05], '★ GAME CENTER ★', '#ffe14d', '#7a1466');
    // 奥の壁ぎわの、動かない古い台（にぎやかし）
    for (const [x, c] of [[-6.6, '#1f8a70'], [-5.6, '#c23b5a'], [-4.6, '#2f5fc4'], [4.6, '#c47a1f'], [5.6, '#7a3bc2'], [6.6, '#1f8a9a']] as const) {
      kit.box(b, [0.72, 1.75, 0.6], [x, 0.875, 4.8], c); kit.box(b, [0.6, 0.45, 0.02], [x, 1.32, 4.49], '#8fe3ff', 'glow'); kit.box(b, [0.66, 0.2, 0.05], [x, 1.68, 4.48], '#ffe14d', 'glow'); kit.box(b, [0.7, 0.08, 0.3], [x, 0.9, 4.4], '#241848');
    }
    this.walls.push({ x: -5.6, z: 4.75, w: 2.8, d: 0.9 }, { x: 5.6, z: 4.75, w: 2.8, d: 0.9 });
    // 入口（背中側）
    kit.box(b, [2.3, 2.3, 0.05], [0, 1.15, -Z + 0.04], '#241848'); for (const x of [-0.55, 0.55]) kit.box(b, [1, 2.1, 0.03], [x, 1.08, -Z + 0.075], '#a9dcf5', 'glow');
    const exit = kit.sign(b, 1.5, 0.34, [0, 2.5, -Z + 0.05], 'いらっしゃいませ', '#ffffff', '#1f8a70'); exit.rotation.y = Math.PI;

    // 両替機（左の壁。正面は +x）
    const e = kit.node('exchange', b, [EXCHANGE.x, 0, EXCHANGE.z]); e.rotation.y = -Math.PI / 2;
    kit.box(e, [0.9, 1.8, 0.7], [0, 0.9, 0], '#ffc928'); kit.box(e, [0.74, 0.5, 0.04], [0, 0.55, -0.35], '#7a4a00'); kit.box(e, [0.5, 0.12, 0.2], [0, 0.42, -0.4], '#d8dde8'); kit.box(e, [0.3, 0.03, 0.03], [0, 1.0, -0.36], '#1a1420');
    kit.sign(e, 0.8, 0.3, [0, 1.6, -0.356], 'メダル両替', '#ffffff', '#c2185b'); kit.sign(e, 0.7, 0.3, [0, 1.24, -0.356], '10枚未満なら\n無料で100枚に', '#3a1700', '#fff3b0');

    // 景品棚（右の壁。正面は -x）。上の 2 段は 5 列、いちばん下はお菓子
    const sh = (this.shelf = kit.node('shelf', null, [SHELF.x, 0, SHELF.z])); sh.rotation.y = Math.PI / 2; const f = kit.node('frame', sh);
    kit.box(f, [3, 2.05, 0.04], [0, 1.02, 0.3], '#fff0d8'); for (const x of [-1.5, 1.5]) kit.box(f, [0.05, 2.05, 0.62], [x, 1.02, 0], '#a9713a');
    for (const y of [0.62, 1.3, 2.04]) kit.box(f, [3, 0.05, 0.62], [0, y, 0], '#a9713a'); kit.box(f, [2.95, 0.14, 0.56], [0, 0.07, 0], '#8a5a2c');
    kit.sign(f, 1.8, 0.3, [0, 2.22, -0.2], 'あなたの景品', '#ffe14d', '#1f5fae');
    this.labels = [1.265, 0.585, 0.08].map((y) => kit.panel(sh, 2.9, 0.12, [0, y, -0.325], () => {}, 420));
    kit.merge(b); kit.merge(f); this.refresh();
    wallet.onChange((k) => { if (k !== 'prizes' || this.waiting) return; this.waiting = true; queueMicrotask(() => { this.waiting = false; this.refresh(); }); }); // 続けて取れても並べ直しは 1 回
  }
  /** 棚の中身を今の景品に合わせる。同じ物は 3 個まで並べ、数は札に書く */
  private refresh(): void {
    for (const m of this.shown) m.dispose(); this.shown = [];
    ROWS[0].concat(ROWS[1]).forEach((id, i) => {
      const n = this.wallet.prizes[id] ?? 0, x = ((i % 5) - 2) * 0.58, top = i < 5 ? 1.325 : 0.645, { h, w } = PRIZES[id].size;
      for (let k = 0; k < Math.min(3, n); k++) { const m = makePrize(this.kit, id, this.shelf); const side = n === 1 ? 0 : (k - (Math.min(3, n) - 1) / 2) * Math.min(0.17, w * 0.8); m.position.set(x + side, top + h / 2, k === 1 ? -0.14 : 0.08); this.shown.push(m); }
    });
    // お菓子は小さいので 6 個まで、2 列に並べる。缶は大きいので、段からはみ出さない間隔で 3 個まで
    ROWS[2].forEach((id, i) => { const can = id === 'cookie', scale = can ? 1 : 1.3, n = Math.min(can ? 3 : 6, this.wallet.prizes[id] ?? 0), { w, h } = PRIZES[id].size; for (let k = 0; k < n; k++) { const m = makePrize(this.kit, id, this.shelf, scale); m.position.set(colX(2, i) + ((k % 3) - 1) * w * (can ? 1.03 : 1.45), 0.14 + (h * scale) / 2, k < 3 ? -0.16 : -0.02); this.shown.push(m); } });
    this.labels.forEach((l, row) => l.redraw((g, w, h) => {
      drawSign(g, w, h, '', '#a9713a', '#fff8e8'); g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `800 ${h * 0.52}px ${FONT}`;
      ROWS[row].forEach((id, i) => { const n = this.wallet.prizes[id] ?? 0; g.fillStyle = n ? '#3a1700' : '#b09a80'; g.fillText(n ? `${PRIZES[id].name} ×${n}` : '？？？', w * (0.5 + colX(row, i) / 2.9), h / 2, (w * 0.95) / ROWS[row].length); });
    }));
  }
}
