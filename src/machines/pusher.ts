/** コインプッシャー。← → で狙い、決定（押しっぱなし可）で投入。手前に落ちたら獲得、左右の溝に落ちたら没収 */
import '@babylonjs/core/Meshes/instancedMesh';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { InstancedMesh } from '@babylonjs/core/Meshes/instancedMesh';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { PhysicsShapeBox, PhysicsShapeCylinder, type PhysicsShape } from '@babylonjs/core/Physics/v2/physicsShape';
import type { PhysicsBody } from '@babylonjs/core/Physics/v2/physicsBody';
import { STEP, type BodyGroup } from '../physics.ts';
import { drawSign, type Kit } from '../world/kit.ts';
import type { MachineFactory, MachineInput } from './machine.ts';

// 盤面の形（m）。手前が -z
const BED = 0.9, HALF = 0.5, FRONT = -0.28;        // 下段の高さ、半分の幅、手前の口のふち
const TOP = BED + 0.07, BACK = 0.38;               // 上段の高さ、奥の壁（上段のメダルをせき止めて前へ落とす）
const MID = 0.14, STROKE = 0.07, PERIOD = 4;       // 上段の前のふちの中心、振れ幅、往復の秒数
const GAP = 0.27;                                  // 左右の溝へ落ちる口の長さ。長いほど戻りが減る
const WIN = 0.43;                                   // 手前の口で獲得になる幅の半分。両角は没収
const SHELF_D = 0.5, AIM_Z = 0.3, AIM_MAX = 0.42, NOZZLE = TOP + 0.24;
const MAX = 150, INTERVAL = 0.25;                  // 盤面の上限、投入の間隔
const BIG_EVERY = [90, 130] as const;               // 何枚ごとに大メダルが 1 枚おまけで落ちてくるか
const SMALL = { dia: 0.075, h: 0.016, mass: 0.05, value: 1 }, BIG = { dia: 0.112, h: 0.022, mass: 0.13, value: 10 };
type Kind = typeof SMALL;
interface Medal { mesh: InstancedMesh; /** 物理を読み込むまでは null（見た目だけ） */ body: PhysicsBody | null; kind: Kind; /** 落ちた後、消えるまでの秒。null は盤面の上 */ gone: number | null }

