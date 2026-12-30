/** クレーン。20 秒の間に自由に動かし、決定か時間切れで降りる。3 本爪でぬいぐるみをつかみ、左手前の取り出し口へ運ぶ */
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { PhysicsShapeCapsule } from '@babylonjs/core/Physics/v2/physicsShape';
import type { PhysicsBody } from '@babylonjs/core/Physics/v2/physicsBody';
import { STEP, type BodyGroup } from '../physics.ts';
import { PLUSH_IDS, PRIZES, makePrize, type PrizeId } from '../world/prizes.ts';
import { Axis, COST, Gantry, IN, Marker, Sway, cabinet, clamp, drawArm, type Point } from './claw-parts.ts';
import type { MachineFactory, MachineInput, PlayCamera } from './machine.ts';

const TIME = 20, FULL = 16, FEW = 13;        // 操作の秒数、景品の数、補充を始める数
const HOLE = { x: -0.25, z: -0.14 }, WALL = 0.2; // 取り出し口の右端・奥の端と、仕切りの高さ
const HOME = { x: -0.44, z: -0.32 }, RANGE = { x: 0.54, z: 0.43 }, TOP = 1.56;
const SCALE = 0.95, R = 0.088 * SCALE;       // ぬいぐるみの倍率と、当たり判定の太さ
const HANG = 0.15, REACH = 0.215;            // 爪の付け根から、つかんだ景品の中心・爪の先まで
/** つかめるずれ（m）。EXACT までは「真上」、GRAB より遠いとつかめない */
const EXACT = 0.03, GRAB = 0.095, LUCK = 0.38; // LUCK = 真上のときに最後まで保持する確率
const FINGER: readonly Point[] = [[0, 0], [0.095, -0.055], [0.09, -0.16], [0.035, -0.21]];
const DEG = [90, 210, 330];                   // 3 本の向き
const OPEN = 0.5, SHUT = -0.22, HUG = 0.06;   // 爪の角度: 開く・閉じきる・景品を抱える

type Phase = 'ready' | 'move' | 'aim' | 'down' | 'close' | 'up' | 'carry' | 'drop' | 'settle';
/** fresh = 補充されてまだ落ち着いていない（取り出し口へ落ちても獲得にしない）、calm = 止まっている秒数 */
type Toy = { id: PrizeId; node: TransformNode; body: PhysicsBody; half: number; fresh: boolean; calm: number; got: number };
type Fate = 'none' | 'hold' | 'slip';
const VIEW: Record<'ready' | 'tall' | 'low', PlayCamera> = {
  ready: { pos: [0.05, 1.86, -1.62], target: [0, 1.06, -0.03], w: 1.32, h: 1.1 },
  tall: { pos: [0.05, 1.66, -1.6], target: [0, 1.1, -0.03], w: 1.32, h: 1.1 }, // 縦画面では遠くまで引くので、看板に隠れない低さから見る
  low: { pos: [0.1, 1.72, -1.35], target: [0, 1.05, 0], w: 0.85, h: 0.85 },
};

