/** スロット。決定で回し、決定（左から順）か ← ↓ → で 1 つずつ止める */
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { FONT, drawSign, type Draw, type Kit } from '../world/kit.ts';
import { BELL, CEILING, CELLS, LINES, Lottery, REELS, ROLES, alive, chooseStop, goodPresses, hits, isBonus, lineCount, symbolAt } from './slot-logic.ts';
import type { MachineFactory, MachineInput } from './machine.ts';

const R = 0.3, ANGLE = (Math.PI * 2) / CELLS, REEL_Y = 1.12, REEL_X = [-0.2, 0, 0.2], CELL_H = R * ANGLE;
const SPEED = 10;        // 1 秒に流れるコマ数。「いま！」が 7 コマ以上続くので、見てから押しても 0.7 秒ある
const MIN_SPIN = 0.45;   // 回り始めてから止められるまで
const LAMP_OFF = '#4a3a5c';
/** 役の色。予告ランプと、リールの絵柄の地に使う */
const COLORS = ['#e0142e', '#1f5fe0', '#1f9a45', '#ffc21a', '#ff5fa8'], TINTS = ['#ffc9c4', '#bcd6ff', '#c4efc4', '#fffaf0', '#ffd3ea'];

export const createSlot: MachineFactory = ({ root, kit, wallet, sound, ui }) => {
  // 見た目: 遊べる 1 台と、両どなりの飾り
  const body = kit.node('body', root);
  cabinet(kit, body, 0, '#d61f45'); cabinet(kit, body, -0.84, '#2a5bd0'); cabinet(kit, body, 0.84, '#1f9a6a'); kit.merge(body);
  const strips = REELS.map((r) => stripMaterial(kit, r));
  const spin: Mesh[] = REEL_X.map((x, i) => reelMesh(kit, root, strips[i], x));
  for (const side of [-0.84, 0.84]) REEL_X.forEach((x, i) => { const m = reelMesh(kit, root, strips[i], side + x); m.rotation.x = -(i * 5 + (side > 0 ? 9 : 3)) * ANGLE; kit.freeze(m); });
  const buttons = REEL_X.map((x) => { const b = kit.cyl(root, 0.085, 0.04, [x, 0.845, -0.42], LAMP_OFF, 'glow'); b.rotation.x = -0.25; return b; });
  const lever = kit.node('lever', root, [-0.33, 0.84, -0.42]); kit.cyl(lever, 0.018, 0.1, [0, 0.05, 0], '#d8dde8'); kit.ball(lever, 0.05, [0, 0.11, 0], '#ffe14d');
  const lampPanel = kit.panel(root, 0.68, 0.12, [0, 1.385, -0.334], drawLamp(-1), 768), countPanel = kit.panel(root, 0.68, 0.05, [0, 1.292, -0.334], () => {}, 1024);
  // ねらう絵柄が来た印。決定で次に止まるリールは「いま！」と枠、ほかのリールは対応する矢印だけ（決定で押し間違えないように）
  const now = REEL_X.map((x, i) => ({
    next: [kit.panel(root, 0.185, 0.085, [x, 0.922, -0.33], (g, w, h) => drawSign(g, w, h, 'いま！', '#3a1700', '#ffe14d')), ...[-1, 1].map((s) => kit.box(root, [0.012, 0.29, 0.006], [x + s * 0.086, REEL_Y, -0.314], '#ffe14d', 'glow'))],
    other: [kit.panel(root, 0.1, 0.075, [x, 0.922, -0.33], (g, w, h) => drawSign(g, w, h, '←↓→'[i], '#ffe14d', '#5a3a00'))],
  }));
  const lines = LINES.map((l) => { // そろった線を光らせる棒
    const slope = Math.atan2((l[2] - l[0]) * CELL_H, 0.4), m = kit.box(root, [0.6 / Math.cos(slope), 0.009, 0.004], [0, REEL_Y + ((l[0] + l[2]) / 2) * CELL_H, -0.312], '#ff2f6e', 'glow'); m.rotation.z = slope; m.setEnabled(false); return m;
  });

  const lots = [1, 2, 3].map(() => new Lottery()), gains = [0, 0, 0]; // 賭け枚数ごと。gains はボーナスで増えた枚数
  let bet = 1, flag = -1, spinning = false, t = 0, showLines = 0, blink = 0, nextWait = 0, won: number[] = [], result = '', counted = '';
  const pos = [2, 9, 15];                                   // 中段に見えているコマ（小数）
  let stops: (number | null)[] = [null, null, null];         // 止まる位置
  const settled = [true, true, true], bounce = [0, 0, 0], goal = [0, 0, 0];
  let good: boolean[][] = [];                                // リールとコマごとに、今押せばねらう絵柄が残るか
  let leverT = 0, bonusSpin = false;

  const lot = () => lots[bet - 1], aiming = () => flag >= 0 && flag !== BELL;
  const lamp = (i: number, on: boolean) => kit.paint(buttons[i], on ? '#ff3d6e' : LAMP_OFF);
  /** 台に出す残りの回数とボーナス */
  const count = () => {
    const l = lot(), text = l.free || bonusSpin ? `ボーナス中　残り ${l.free} 回　+${gains[bet - 1]} 枚` : `賭け ${bet} 枚　${l.carry >= 0 ? `★ ${ROLES[l.carry].name} がそろうまで続く ★` : `7 確定まで あと ${l.left} 回`}`;
    if (text !== counted) { counted = text; countPanel.redraw(drawCount(text, !!l.free || bonusSpin || l.carry >= 0)); }
  };
  /** 上の 1 行は「次にすること」 */
  const status = () => {
    const l = lot(), ok = ui.touch ? '「まわす」' : '決定', name = flag >= 0 ? ROLES[flag].name : '';
    ui.okLabel(spinning ? 'とめる' : 'まわす');
    ui.status(!spinning ? result + (l.free ? `${ok}で無料の回し` : l.carry >= 0 ? `${ROLES[l.carry].name} が待っている。${ok}で回す` : result ? `${ok}で次へ` : `${ok}で回す。ランプの絵柄をねらう`)
      : flag < 0 ? 'ランプなし。どこで止めてもよい' : flag === BELL ? 'ベル。どこで止めてもそろう' : alive(stops, flag, bet) ? `${name}をねらう。「いま！」で止める` : `${name}は逃した。残りを止める`);
    count();
  };
  const place = (i: number) => { spin[i].rotation.x = -(pos[i] - Math.sin(bounce[i] * Math.PI) * 0.16) * ANGLE; };
  const show = (list: readonly Mesh[], on: boolean) => { for (const m of list) if (m.isEnabled() !== on) m.setEnabled(on); };
  /** 次のフレームで押したら間に合うかを、そのまま印に出す */
  const signs = () => { const next = stops.indexOf(null); now.forEach((n, i) => { const on = spinning && aiming() && t >= MIN_SPIN && stops[i] === null && good[i][Math.ceil(pos[i]) % CELLS]; show(n.next, on && i === next); show(n.other, on && i !== next); }); };
  signs(); // 作ったときは全部消しておく
  const look = () => { good = stops.map((s, i) => (s === null && aiming() ? goodPresses(stops, i, flag, bet) : [])); };

  function start(): void {
    const free = lot().free > 0;
    if (!free && !wallet.spend(bet)) { ui.toast('メダルが足りません。入口側の両替機で補充できます'); sound.play('lose'); return; }
    if (!free) sound.play('coin'); sound.play('start'); sound.loop('reel', true);
    bonusSpin = free; flag = lot().draw(); spinning = true; t = 0; stops = [null, null, null]; won = []; result = ''; leverT = 1; showLines = blink = 0; look(); lampPanel.redraw(drawLamp(flag));
    if (aiming()) sound.play('reach', 0.6);
    for (let i = 0; i < 3; i++) { settled[i] = false; bounce[i] = 0; lamp(i, true); }
    status();
  }
  function stop(i: number): void {
    if (!spinning || t < MIN_SPIN || stops[i] !== null) return;
    const at = Math.ceil(pos[i]), cell = chooseStop(stops, i, at, flag, bet);
    stops[i] = cell; lamp(i, false); look(); status();
    // 今の位置から前へ進んで、止まるコマまで滑らせる
    goal[i] = at + ((((cell - at) % CELLS) + CELLS) % CELLS);
  }
  /** 3 つの止まる位置が決まった後の精算。演出より先に済ませる */
  function pay(): { pay: number; got: boolean } {
    const s = stops as number[], n = lot().settle(s, bet), got = hits(s, bet).some((h) => h.role === flag); wallet.earn(n); spinning = false;
    if (got && isBonus(flag)) gains[bet - 1] = 0; else if (bonusSpin) gains[bet - 1] += n;
    return { pay: n, got };
  }
  function finish(): void {
    sound.loop('reel', false); const r = pay(), name = flag >= 0 ? ROLES[flag].name : '', gain = gains[bet - 1], over = bonusSpin && !lot().free;
    won = hits(stops as number[], bet).map((x) => x.line); blink = r.got ? 2.2 : 0; nextWait = 0.2; bonusSpin = false;
    if (r.got && isBonus(flag)) { ui.big(`${name} がそろった！\n無料 ${ROLES[flag].free} 回`, 'jackpot', 2.6); sound.play('jackpot'); nextWait = 1.2; }
    else if (over) { result = `ボーナスで +${gain} 枚。`; ui.big(`ボーナス終了\n+${gain} 枚`, 'jackpot', 2.2); sound.play('jackpot'); nextWait = 0.8; }
    else if (r.got) { result = `${name} +${r.pay}。`; ui.big(`${name} +${r.pay}`, 'win', 1.2); sound.play('win'); }
    else if (aiming()) { result = `${name}は「いま！」で止める。`; ui.big(`${name}を取りこぼした`, 'lose', 1.4); sound.play('lose'); }
    else result = 'はずれ。';
    status();
  }
  function setBet(n: number): void {
    const v = Math.max(1, Math.min(3, n)), l = lot(); if (v !== bet && l.free) { ui.toast('ボーナスの間は賭けを変えられません'); return; }
    showLines = 0.9; blink = 0; won = []; result = '';
    if (v !== bet) { if (l.carry >= 0) ui.toast(`賭け ${bet} 枚の ${ROLES[l.carry].name} は取っておきます`); bet = v; sound.play('button'); } status();
  }

  return {
    id: 'slot', name: 'スロット', size: { w: 2.5, d: 0.86 },
    help: [['決定', '回す・止める'], ['← ↓ →', '好きな順に止める'], ['↑ ↓', '賭け 1〜3 枚']],
    guide: [
      'ランプと同じ絵柄をねらう。7 赤、BAR 青、スイカ 緑、チェリー 桃。',
      '「いま！」が光っている間に、そのリールを止める。',
      'ベル（黄）はどこで止めてもそろう。ランプなしは、はずれ。',
      `7 は無料 ${ROLES[0].free} 回、BAR は ${ROLES[1].free} 回。そろうまで何度でもねらえる。`,
      `ボーナスなしが ${CEILING} 回続くと 7 が当たる。数は賭け枚数ごと。`,
      'ねらえば戻りは約 108%。賭け枚数を変えても割合は同じ。',
    ],
    guideFirst: true,
    camera: { pos: [0, 1.31, -1.46], target: [0, 1.17, -0.3], w: 0.8, h: 0.8 },
    enter() { result = ''; status(); showLines = 0.9; },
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
      signs(); leverT = Math.max(0, leverT - dt * 4); lever.rotation.x = -Math.sin(leverT * Math.PI) * 0.7;
      showLines -= dt; blink -= dt;
      lines.forEach((m, i) => m.setEnabled(blink > 0 ? won.includes(i) && blink % 0.24 > 0.08 : showLines > 0 && i < lineCount(bet)));
    },
    exit() {
      // 抽選は済んでいるので、残りのリールをその場で止めて精算する（返すと、はずれだけ取り消せてしまう）
      if (spinning) {
        for (let i = 0; i < 3; i++) { if (stops[i] === null) stops[i] = chooseStop(stops, i, Math.ceil(pos[i]), flag, bet); pos[i] = stops[i]!; settled[i] = true; lamp(i, false); }
        const r = pay(), l = lot(); bonusSpin = false; count();
        if (r.got && isBonus(flag)) ui.toast(`残りを止めて ${ROLES[flag].name} がそろいました。無料 ${l.free} 回は次に遊ぶとき続きから`, 4); else if (r.pay) ui.toast(`残りを止めて +${r.pay} 枚`);
      }
      for (let i = 0; i < 3; i++) { bounce[i] = 0; place(i); }
      for (const m of lines) m.setEnabled(false); signs(); flag = -1; lampPanel.redraw(drawLamp(-1)); blink = showLines = leverT = 0; lever.rotation.x = 0;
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
  kit.box(n, [0.75, 0.13, 0.03], [0, 0.92, -0.305], dark); kit.panel(n, 0.6, 0.075, [0, 0.922, -0.323], (g, w, h) => { drawSign(g, w, h, '', '#ffffff', '#3a2370'); g.font = `900 ${h * 0.6}px ${FONT}`; [...'左中右'].forEach((c, i) => g.fillText(c, (w * (i * 2 + 1)) / 6, h * 0.53)); });
  kit.box(n, [0.75, 0.69, 0.03], [0, 1.602, -0.305], dark);
  kit.panel(n, 0.7, 0.1, [0, 1.503, -0.323], drawTable, 1400); kit.panel(n, 0.68, 0.34, [0, 1.74, -0.323], (g, w, h) => drawSign(g, w, h, 'LUCKY 7', '#ffe14d', '#d61f45'));
}
/** 配当表（賭け 1 枚あたり）。7 と BAR は無料の回数 */
const drawTable: Draw = (g, w, h) => {
  g.fillStyle = '#fff6dc'; g.fillRect(0, 0, w, h); g.textBaseline = 'middle'; g.textAlign = 'left';
  // 幅の違う絵柄を、左から詰めて並べる
  g.font = `900 ${h * 0.34}px ${FONT}`; const wide = [0.5, 0.8, 0.66, 0.56, 0.56].map((v) => v * h), texts = ROLES.map((r) => (r.free ? `無料${r.free}` : `×${r.pay}`)), len = texts.map((t) => g.measureText(t).width);
  const gap = (w - [...wide, ...len].reduce((n, v) => n + v, 0)) / 6; let x = gap;
  ROLES.forEach((_, i) => { drawSymbol(g, i, x + wide[i] / 2, h / 2, h * (i === 1 ? 0.54 : 0.62)); x += wide[i]; g.fillStyle = '#3a1700'; g.textAlign = 'left'; g.fillText(texts[i], x, h / 2 + 3); x += len[i] + gap; });
};
/** 予告ランプ。色・絵柄・言葉の 3 つで知らせる。はずれは消えたまま */
const drawLamp = (role: number): Draw => (g, w, h) => {
  if (role < 0) { g.fillStyle = '#1a1028'; g.fillRect(0, 0, w, h); g.strokeStyle = '#3a2a55'; g.lineWidth = h * 0.06; g.strokeRect(0, 0, w, h); return; }
  g.fillStyle = COLORS[role]; g.fillRect(0, 0, w, h); g.strokeStyle = '#ffffff'; g.lineWidth = h * 0.12; g.strokeRect(0, 0, w, h);
  const side = w * 0.27; g.fillStyle = '#fffaf0'; g.fillRect(h * 0.1, h * 0.1, side - h * 0.1, h * 0.8); drawSymbol(g, role, side / 2 + h * 0.05, h / 2, h * 0.76);
  const text = role === BELL ? 'どこでも OK' : 'をねらえ！'; let s = h * 0.56; g.font = `900 ${s}px ${FONT}`; s *= Math.min(1, (w - side) * 0.88 / g.measureText(text).width);
  g.font = `900 ${s}px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = role === BELL ? '#3a1700' : '#ffffff'; g.fillText(text, (w + side) / 2, h * 0.53);
};
const drawCount = (text: string, hot: boolean): Draw => (g, w, h) => {
  g.fillStyle = hot ? '#ff2f6e' : '#0e0818'; g.fillRect(0, 0, w, h); let s = h * 0.74; g.font = `900 ${s}px ${FONT}`; s *= Math.min(1, (w * 0.95) / g.measureText(text).width);
  g.font = `900 ${s}px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = hot ? '#ffffff' : '#7fe9ff'; g.fillText(text, w / 2, h * 0.54);
};

function stripMaterial(kit: Kit, reel: readonly number[]): StandardMaterial {
  const W = 192, H = 96;
  const mat = kit.picture(W, H * CELLS, (g, w, h) => {
    g.fillStyle = '#fffaf0'; g.fillRect(0, 0, w, h);
    reel.forEach((s, i) => { const y = (CELLS - 1 - i) * H; g.fillStyle = TINTS[s]; g.fillRect(0, y, w, H); g.fillStyle = '#00000014'; g.fillRect(0, y, w, 2); drawSymbol(g, s, w / 2, y + H / 2, H * 0.86); });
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
