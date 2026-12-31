/** UFO キャッチャー。→ を離すと横、↑ を離すと奥が決まり、自動で降りる。2 本の棒に渡した箱をずらして落とす */
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { PhysicsShapeBox, PhysicsShapeCapsule, PhysicsShapeContainer, type PhysicsShape } from '@babylonjs/core/Physics/v2/physicsShape';
import { Physics6DoFConstraint } from '@babylonjs/core/Physics/v2/physicsConstraint';
import { PhysicsConstraintAxis as Ax, PhysicsConstraintMotorType } from '@babylonjs/core/Physics/v2/IPhysicsEnginePlugin';
import type { PhysicsBody } from '@babylonjs/core/Physics/v2/physicsBody';
import { STEP, type BodyGroup } from '../physics.ts';
import { PRIZES, makePrize, type PrizeId } from '../world/prizes.ts';
import { Axis, COST, Gantry, IN, Marker, Sway, cabinet, drawArm, segments, type Point } from './claw-parts.ts';
import type { MachineFactory, MachineInput, PlayCamera } from './machine.ts';

const BAR = { y: 1.0, z: 0.128, r: 0.018 }, BAR_TOP = BAR.y + BAR.r;
const HOME = { x: -0.42, z: -0.32 }, RANGE = { x: 0.46, z: 0.32 }, TOP = 1.56;
/** 右の爪の形（付け根が原点）。左は裏返し */
const ARM: readonly Point[] = [[0, 0], [0.11, -0.085], [0.1, -0.235], [0.052, -0.262]];
const PIVOT = 0.035, OPEN = 0.36, SHUT = -0.3, LOW = BAR_TOP + 0.262 - 0.035; // LOW = いちばん下まで降りた付け根の高さ
const GRIP = 0.3, SLIP = 0.3; // 閉じる力と、力が抜けて開くときの力（N·m）
const HOLD = 0.09;       // 持ち上げ始めてから爪の力が抜けるまでの高さ。難しさはここと BAR.z で決まる（長く出た端をねらって 平均 5 回）
const BOX_MASS = 0.3;
/** 箱を置くたびに変える幅: 向き（ラジアン）、横・奥の位置、重さのまん中（箱の長い向き。m）。結末には乱数を使わない */
const YAW = 0.26, SIDE = 0.04, DEEP = 0.025, HEAVY = 0.045;
const vary = (v: number) => (Math.random() * 2 - 1) * v;
/** 景品と大きさの倍率。箱は表を上にして寝かせ、幅を棒と直角に渡す */
const LINEUP: readonly [PrizeId, number][] = [['robot', 1], ['candy', 0.95], ['car', 0.9], ['figure', 1.08]];
const FLAT = Quaternion.RotationAxis(Vector3.Up(), Math.PI / 2).multiply(Quaternion.RotationAxis(Vector3.Right(), Math.PI / 2));

type Phase = 'ready' | 'x' | 'waitZ' | 'z' | 'aim' | 'down' | 'grip' | 'up' | 'top' | 'home' | 'settle';
/** gone = 獲得してからの秒数 */
interface Prize { id: PrizeId; node: TransformNode; body: PhysicsBody; half: Vector3; got: boolean; gone: number }
const VIEW: Record<'x' | 'z' | 'low', PlayCamera> = {
  x: { pos: [0, 1.68, -1.75], target: [0, 1.22, 0], w: 1.2, h: 0.92 },
  z: { pos: [0.85, 1.8, -1.45], target: [0, 1.2, 0], w: 1.15, h: 0.92 },
  low: { pos: [0.55, 1.62, -1.3], target: [0.03, 1.12, 0], w: 0.95, h: 0.8 },
};

