/** ルーレット。十字キーで場所を選び、決定で 1 枚ずつ賭ける。決定の長押しで回す */
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { CreateLathe } from '@babylonjs/core/Meshes/Builders/latheBuilder';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { FONT, type Draw, type Kit } from '../world/kit.ts';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { MachineFactory, MachineInput, PlayCamera } from './machine.ts';

// ---- 決まり ----
/** 盤の並び（上から見て時計回り。ヨーロピアン） */
const ORDER = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26];
const REDS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
const colorOf = (n: number): string => (n === 0 ? '#12914c' : REDS.has(n) ? '#d3203c' : '#20202c');
/** 数字以外に賭ける場所。番号は 37 から */
const SIDES: readonly { name: string; bg: string; hit: (n: number) => boolean }[] = [
  { name: '1-18', bg: '#0f6a3c', hit: (n) => n >= 1 && n <= 18 }, { name: '偶数', bg: '#0f6a3c', hit: (n) => n > 0 && n % 2 === 0 }, { name: '赤', bg: '#d3203c', hit: (n) => REDS.has(n) },
  { name: '黒', bg: '#20202c', hit: (n) => n > 0 && !REDS.has(n) }, { name: '奇数', bg: '#0f6a3c', hit: (n) => n % 2 === 1 }, { name: '19-36', bg: '#0f6a3c', hit: (n) => n >= 19 },
];
const SIDE = 37, CLEAR = SIDE + SIDES.length; // 0〜36 = 数字、37〜42 = 2 倍の場所、43 = 取り消し
const LIMIT = 20, HOLD = 0.6;
const nameOf = (s: number): string => (s < SIDE ? String(s) : s < CLEAR ? SIDES[s - SIDE].name : '取り消し');
const wins = (s: number, n: number): boolean => (s < SIDE ? s === n : s < CLEAR && SIDES[s - SIDE].hit(n));
const payout = (bets: ReadonlyMap<number, number>, n: number): number => { let p = 0; for (const [s, c] of bets) if (wins(s, n)) p += c * (s < SIDE ? 36 : 2); return p; };

// ---- 大きさ（m）。台の上面が Y。手前に賭ける表、奥に盤 ----
const Y = 0.85, CW = 0.138, CD = 0.146, GRID = { w: CW * 10, d: CD * 5, z: -0.385 };
const WZ = 0.37, STEP = (Math.PI * 2) / 37, POCKET_R = 0.176, TRACK_R = 0.315, SPIN = 5.2;
interface Cell { x: number; z: number; w: number; d: number }
/** 賭ける場所の中心と大きさ。x・z は表の中心から（z は奥が +） */
const CELLS: readonly Cell[] = Array.from({ length: CLEAR + 1 }, (_, s) => {
  const L = -GRID.w / 2, T = GRID.d / 2;
  if (s === 0) return { x: L + CW / 2, z: T - CD * 2, w: CW, d: CD * 4 };
  if (s < SIDE) return { x: L + CW * (((s - 1) % 9) + 1.5), z: T - CD * (Math.floor((s - 1) / 9) + 0.5), w: CW, d: CD };
  if (s < CLEAR) return { x: L + CW * (1 + 1.5 * (s - SIDE + 0.5)), z: T - CD * 4.5, w: CW * 1.5, d: CD };
  return { x: L + CW / 2, z: T - CD * 4.5, w: CW, d: CD };
});
/** 十字キーで移る先。行き止まりなら同じ場所 */
function move(s: number, dx: number, dy: number, row: number): number {
  if (s === 0) return dx > 0 ? row * 9 + 1 : dy < 0 ? CLEAR : 0;
  if (s < SIDE) { const c = (s - 1) % 9, r = Math.floor((s - 1) / 9); if (dx) return c + dx < 0 ? 0 : c + dx > 8 ? s : s + dx; if (dy > 0) return r ? s - 9 : s; return r < 3 ? s + 9 : SIDE + Math.floor(c / 1.5); }
  if (s < CLEAR) { const i = s - SIDE; if (dx) return i + dx < 0 ? CLEAR : i + dx > 5 ? s : s + dx; return dy > 0 ? 28 + Math.floor(i * 1.5 + 0.25) : s; }
  return dx > 0 ? SIDE : dy > 0 ? 0 : s;
}

