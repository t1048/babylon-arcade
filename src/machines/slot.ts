/** スロット。決定で回し、決定（左から順）か ← ↓ → で 1 つずつ止める */
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { FONT, drawSign, type Draw, type Kit } from '../world/kit.ts';
import { CELLS, LINES, Lottery, REELS, ROLES, chooseStop, hits, isBonus, lineCount, symbolAt } from './slot-logic.ts';
import type { MachineFactory, MachineInput } from './machine.ts';

const R = 0.3, ANGLE = (Math.PI * 2) / CELLS, REEL_Y = 1.12, REEL_X = [-0.2, 0, 0.2], CELL_H = R * ANGLE;
const SPEED = 15;        // 1 秒に流れるコマ数。絵柄を目で追える速さ
const MIN_SPIN = 0.45;   // 回り始めてから止められるまで
const LAMP_OFF = '#4a3a5c';

export const createSlot: MachineFactory = ({ root, kit, wallet, sound, ui }) => {
  // 見た目: 遊べる 1 台と、両どなりの飾り
  const body = kit.node('body', root);
  cabinet(kit, body, 0, '#d61f45'); cabinet(kit, body, -0.84, '#2a5bd0'); cabinet(kit, body, 0.84, '#1f9a6a'); kit.merge(body);
  const strips = REELS.map((r) => stripMaterial(kit, r));
  const spin: Mesh[] = REEL_X.map((x, i) => reelMesh(kit, root, strips[i], x));
  for (const side of [-0.84, 0.84]) REEL_X.forEach((x, i) => { const m = reelMesh(kit, root, strips[i], side + x); m.rotation.x = -(i * 5 + (side > 0 ? 9 : 3)) * ANGLE; kit.freeze(m); });
  const buttons = REEL_X.map((x) => { const b = kit.cyl(root, 0.085, 0.04, [x, 0.845, -0.42], LAMP_OFF, 'glow'); b.rotation.x = -0.25; return b; });
  const lever = kit.node('lever', root, [-0.33, 0.84, -0.42]); kit.cyl(lever, 0.018, 0.1, [0, 0.05, 0], '#d8dde8'); kit.ball(lever, 0.05, [0, 0.11, 0], '#ffe14d');
  const chance = kit.panel(root, 0.62, 0.075, [0, 1.325, -0.334], drawChance(false));
  const lines = LINES.map((l) => { // そろった線を光らせる棒
    const slope = Math.atan2((l[2] - l[0]) * CELL_H, 0.4), m = kit.box(root, [0.6 / Math.cos(slope), 0.009, 0.004], [0, REEL_Y + ((l[0] + l[2]) / 2) * CELL_H, -0.312], '#ff2f6e', 'glow'); m.rotation.z = slope; m.setEnabled(false); return m;
  });

  const lot = new Lottery();
  let bet = 1, flag = -1, spinning = false, t = 0, showLines = 0, blink = 0, nextWait = 0, won: number[] = [];
  const pos = [2, 9, 15];                                   // 中段に見えているコマ（小数）
  let stops: (number | null)[] = [null, null, null];         // 止まる位置
  const settled = [true, true, true], bounce = [0, 0, 0];
  let leverT = 0, lampOn = false;

  const lamp = (i: number, on: boolean) => kit.paint(buttons[i], on ? '#ff3d6e' : LAMP_OFF);
  const status = () => { const c = lot.carry >= 0 ? `　★ ${ROLES[lot.carry].name} をねらえ！` : ''; ui.status(`賭け ${bet} 枚・${lineCount(bet)} ライン${c}`); ui.okLabel(spinning ? 'とめる' : 'まわす'); };
  const place = (i: number) => { spin[i].rotation.x = -(pos[i] - Math.sin(bounce[i] * Math.PI) * 0.16) * ANGLE; };
  const setChance = (on: boolean) => { if (on !== lampOn) { lampOn = on; chance.redraw(drawChance(on)); } };

  function start(): void {
    if (!wallet.spend(bet)) { ui.toast('メダルが足りません。入口側の両替機で補充できます'); sound.play('lose'); return; }
    sound.play('coin'); sound.play('start'); sound.loop('reel', true);
    flag = lot.draw(); spinning = true; t = 0; stops = [null, null, null]; won = []; leverT = 1; showLines = 0;
    for (let i = 0; i < 3; i++) { settled[i] = false; bounce[i] = 0; lamp(i, true); }
    status();
  }
  function stop(i: number): void {
    if (!spinning || t < MIN_SPIN || stops[i] !== null) return;
    const at = Math.ceil(pos[i]), cell = chooseStop(stops, i, at, flag, bet);
    stops[i] = cell; lamp(i, false);
    // 今の位置から前へ進んで、止まるコマまで滑らせる
    goal[i] = at + ((((cell - at) % CELLS) + CELLS) % CELLS);
  }
  const goal = [0, 0, 0];
  /** 3 つとも止まった。払い戻しは演出より先に済ませる */
  function finish(): void {
    spinning = false; sound.loop('reel', false); const s = stops as number[], h = hits(s, bet), pay = lot.settle(s, bet); wallet.earn(pay);
    won = h.map((x) => x.line); blink = pay ? 2.2 : 0; nextWait = 0.2;
    if (pay) { const bonus = h.some((x) => isBonus(x.role)), name = ROLES[h[0].role].name; ui.big(`${name} +${pay}`, bonus ? 'jackpot' : 'win', bonus ? 2.6 : 1.2); sound.play(bonus ? 'jackpot' : 'win'); if (bonus) nextWait = 1.2; }
    setChance(lot.carry >= 0); status();
  }
  function setBet(n: number): void { const v = Math.max(1, Math.min(3, n)); showLines = 0.9; blink = 0; won = []; if (v !== bet) { bet = v; sound.play('button'); } status(); }

  return {
    id: 'slot', name: 'スロット', size: { w: 2.5, d: 0.86 },
    help: [['決定', '回す・止める'], ['← ↓ →', '好きな順に止める'], ['↑ ↓', '賭け 1〜3 枚']],
    camera: { pos: [0, 1.29, -1.42], target: [0, 1.14, -0.3], w: 0.8, h: 0.76 },
    enter() { status(); showLines = 0.9; },
    update(dt: number, { pressed }: MachineInput) {
      nextWait -= dt; t += dt;
      if (!spinning) { if (pressed.up) setBet(bet + 1); if (pressed.down) setBet(bet - 1); if (pressed.ok && nextWait <= 0) start(); }
      else { if (pressed.ok) stop(stops.indexOf(null)); if (pressed.left) stop(0); if (pressed.down) stop(1); if (pressed.right) stop(2); }

      for (let i = 0; i < 3; i++) {
        if (!settled[i]) {
          pos[i] += SPEED * Math.min(1, t / 0.3) * dt;
          if (stops[i] !== null && pos[i] >= goal[i]) { pos[i] = stops[i]!; settled[i] = true; bounce[i] = 1; sound.play('stop'); reach(); if (settled.every(Boolean)) finish(); }
          else if (stops[i] === null && pos[i] >= CELLS) pos[i] -= CELLS;
        } else if (bounce[i] > 0) bounce[i] = Math.max(0, bounce[i] - dt * 9);
        place(i);
      }
      leverT = Math.max(0, leverT - dt * 4); lever.rotation.x = -Math.sin(leverT * Math.PI) * 0.7;
      showLines -= dt; blink -= dt;
      lines.forEach((m, i) => m.setEnabled(blink > 0 ? won.includes(i) && blink % 0.24 > 0.08 : showLines > 0 && i < lineCount(bet)));
    },
    exit() {
      // 抽選は済んでいるので、残りのリールをその場で止めて精算する（返すと、はずれだけ取り消せてしまう）
      if (spinning) {
        for (let i = 0; i < 3; i++) { if (stops[i] === null) stops[i] = chooseStop(stops, i, Math.ceil(pos[i]), flag, bet); pos[i] = stops[i]!; settled[i] = true; lamp(i, false); }
        const pay = lot.settle(stops as number[], bet); wallet.earn(pay); spinning = false; setChance(lot.carry >= 0); if (pay) ui.toast(`残りを止めて +${pay} 枚`);
      }
      for (let i = 0; i < 3; i++) { bounce[i] = 0; place(i); }
      for (const m of lines) m.setEnabled(false); blink = showLines = leverT = 0; lever.rotation.x = 0;
    },
  };
  /** あと 1 つで 7 か BAR がそろうとき、音で知らせる */
  function reach(): void {
    const on = [0, 1, 2].filter((i) => settled[i]); if (on.length !== 2) return; const [a, b] = on;
    if (LINES.slice(0, lineCount(bet)).some((l) => { const s = symbolAt(a, stops[a]!, l[a]); return isBonus(s) && s === symbolAt(b, stops[b]!, l[b]); })) sound.play('reach');
  }
};