export const createUfo: MachineFactory = ({ root, kit, wallet, sound, ui, physics, scene }) => {
  const body = kit.node('body', root);
  cabinet(kit, body, '#ff5fa8', '#ffe14d', 'UFO キャッチャー', '1回 5枚\n箱を落とせばゲット！', '#ffd3e6');
  for (const z of [-BAR.z, BAR.z]) kit.cyl(body, BAR.r * 2, IN.x * 2 + 0.1, [0, BAR.y, z], '#ff8a1e').rotation.z = Math.PI / 2;
  kit.merge(body);
  const gantry = new Gantry(kit, root), marker = new Marker(kit, root);
  const head = kit.node('ufo-head', root, [HOME.x, TOP, HOME.z]); head.rotationQuaternion = Quaternion.Identity();
  kit.cyl(head, 0.13, 0.06, [0, 0.03, 0], '#ff3d9a', 'lit', { top: 0.09 }); kit.ball(head, 0.1, [0, 0.055, 0], '#bfe8ff', 'lit', [1, 0.8, 1]); kit.ring(head, 0.13, 0.014, [0, 0.005, 0], '#ffe14d', 'glow');
  const arms = [1, -1].map((s) => {
    const n = kit.node('ufo-arm', root, [HOME.x + s * PIVOT, TOP, HOME.z]); n.rotationQuaternion = Quaternion.RotationAxis(Vector3.Forward(), s * OPEN);
    drawArm(kit, n, ARM.map(([x, y]) => [x * s, y] as const), 0.018, 0.034, '#e8ecf5', '#ffc928'); return { s, node: n, body: null as PhysicsBody | null, joint: null as Physics6DoFConstraint | null };
  });

  // 物理を読み込むまで飾っておく箱
  const sample = kit.node('sample', root, [0.1, BAR_TOP + PRIZES.robot.size.d / 2, 0]); sample.rotationQuaternion = FLAT.clone(); makePrize(kit, 'robot', sample);

  let group: BodyGroup | null = null, headBody: PhysicsBody, prize: Prize | null = null, next = 0;
  let phase: Phase = 'ready', t = 0, hold = false, quiet = false, stuck = 0, plays = 0, falling = false, lowest = LOW, aimed = 0;
  const x = new Axis(HOME.x), y = new Axis(TOP), z = new Axis(HOME.z), sway = new Sway(0.18);
  const before = { p: new Vector3(), q: new Quaternion() }; // この回に降りる前の箱
  const enter = (p: Phase) => { phase = p; t = 0; };
  const play: typeof sound.play = (...a) => { if (!quiet) sound.play(...a); };

  // ---- 体を作る ----
  function setup(): void {
    group = physics.group(); sample.dispose();
    for (const s of [-1, 1]) {
      const bar = kit.node('bar', root, [0, BAR.y, s * BAR.z]); group.add(bar, new PhysicsShapeCapsule(new Vector3(-IN.x, 0, 0), new Vector3(IN.x, 0, 0), BAR.r, scene), { motion: 'static', friction: 0.45 });
      group.wall(root, [0.1, 1.4, 1.4], [s * (IN.x + 0.05), 1.3, 0]); group.wall(root, [1.5, 1.4, 0.1], [0, 1.3, s * (IN.z + 0.05)]);
    }
    group.wall(root, [1.5, 0.1, 1.3], [0, IN.floor - 0.05, 0]);
    const none = new PhysicsShapeBox(Vector3.Zero(), Quaternion.Identity(), new Vector3(0.05, 0.05, 0.05), scene); mask(none, 4, 0);
    headBody = group.add(head, none, { motion: 'kinematic' });
    for (const a of arms) {
      const shape = new PhysicsShapeContainer(scene);
      for (const g of segments(ARM.map(([px, py]) => [px * a.s, py] as const))) {
        const c = new PhysicsShapeBox(Vector3.Zero(), Quaternion.Identity(), new Vector3(g.len + 0.01, 0.018, 0.034), scene); c.material = { friction: 0.5, restitution: 0 }; mask(c, 2, 1);
        shape.addChild(c, new Vector3(g.x, g.y, 0), Quaternion.RotationAxis(Vector3.Forward(), g.rot));
      }
      mask(shape, 2, 1); a.body = group.add(a.node, shape, { mass: 0.25, friction: 0.5, restitution: 0, angularDamping: 2 });
      // 付け根を中心に、開く・閉じるだけ動く継ぎ目。力に上限があるので、箱に負けると開く
      const lim = a.s > 0 ? { minLimit: SHUT, maxLimit: OPEN } : { minLimit: -OPEN, maxLimit: -SHUT }, lock = { minLimit: 0, maxLimit: 0 };
      a.joint = new Physics6DoFConstraint({ pivotA: new Vector3(a.s * PIVOT, 0, 0), pivotB: Vector3.Zero(), axisA: Vector3.Forward(), axisB: Vector3.Forward(), perpAxisA: Vector3.Right(), perpAxisB: Vector3.Right(), collision: false },
        [{ axis: Ax.LINEAR_X, ...lock }, { axis: Ax.LINEAR_Y, ...lock }, { axis: Ax.LINEAR_Z, ...lock }, { axis: Ax.ANGULAR_Y, ...lock }, { axis: Ax.ANGULAR_Z, ...lock }, { axis: Ax.ANGULAR_X, ...lim }], scene);
      headBody.addConstraint(a.body, a.joint); a.joint.setAxisMotorType(Ax.ANGULAR_X, PhysicsConstraintMotorType.VELOCITY);
    }
    motor(1, 3); put();
  }
  function mask(s: PhysicsShape, member: number, hits: number): void { s.filterMembershipMask = member; s.filterCollideMask = hits; }
  /** 爪を動かす力。dir は 1 で開く、-1 で閉じる */
  function motor(dir: 1 | -1, force: number): void { for (const a of arms) { a.joint!.setAxisMotorTarget(Ax.ANGULAR_X, a.s * dir * 2.4); a.joint!.setAxisMotorMaxForce(Ax.ANGULAR_X, force); } }
  const shapes = new Map<PrizeId, PhysicsShapeBox>();
  /** 次の箱を棒の上に置く。shift は奥への寄せ（端が落ちやすくなる） */
  function put(shift = 0): void {
    if (prize) { group!.remove(prize.body); prize.node.dispose(); }
    const [id, k] = LINEUP[next++ % LINEUP.length], { w, h, d } = PRIZES[id].size, node = kit.node('ufo-box', root), size = new Vector3(w * k, h * k, d * k); makePrize(kit, id, node, k);
    node.rotationQuaternion = Quaternion.RotationAxis(Vector3.Up(), vary(YAW)).multiply(FLAT); node.position.set(0.1 + vary(SIDE), BAR_TOP + size.z / 2 + 0.004, shift || vary(DEEP));
    let shape = shapes.get(id); if (!shape) { shapes.set(id, (shape = new PhysicsShapeBox(Vector3.Zero(), Quaternion.Identity(), size, scene))); mask(shape, 1, 0xff); } // 種類ごとに使い回す
    prize = { id, node, half: size.scale(0.5), got: false, gone: 0, body: group!.add(node, shape, { mass: BOX_MASS, friction: 0.45, restitution: 0.02, linearDamping: 0.1, angularDamping: 0.6 }) }; stuck = plays = 0;
    const m = prize.body.getMassProperties(); prize.body.setMassProperties({ ...m, centerOfMass: new Vector3(vary(HEAVY), 0, 0) });
  }
  /** 真上から見て、その場所の箱の上面の高さ。箱がなければ null */
  function boxTop(px: number, pz: number): number | null {
    const p = prize; if (!p || p.got) return null;
    const inv = p.node.rotationQuaternion!.conjugate(), o = new Vector3(px, 2, pz).subtract(p.node.position).applyRotationQuaternion(inv), d = Vector3.Down().applyRotationQuaternion(inv);
    let near = -Infinity, far = Infinity;
    for (const k of ['x', 'y', 'z'] as const) { if (Math.abs(d[k]) < 1e-6) { if (Math.abs(o[k]) > p.half[k]) return null; continue; } const a = (-p.half[k] - o[k]) / d[k], b = (p.half[k] - o[k]) / d[k]; near = Math.max(near, Math.min(a, b)); far = Math.min(far, Math.max(a, b)); }
    return near <= far ? 2 - near : null;
  }
  /** 爪の先か付け根が、箱や棒の上に当たる高さ（付け根の高さで返す） */
  function stopHeight(): number {
    const hx = x.p + sway.x, hz = z.p + sway.z, c = Math.cos(OPEN), s = Math.sin(OPEN); let stop = LOW;
    for (const side of [1, -1]) for (const [px, py] of ARM.slice(2)) for (const dz of [-0.017, 0.017]) { const v = boxTop(hx + side * (PIVOT + px * c - py * s), hz + dz); if (v !== null) stop = Math.max(stop, v + 0.004 - (px * s + py * c)); }
    for (const dz of [-BAR.z, BAR.z]) if (Math.abs(hz - dz) < BAR.r + 0.02) stop = Math.max(stop, BAR_TOP + 0.268);
    for (const dx of [-0.05, 0, 0.05]) { const v = boxTop(hx + dx, hz); if (v !== null) stop = Math.max(stop, v + 0.012); }
    return stop;
  }

  // ---- 1 刻みごとの進行 ----
  function tick(dt: number): void {
    t += dt; let p = prize!;
    switch (phase) {
      case 'ready': if (p.got && (p.gone += dt) > 1.2) put(); break; // 待っている間に落ちた箱。次の箱を置くまで始められない
      case 'x': x.drive(hold ? 1 : 0, 0.3, 1.6, HOME.x, RANGE.x, dt); break;
      case 'waitZ': x.drive(0, 0.3, 1.6, HOME.x, RANGE.x, dt); break;
      case 'z': x.drive(0, 0.3, 1.6, HOME.x, RANGE.x, dt); z.drive(hold ? 1 : 0, 0.24, 1.4, HOME.z, RANGE.z, dt); break;
      case 'aim': x.drive(0, 0.3, 1.6, HOME.x, RANGE.x, dt); z.drive(0, 0.24, 1.4, HOME.z, RANGE.z, dt); if (t > 0.6) { before.p.copyFrom(p.node.position); before.q.copyFrom(p.node.rotationQuaternion!); lowest = LOW; aimed = z.p - p.node.position.z; enter('down'); play('start', 0.6, 0.8); } break;
      case 'down': {
        const stop = stopHeight(); if (stop > lowest) lowest = stop;
        if (y.p <= lowest || y.go(lowest, 0.42, 1.2, dt)) { if (lowest > LOW) play('tick', 1.4, 0.5); y.stop(); motor(-1, GRIP); play('stop', 0.35, 1.3); enter('grip'); } break;
      }
      case 'grip': if (t > 0.75) enter('up'); break;
      case 'up': { const up = y.p - lowest; if (up < HOLD) motor(-1, GRIP); else { if (!slipped) { slipped = true; play('stop', 0.3, 0.7); } motor(1, SLIP); } if (y.go(TOP, 0.3, 0.7, dt)) enter('top'); break; }
      case 'top': if (t > 0.25) enter('home'); break;
      case 'home': { const a = x.go(HOME.x, 0.5, 1.2, dt), b = z.go(HOME.z, 0.4, 1, dt); if (a && b) { motor(1, 3); play('button', 0.5, 0.7); enter('settle'); } break; }
      case 'settle': if (t > 0.5 && (p.got ? t > 1 : p.body.getLinearVelocity().length() < 0.02 || t > 3)) judge(); break;
    }
    sway.step(x.a, z.a, dt); if (phase !== 'x' && phase !== 'z' && phase !== 'home') { x.a = z.a = 0; }
    const lean = Quaternion.RotationYawPitchRoll(0, -sway.z * 2.5, sway.x * 2.5);
    headBody.setTargetTransform(root.position.add(new Vector3(x.p + sway.x, y.p, z.p + sway.z)), lean);
    p = prize!; // 置き直したばかりかもしれない
    // 箱の動き: 落ちたら、その場で 1 回だけ獲得にする
    const vy = p.body.getLinearVelocity().y;
    if (!p.got && p.node.position.y < BAR.y - 0.12) {
      p.got = true; wallet.addPrize(p.id); ui.big(`${PRIZES[p.id].name} ゲット！`, 'jackpot', 2.4); play('jackpot');
      // 降りる前に落ちたら、この回の代金は返して爪を戻す
      if (phase === 'x' || phase === 'waitZ' || phase === 'z' || phase === 'aim') { wallet.earn(COST); ui.toast(`箱が落ちたので ${COST} 枚を返しました`); enter('home'); }
    }
    if (vy < -0.25) falling = true; else if (falling && vy > -0.05) { falling = false; play('drop', 0.8); }
  }
  /** 1 回の終わり。どれだけずれたかを伝え、必要なら箱を置き直す */
  function judge(): void {
    const p = prize!, pos = p.node.position; enter('ready');
    if (p.got) { put(); return; }
    const moved = Vector3.Distance(pos, before.p), dot = Math.min(1, Math.abs(Quaternion.Dot(before.q, p.node.rotationQuaternion!))), turn = 2 * Math.acos(dot);
    stuck = touched && moved < 0.003 && turn < 0.02 ? stuck + 1 : 0;
    // 同じ箱で長く落ちないときは、店員が落ちやすい位置へ寄せてくれる
    if (++plays >= 10) { next--; put(0.03); ui.toast('店員が、落ちやすい位置に置き直してくれました', 3); return; }
    if (Math.abs(pos.x) > 0.44 || Math.abs(pos.z) > 0.3 || stuck >= 3) { next--; put(); ui.toast('箱を元の位置に置き直しました'); return; }
    if (moved > 0.003 || turn > 0.02) { const last = edge() < 0.016; ui.big(last ? '惜しい！ あと少し' : 'ずれた！', last ? 'win' : 'info', 1.2); play(last ? 'reach' : 'tick'); if (!last && Math.abs(aimed) < 0.05) ui.toast('コツ: 棒の外へ長く出ている端をつかむと、大きくずれる'); }
    else { ui.big(touched ? 'びくともしない…' : '空ぶり…', 'lose', 1.1); play('lose'); }
  }
  let touched = false, slipped = false;
  /** 箱の端が棒の中心から何 m 残っているか。0 に近いほど落ちやすい */
  function edge(): number {
    const p = prize!, a = Vector3.Right().applyRotationQuaternion(p.node.rotationQuaternion!), reach = Math.abs(a.z) * p.half.x; return Math.abs(a.y) > 0.1 ? 0 : reach - BAR.z - Math.abs(p.node.position.z);
  }
  /** 爪が画面から出ないように、見る場所を横へ寄せる */
  const follow = (c: PlayCamera, k: number): PlayCamera => { const s = (head.position.x - 0.1) * k; return { ...c, pos: [c.pos[0] + s, c.pos[1], c.pos[2]], target: [c.target[0] + s, c.target[1], c.target[2]] }; };
  function show(): void {
    const p = head.position; gantry.set(x.p, z.p, p.x, p.y + 0.08, p.z);
    const on = phase === 'ready' || phase === 'x' || phase === 'waitZ' || phase === 'z' || phase === 'aim' || phase === 'down', bar = Math.abs(Math.abs(p.z) - BAR.z) < BAR.r ? BAR_TOP : IN.floor + 0.01;
    marker.set(on, p.x, p.z, boxTop(p.x, p.z) ?? bar, p.y);
    machine.camera = phase === 'waitZ' || phase === 'z' || phase === 'aim' ? follow(VIEW.z, 0.4) : phase === 'ready' || phase === 'x' ? { ...VIEW.x, pos: [x.p, 1.68, -1.75], target: [x.p * 0.4, 1.22, 0] } : follow(VIEW.low, 0.8); // 横を決める間は爪の真後ろから見て、箱と重なればまっすぐになる
    const text: Partial<Record<Phase, string>> = { ready: `→ を押している間だけ横へ動く（1 回 ${COST} 枚）`, x: '離すと横の位置が決まる', waitZ: '次は ↑ を押している間だけ奥へ', z: '離すと爪が降りる', aim: '降ります', down: '降ります', grip: 'つかむ！', up: slipped ? '力が抜けた…' : '持ち上げる！' };
    ui.status((phase === 'ready' && prize?.got ? '次の箱を置きます…' : text[phase]) ?? (prize?.got ? '景品は店の棚に並びます' : '戻ります')); ui.okLabel(phase === 'waitZ' || phase === 'z' ? '奥へ' : '横へ');
    sound.loop('motor', !quiet && (phase === 'x' || phase === 'z' || phase === 'down' || phase === 'up' || phase === 'home'));
  }

  const machine = {
    id: 'ufo' as const, name: 'UFO キャッチャー', size: { w: 1.4, d: 1.2 }, physics: true, camera: VIEW.x,
    help: [['→', '押す間だけ横へ'], ['↑', '押す間だけ奥へ'], ['決定', '長押しでも動く']] as const,
    guide: ['棒の外へ長く出ている端の、真上をつかむ', 'まん中をつかんでも、ほとんど落ちない', '動いたら、長く出た端がどちらかを見直す', 'かたむいたら、上がっている端をつかむ', '10 回落ちなければ、店員が寄せてくれる'],
    enter() { if (group) group.thaw(); else setup(); show(); },
    update(_dt: number, { held, pressed }: MachineInput) {
      if (phase === 'ready' && !prize!.got && (pressed.right || pressed.ok)) {
        if (wallet.spend(COST)) { sound.play('coin'); touched = slipped = false; enter('x'); } else { ui.toast('メダルが足りません。入口側の両替機で補充できます'); sound.play('lose'); }
      }
      // 横を先に確定する。↑ は先に押してあっても効く（指を滑らせたとき）。決定は押し直しが要る
      if (phase === 'x') { hold = held.right || held.ok; if (!hold) { enter('waitZ'); sound.play('button'); } }
      if (phase === 'waitZ' && (held.up || pressed.ok)) enter('z');
      if (phase === 'z') { hold = held.up || held.ok; if (!hold) { enter('aim'); sound.play('button'); } }
      show();
    },
    fixedUpdate(step: number) {
      tick(step);
      if ((phase === 'grip' || phase === 'up') && !touched && prize) { const v = prize.body.getLinearVelocity().length() + prize.body.getAngularVelocity().length(); if (v > 0.03 || lowest > LOW) touched = true; }
    },
    exit() {
      if (phase === 'x' || phase === 'waitZ' || phase === 'z' || phase === 'aim') { wallet.earn(COST); ui.toast(`${COST} 枚を返しました`); }
      else if (phase !== 'ready') { quiet = true; for (let i = 0; i < 1200 && (phase as Phase) !== 'ready'; i++) physics.advance(STEP, machine.fixedUpdate); quiet = false; } // 残りを一気に進めて、結果を決める
      reset(); group?.freeze();
    },
  };
  /** 爪を最初の場所へ戻す */
  function reset(): void {
    enter('ready'); x.p = HOME.x; y.p = TOP; z.p = HOME.z; for (const a of [x, y, z]) a.stop(); sway.stop(); falling = false; if (!group) return;
    head.position.set(HOME.x, TOP, HOME.z); head.rotationQuaternion = Quaternion.Identity(); group.teleport(headBody); motor(1, 3);
    for (const a of arms) { a.node.position.set(HOME.x + a.s * PIVOT, TOP, HOME.z); a.node.rotationQuaternion = Quaternion.RotationAxis(Vector3.Forward(), a.s * OPEN); group.teleport(a.body!); }
    show();
  }
  gantry.set(HOME.x, HOME.z, HOME.x, TOP + 0.08, HOME.z); marker.set(false);
  return machine;
};