export const createRoulette: MachineFactory = ({ root, kit, wallet, sound, ui }) => {
  const body = kit.node('body', root); table(kit, body); kit.merge(body);
  const bets = new Map<number, number>(); let shown: number | null = null; // 結果を見せている間の出目
  const felt = kit.panel(root, GRID.w, GRID.d, [0, Y + 0.012, GRID.z], (g, w) => drawFelt(g, w, bets, shown), 900); felt.rotation.x = Math.PI / 2;
  const redraw = () => felt.redraw((g, w) => drawFelt(g, w, bets, shown));
  const board = kit.panel(root, 0.86, 0.2, [0, Y + 0.32, 0.765], drawBoard([]), 700);
  const wheel = kit.node('wheel', root, [0, Y, WZ]); wheelParts(kit, wheel);
  const ball = kit.ball(root, 0.032, [0, 0, 0], '#ffffff', 'glow'); ball.name = 'roulette-ball';
  const cursor = frame(kit, root, '#ffffff'), halo = frame(kit, root, '#ffe14d'); halo.node.setEnabled(false);

  let mode: 'bet' | 'spin' | 'result' = 'bet';
  let spot = SIDE + 2, row = 1, hold = -1, repeat = 0, t = 0, clock = 0, result = 0, fast = false;
  let theta = 0, omega = 0.15, from = 0, turns = 0, hop = 0;  // 盤の角度と速さ、球の始まりの位置（区画からの角度）
  let rel = 0;                                                  // 盤から見た球の角度
  const history: number[] = [];
  const total = () => { let n = 0; for (const c of bets.values()) n += c; return n; };
  const status = () => { const n = bets.get(spot) ?? 0, x = spot === CLEAR ? '賭けを全部もどす' : `${nameOf(spot)}（${spot < SIDE ? 36 : 2} 倍）${n ? `${n} 枚` : ''}`; ui.status(`${x}　合計 ${total()} 枚`); };
  const refund = (): number => { const n = total(); wallet.earn(n); bets.clear(); return n; };
  /** 画面の向きに合わせて寄り方を変える。毎フレーム見るので、途中で回しても追いつく */
  function look(): PlayCamera {
    const tall = innerHeight > innerWidth;
    if (mode === 'bet') return tall ? { pos: [0, Y + 0.8, -1.43], target: [0, Y, -0.4], w: 1.5, h: 1.1 } : { pos: [0, Y + 1.2, -1.15], target: [0, Y, -0.26], w: 1.5, h: 0.92 };
    return { pos: [0, Y + 0.95, WZ - 0.75], target: [0, Y + 0.03, WZ], w: 0.78, h: 0.7 };
  }
  /** 球を盤の上に置く。left は止まる区画までの残りの角度 */
  function placeBall(left: number): void {
    const near = Math.min(1, left / (STEP * 14)), k = near * near * (3 - 2 * near);           // 外の溝から区画へ下りる
    const skip = left / (STEP * 3), jump = k < 1 ? Math.abs(Math.sin(skip * Math.PI)) * 0.045 * Math.min(1, skip) : 0; // 3 区画ずつ跳ねる
    const a = theta + rel, r = POCKET_R + (TRACK_R - POCKET_R) * k; ball.position.set(Math.sin(a) * r, Y + 0.036 + k * 0.047 + jump, WZ + Math.cos(a) * r);
  }
  function bet(): void {
    if (spot === CLEAR) { const n = refund(); if (n) { sound.play('coin'); redraw(); status(); } else sound.play('button'); return; }
    const n = bets.get(spot) ?? 0;
    if (n >= LIMIT) { ui.toast(`1 か所に賭けられるのは ${LIMIT} 枚までです`); sound.play('button'); return; }
    if (!wallet.spend(1)) { ui.toast(total() ? 'メダルがもうありません。長押しで回せます' : 'メダルが足りません。入口側の両替機で補充できます'); sound.play('lose'); return; }
    bets.set(spot, n + 1); sound.play('coin', 0.8); redraw(); status();
  }
  function spin(): void {
    if (!total()) { ui.toast('先に、好きな場所へ賭けてください'); sound.play('button'); return; }
    result = Math.floor(Math.random() * 37); mode = 'spin'; t = 0; fast = false; hop = 99; sound.play('start'); sound.loop('roll', true);
    // 止まる瞬間に、その区画が奥（数字が正しい向きで読める側）へ来るよう、盤の速さを決める
    const pocket = ORDER.indexOf(result) * STEP, turn = Math.PI * 2, goal = -pocket + (Math.random() - 0.5) * 0.7;
    omega = (((goal - theta - 1.2) % turn + turn * 2) % turn + 1.2) / SPIN; // 回る角度は 1.2〜7.5 ラジアン
    from = turn * (6 + Math.random()); turns = pocket; cursor.node.setEnabled(false); ui.status('回転中…（決定で早送り）'); ui.okLabel('早送り');
  }
  /** 出目が確定。払い戻しは演出より先に済ませる */
  function finish(quiet = false): number {
    const n = result, pay = payout(bets, n), paid = total(); wallet.earn(pay); sound.loop('roll', false);
    rel = ORDER.indexOf(n) * STEP; history.unshift(n); history.length = Math.min(history.length, 7); board.redraw(drawBoard(history));
    mode = 'result'; t = 0; shown = n; if (quiet) return pay;
    redraw(); const c = CELLS[n]; halo.set(c); halo.node.setEnabled(true);
    const kind = n === 0 ? '緑' : REDS.has(n) ? '赤' : '黒'; ui.big(`${kind} ${n}\n${pay ? `+${pay} 枚` : 'はずれ'}`, pay >= 36 ? 'jackpot' : pay ? 'win' : 'lose', 2.4);
    ui.status(`出目 ${n}　賭け ${paid} 枚 → 払い戻し ${pay} 枚`); ui.okLabel('次へ'); sound.play('stop'); sound.play(pay >= 36 ? 'jackpot' : pay ? 'win' : 'lose'); return pay;
  }
  function next(): void { mode = 'bet'; shown = null; bets.clear(); hold = -1; halo.node.setEnabled(false); cursor.node.setEnabled(true); redraw(); ui.okLabel('賭ける'); status(); }
  cursor.set(CELLS[spot]); placeBall(0);

  return {
    id: 'roulette', name: 'ルーレット', size: { w: 1.6, d: 1.58 },
    help: [['十字キー', '選ぶ'], ['決定', '1 枚賭ける'], ['長押し', '回す']],
    guide: [
      'どこへ賭けても、長い目で見た戻りは同じ約 97%。',
      '赤黒などの 2 倍は、37 回に 18 回当たる。',
      '数字 1 つは 37 回に 1 回だが、当たれば 36 倍。',
      '0 が出ると、2 倍の場所は全部はずれになる。',
    ],
    camera: look(),
    enter() { next(); cursor.set(CELLS[spot]); omega = 0.15; this.camera = look(); },
    update(dt: number, { held, pressed, released }: MachineInput) {
      t += dt; clock += dt; this.camera = look();
      if (mode === 'bet') {
        theta += 0.15 * dt;
        const dx = (held.right ? 1 : 0) - (held.left ? 1 : 0), dy = (held.up ? 1 : 0) - (held.down ? 1 : 0), tap = pressed.left || pressed.right || pressed.up || pressed.down;
        repeat = tap ? 0.32 : repeat - dt;
        if ((dx || dy) && (tap || repeat <= 0)) {
          if (!tap) repeat = 0.1; const to = move(spot, dx, dx ? 0 : dy, row);
          if (to !== spot) { spot = to; if (to > 0 && to < SIDE) row = Math.floor((to - 1) / 9); cursor.set(CELLS[to]); sound.play('tick'); status(); hold = -1; }
        }
        // 短く離したら賭ける、押し続けたら回す
        if (pressed.ok) hold = 0;
        else if (hold >= 0 && held.ok) hold += dt;
        if (hold >= HOLD) { hold = -1; spin(); }
        else if (hold >= 0 && !held.ok) { hold = -1; if (released.ok) bet(); } // 中断されたときは賭けない
        ui.gauge(hold > 0.12 ? hold / HOLD : null);
        cursor.pulse(clock);
      } else if (mode === 'spin') {
        if (pressed.ok) fast = true; const d = fast ? dt * 3 : dt; if (fast) t += dt * 2;
        const s = Math.min(1, t / SPIN), left = from * (1 - s) ** 2.4; theta += omega * Math.min(d, SPIN - (t - d)); rel = turns + left;
        const h = Math.floor(left / (STEP * 3)); if (h !== hop) { hop = h; if (left < STEP * 14) { sound.play('tick', 1.4, 0.8 + Math.random() * 0.3); sound.loop('roll', false); } }
        if (s >= 1) finish();
      } else {
        omega *= Math.exp(-dt * 2.5); theta += omega * dt; halo.pulse(clock);
        if (t > 3.4 || (t > 0.5 && (pressed.ok || pressed.left || pressed.right || pressed.up || pressed.down))) next();
      }
      theta %= Math.PI * 2; wheel.rotation.y = theta; placeBall(mode === 'spin' ? rel - turns : 0);
    },
    exit() {
      // 回す前の賭けは返す。回した後は出目が決まっているので、その場で精算する
      if (mode === 'spin') { const n = result, pay = finish(true); ui.toast(`出目は ${n}。${pay ? `+${pay} 枚` : 'はずれ'}`); }
      else if (mode === 'bet') { const n = refund(); if (n) ui.toast(`賭けた ${n} 枚を戻しました`); }
      next(); placeBall(0);
    },
  };
};