/** 筐体 1 台。リールの窓だけ開いた箱 */
function cabinet(kit: Kit, p: TransformNode, x: number, color: string): void {
  const n = kit.node('cab', p, [x, 0, 0]), dark = '#241838';
  kit.box(n, [0.78, 0.8, 0.6], [0, 0.4, 0], color); kit.box(n, [0.62, 0.44, 0.02], [0, 0.42, -0.305], dark); kit.sign(n, 0.56, 0.38, [0, 0.42, -0.317], '7 7 7', '#ffe14d', '#7a1466');
  kit.box(n, [0.76, 0.05, 0.26], [0, 0.8, -0.4], '#d8dde8'); kit.box(n, [0.78, 0.09, 0.24], [0, 0.735, -0.39], dark);
  for (const s of [-1, 1]) { kit.box(n, [0.03, 1.15, 0.6], [s * 0.375, 1.37, 0], color); kit.box(n, [0.075, 0.34, 0.03], [s * 0.335, REEL_Y, -0.305], dark); kit.box(n, [0.012, 0.3, 0.012], [s * 0.305, REEL_Y, -0.322], '#ffe14d', 'glow'); kit.box(n, [0.016, 0.28, 0.1], [s * 0.1, REEL_Y, -0.24], dark); }
  kit.box(n, [0.75, 1.15, 0.02], [0, 1.37, 0.29], dark); kit.box(n, [0.75, 0.02, 0.6], [0, 1.94, 0], color);
  kit.box(n, [0.75, 0.13, 0.03], [0, 0.92, -0.305], dark); kit.sign(n, 0.6, 0.075, [0, 0.922, -0.323], '左　　中　　右', '#ffffff', '#3a2370');
  kit.box(n, [0.75, 0.69, 0.03], [0, 1.602, -0.305], dark);
  kit.panel(n, 0.7, 0.13, [0, 1.44, -0.323], drawTable, 1400); kit.panel(n, 0.68, 0.36, [0, 1.73, -0.323], (g, w, h) => drawSign(g, w, h, 'LUCKY 7', '#ffe14d', '#d61f45'));
}
/** 配当表（賭け 1 枚あたり） */
const drawTable: Draw = (g, w, h) => {
  g.fillStyle = '#fff6dc'; g.fillRect(0, 0, w, h); g.textBaseline = 'middle'; g.textAlign = 'left';
  // 幅の違う絵柄を、左から詰めて並べる
  g.font = `900 ${h * 0.31}px ${FONT}`; const wide = [0.4, 0.66, 0.54, 0.46, 0.46].map((v) => v * h), texts = ROLES.map((r) => `×${r.pay}`), len = texts.map((t) => g.measureText(t).width);
  const gap = (w - [...wide, ...len].reduce((n, v) => n + v, 0)) / 6; let x = gap;
  ROLES.forEach((_, i) => { drawSymbol(g, i, x + wide[i] / 2, h / 2, h * (i === 1 ? 0.46 : 0.52)); x += wide[i]; g.fillStyle = '#3a1700'; g.fillText(texts[i], x, h / 2 + 3); x += len[i] + gap; });
};
const drawChance = (on: boolean): Draw => (g, w, h) => drawSign(g, w, h, on ? '★ ボーナス確定！ねらえ！ ★' : 'BONUS CHANCE', on ? '#ffffff' : '#7a6a94', on ? '#ff2f6e' : '#2a1d42');