export const createPusher: MachineFactory = ({ scene, root, kit, wallet, sound, ui, physics }) => {
  const body = kit.node('body', root); cabinet(kit, body); kit.merge(body);
  const shelf = kit.node('shelf', root, [0, (BED + TOP) / 2 + 0.002, MID + SHELF_D / 2]), H = TOP - BED - 0.004;
  kit.box(shelf, [HALF * 2 - 0.008, H, SHELF_D], [0, 0, 0], '#7d5fd6'); kit.box(shelf, [HALF * 2 - 0.008, 0.012, 0.004], [0, H / 2 - 0.008, -SHELF_D / 2 - 0.001], '#36e0ff', 'glow');
  const src = new Map<Kind, Mesh>([[SMALL, medalMesh(kit, SMALL, '#ffc21f', '#ffe27a', '#a86c00')], [BIG, medalMesh(kit, BIG, '#ff4d8d', '#ffd9e6', '#9c1247')]]);
  // 狙い: 投入口と、落ちる場所の印
  const nozzle = kit.node('nozzle', root, [0, 0, AIM_Z]);
  kit.box(nozzle, [0.13, 0.07, 0.06], [0, NOZZLE + 0.05, 0.03], '#ff3d6e'); kit.box(nozzle, [0.09, 0.012, 0.062], [0, NOZZLE + 0.012, 0.028], '#ffffff', 'glow');
  kit.box(nozzle, [0.006, NOZZLE - TOP - 0.02, 0.006], [0, (NOZZLE + TOP) / 2, 0.055], '#7fffd4', 'glow');
  const mark = kit.ring(nozzle, SMALL.dia + 0.02, 0.007, [0, TOP + 0.04, 0], '#7fffd4', 'glow');

  let group: BodyGroup | null = null, shelfBody: PhysicsBody, shapes: Map<Kind, PhysicsShape>;
  let medals: Medal[] = [], phase = 0, extra = 0, wait = 0, aim = 0, t = 0, fullToast = 0;
  let put = 0, got = 0, untilBig = nextBig(), combo = 0, comboT = 0, clinks: number[] = [];

  const onBoard = () => medals.reduce((n, m) => n + (m.gone === null ? 1 : 0), 0);
  const status = () => ui.status(put || got ? `投入 ${put} 枚　獲得 ${got} 枚` : '← → で狙って投入');

  function add(kind: Kind, x: number, y: number, z: number, tilt = 0): void {
    const mesh = src.get(kind)!.createInstance('medal'); mesh.parent = root; mesh.isPickable = false; mesh.position.set(x, y, z);
    mesh.rotationQuaternion = Quaternion.RotationYawPitchRoll(Math.random() * 6, tilt, 0);
    const m: Medal = { mesh, body: null, kind, gone: null }; medals.push(m); if (group) solid(m);
  }
  const solid = (m: Medal) => { m.body = group!.add(m.mesh, shapes.get(m.kind)!, { mass: m.kind.mass, friction: 0.35, restitution: 0.05, linearDamping: 0.05, angularDamping: 0.4 }); };
  function build(): void {
    group = physics.group();
    const cyl = (k: Kind) => new PhysicsShapeCylinder(new Vector3(0, -k.h / 2, 0), new Vector3(0, k.h / 2, 0), k.dia / 2, scene);
    shapes = new Map([[SMALL, cyl(SMALL)], [BIG, cyl(BIG)]]);
    const w = (size: [number, number, number], pos: [number, number, number], rot = 0) => group!.wall(root, size, pos, { friction: 0.35 }, rot), side = BACK + 0.15 - (FRONT + GAP);
    w([HALF * 2, 0.2, 1], [0, BED - 0.1, FRONT + 0.5]);                                          // 下段の床
    w([HALF * 2 + 0.3, 0.6, 0.1], [0, TOP + 0.304, BACK + 0.05]);                                // 奥の壁
    for (const s of [-1, 1]) { w([0.05, 0.7, side], [s * (HALF + 0.025), BED + 0.35, FRONT + GAP + side / 2]); w([0.08, 1.2, 1.3], [s * (HALF + 0.19), 1.1, 0]); } // 左右の壁と箱
    w([1.4, 1.2, 0.08], [0, 1.1, -0.63]); w([1.4, 0.06, 0.4], [0, 0.735, -0.44], -0.2);          // 前のガラスと受け皿
    shelfBody = group.add(shelf, new PhysicsShapeBox(Vector3.Zero(), Quaternion.Identity(), new Vector3(HALF * 2 - 0.008, H, SHELF_D), scene), { motion: 'kinematic', friction: 0.4 });
    medals.forEach(solid);
    // 1 往復半だけ先に進めて山をなじませる。ここで落ちた分は払わない（始めただけで増えないように）
    for (let i = 0; i < PERIOD * 90; i++) { physics.advance(STEP * 1.0001, push); if (i % 6 === 0) judge(0.1, false); }
  }
  /** 上段の往復。いっぱいで止まってしまわないよう、上限に近いときだけ深く押す */
  function push(step: number): void {
    extra += ((onBoard() >= MAX - 12 ? 0.07 : 0) - extra) * step * 0.8;
    phase = (phase + step / PERIOD) % 1; const s = Math.cos(phase * Math.PI * 2), want = MID + SHELF_D / 2 + s * STROKE - extra * (1 - s) * 0.5;
    shelfBody.setLinearVelocity(new Vector3(0, 0, (want - shelf.position.z) / step));
  }
  /** 最初の敷き詰め。上段と下段に六角に並べ、手前は落ちる寸前まで */
  function fill(): void {
    const D = SMALL.dia + 0.0015, row = D * 0.867;
    const lay = (from: number, to: number, y: number) => { for (let r = 0, z = from; z <= to; r++, z += row) for (let x = -HALF + D / 2 + (r % 2 ? D / 2 : 0); x <= HALF - D / 2 + 0.001; x += D) { if (Math.random() < 0.05) continue; add(SMALL, x, y, z, 0); } };
    lay(FRONT + 0.004, MID - 0.045, BED + 0.009); lay(MID + 0.03, BACK - 0.04, TOP + 0.009);
    for (const x of [-0.24, 0.2]) add(BIG, x, BED + 0.032, -0.12 + x * 0.2);                     // 大メダルは上に乗せておく
    for (let i = 0; i < 56; i++) add(SMALL, (Math.random() - 0.5) * 0.8, BED + 0.05 + (i % 8) * 0.02, -0.18 + Math.random() * 0.2);
  }
  function insert(): void {
    if (onBoard() >= MAX) { if (fullToast <= 0) { ui.toast('盤面がいっぱいです。落ちるまで少し待ってください'); fullToast = 3; } return; }
    if (!wallet.spend(1)) { if (fullToast <= 0) { ui.toast('メダルが足りません。入口側の両替機で補充できます'); sound.play('lose'); fullToast = 3; } return; }
    add(SMALL, aim + (Math.random() - 0.5) * 0.012, NOZZLE, AIM_Z, (Math.random() - 0.5) * 0.3);
    put++; wait = INTERVAL; clinks.push(0.2); sound.play('coin', 0.6);
    if (--untilBig <= 0) { untilBig = nextBig(); bigNext = 0.35; }
    status();
  }
  let bigNext = 0; // おまけの大メダルが落ちるまで
  function win(m: Medal): void {
    wallet.earn(m.kind.value); got += m.kind.value; combo += m.kind.value; comboT = 1; status();
    const j = combo >= 10; ui.big(`+${combo}`, j ? 'jackpot' : 'win', 1.1);
    if (m.kind === BIG) sound.play('jackpot'); else sound.play('coin', 1, Math.min(2, 0.9 + combo * 0.06));
  }
  function drop(m: Medal): void { if (m.body) group!.remove(m.body); m.mesh.dispose(); }
  /** 落ちたメダルを、手前（獲得）と左右（没収）に分ける */
  function judge(dt: number, pay = true): void {
    let removed = false;
    for (const m of medals) {
      const p = m.mesh.position;
      if (m.gone === null && p.y < BED - 0.02) { m.gone = 0.8; if (!pay) continue; if (p.z < FRONT + 0.03 && Math.abs(p.x) < WIN) win(m); else sound.play('drop', 0.4); }
      else if (m.gone !== null && ((m.gone -= dt) <= 0 || p.y < 0.4)) { drop(m); removed = true; }
    }
    if (removed) medals = medals.filter((m) => m.gone === null || (m.gone > 0 && m.mesh.position.y >= 0.4));
  }

  fill(); // 遊ぶ前から、店内でメダルの山が見えるようにする
  return {
    id: 'pusher', name: 'コインプッシャー', size: { w: 1.4, d: 1.3 }, physics: true,
    help: [['← →', '狙う'], ['決定', '入れる（押し続けて連続）']],
    guide: [
      '手前の金のふちへ落ちたメダルだけが獲得になる。',
      '左右の溝と、手前の両角（赤のふち）は没収。',
      `大メダルは 10 枚分。${BIG_EVERY[0]}〜${BIG_EVERY[1]} 枚入れるごとに 1 枚落ちてくる。`,
      '大メダルは左か右に落ちる。金のふちへ押し出そう。',
    ],
    camera: { pos: [0, 1.95, -1.15], target: [0, 0.93, -0.03], w: 1.16, h: 0.82 },
    enter() { if (group) group.thaw(); else build(); put = got = combo = 0; wait = 0.1; status(); ui.okLabel('入れる'); },
    update(dt: number, { held }: MachineInput) {
      t += dt; wait -= dt; fullToast -= dt;
      aim = Math.max(-AIM_MAX, Math.min(AIM_MAX, aim + ((held.right ? 1 : 0) - (held.left ? 1 : 0)) * 0.55 * dt));
      nozzle.position.x = aim; mark.scaling.setAll(1 + Math.sin(t * 7) * 0.08);
      if (held.ok && wait <= 0) insert();
      if (bigNext > 0 && (bigNext -= dt) <= 0) { add(BIG, (Math.random() < 0.5 ? -1 : 1) * (0.2 + Math.random() * 0.2), NOZZLE + 0.03, AIM_Z, 0.1); clinks.push(0.2); ui.toast('大メダル登場！ 落とせば 10 枚'); sound.play('reach'); }
      clinks = clinks.filter((c, i) => { const left = (clinks[i] = c - dt); if (left <= 0) sound.play('clink', 1, 0.9 + Math.random() * 0.3); return left > 0; });
      if (comboT > 0 && (comboT -= dt) <= 0) combo = 0;
      judge(dt);
    },
    fixedUpdate: push,
    exit() { judge(0); group?.freeze(); if (bigNext > 0) { bigNext = 0; untilBig = 1; } clinks = []; combo = comboT = 0; },
  };
};
const nextBig = (): number => BIG_EVERY[0] + Math.floor(Math.random() * (BIG_EVERY[1] - BIG_EVERY[0] + 1));