// ---- 絵 ----
function drawFelt(g: CanvasRenderingContext2D, W: number, bets: ReadonlyMap<number, number>, shown: number | null): void {
  const k = W / GRID.w; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
  CELLS.forEach((c, s) => {
    const w = c.w * k, h = c.d * k, x = (c.x + GRID.w / 2) * k, y = (GRID.d / 2 - c.z) * k, on = shown !== null && wins(s, shown), n = bets.get(s) ?? 0;
    g.fillStyle = s < SIDE ? colorOf(s) : s < CLEAR ? SIDES[s - SIDE].bg : '#4a3a5c'; g.fillRect(x - w / 2, y - h / 2, w, h);
    if (on) { g.fillStyle = '#ffe14d'; g.fillRect(x - w / 2, y - h / 2, w, h); } else if (shown !== null) { g.fillStyle = '#0008'; g.fillRect(x - w / 2, y - h / 2, w, h); }
    g.strokeStyle = '#ffffff'; g.lineWidth = 4; g.strokeRect(x - w / 2, y - h / 2, w, h);
    const text = s === CLEAR ? '消す' : nameOf(s), size = k * (s < SIDE ? 0.092 : s === CLEAR ? 0.052 : 0.066); g.font = `900 ${size}px ${FONT}`; g.fillStyle = on ? '#3a1700' : '#ffffff';
    // メダルを置いたら、数字を左上へ寄せて両方見せる
    const chip = n > 0, wide = s >= SIDE, tx = x - (chip ? w * (wide ? 0.17 : 0.14) : 0), ty = y - (chip && !wide ? h * (s ? 0.12 : 0.05) : 0) + size * 0.05;
    g.save(); g.translate(tx, ty); g.scale(1, 1.25); g.fillText(text, 0, 0); g.restore(); // 斜めから見ると縦につぶれるので、縦長に描く
    if (chip) chipAt(g, x + w / 2 - k * 0.04, y + h / 2 - k * 0.052, k * 0.037, n);
  });
}
function chipAt(g: CanvasRenderingContext2D, x: number, y: number, r: number, n: number): void {
  const dot = (cy: number, rr: number, c: string) => { g.fillStyle = c; g.beginPath(); g.arc(x, cy, rr, 0, 7); g.fill(); };
  dot(y + r * 0.16, r * 1.02, '#7a4a00'); dot(y, r, '#ffc21f'); dot(y, r * 0.82, '#fff0b0'); g.fillStyle = '#3a1700'; g.font = `900 ${r * (n > 9 ? 1.2 : 1.45)}px ${FONT}`; g.fillText(String(n), x, y + r * 0.08);
}
/** 奥の掲示板。左端が最新の出目 */
const drawBoard = (list: readonly number[]): Draw => (g, w, h) => {
  g.fillStyle = '#1a1030'; g.fillRect(0, 0, w, h); g.strokeStyle = '#ffc928'; g.lineWidth = 8; g.strokeRect(4, 4, w - 8, h - 8); g.textAlign = 'center'; g.textBaseline = 'middle';
  if (!list.length) { g.fillStyle = '#ffe14d'; g.font = `900 ${h * 0.5}px ${FONT}`; g.fillText('ROULETTE', w / 2, h / 2 + 4); return; }
  let x = h * 0.12; list.forEach((n, i) => { const s = h * (i ? 0.5 : 0.76); g.fillStyle = colorOf(n); g.fillRect(x, (h - s) / 2, s, s); g.strokeStyle = i ? '#fff8' : '#ffe14d'; g.lineWidth = i ? 2 : 6; g.strokeRect(x, (h - s) / 2, s, s); g.fillStyle = '#fff'; g.font = `900 ${s * 0.66}px ${FONT}`; g.fillText(String(n), x + s / 2, h / 2 + s * 0.04); x += s + h * 0.13; });
};
/** 盤の絵。上が +z、時計回りに ORDER の順。中心から外へ、玉の入る区画・数字 */
const drawWheel: Draw = (g, w) => {
  const c = w / 2, k = c / 0.265; g.translate(c, c); g.textAlign = 'center'; g.textBaseline = 'middle';
  ORDER.forEach((n, i) => {
    const a = i * STEP - Math.PI / 2; g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, c, a - STEP / 2, a + STEP / 2); g.closePath(); g.fillStyle = colorOf(n); g.fill();
    g.save(); g.rotate(i * STEP); g.fillStyle = '#ffffff'; g.font = `900 ${k * 0.036}px ${FONT}`; g.fillText(String(n), 0, -k * 0.234); g.restore();
  });
  g.fillStyle = '#0005'; g.beginPath(); g.arc(0, 0, k * 0.205, 0, 7); g.fill(); g.strokeStyle = '#ffc928'; g.lineWidth = k * 0.005;
  for (const r of [0.205, 0.262]) { g.beginPath(); g.arc(0, 0, k * r, 0, 7); g.stroke(); } g.setTransform(1, 0, 0, 1, 0, 0);
};