function stripMaterial(kit: Kit, reel: readonly number[]): StandardMaterial {
  const W = 192, H = 96;
  const mat = kit.picture(W, H * CELLS, (g, w, h) => {
    g.fillStyle = '#fffaf0'; g.fillRect(0, 0, w, h);
    reel.forEach((s, i) => { const y = (CELLS - 1 - i) * H; g.fillStyle = '#00000014'; g.fillRect(0, y, w, 2); drawSymbol(g, s, w / 2, y + H / 2, H * 0.86); });
  }).mat;
  mat.backFaceCulling = false; return mat;
}
/** 帯を巻いた筒。コマ 0 の中央が正面、コマが増えるほど上 */
function reelMesh(kit: Kit, parent: TransformNode, mat: StandardMaterial, x: number): Mesh {
  const p: number[] = [], uv: number[] = [], idx: number[] = [], n = CELLS * 2, W = 0.09;
  for (let i = 0; i <= n; i++) { const a = (i / n) * Math.PI * 2 - ANGLE / 2; for (const s of [-1, 1]) { p.push(s * W, R * Math.sin(a), -R * Math.cos(a)); uv.push(s < 0 ? 0 : 1, i / n); } if (i < n) { const k = i * 2; idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); } }
  const m = new Mesh('reel', kit.scene), d = new VertexData(); d.positions = p; d.uvs = uv; d.indices = idx; d.normals = p.map((v, i) => (i % 3 ? v / R : 0)); d.applyToMesh(m);
  m.material = mat; m.parent = parent; m.position.set(x, REEL_Y, 0.005); m.isPickable = false; return m;
}
/** 絵柄 1 つ。s は大きさ（px） */
function drawSymbol(g: CanvasRenderingContext2D, role: number, x: number, y: number, s: number): void {
  g.save(); g.translate(x, y); g.scale(s / 100, s / 100); g.lineJoin = 'round'; g.textAlign = 'center'; g.textBaseline = 'middle';
  const dot = (cx: number, cy: number, r: number, c: string) => { g.fillStyle = c; g.beginPath(); g.arc(cx, cy, r, 0, 7); g.fill(); };
  switch (role) {
    case 0: g.beginPath(); g.moveTo(-36, -42); g.lineTo(38, -42); g.lineTo(38, -24); g.lineTo(8, 44); g.lineTo(-18, 44); g.lineTo(12, -18); g.lineTo(-36, -18); g.closePath(); g.strokeStyle = '#ffc928'; g.lineWidth = 12; g.stroke(); g.fillStyle = '#e0142e'; g.fill(); break;
    case 1: g.fillStyle = '#16203a'; g.fillRect(-66, -30, 132, 60); g.strokeStyle = '#ffc928'; g.lineWidth = 6; g.strokeRect(-61, -25, 122, 50); g.fillStyle = '#ffffff'; g.font = `900 46px ${FONT}`; g.fillText('BAR', 0, 3); break;
    case 2: g.beginPath(); g.arc(0, -18, 54, 0, Math.PI); g.closePath(); g.fillStyle = '#1f9a45'; g.fill(); g.beginPath(); g.arc(0, -18, 42, 0, Math.PI); g.closePath(); g.fillStyle = '#ff4a55'; g.fill(); for (const [a, b] of [[-20, -4], [0, 6], [20, -4]]) dot(a, b, 4, '#2a1010'); break;
    case 3: g.beginPath(); g.moveTo(-42, 26); g.quadraticCurveTo(-26, 14, -26, -10); g.arc(0, -10, 26, Math.PI, 0); g.quadraticCurveTo(26, 14, 42, 26); g.closePath(); g.fillStyle = '#ffc21a'; g.fill(); g.strokeStyle = '#b87400'; g.lineWidth = 5; g.stroke(); dot(0, 34, 9, '#b87400'); break;
    default: g.strokeStyle = '#2f8a35'; g.lineWidth = 6; g.beginPath(); g.moveTo(-20, 18); g.quadraticCurveTo(-8, -24, 16, -40); g.quadraticCurveTo(18, -10, 24, 14); g.stroke(); dot(-22, 22, 20, '#e0244a'); dot(24, 18, 20, '#e0244a'); dot(-28, 16, 5, '#ffb3c4'); dot(18, 12, 5, '#ffb3c4');
  }
  g.restore();
}
