/** クレーン。20 秒の間に自由に動かし、決定か時間切れで降りる。結末は抽選せず、力に上限のある 3 本爪とぬいぐるみの物理だけで決まる */
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { PhysicsShapeBox, PhysicsShapeContainer, PhysicsShapeCylinder, PhysicsShapeSphere, type PhysicsShape } from '@babylonjs/core/Physics/v2/physicsShape';
import { Physics6DoFConstraint } from '@babylonjs/core/Physics/v2/physicsConstraint';
import { PhysicsConstraintAxis as Ax, PhysicsConstraintMotorType } from '@babylonjs/core/Physics/v2/IPhysicsEnginePlugin';
import type { PhysicsBody } from '@babylonjs/core/Physics/v2/physicsBody';
import { STEP, type BodyGroup } from '../physics.ts';
import { PLUSH_IDS, PRIZES, makePrize, type PrizeId } from '../world/prizes.ts';
import { Axis, COST, Gantry, IN, Marker, Sway, cabinet, drawArm, segments, type Point } from './claw-parts.ts';
import type { MachineFactory, MachineInput, PlayCamera } from './machine.ts';

const TIME = 20, FULL = 12, FEW = 9;         // 操作の秒数、景品の数、補充を始める数
const HOLE = { x: -0.25, z: -0.14 }, WALL = 0.2; // 取り出し口の右端・奥の端と、仕切りの高さ
const HOME = { x: -0.44, z: -0.32 }, RANGE = { x: 0.54, z: 0.43 }, TOP = 1.56;
const SCALE = 0.95, REACH = 0.215;           // ぬいぐるみの倍率と、爪の付け根から先まで
const FINGER: readonly Point[] = [[0, 0], [0.095, -0.055], [0.09, -0.16], [0.035, -0.21]];
const DEG = [90, 210, 330], PIVOT = 0.025, WIDE = 0.026; // 3 本の向き、中心から継ぎ目まで、爪の幅
const OPEN = 0.18, SHUT = -0.14;             // 爪の角度の限り。開きが小さいほど、ねらいのずれに厳しい。閉じきっても先にすき間が残り、ここから滑り落ちる
/** 閉じる力（N·m）。GRIP = つかんで持ち上げる間、LOOSE = 持ち上げきった後。難しさはこの 2 つと FRICTION・SHUT で決まる */
const GRIP = 0.3, LOOSE = 0.03, FRICTION = 0.2;
const TOY_MASS = 0.12, CHICK = 2.6, SLACK = 0.012; // CHICK = まるくて落ちにくいひよこを重くする倍率。SLACK = 爪が景品に乗ってワイヤーがこれだけ緩んだら、下ろすのをやめる
/** ぬいぐるみの当たり判定: 頭・胴・足・耳の球 [x, y, z, 半径]。左右対称の物は片側だけ書く。見た目（prizes.ts）と同じ場所 */
type Ball = readonly [number, number, number, number];
const BODY: readonly Ball[] = [[0, -0.06, 0, 0.077], [0, 0.055, 0, 0.082], [0.055, -0.115, -0.04, 0.03]];
const EARS: Partial<Record<PrizeId, readonly Ball[]>> = { bear: [[0.065, 0.115, 0, 0.028]], rabbit: [[0.035, 0.125, 0.01, 0.022], [0.035, 0.165, 0.01, 0.02]], cat: [[0.052, 0.125, 0, 0.024]], frog: [[0.05, 0.12, -0.02, 0.031]], penguin: [[0.085, -0.04, -0.01, 0.022]] };
const ballsOf = (id: PrizeId): Ball[] => (id === 'chick' ? ([[0, -0.01, 0, 0.1], [0.04, -0.1, -0.03, 0.024]] as Ball[]) : [...BODY, ...(EARS[id] ?? [])]).flatMap(([x, y, z, r]) => (x ? [[x, y, z, r], [-x, y, z, r]] as Ball[] : [[x, y, z, r] as Ball])).map(([x, y, z, r]) => [x * SCALE, y * SCALE, z * SCALE, r * SCALE]);