// ---- 形 ----
/** 回る部分。数字の円盤、区画の仕切り、中央の飾り */
function wheelParts(kit: Kit, p: TransformNode): void {
  const pos = [0, 0, 0], uv = [0.5, 0.5], idx: number[] = [], N = 74, R = 0.265;
  for (let i = 0; i <= N; i++) { const a = (i / N) * Math.PI * 2, x = Math.sin(a), z = Math.cos(a); pos.push(x * R, 0, z * R); uv.push(0.5 + x / 2, 0.5 + z / 2); if (i < N) idx.push(0, i + 2, i + 1); }
  const disc = new Mesh('disc', kit.scene), d = new VertexData(); d.positions = pos; d.uvs = uv; d.indices = idx; d.normals = pos.map((_, i) => (i % 3 === 1 ? 1 : 0)); d.applyToMesh(disc);
  const mat = kit.picture(1024, 1024, drawWheel).mat; mat.backFaceCulling = false; disc.material = mat; disc.parent = p; disc.position.y = 0.02; disc.isPickable = false;
  const parts: Mesh[] = ORDER.map((_, i) => { const a = (i + 0.5) * STEP, r = 0.178, m = kit.box(null, [0.004, 0.016, 0.052], [Math.sin(a) * r, 0.027, Math.cos(a) * r], '#ffe27a'); m.rotation.y = a; return m; });
  parts.push(kit.cyl(null, 0.3, 0.03, [0, 0.034, 0], '#8a4a1e', 'lit', { top: 0.16, sides: 37 }), kit.cyl(null, 0.16, 0.012, [0, 0.053, 0], '#ffc928', 'lit', { sides: 24 }), kit.cyl(null, 0.035, 0.07, [0, 0.09, 0], '#ffc928'), kit.ball(null, 0.045, [0, 0.13, 0], '#fff0b0'));
  for (const r of [0, Math.PI / 2]) { const m = kit.box(null, [0.17, 0.014, 0.018], [0, 0.085, 0], '#ffc928'); m.rotation.y = r; parts.push(m); }
  const m = Mesh.MergeMeshes(parts, true)!; m.parent = p; m.isPickable = false;
}
/** 光る四角い枠。大きさを変えて使い回す */
function frame(kit: Kit, root: TransformNode, color: string) {
  const node = kit.node('frame', root, [0, Y + 0.022, 0]), T = 0.013, bars = [0, 1, 2, 3].map(() => kit.box(node, [1, 0.012, 1], [0, 0, 0], color, 'glow'));
  return {
    node,
    set(c: Cell) { node.position.x = c.x; node.position.z = GRID.z + c.z; bars.forEach((b, i) => { const s = i % 2 ? 1 : -1; if (i < 2) { b.position.set(0, 0, (s * c.d) / 2); b.scaling.set(c.w + T, 1, T); } else { b.position.set((s * c.w) / 2, 0, 0); b.scaling.set(T, 1, c.d + T); } }); },
    pulse(t: number) { const k = 1 + Math.sin(t * 8) * 0.03; node.scaling.set(k, 1, k); },
  };
}
function table(kit: Kit, b: TransformNode): void {
  const wood = '#8a4a1e', gold = '#ffc928';
  kit.box(b, [1.3, 0.72, 1.3], [0, 0.36, 0], '#5a2a14'); kit.box(b, [1.56, 0.1, 1.56], [0, Y - 0.052, 0], wood); kit.box(b, [1.58, 0.02, 1.58], [0, Y - 0.1, 0], gold); kit.box(b, [1.48, 0.004, 1.48], [0, Y, 0], '#0f5a34');
  kit.sign(b, 1.1, 0.3, [0, 0.45, -0.656], 'ルーレット', '#ffe14d', '#7a1466');
  // 盤の外側のすり鉢
  const bowl = CreateLathe('bowl', { shape: [[0.268, 0.018], [0.3, 0.05], [0.33, 0.058], [0.345, 0.085], [0.37, 0.085], [0.385, 0]].map(([r, y]) => new Vector3(r, y, 0)), tessellation: 48, sideOrientation: Mesh.DOUBLESIDE }, kit.scene);
  const like = kit.box(b, [0.05, 0.05, 0.05], [0, 0.5, 0], wood); bowl.material = like.material; bowl.parent = b; bowl.position.set(0, Y, WZ); kit.paint(bowl, '#a85a24');
  kit.ring(b, 0.74, 0.012, [0, Y + 0.086, WZ], gold);
  for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2 + 0.2; kit.ball(b, 0.018, [Math.sin(a) * 0.285, Y + 0.04, WZ + Math.cos(a) * 0.285], '#ffe27a'); }
  for (const s of [-1, 1]) kit.box(b, [0.03, 0.42, 0.02], [s * 0.38, Y + 0.21, 0.778], gold); kit.box(b, [0.9, 0.24, 0.012], [0, Y + 0.32, 0.775], gold);
}