export const createCrane: MachineFactory = ({ root, kit, wallet, sound, ui, physics, scene }) => {
  const body = kit.node('body', root), F = IN.floor;
  cabinet(kit, body, '#2f8fe0', '#ffe14d', 'クレーン', '1回 5枚・20秒\n真上でつかもう！', '#d9f3c4', { ...HOLE, depth: 0.45 });
  // 取り出し口の仕切りと縁
  const hw = IN.x + HOLE.x, hd = IN.z + HOLE.z;
  kit.box(body, [0.012, WALL, hd], [HOLE.x, F + WALL / 2, HOLE.z - hd / 2], '#ffffff', 'glass'); kit.box(body, [hw, WALL, 0.012], [HOLE.x - hw / 2, F + WALL / 2, HOLE.z], '#ffffff', 'glass');
  kit.box(body, [0.02, 0.014, hd], [HOLE.x, F + WALL, HOLE.z - hd / 2], '#ff8a1e', 'glow'); kit.box(body, [hw, 0.014, 0.02], [HOLE.x - hw / 2, F + WALL, HOLE.z], '#ff8a1e', 'glow');
  const sign = kit.sign(body, 0.3, 0.075, [HOLE.x - hw / 2, F + 0.06, HOLE.z - 0.012], '取り出し口', '#ffffff', '#d6560a'); sign.isPickable = false;
  kit.merge(body);
  const gantry = new Gantry(kit, root), marker = new Marker(kit, root);
  const hub = kit.node('crane-hub', root, [HOME.x, TOP, HOME.z]);
  kit.cyl(hub, 0.1, 0.05, [0, 0.025, 0], '#2f8fe0', 'lit', { top: 0.07 }); kit.ball(hub, 0.075, [0, 0.055, 0], '#ffe14d'); kit.cyl(hub, 0.05, 0.03, [0, -0.01, 0], '#5a6a8a');
  const fingers = DEG.map((deg) => { const turn = kit.node('turn', hub); turn.rotation.y = (deg * Math.PI) / 180; const f = kit.node('finger', turn, [0.025, 0, 0]); drawArm(kit, f, FINGER, 0.014, 0.026, '#e8ecf5', '#ffc928'); return f; });

  let group: BodyGroup | null = null, toys: Toy[] = [], phase: Phase = 'ready', t = 0, time = 0, dirX = 0, dirZ = 0, quiet = false, refill = 0;
  const inHole = (px: number, pz: number, m = 0) => px < HOLE.x + m && pz < HOLE.z + m;
  // 物理を読み込むまで飾っておく景品
  const samples = kit.node('samples', root);
  for (let i = 0; i < 15; i++) { const px = -0.5 + (i % 5) * 0.25, pz = 0.4 - Math.floor(i / 5) * 0.27; if (inHole(px, pz, 0.1)) continue; const m = makePrize(kit, PLUSH_IDS[(i * 5 + 1) % PLUSH_IDS.length], samples, SCALE); m.position.set(px, F + 0.12, pz); m.rotationQuaternion = Quaternion.RotationYawPitchRoll(Math.sin(i * 5) * 0.6, 0, 0); }
  /** held = 爪にある景品、target = この回につかんだ景品 */
  let held: Toy | null = null, target: Toy | null = null, fate: Fate = 'none', slipAt = 1, from = { x: 0, z: 0 }, low = 0, won = 0, lastTick = 0, hint = '', angle = OPEN, wantAngle = OPEN;
  const x = new Axis(HOME.x), y = new Axis(TOP), z = new Axis(HOME.z), sway = new Sway(0.42);
  const enter = (p: Phase) => { phase = p; t = 0; };
  const play: typeof sound.play = (...a) => { if (!quiet) sound.play(...a); };
  const say: typeof ui.big = (...a) => { if (!quiet) ui.big(...a); };

  // ---- 景品 ----
  function setup(): void {
    group = physics.group(); samples.dispose(); const X = IN.x, Z = IN.z;
    for (const s of [-1, 1]) { group.wall(root, [0.1, 2, 1.4], [s * (X + 0.05), 1.2, 0], { friction: 0.1 }); group.wall(root, [1.6, 2, 0.1], [0, 1.2, s * (Z + 0.05)], { friction: 0.1 }); }
    group.wall(root, [X - HOLE.x, 0.1, Z * 2], [(X + HOLE.x) / 2, F - 0.05, 0]); group.wall(root, [hw, 0.1, Z - HOLE.z], [HOLE.x - hw / 2, F - 0.05, (Z + HOLE.z) / 2]);
    // 仕切り。床の下まで伸ばして、穴の内側の壁も兼ねる
    group.wall(root, [0.04, WALL + 0.45, hd], [HOLE.x + 0.014, F + WALL - (WALL + 0.45) / 2, HOLE.z - hd / 2], { friction: 0.1 }); group.wall(root, [hw, WALL + 0.45, 0.04], [HOLE.x - hw / 2, F + WALL - (WALL + 0.45) / 2, HOLE.z + 0.014], { friction: 0.1 });
    group.wall(root, [hw, 0.1, hd], [HOLE.x - hw / 2, F - 0.5, HOLE.z - hd / 2]);
    for (let i = 0; i < FULL; i++) addToy(i);
    quiet = true; for (let i = 0; i < 150; i++) physics.advance(STEP, () => {}); quiet = false; // 落ち着いた山から始める
    for (const v of toys) if (v.node.position.y < F) place(v, 5);
  }
  /** 種類ごとに 1 つの当たり判定を使い回す */
  const shapes = new Map<PrizeId, PhysicsShapeCapsule>();
  function shapeOf(id: PrizeId, half: number): PhysicsShapeCapsule {
    let s = shapes.get(id); if (!s) shapes.set(id, (s = new PhysicsShapeCapsule(new Vector3(0, R - half, 0), new Vector3(0, half - R, 0), R, scene))); return s;
  }
  /** 台の中でいちばん少ない種類から選ぶ */
  function pick(): PrizeId {
    const count = PLUSH_IDS.map((id) => toys.filter((v) => v.id === id && !v.got).length), min = Math.min(...count), few = PLUSH_IDS.filter((_, i) => count[i] === min); return few[Math.floor(Math.random() * few.length)];
  }
  function addToy(i: number): void {
    const id = pick(), node = kit.node('crane-toy', root), half = (PRIZES[id].size.h * SCALE) / 2; makePrize(kit, id, node, SCALE);
    node.rotationQuaternion = Quaternion.Identity(); const v: Toy = { id, node, half, fresh: true, calm: 0, got: 0, body: null! }; spot(v, i);
    v.body = group!.add(node, shapeOf(id, half), { mass: 0.12, friction: 0.6, restitution: 0.08, linearDamping: 0.3, angularDamping: 2.5 }); toys.push(v);
  }
  /** 取り出し口を避けて、上から落とす場所を決める */
  function spot(v: Toy, i: number): void {
    let px: number, pz: number; do { px = (Math.random() - 0.5) * 1; pz = (Math.random() - 0.5) * 0.8; } while (inHole(px, pz, 0.13));
    v.node.position.set(px, F + 0.16 + (i % 8) * 0.1, pz); v.node.rotationQuaternion = Quaternion.RotationYawPitchRoll((Math.random() - 0.5) * 1.6, (Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 0.8);
  }
  function place(v: Toy, i: number): void { spot(v, i); group!.teleport(v.body); v.fresh = true; v.calm = 0; }
  /** 真上から見て、その場所にある景品の上面の高さ。なければ -Infinity。r は触れたとみなす広さ */
  function top(v: Toy, px: number, pz: number, r = R): number {
    const a = Vector3.Up().applyRotationQuaternion(v.node.rotationQuaternion!), p = v.node.position, dx = p.x - px, dz = p.z - pz, m = v.half - R, k = clamp(-(dx * a.x + dz * a.z) / (a.x * a.x + a.z * a.z + 1e-6), -m, m);
    const s = a.y >= 0 ? m : -m, flat = Math.hypot(a.x, a.z) < 0.2 ? s : k, d = Math.hypot(dx + a.x * flat, dz + a.z * flat); return d < r ? p.y + a.y * flat + Math.sqrt(Math.max(0, R * R - d * d)) : -Infinity;
  }
  const surface = (px: number, pz: number) => Math.max(inHole(px, pz) ? F - 0.44 : F + 0.01, ...toys.map((v) => (v === held || v.got ? -Infinity : top(v, px, pz))));
  /** 爪の下でいちばん近い景品と、中心の横ずれ */
  function nearest(): { toy: Toy | null; d: number } {
    let toy: Toy | null = null, d = Infinity; const h = hub.position;
    for (const v of toys) { const p = v.node.position, l = Math.hypot(p.x - h.x, p.z - h.z); if (!v.got && l < d && p.y < h.y - 0.03 && p.y > h.y - REACH - 0.07) { d = l; toy = v; } } return { toy, d };
  }
  /** 獲得。ここ以外では景品を渡さない */
  function award(v: Toy): void { if (v.got) return; v.got = 1e-6; won++; wallet.addPrize(v.id); ui.big(`${PRIZES[v.id].name} ゲット！`, 'jackpot', 2.4); play('jackpot'); }
  function remove(v: Toy): void { group!.remove(v.body); v.node.dispose(); toys = toys.filter((o) => o !== v); }

  // ---- 1 刻みごとの進行 ----
  function tick(dt: number): void {
    t += dt; const h = hub.position;
    switch (phase) {
      case 'ready': if (toys.length < FEW) refill = FULL; if (refill && t > 0.3) { t = 0; if (toys.length < refill) { addToy(3 + Math.floor(Math.random() * 3)); play('button', 0.4, 1.4); } else refill = 0; } break;
      case 'move': time -= dt; x.drive(dirX, 0.42, 1.5, HOME.x - 0.04, RANGE.x, dt); z.drive(dirZ, 0.36, 1.4, HOME.z - 0.06, RANGE.z, dt);
        if (time < 5 && Math.ceil(time) !== lastTick) { lastTick = Math.ceil(time); play('tick', 1.2); } if (time <= 0) go(); break;
      case 'aim': x.drive(0, 0.42, 1.5, HOME.x - 0.04, RANGE.x, dt); z.drive(0, 0.36, 1.4, HOME.z - 0.06, RANGE.z, dt); if (t > 0.55) { low = F + (inHole(h.x, h.z, 0.05) ? WALL : 0) + REACH + 0.012; enter('down'); play('start', 0.6, 0.9); } break;
      case 'down': {
        for (const v of toys) if (!v.got) low = Math.max(low, top(v, h.x, h.z, R + 0.02) + 0.045); // 付け根が景品に触れたら止まる
        if (y.p <= low || y.go(low, 0.45, 1.2, dt)) { y.stop(); grab(); enter('close'); } break;
      }
      case 'close': wantAngle = held ? HUG : SHUT; if (t > 0.6) enter('up'); break;
      case 'up': if (y.go(TOP, 0.4, 0.7, dt)) { from = { x: x.p, z: z.p }; enter('carry'); } break;
      case 'carry': { const a = x.go(HOME.x, 0.42, 0.9, dt), b = z.go(HOME.z, 0.36, 0.8, dt); if (a && b && t > 0.3) enter('drop'); break; }
      case 'drop': if (t > 0.35) { wantAngle = OPEN; if (held) { held = null; play('button', 0.6, 0.7); } } if (t > 0.9) enter('settle'); break;
      case 'settle': if (t > (fate === 'hold' && !target?.got ? 2.5 : won ? 0.8 : 0.5)) finish(); break; // 保持した景品が落ちるまでは待つ
    }
    if (phase !== 'move' && phase !== 'aim' && phase !== 'carry') x.a = z.a = 0;
    sway.step(x.a, z.a, dt); angle += clamp(wantAngle - angle, -dt * 2.2, dt * 2.2);
    h.set(x.p + sway.x, y.p, z.p + sway.z); hub.rotation.set(-sway.z * 3, 0, sway.x * 3); fingers.forEach((f, i) => { f.rotation.z = fold(DEG[i]); });
    if (held) carry(held); if (phase === 'down' || phase === 'close' || phase === 'up') nudge();
    for (const v of [...toys]) {
      const p = v.node.position;
      if (v.fresh) { v.calm = p.y > F && v.body.getLinearVelocity().length() < 0.15 ? v.calm + dt : 0; if (v.calm > 0.25) v.fresh = false; }
      if (v.got) { v.got += dt; if (v.got > 1.1) remove(v); }
      else if (v !== held && p.y < F - 0.06) { if (!v.fresh && inHole(p.x, p.z, 0.05)) award(v); else place(v, 5); } // 補充でこぼれた分は戻す
      else if (Math.abs(p.x) > IN.x + 0.1 || Math.abs(p.z) > IN.z + 0.1 || p.y > 2.2) place(v, 5);
    }
  }
  /** 指の角度。開くと仕切りやガラスを突き抜けるときは、その指だけたたむ */
  function fold(deg: number): number {
    const h = hub.position, r = (deg * Math.PI) / 180, [px, py] = FINGER[2]; let a = angle;
    for (; a > SHUT; a -= 0.06) {
      const l = 0.04 + px * Math.cos(a) - py * Math.sin(a), tx = h.x + Math.cos(r) * l, tz = h.z - Math.sin(r) * l;
      if (Math.abs(tx) < IN.x && Math.abs(tz) < IN.z && (h.y - REACH > F + WALL || inHole(tx, tz) === inHole(h.x, h.z))) break;
    } return a;
  }
  /** つかむ瞬間に、結末を決める */
  function grab(): void {
    const { toy, d } = nearest(), h = hub.position; hint = ''; fate = 'none'; slipAt = 0.1 + Math.random() * 0.6;
    if (toy && d < GRAB) { held = target = toy; toy.fresh = false; const luck = LUCK * clamp((GRAB - d) / (GRAB - EXACT), 0, 1); fate = Math.random() < luck ? 'hold' : 'slip'; play('stop', 0.7, 1.2); return; }
    play('stop', 0.4, 0.8); if (!toy || d > 0.19) return;
    const dx = toy.node.position.x - h.x, dz = toy.node.position.z - h.z; hint = Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? '右' : '左') : dz > 0 ? '奥' : '手前'; // どちらへ寄せればよかったか
  }
  /** つかんだ景品を爪に付けて運ぶ。滑る運命なら、途中で放す */
  function carry(v: Toy): void {
    const h = hub.position, total = Math.hypot(from.x - HOME.x, from.z - HOME.z), done = phase === 'carry' ? 0.45 + 0.55 * (1 - Math.hypot(x.p - HOME.x, z.p - HOME.z) / (total || 1)) : phase === 'up' ? (0.45 * (y.p - low)) / (TOP - low) : phase === 'drop' ? 1 : 0;
    if (fate === 'slip' && done > slipAt) { held = null; wantAngle = angle + 0.16; v.body.setAngularVelocity(new Vector3(1.5, 0, 1.5)); say('すべった！', 'lose', 1); play('drop', 0.7, 1.8); play('reach', 0.5, 0.8); return; }
    const pull = phase === 'close' ? 0.12 : 0.5, droop = fate === 'slip' ? (0.035 * done) / slipAt : 0; // 滑る前は、少しずつ下がって見える
    const to = new Vector3(h.x + sway.x, h.y - HANG - droop + (v.half - R) * 0.15, h.z + sway.z), gap = to.subtract(v.node.position), speed = gap.scale(pull / STEP); if (speed.length() > 1.6) speed.normalize().scaleInPlace(1.6);
    v.body.setLinearVelocity(speed.add(new Vector3(0, 9.81 * STEP, 0)));
    // 頭を上にして、正面をこちらへ向ける
    const q = v.node.rotationQuaternion!, up = Vector3.Up().applyRotationQuaternion(q), face = Vector3.Forward().applyRotationQuaternion(q), turn = Vector3.Cross(up, Vector3.Up()).add(Vector3.Cross(face, Vector3.Forward()).scale(0.4)); v.body.setAngularVelocity(turn.scale(phase === 'close' ? 5 : 3));
  }
  /** 爪の先が当たる、つかまない景品をそっと横へよける */
  function nudge(): void {
    const h = hub.position;
    for (const f of DEG) {
      const a = (f * Math.PI) / 180, c = Math.cos(angle), s = Math.sin(angle);
      for (const [px, py] of FINGER.slice(2)) {
        const r = 0.025 + px * c - py * s, tx = h.x + Math.cos(a) * r, tz = h.z - Math.sin(a) * r, ty = h.y + px * s + py * c;
        for (const v of toys) { if (v === held || v.got) continue; const p = v.node.position, dx = p.x - tx, dy = p.y - ty, dz = p.z - tz, l = Math.hypot(dx, dy, dz), over = R + 0.012 - l; if (over <= 0) continue; const w = Math.hypot(dx, dz) || 1, vel = v.body.getLinearVelocity(); v.body.setLinearVelocity(new Vector3(clamp(vel.x + (dx / w) * over * 4, -0.4, 0.4), vel.y, clamp(vel.z + (dz / w) * over * 4, -0.4, 0.4))); }
      }
    }
  }
  /** 決定か時間切れ。ここから先は返金しない */
  function go(): void { enter('aim'); play('button'); }
  function finish(): void {
    // 保持が決まっていた景品が、途中で引っかかっても必ず渡す
    if (fate === 'hold' && target && !target.got) { const v = target; award(v); remove(v); }
    const lost = !won; enter('ready'); won = 0; target = null; if (!lost) return;
    if (fate === 'slip') { say('惜しい！', 'info', 1.2); play('lose'); } else if (hint) { say(`惜しい！ もう少し${hint}`, 'info', 1.6); play('lose'); } else { say('空ぶり…', 'lose', 1.1); play('lose'); }
  }

  function show(): void {
    const h = hub.position; gantry.set(x.p, z.p, h.x, h.y + 0.08, h.z);
    const aiming = phase === 'ready' || phase === 'move' || phase === 'aim' || phase === 'down', best = phase === 'move' || phase === 'aim' ? Math.min(...toys.map((v) => Math.hypot(v.node.position.x - h.x, v.node.position.z - h.z))) : 1;
    marker.set(aiming, h.x, h.z, surface(h.x, h.z), h.y - 0.02, best < EXACT ? '#3dff7a' : '#ff2f6e'); // 真上に来たら緑
    machine.camera = phase === 'down' || phase === 'close' || phase === 'up' ? { ...VIEW.low, pos: [h.x * 0.7 + 0.05, 1.72, -1.35], target: [h.x * 0.8, 1.05, h.z * 0.4] } : innerWidth < innerHeight ? VIEW.tall : VIEW.ready;
    const text: Record<Phase, string> = { ready: `決定で始める（1 回 ${COST} 枚・${TIME} 秒）`, move: `残り ${Math.max(0, Math.ceil(time))} 秒　印が緑なら真上`, aim: '降ります', down: '降ります', close: held ? 'つかんだ！' : 'つかむ！', up: held ? 'そのまま…' : '戻ります', carry: held ? '落ちるなよ…' : '戻ります', drop: '…', settle: won ? '景品は店の棚に並びます' : '…' };
    ui.status(text[phase]); ui.okLabel(phase === 'ready' ? '始める' : 'おろす');
    sound.loop('motor', phase === 'down' || phase === 'up' || phase === 'carry' || (phase === 'move' && Math.abs(x.v) + Math.abs(z.v) > 0.04));
  }
  const machine = {
    id: 'crane' as const, name: 'クレーン', size: { w: 1.4, d: 1.2 }, physics: true, camera: VIEW.ready,
    help: [['決定', '始める・おろす'], ['十字キー', '爪を動かす']] as const,
    enter() { if (group) group.thaw(); else setup(); show(); },
    update(_dt: number, { held: keys, pressed }: MachineInput) {
      if (phase === 'ready') {
        if (pressed.ok) {
          if (wallet.spend(COST)) { sound.play('coin'); sound.play('start', 0.6); time = TIME; lastTick = 0; won = 0; target = null; fate = 'none'; wantAngle = OPEN; enter('move'); }
          else { ui.toast('メダルが足りません。入口側の両替機で補充できます'); sound.play('lose'); }
        } else if (pressed.left || pressed.right || pressed.up || pressed.down) ui.toast('決定を押すと始まります', 1.4);
      } else if (phase === 'move' && pressed.ok) go();
      dirX = (keys.right ? 1 : 0) - (keys.left ? 1 : 0); dirZ = (keys.up ? 1 : 0) - (keys.down ? 1 : 0); show();
    },
    fixedUpdate: tick,
    exit() {
      if (phase === 'move' || phase === 'aim') { wallet.earn(COST); ui.toast(`${COST} 枚を返しました`); }
      else if (phase !== 'ready') { quiet = true; for (let i = 0; i < 1200 && (phase as Phase) !== 'ready'; i++) physics.advance(STEP, machine.fixedUpdate); quiet = false; } // 残りを一気に進めて、結果を決める
      // 爪を最初の場所へ戻す
      held = target = null; won = 0; fate = 'none'; enter('ready'); x.p = HOME.x; y.p = TOP; z.p = HOME.z; for (const a of [x, y, z]) a.stop(); sway.stop(); angle = wantAngle = OPEN;
      hub.position.set(HOME.x, TOP, HOME.z); hub.rotation.setAll(0); for (const f of fingers) f.rotation.z = OPEN; for (const v of [...toys]) if (v.got) remove(v); if (group) show(); group?.freeze();
    },
  };
  for (const f of fingers) f.rotation.z = OPEN; gantry.set(HOME.x, HOME.z, HOME.x, TOP + 0.08, HOME.z); marker.set(false);
  return machine;
};