type Phase = 'ready' | 'move' | 'aim' | 'down' | 'close' | 'up' | 'carry' | 'drop' | 'settle';
/** fresh = 補充されてまだ落ち着いていない（取り出し口へ落ちても獲得にしない）、calm = 止まっている秒数、start = この回に爪が降りる前の位置 */
type Toy = { id: PrizeId; node: TransformNode; body: PhysicsBody; balls: Ball[]; fresh: boolean; calm: number; got: number; start: Vector3 };
const TIPS = ['頭と胴の間をねらおう', '取り出し口に近い子から', 'ガラスぎわの子は後まわし', '落ちても近づけば次の手'];
const VIEW: Record<'ready' | 'tall' | 'low', PlayCamera> = {
  ready: { pos: [0.05, 1.86, -1.62], target: [0, 1.06, -0.03], w: 1.32, h: 1.1 },
  tall: { pos: [0.05, 1.66, -1.6], target: [0, 1.1, -0.03], w: 1.32, h: 1.1 }, // 縦画面では遠くまで引くので、看板に隠れない低さから見る
  low: { pos: [0.1, 1.72, -1.35], target: [0, 1.05, 0], w: 0.85, h: 0.85 },
};

export const createCrane: MachineFactory = ({ root, kit, wallet, sound, ui, physics, scene }) => {
  const body = kit.node('body', root), F = IN.floor;
  cabinet(kit, body, '#2f8fe0', '#ffe14d', 'クレーン', '1回 5枚・20秒\n重さのまん中をねらえ！', '#d9f3c4', { ...HOLE, depth: 0.45 });
  // 取り出し口の仕切りと縁
  const hw = IN.x + HOLE.x, hd = IN.z + HOLE.z;
  kit.box(body, [0.012, WALL, hd], [HOLE.x, F + WALL / 2, HOLE.z - hd / 2], '#ffffff', 'glass'); kit.box(body, [hw, WALL, 0.012], [HOLE.x - hw / 2, F + WALL / 2, HOLE.z], '#ffffff', 'glass');
  kit.box(body, [0.02, 0.014, hd], [HOLE.x, F + WALL, HOLE.z - hd / 2], '#ff8a1e', 'glow'); kit.box(body, [hw, 0.014, 0.02], [HOLE.x - hw / 2, F + WALL, HOLE.z], '#ff8a1e', 'glow');
  const sign = kit.sign(body, 0.3, 0.075, [HOLE.x - hw / 2, F + 0.06, HOLE.z - 0.012], '取り出し口', '#ffffff', '#d6560a'); sign.isPickable = false;
  kit.merge(body);
  const gantry = new Gantry(kit, root), marker = new Marker(kit, root);
  const hub = kit.node('crane-hub', root, [HOME.x, TOP, HOME.z]), hang = kit.node('crane-hang', root, [HOME.x, TOP, HOME.z]); hub.rotationQuaternion = Quaternion.Identity(); hang.rotationQuaternion = Quaternion.Identity();
  kit.cyl(hub, 0.1, 0.05, [0, 0.025, 0], '#2f8fe0', 'lit', { top: 0.07 }); kit.ball(hub, 0.075, [0, 0.055, 0], '#ffe14d'); kit.cyl(hub, 0.05, 0.03, [0, -0.01, 0], '#5a6a8a');
  const fingers = DEG.map((deg) => { const r = (deg * Math.PI) / 180, node = kit.node('crane-finger', root); drawArm(kit, node, FINGER, 0.014, WIDE, '#e8ecf5', '#ffc928'); return { r, out: new Vector3(Math.cos(r), 0, -Math.sin(r)), node, body: null as PhysicsBody | null, joint: null as Physics6DoFConstraint | null }; });
  /** 爪を最初の場所に開いて置く */
  function park(): void {
    for (const n of [hub, hang]) { n.position.set(HOME.x, TOP, HOME.z); n.rotationQuaternion = Quaternion.Identity(); }
    for (const f of fingers) { f.node.position.set(HOME.x + f.out.x * PIVOT, TOP, HOME.z + f.out.z * PIVOT); f.node.rotationQuaternion = Quaternion.RotationAxis(Vector3.Up(), f.r).multiply(Quaternion.RotationAxis(Vector3.Forward(), OPEN)); }
  }

  let group: BodyGroup | null = null, toys: Toy[] = [], phase: Phase = 'ready', t = 0, time = 0, dirX = 0, dirZ = 0, quiet = false, refill = 0;
  const inHole = (px: number, pz: number, m = 0) => px < HOLE.x + m && pz < HOLE.z + m;
  // 物理を読み込むまで飾っておく景品
  const samples = kit.node('samples', root);
  for (let i = 0; i < 15; i++) { const px = -0.5 + (i % 5) * 0.25, pz = 0.4 - Math.floor(i / 5) * 0.27; if (inHole(px, pz, 0.1)) continue; const m = makePrize(kit, PLUSH_IDS[(i * 5 + 1) % PLUSH_IDS.length], samples, SCALE); m.position.set(px, F + 0.12, pz); m.rotationQuaternion = Quaternion.RotationYawPitchRoll(Math.sin(i * 5) * 0.6, 0, 0); }
  /** held = いま爪で持ち上がっている景品、best = この回に持ち上がった景品 */
  let held: Toy | null = null, best: Toy | null = null, low = 0, won = 0, lastTick = 0, turns = 0, off = { x: 0, z: 0 }, hangBody: PhysicsBody, hubBody: PhysicsBody;
  const x = new Axis(HOME.x), y = new Axis(TOP), z = new Axis(HOME.z), sway = new Sway(0.42);
  const enter = (p: Phase) => { phase = p; t = 0; };
  const play: typeof sound.play = (...a) => { if (!quiet) sound.play(...a); };
  const say: typeof ui.big = (...a) => { if (!quiet) ui.big(...a); };

  // ---- 景品 ----
  function setup(): void {
    group = physics.group(); samples.dispose(); const X = IN.x, Z = IN.z, solid = group.wall.bind(group), wall: typeof solid = (...a) => { const b = solid(...a); mask(b.shape!, 8, 0xff); return b; };
    for (const s of [-1, 1]) { wall(root, [0.1, 2, 1.4], [s * (X + 0.05), 1.2, 0], { friction: 0.1 }); wall(root, [1.6, 2, 0.1], [0, 1.2, s * (Z + 0.05)], { friction: 0.1 }); }
    wall(root, [X - HOLE.x, 0.1, Z * 2], [(X + HOLE.x) / 2, F - 0.05, 0]); wall(root, [hw, 0.1, Z - HOLE.z], [HOLE.x - hw / 2, F - 0.05, (Z + HOLE.z) / 2]);
    // 仕切り。床の下まで伸ばして、穴の内側の壁も兼ねる
    wall(root, [0.04, WALL + 0.45, hd], [HOLE.x + 0.014, F + WALL - (WALL + 0.45) / 2, HOLE.z - hd / 2], { friction: 0.1 }); wall(root, [hw, WALL + 0.45, 0.04], [HOLE.x - hw / 2, F + WALL - (WALL + 0.45) / 2, HOLE.z + 0.014], { friction: 0.1 });
    wall(root, [hw, 0.1, hd], [HOLE.x - hw / 2, F - 0.5, HOLE.z - hd / 2]);
    claw();
    for (let i = 0; i < FULL; i++) addToy(i);
    quiet = true; for (let i = 0; i < 150; i++) physics.advance(STEP, () => {}); quiet = false; // 落ち着いた山から始める
    for (const v of toys) if (v.node.position.y < F) place(v, 5);
  }
  function mask(s: PhysicsShape, member: number, hits: number): void { s.filterMembershipMask = member; s.filterCollideMask = hits; }
  /** 爪の体。hang（決めた道を動く）→ ワイヤー → hub（重さで垂れる）→ 力に上限のある継ぎ目 → 3 本の爪 */
  function claw(): void {
    park(); const g = group!, lock = { minLimit: 0, maxLimit: 0 }, none = new PhysicsShapeSphere(Vector3.Zero(), 0.02, scene); mask(none, 4, 0); hangBody = g.add(hang, none, { motion: 'kinematic' });
    const palm = new PhysicsShapeCylinder(new Vector3(0, -0.025, 0), new Vector3(0, 0.05, 0), 0.045, scene); mask(palm, 2, 9); hubBody = g.add(hub, palm, { mass: 0.45, friction: 0.3, restitution: 0, linearDamping: 0.5 });
    // ワイヤー: 下へは伸びず、景品に乗ると上へ緩む。だから爪の重さより強くは押さえつけない
    hangBody.addConstraint(hubBody, new Physics6DoFConstraint({ pivotA: Vector3.Zero(), pivotB: Vector3.Zero(), axisA: Vector3.Right(), axisB: Vector3.Right(), perpAxisA: Vector3.Up(), perpAxisB: Vector3.Up(), collision: false },
      [{ axis: Ax.LINEAR_X, ...lock }, { axis: Ax.LINEAR_Y, minLimit: 0, maxLimit: 0.2 }, { axis: Ax.LINEAR_Z, ...lock }, { axis: Ax.ANGULAR_X, ...lock }, { axis: Ax.ANGULAR_Y, ...lock }, { axis: Ax.ANGULAR_Z, ...lock }], scene));
    for (const f of fingers) {
      const shape = new PhysicsShapeContainer(scene);
      for (const s of segments(FINGER)) { const c = new PhysicsShapeBox(Vector3.Zero(), Quaternion.Identity(), new Vector3(s.len + 0.008, 0.014, WIDE), scene); c.material = { friction: FRICTION, restitution: 0 }; mask(c, 2, 9); shape.addChild(c, new Vector3(s.x, s.y, 0), Quaternion.RotationAxis(Vector3.Forward(), s.rot)); }
      mask(shape, 2, 9); f.body = g.add(f.node, shape, { mass: 0.08, friction: FRICTION, restitution: 0, angularDamping: 2 });
      f.joint = new Physics6DoFConstraint({ pivotA: f.out.scale(PIVOT), pivotB: Vector3.Zero(), axisA: new Vector3(-f.out.z, 0, f.out.x), axisB: Vector3.Forward(), perpAxisA: f.out, perpAxisB: Vector3.Right(), collision: false },
        [{ axis: Ax.LINEAR_X, ...lock }, { axis: Ax.LINEAR_Y, ...lock }, { axis: Ax.LINEAR_Z, ...lock }, { axis: Ax.ANGULAR_Y, ...lock }, { axis: Ax.ANGULAR_Z, ...lock }, { axis: Ax.ANGULAR_X, minLimit: SHUT, maxLimit: OPEN }], scene);
      hubBody.addConstraint(f.body, f.joint); f.joint.setAxisMotorType(Ax.ANGULAR_X, PhysicsConstraintMotorType.VELOCITY);
    }
    motor(1, 0.3);
  }
  /** 爪を動かす力。dir は 1 で開く、-1 で閉じる */
  function motor(dir: 1 | -1, force: number): void { for (const f of fingers) { f.joint!.setAxisMotorTarget(Ax.ANGULAR_X, dir * 2.4); f.joint!.setAxisMotorMaxForce(Ax.ANGULAR_X, force); } }
  /** 種類ごとに 1 つの当たり判定を使い回す */
  const shapes = new Map<PrizeId, PhysicsShapeContainer>();
  function shapeOf(id: PrizeId): PhysicsShapeContainer {
    let s = shapes.get(id); if (s) return s; shapes.set(id, (s = new PhysicsShapeContainer(scene)));
    for (const [bx, by, bz, r] of ballsOf(id)) { const b = new PhysicsShapeSphere(Vector3.Zero(), r, scene); b.material = { friction: 0.5, restitution: 0.05 }; mask(b, 1, 0xff); s.addChild(b, new Vector3(bx, by, bz)); }
    mask(s, 1, 0xff); return s;
  }
  /** 台の中でいちばん少ない種類から選ぶ */
  function pick(): PrizeId {
    const count = PLUSH_IDS.map((id) => toys.filter((v) => v.id === id && !v.got).length), min = Math.min(...count), few = PLUSH_IDS.filter((_, i) => count[i] === min); return few[Math.floor(Math.random() * few.length)];
  }
  function addToy(i: number): void {
    const id = pick(), node = kit.node('crane-toy', root); makePrize(kit, id, node, SCALE);
    node.rotationQuaternion = Quaternion.Identity(); const v: Toy = { id, node, balls: ballsOf(id), fresh: true, calm: 0, got: 0, body: null!, start: new Vector3() }; spot(v, i);
    v.body = group!.add(node, shapeOf(id), { mass: TOY_MASS * (id === 'chick' ? CHICK : 1), friction: 0.5, restitution: 0.05, linearDamping: 0.3, angularDamping: 1.5 });
    toys.push(v);
  }
  /** 取り出し口を避けて、上から落とす場所を決める */
  function spot(v: Toy, i: number): void {
    let px: number, pz: number; do { px = (Math.random() - 0.5) * 1; pz = (Math.random() - 0.5) * 0.8; } while (inHole(px, pz, 0.13));
    v.node.position.set(px, F + 0.16 + (i % 8) * 0.1, pz); v.node.rotationQuaternion = Quaternion.RotationYawPitchRoll((Math.random() - 0.5) * 1.6, (Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 0.8);
  }
  function place(v: Toy, i: number): void { spot(v, i); group!.teleport(v.body); v.start.copyFrom(v.node.position); v.fresh = true; v.calm = 0; }
  /** 真上から見て、その場所にある景品の上面の高さ。なければ -Infinity */
  function top(v: Toy, px: number, pz: number): number {
    let y = -Infinity; const o = v.node.position;
    for (const [bx, by, bz, r] of v.balls) { const c = new Vector3(bx, by, bz).applyRotationQuaternion(v.node.rotationQuaternion!), d = Math.hypot(o.x + c.x - px, o.z + c.z - pz); if (d < r) y = Math.max(y, o.y + c.y + Math.sqrt(r * r - d * d)); } return y;
  }
  const surface = (px: number, pz: number) => Math.max(inHole(px, pz) ? F - 0.44 : F + 0.01, ...toys.map((v) => (v === held || v.got ? -Infinity : top(v, px, pz))));
  /** いま爪の中にあって、床から離れて持ち上がっている景品 */
  function lifted(): Toy | null { const h = hub.position; return toys.find((v) => { const p = v.node.position; return !v.got && p.y - v.start.y > 0.05 && Math.hypot(p.x - h.x, p.z - h.z) < 0.13 && h.y - p.y < 0.27 && h.y > p.y; }) ?? null; }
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
      case 'aim': x.drive(0, 0.42, 1.5, HOME.x - 0.04, RANGE.x, dt); z.drive(0, 0.36, 1.4, HOME.z - 0.06, RANGE.z, dt); if (t > 0.55) { low = F + (inHole(h.x, h.z, 0.05) ? WALL : 0) + REACH + 0.01; for (const v of toys) v.start.copyFrom(v.node.position); enter('down'); play('start', 0.6, 0.9); } break;
      case 'down': if (h.y - hang.position.y > SLACK || y.go(low, 0.4, 1.2, dt)) { y.stop(); motor(-1, GRIP); play('stop', 0.7, 1.2); near(); enter('close'); } break;
      case 'close': if (t > 0.8) enter('up'); break;
      case 'up': if (y.go(TOP, 0.36, 0.7, dt)) { motor(-1, LOOSE); play('stop', 0.3, 0.7); enter('carry'); } break;
      case 'carry': { const a = x.go(HOME.x, 0.42, 0.9, dt), b = z.go(HOME.z, 0.36, 0.8, dt); if (a && b && t > 0.3) enter('drop'); break; }
      case 'drop': if (t > 0.35 && t - dt <= 0.35) { motor(1, 0.3); play('button', 0.6, 0.7); } if (t > 0.9) enter('settle'); break;
      case 'settle': if (t > (won ? 0.8 : 0.4) && (t > 3 || toys.every((v) => v.got || v.body.getLinearVelocity().length() < 0.05))) finish(); break; // 景品が落ち着くまで待つ
    }
    if (phase !== 'move' && phase !== 'aim' && phase !== 'carry') x.a = z.a = 0;
    sway.step(x.a, z.a, dt); hangBody.setTargetTransform(root.position.add(new Vector3(x.p + sway.x, y.p, z.p + sway.z)), Quaternion.RotationYawPitchRoll(0, -sway.z * 3, sway.x * 3));
    if (phase === 'up' || phase === 'carry') { const v = lifted(); if (v) { best = v; v.fresh = false; } else if (held) { say('すべった！', 'lose', 1); play('drop', 0.7, 1.8); } held = v; } else held = null;
    for (const v of [...toys]) {
      const p = v.node.position;
      if (v.fresh) { v.calm = p.y > F && v.body.getLinearVelocity().length() < 0.15 ? v.calm + dt : 0; if (v.calm > 0.25) v.fresh = false; }
      if (v.got) { v.got += dt; if (v.got > 1.1) remove(v); }
      else if (p.y < F - 0.06) { if (!v.fresh && inHole(p.x, p.z, 0.05)) award(v); else place(v, 5); } // 補充でこぼれた分は戻す
      else if (Math.abs(p.x) > IN.x + 0.1 || Math.abs(p.z) > IN.z + 0.1 || p.y > 2.2) place(v, 5);
    }
  }
  /** つかんだ所が、近くの景品の中心からどれだけずれていたか */
  function near(): void {
    const h = hub.position; let d = Infinity; off = { x: 0, z: 0 };
    for (const v of toys) { const p = v.node.position, l = Math.hypot(p.x - h.x, p.z - h.z); if (!v.got && l < d && h.y - p.y < 0.3) { d = l; off = { x: p.x - h.x, z: p.z - h.z }; } }
  }
  /** 決定か時間切れ。ここから先は返金しない */
  function go(): void { enter('aim'); play('button'); }
  /** 仕切りの線に、どれかの球が重なり、縁の高さより上で止まっているか（外の山に乗っただけの物は含めない） */
  function onWall(v: Toy): boolean {
    const o = v.node.position; if (o.y < F + WALL) return false;
    return v.balls.some(([bx, by, bz, r]) => { const c = new Vector3(bx, by, bz).applyRotationQuaternion(v.node.rotationQuaternion!), px = o.x + c.x, pz = o.z + c.z; return o.y + c.y > F + WALL && o.y + c.y - r < F + WALL + 0.03 && Math.min(Math.hypot(px - HOLE.x, Math.max(0, pz - HOLE.z)), Math.hypot(pz - HOLE.z, Math.max(0, px - HOLE.x))) < r; });
  }
  /** 1 回の終わり。取れなかったときは、起きたことを伝える */
  function finish(): void {
    const lost = !won, v = best; enter('ready'); won = 0; best = null; if (!lost) return; play('lose');
    const far = (p: Vector3) => Math.hypot(p.x - HOME.x, p.z - HOME.z), wide = Math.hypot(off.x, off.z);
    const side = wide < 0.04 ? '' : Math.abs(off.x) > Math.abs(off.z) ? (off.x > 0 ? '右' : '左') : off.z > 0 ? '奥' : '手前'; // どちらへ寄せればよかったか
    const moved = Math.max(0, ...toys.map((o) => (o.fresh ? 0 : Vector3.Distance(o.start, o.node.position))));
    if (v && onWall(v)) say('仕切りの上！ あと少し', 'win', 1.6);
    else if (v && far(v.start) - far(v.node.position) > 0.06) say('すべったけど、近づいた！', 'info', 1.5);
    else if (v) say(side ? `すべった… まん中はもう少し${side}` : '持ち上がったのに、すべった', 'info', 1.6);
    else if (moved > 0.02) say(side && wide < 0.19 ? `動いただけ… もう少し${side}` : '動いただけ… 次の手は？', 'info', 1.5);
    else say('空ぶり…', 'lose', 1.1);
  }

  function show(): void {
    const h = hub.position; gantry.set(x.p, z.p, h.x, h.y + 0.08, h.z);
    marker.set(phase === 'ready' || phase === 'move' || phase === 'aim' || phase === 'down', h.x, h.z, surface(h.x, h.z), h.y - 0.02);
    machine.camera = phase === 'down' || phase === 'close' || phase === 'up' ? { ...VIEW.low, pos: [h.x * 0.7 + 0.05, 1.72, -1.35], target: [h.x * 0.8, 1.05, h.z * 0.4] } : innerWidth < innerHeight ? VIEW.tall : VIEW.ready;
    const text: Record<Phase, string> = { ready: `決定で始める（1 回 ${COST} 枚・${TIME} 秒）`, move: `残り ${Math.max(0, Math.ceil(time))} 秒　${TIPS[turns % TIPS.length]}`, aim: '降ります', down: '降ります', close: 'つかむ！', up: held ? 'そのまま…' : '戻ります', carry: held ? '落ちるなよ…' : '戻ります', drop: '…', settle: won ? '景品は店の棚に並びます' : '…' };
    ui.status(text[phase]); ui.okLabel(phase === 'ready' ? '始める' : 'おろす');
    sound.loop('motor', phase === 'down' || phase === 'up' || phase === 'carry' || (phase === 'move' && Math.abs(x.v) + Math.abs(z.v) > 0.04));
  }
  const machine = {
    id: 'crane' as const, name: 'クレーン', size: { w: 1.4, d: 1.2 }, physics: true, camera: VIEW.ready,
    help: [['決定', '始める・おろす'], ['十字キー', '爪を動かす']] as const,
    guide: ['頭と胴の間、体のまん中の真上でおろす', 'ずれるほど取りにくい。8cm で半分以下になる', 'うさぎとペンギンは持ちやすく、ねこは難しい', 'ガラスぎわの子は爪が入りにくい。後まわしに', 'すべっても近づけばよい。近い子ほど次が楽になる'],
    enter() { if (group) group.thaw(); else setup(); show(); },
    update(_dt: number, { held: keys, pressed }: MachineInput) {
      if (phase === 'ready') {
        if (pressed.ok) {
          if (wallet.spend(COST)) { sound.play('coin'); sound.play('start', 0.6); time = TIME; lastTick = 0; won = 0; best = null; turns++; motor(1, 0.3); enter('move'); }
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
      held = best = null; won = 0; enter('ready'); x.p = HOME.x; y.p = TOP; z.p = HOME.z; for (const a of [x, y, z]) a.stop(); sway.stop(); if (!group) return;
      for (const v of [...toys]) if (v.got) remove(v); park(); for (const b of [hangBody, hubBody, ...fingers.map((f) => f.body!)]) group.teleport(b); motor(1, 0.3); show(); group.freeze();
    },
  };
  park(); gantry.set(HOME.x, HOME.z, HOME.x, TOP + 0.08, HOME.z); marker.set(false);
  return machine;
};