/** メダル 1 枚の形。ふちと面で色を変え、重なっても 1 枚ずつ見えるようにする */
function medalMesh(kit: Kit, k: Kind, face: string, inner: string, edge: string): Mesh {
  const m = Mesh.MergeMeshes([
    kit.cyl(null, k.dia, k.h * 0.96, [0, 0, 0], edge, 'lit', { sides: 20 }), kit.cyl(null, k.dia * 0.93, k.h, [0, 0, 0], face, 'lit', { sides: 20 }), kit.cyl(null, k.dia * 0.62, k.h * 1.03, [0, 0, 0], inner, 'lit', { sides: 16 }),
  ], true)!;
  m.name = 'medal-src'; m.isVisible = false; m.isPickable = false; return m;
}
function cabinet(kit: Kit, b: ReturnType<Kit['node']>): void {
  const red = '#d61f45', dark = '#241838', gold = '#ffc928', X = 0.69, Z = 0.64;
  kit.box(b, [X * 2, 0.7, Z * 2], [0, 0.35, 0], red); kit.box(b, [X * 2, 0.2, 0.05], [0, 0.8, -Z + 0.025], red); kit.box(b, [X * 2 + 0.02, 0.03, 0.07], [0, 0.91, -Z + 0.03], gold);
  kit.sign(b, 1.2, 0.3, [0, 0.5, -Z - 0.006], 'コインプッシャー', '#ffe14d', '#7a1466'); kit.box(b, [0.5, 0.12, 0.1], [0, 0.2, -Z - 0.03], '#d8dde8'); kit.box(b, [0.44, 0.08, 0.02], [0, 0.2, -Z - 0.085], dark);
  for (const s of [-1, 1]) {
    kit.box(b, [0.04, 1.3, Z * 2], [s * (X - 0.02), 1.35, 0], s < 0 ? '#ff5fa8' : '#36a5f0');       // 箱の横
    kit.box(b, [0.05, 0.19, BACK - FRONT - GAP], [s * (HALF + 0.025), BED + 0.05, FRONT + GAP + (BACK - FRONT - GAP) / 2], '#d8dde8');
    kit.box(b, [0.05, 0.012, BACK - FRONT - GAP], [s * (HALF + 0.025), BED + 0.15, FRONT + GAP + (BACK - FRONT - GAP) / 2], '#ff5fa8', 'glow');
    kit.box(b, [0.17, 0.02, 1], [s * (HALF + 0.09), 0.72, 0.1], '#4a1020'); const out = kit.sign(b, 0.13, 0.13, [s * (HALF + 0.08), 0.735, FRONT + 0.07], 'OUT', '#ffffff', '#a01030'); out.rotation.x = Math.PI / 2;
    kit.box(b, [0.012, 0.95, 0.02], [s * (X - 0.02), 1.4, -Z], gold, 'glow');
  }
  kit.box(b, [HALF * 2, 0.2, BACK + 0.2 - FRONT], [0, BED - 0.1, (FRONT + BACK + 0.2) / 2], '#2f8f6a'); kit.box(b, [HALF * 2, 0.02, 0.006], [0, BED - 0.014, FRONT - 0.002], '#ff2f4e', 'glow'); kit.box(b, [WIN * 2, 0.02, 0.006], [0, BED - 0.014, FRONT - 0.004], gold, 'glow'); // 下段とふち（金 = 獲得、赤 = 没収）
  const slope = kit.box(b, [X * 2 - 0.08, 0.02, 0.36], [0, 0.755, -0.44], '#5a2a9a'); slope.rotation.x = -0.2;
  for (const s of [-1, 1]) { const red = kit.box(b, [X - 0.04 - WIN, 0.02, 0.36], [s * (X - 0.04 + WIN) / 2, 0.758, -0.44], '#a01030'); red.rotation.x = -0.2; }
  const win = kit.sign(b, WIN * 2, 0.17, [0, 0.783, -0.4], '▼ GET ▼', '#ffe14d', '#5a2a9a'); win.rotation.x = Math.PI / 2 - 0.2;
  kit.box(b, [X * 2 - 0.08, 0.95, 0.05], [0, TOP + 0.479, BACK + 0.025], '#3a2370');              // 奥の壁
  kit.panel(b, 1.2, 0.42, [0, 1.62, BACK - 0.004], (g, w, h) => drawSign(g, w, h, 'メダルの山を\n押しくずせ！', '#ffe14d', '#b3105c'));
  kit.box(b, [X * 2, 0.24, Z * 2], [0, 2.09, 0], red); kit.sign(b, 1.3, 0.22, [0, 2.09, -Z - 0.006], '★ COIN PUSHER ★', '#ffffff', '#b3105c');
  kit.box(b, [1.2, 0.02, 0.1], [0, 1.965, -0.2], '#fff6e0', 'glow');
  // ガラスは映り込みの筋だけにする（全面に張ると、中の色が白っぽくなる）
  for (const [x, w] of [[-0.5, 0.07], [-0.4, 0.025], [0.52, 0.05]] as const) { const g = kit.box(b, [w, 0.9, 0.004], [x, 1.44, -Z + 0.02], '#ffffff', 'glass'); g.rotation.z = -0.25; }
}
