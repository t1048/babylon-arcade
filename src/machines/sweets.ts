/** お菓子すくい。四方から遊べる丸い台。回る山をすくって手前の押し出し台へ落とし、ふちから落ちた分が獲得になる。
 *  座標は 2 つ: お菓子は root の中（回転なし）、爪と押し出し台は遊ぶ面の node の中（正面が -z） */
import type { InstancedMesh } from '@babylonjs/core/Meshes/instancedMesh';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { PhysicsShapeBox, PhysicsShapeCapsule, PhysicsShapeCylinder, type PhysicsShape } from '@babylonjs/core/Physics/v2/physicsShape';
import type { PhysicsBody } from '@babylonjs/core/Physics/v2/physicsBody';
import { STEP, type BodyGroup } from '../physics.ts';
import { PRIZES, SWEET_IDS, makePrize, type PrizeId } from '../world/prizes.ts';
import { Axis, Marker } from './claw-parts.ts';
import { LANE, RIDGE, SCOOP, TABLE, drawBody, drawJaw, drawTable, drumShape, floorAt, jawShape, tableShape } from './sweets-body.ts';
import type { MachineFactory, MachineInput } from './machine.ts';

const COST = 3, SPIN = 0.22, PERIOD = 3.2;       // 回る速さ（ラジアン/秒）、押し出し台の往復の秒数
const SCALE = 1.2, FULL = 80, MOUNDS = RIDGE.n, REFILL = 0.4; // お菓子の倍率、回る台のお菓子の数、山の数、補充の間隔（秒）
const TINS = 2, TIN_EVERY = 12, BED = 13;        // 押し出し台の大物の最大の数、何回ごとに 1 個足すか、最初の小さいお菓子の数
const AIM_Z = -0.29, DROP_Z = -0.59, AIM_X = 0.12;                    // すくう所、放す所、左右に動ける幅
const TOP = 1.27, DIG = 0.04;                    // 爪の軸のふだんの高さ、下げたときの爪の底と床のすき間（大きいほど取れる数が減る）
const OPEN = 1.25, SHUT = 0.02;                  // 爪の角度
/** 左右へ動くと、中心からの距離を保って弧をえがく（端でも同じ深さまですくえる） */
const arc = (x: number) => -Math.sqrt(AIM_Z ** 2 - x * x);
const HIGH = 3;                                  // 印が緑になる、すくえそうな数
const BIG: PrizeId = 'cookie', SMALL = SWEET_IDS.filter((id) => id !== BIG);

const scaleOf = (id: PrizeId) => (id === BIG ? 1 : SCALE);

/** body は、回る台の上か、遊んでいる面の押し出し台にあるときだけ持つ。got は獲得してから消えるまでの秒 */
interface Candy { id: PrizeId; mesh: InstancedMesh; body: PhysicsBody | null; got: number }
interface Side { node: TransformNode; c: number; n: number; q: Quaternion; plate: Mesh; hub: TransformNode; jaws: TransformNode[]; car: Mesh; beam: Mesh; rod: Mesh; bodies: PhysicsBody[]; /** 押し出し台の往復の位置（0〜1） */ push: number; ready: boolean }
type Phase = 'ready' | 'move' | 'down' | 'close' | 'up' | 'carry' | 'dump' | 'back';

export const createSweets: MachineFactory = ({ root, scene, kit, wallet, sound, ui, physics }) => {
  const frames = [0, 1, 2, 3].map((k) => { const n = kit.node('side', root); n.rotation.y = (k * Math.PI) / 2; return n; });
  const body = kit.node('body', root), looks = frames.map((f) => { const n = kit.node('look', body); n.rotation.y = f.rotation.y; return n; }); drawBody(kit, body, looks); kit.merge(body);
  const table = kit.node('table', root); drawTable(kit, table);
  const plateZ = (s: number) => LANE.front + LANE.stroke * (1 - s) + 0.1; // s = 1 で前へ出きる
  const sides: Side[] = frames.map((node, k) => {
    const plate = kit.box(node, [LANE.half * 2 - 0.006, LANE.plateH - 0.004, 0.2], [0, LANE.bed + LANE.plateH / 2, plateZ(0)], '#ff9a3d'), hub = kit.node('hub', node, [0, TOP, AIM_Z]);
    kit.cyl(hub, 0.03, SCOOP.d + 0.03, [0, 0, 0], '#e0407a').rotation.x = Math.PI / 2; kit.box(hub, [0.05, 0.05, 0.06], [0, 0.03, 0], '#e0407a');
    const jaws = [1, -1].map((s) => { const j = kit.node('jaw', node, [0, TOP, AIM_Z]); drawJaw(kit, j, s); j.rotationQuaternion = Quaternion.RotationAxis(Vector3.Forward(), s * OPEN); return j; });
    return { node, c: [1, 0, -1, 0][k], n: [0, 1, 0, -1][k], q: Quaternion.RotationAxis(Vector3.Up(), (k * Math.PI) / 2), plate, hub, jaws, car: kit.box(node, [0.09, 0.05, 0.09], [0, 1.5, AIM_Z], '#ffe14d'), beam: kit.box(node, [0.5, 0.025, 0.03], [0, 1.535, AIM_Z], '#aab4c8'), rod: kit.cyl(node, 0.016, 1, [0, 1.4, AIM_Z], '#f0f4ff', 'lit', { sides: 6 }), bodies: [], push: 0, ready: false };
  });
  const aimNode = kit.node('aim', root), marker = new Marker(kit, aimNode);

  let candies: Candy[] = [], group: BodyGroup | null = null, tableBody: PhysicsBody, shapes: Map<PrizeId, PhysicsShape>, jawShapes: PhysicsShape[], plateShape: PhysicsShape;
  let at: Side = sides[0], phase: Phase = 'ready', t = 0, dir = 0, spin = 0, angle = OPEN, refill = 0, tinWait = 0, untilTin = TIN_EVERY, quiet = false, resting = false, warm = false;
  let aimed = 0, low = TOP, load = 0, wins: PrizeId[] = [], winT = 0, total = 0, green = false;
  const x = new Axis(0), y = new Axis(TOP), z = new Axis(AIM_Z);
  const go = (p: Phase) => { phase = p; t = 0; };
  /** 面の座標 ↔ root の座標 */
  const out = (s: Side, lx: number, ly: number, lz: number) => new Vector3(lx * s.c + lz * s.n, ly, lz * s.c - lx * s.n);
  const localX = (s: Side, p: Vector3) => p.x * s.c - p.z * s.n, localZ = (s: Side, p: Vector3) => p.x * s.n + p.z * s.c;
  const onTable = (p: Vector3) => Math.hypot(p.x, p.z) < TABLE.r + 0.02 && p.y > TABLE.y - 0.03;
  const inLane = (s: Side, p: Vector3) => Math.abs(localX(s, p)) < LANE.half + 0.02 && localZ(s, p) < -0.34 && localZ(s, p) > LANE.glass - 0.03 && p.y > 0.6;
  const play: typeof sound.play = (...a) => { if (!quiet) sound.play(...a); };

  // ---- お菓子 ----
  function add(id: PrizeId, p: Vector3, flat = false): Candy {
    const mesh = makePrize(kit, id, root, scaleOf(id)); mesh.position.copyFrom(p); mesh.rotationQuaternion = flat ? Quaternion.RotationAxis(Vector3.Up(), Math.random() * 6) : Quaternion.RotationYawPitchRoll(Math.random() * 6, (Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 0.8);
    const c: Candy = { id, mesh, body: null, got: 0 }; candies.push(c); return c;
  }
  const small = () => SMALL[Math.floor(Math.random() * SMALL.length)];
  function solid(c: Candy): void { c.body = group!.add(c.mesh, shapes.get(c.id)!, { mass: c.id === BIG ? 0.25 : 0.05, friction: 0.9, restitution: 0.02, linearDamping: 0.1, angularDamping: 3 }); }
  function remove(c: Candy): void { if (c.body) group!.remove(c.body); c.mesh.dispose(); candies = candies.filter((o) => o !== c); }
  const mound = (i: number) => spin + (i / MOUNDS) * Math.PI * 2;
  /** 物理を読み込む前から山に見えるよう、球を積むやり方でおおよその場所を決める */
  function heap(p: Vector3, near: Candy[]): Vector3 { for (const { id, mesh: { position: q } } of near) { const r = id === BIG ? 0.1 : 0.055, d = Math.hypot(p.x - q.x, p.z - q.z); if (d < r) p.y = Math.max(p.y, q.y + (id === BIG ? 0.06 : Math.sqrt(r * r - d * d))); } return p; }
  function fill(): void {
    const g = () => Math.random() + Math.random() - 1;
    for (let i = 0; i < FULL; i++) { const a = i % 4 ? mound(i % MOUNDS) + g() * 0.6 : Math.random() * 6.3, r = 0.2 + Math.random() * 0.17; add(small(), heap(new Vector3(Math.sin(a) * r, floorAt(a - spin, r) + 0.03, Math.cos(a) * r), candies)); }
    for (const s of sides) {
      const mine: Candy[] = []; for (const e of [-1, 1]) mine.push(add(BIG, out(s, e * 0.115, LANE.bed + 0.036, -0.66 - Math.random() * 0.02), true));
      for (let i = 0; i < BED; i++) mine.push(add(small(), heap(out(s, (Math.random() - 0.5) * 0.4, LANE.bed + (i % 2 ? LANE.plateH : 0) + 0.02, i % 2 ? -0.5 - Math.random() * 0.03 : -0.6 - Math.random() * 0.1), mine)));
    }
  }
  /** 回る台の、低くなった山のうち、遊ぶ人から遠い所へ落とす */
  function dropSpot(): Vector3 {
    const front = Math.atan2(-at.n, -at.c); let best = 0, few = Infinity;
    for (let i = 0; i < MOUNDS; i++) { const a = mound(i), far = Math.cos(a - front) < 0.2, px = Math.sin(a) * 0.3, pz = Math.cos(a) * 0.3, n = candies.reduce((v, c) => v + (Math.hypot(c.mesh.position.x - px, c.mesh.position.z - pz) < 0.11 ? 1 : 0), far ? 0 : 1000); if (n < few) { few = n; best = a; } }
    const a = best + (Math.random() - 0.5) * 0.25, r = 0.28 + Math.random() * 0.05; return new Vector3(Math.sin(a) * r, TABLE.y + 0.3, Math.cos(a) * r);
  }
  function build(): void {
    group = physics.group();
    shapes = new Map(SWEET_IDS.map((id) => {
      const k = scaleOf(id), { w, h, d } = { w: PRIZES[id].size.w * k, h: PRIZES[id].size.h * k, d: PRIZES[id].size.d * k }, up = (v: number) => new Vector3(0, v, 0);
      return [id, id === 'ame' ? new PhysicsShapeCapsule(new Vector3(-0.014 * k, 0, 0), new Vector3(0.014 * k, 0, 0), h / 2, scene) : id === 'ramune' || id === BIG ? new PhysicsShapeCylinder(up(-h / 2), up(h / 2), w / 2, scene) : new PhysicsShapeBox(Vector3.Zero(), Quaternion.Identity(), new Vector3(w, h, d), scene)];
    }));
    jawShapes = [jawShape(scene, 1), jawShape(scene, -1)]; plateShape = new PhysicsShapeBox(Vector3.Zero(), Quaternion.Identity(), new Vector3(LANE.half * 2 - 0.006, LANE.plateH - 0.004, 0.2), scene);
    tableBody = group.add(table, tableShape(scene), { motion: 'kinematic', friction: 0.8 }); group.add(kit.node('drum', root), drumShape(scene), { motion: 'static', friction: 0.2 });
    const { half: H, bed, lip, glass } = LANE, f = { friction: 0.3 };
    for (const { node } of sides) {
      group.wall(node, [H * 2 + 0.1, 0.1, -0.3 - lip], [0, bed - 0.05, (lip - 0.3) / 2], f); group.wall(node, [H * 2, 0.06, 0.2], [0, 0.675, (lip + glass) / 2], f, -0.25);
      for (const s of [-1, 1]) group.wall(node, [0.05, 0.56, 0.6], [s * (H + 0.025), 0.9, -0.66], { friction: 0.1 }); group.wall(node, [H * 2 + 0.1, 0.6, 0.06], [0, 0.95, glass - 0.03], { friction: 0.1 });
    }
    for (const c of candies) if (onTable(c.mesh.position)) solid(c);
  }
  /** 遊ぶ面を変える。物理の体は付け替えるだけで、前の面のお菓子はその場に残る */
  function turnTo(s: Side): void {
    for (const b of at.bodies) group!.remove(b); at.bodies = []; for (const c of candies) if (c.body && !onTable(c.mesh.position)) { group!.remove(c.body); c.body = null; }
    at = s; aimNode.rotationQuaternion = s.q.clone();
    s.bodies = [group!.add(s.plate, plateShape, { motion: 'kinematic', friction: 0.4 }), ...s.jaws.map((j, i) => group!.add(j, jawShapes[i], { motion: 'kinematic', friction: 0.3 }))];
    for (const c of candies) if (!c.body && inLane(s, c.mesh.position)) solid(c);
    if (s.ready) return; quiet = resting = true; warm = true; for (let i = 0; i < PERIOD * 90; i++) physics.advance(STEP * 1.0001, tick);
    warm = false; for (let i = 0; i < PERIOD * 30 + 40; i++) physics.advance(STEP * 1.0001, tick); quiet = resting = false; s.ready = true; // なじませ、止まりきるまで進める。ここで落ちた分は渡さない
  }

  // ---- 1 刻みごとの進行 ----
  /** お菓子の中にある間は、爪も台と一緒に回る（山を横へ押しのけず、真下にある分をそのまますくう） */
  function ride(dt: number): void { const a = SPIN * dt; [x.p, z.p] = [x.p + z.p * a, z.p - x.p * a]; x.stop(); z.stop(); }
  function tick(dt: number): void {
    t += dt; const { hub } = at;
    switch (phase) {
      case 'ready': case 'move': x.drive(phase === 'move' ? dir : 0, 0.24, 1.2, -AIM_X, AIM_X, dt); z.p = arc(x.p); break;
      case 'down': ride(dt); if (y.go(low, 1, 4, dt)) { go('close'); play('stop', 0.5, 1.2); } break;
      case 'close': ride(dt); angle = Math.max(SHUT, angle - dt * 3); if (t > 0.5) go('up'); break;
      case 'up': if (y.p < low + 0.08) ride(dt); if (y.go(TOP, 0.55, 1.6, dt)) { load = candies.filter((c) => { const p = c.mesh.position, d = Math.hypot(localX(at, p) - x.p, p.y - y.p); return d < SCOOP.r + 0.02 && Math.abs(localZ(at, p) - z.p) < SCOOP.d / 2 + 0.02; }).length; go('carry'); } break;
      case 'carry': { const a = x.go(aimed, 0.4, 1.2, dt), b = z.go(DROP_Z, 0.5, 1.3, dt); if (a && b) go('dump'); break; }
      case 'dump': if (t > 0.15) angle = Math.min(OPEN, angle + dt * 3.5); if (t > 0.9) go('back'); break;
      case 'back': if (z.go(arc(x.p), 0.6, 2, dt) && t > 0.7) { if (!load) { play('lose'); if (!quiet) ui.big('空っぽ…', 'lose', 1.1); } go('ready'); } break;
    }
    spin = (spin + SPIN * dt) % (Math.PI * 2);
    // 押し出し台は、お金を払って下ろした回だけ動く（待つだけでは落ちない）。終わったら、奥へ戻りきって止まる
    const busy = warm || (phase !== 'ready' && phase !== 'move'); if (busy || at.push) { at.push += dt / PERIOD; if (at.push >= 1) at.push = busy ? at.push - 1 : 0; }
    hub.position.set(x.p, y.p, z.p); const o = root.position, w = out(at, x.p, y.p, z.p).addInPlace(o);
    tableBody.setTargetTransform(o, Quaternion.RotationAxis(Vector3.Up(), spin)); at.bodies[0].setTargetTransform(out(at, 0, LANE.bed + LANE.plateH / 2, plateZ((1 - Math.cos(at.push * Math.PI * 2)) / 2)).addInPlace(o), at.q);
    [1, -1].forEach((s, i) => at.bodies[i + 1].setTargetTransform(w, at.q.multiply(Quaternion.RotationAxis(Vector3.Forward(), s * angle))));
    for (const c of [...candies]) {
      if (!c.body) continue; const p = c.mesh.position;
      if (c.got) { c.got += dt; if (c.got > 0.7) remove(c); }
      else if (onTable(p)) continue;
      else if (!inLane(at, p)) back(c);                                                          // 台の外へ出た分は戻す
      else if (localZ(at, p) < LANE.lip && p.y < LANE.bed - 0.01) { if (at.ready) award(c); else if (c.id === BIG) { p.copyFrom(out(at, 0, LANE.bed + 0.12, -0.66)); group!.teleport(c.body); } else remove(c); }
    }
    if (!resting) supply(dt);
  }
  function back(c: Candy): void { c.mesh.position.copyFrom(dropSpot()); group!.teleport(c.body!); }
  /** 減った分を 1 個ずつ足す */
  function supply(dt: number): void {
    if ((refill -= dt) <= 0) { refill = REFILL; if (candies.reduce((n, c) => n + (onTable(c.mesh.position) ? 1 : 0), 0) < FULL) solid(add(small(), dropSpot())); }
    if (untilTin > 0 || phase !== 'ready' || (tinWait -= dt) > 0) return; tinWait = 1; // 爪が放す場所にいないときに落とす
    if (candies.filter((c) => c.id === BIG && !c.got && inLane(at, c.mesh.position)).length < TINS) { untilTin = TIN_EVERY; solid(add(BIG, out(at, (Math.random() - 0.5) * 0.2, 1.12, -0.6), true)); play('clink', 1, 0.6); if (!quiet) ui.toast('クッキー缶が増えました'); }
  }
  /** 獲得。ここ以外では渡さない */
  function award(c: Candy): void { if (c.got) return; c.got = 1e-6; wallet.addPrize(c.id); wins.push(c.id); total++; if (wins.length === 1) winT = 0.5; play('coin', 0.7, 0.9 + wins.length * 0.1); }
  /** 続けて落ちた分を、まとめて 1 回で知らせる */
  function tell(): void {
    if (!wins.length) return; const kinds = [...new Set(wins)], big = wins.includes(BIG), n = (id: PrizeId) => wins.filter((v) => v === id).length;
    ui.big(big ? `${PRIZES[BIG].name} ゲット！` : kinds.length > 2 ? `お菓子 ×${wins.length} ゲット！` : `${kinds.map((id) => `${PRIZES[id].name}${n(id) > 1 ? ` ×${n(id)}` : ''}`).join('・')} ゲット！`, big ? 'jackpot' : 'win', big ? 2 : 1.2);
    sound.play(big ? 'jackpot' : 'win', big ? 1 : 0.7); wins = [];
  }
  /** 爪の底が床か峰に触れる手前の、軸の高さ。くぼみの真ん中ほど深くすくえる */
  function bottom(): number {
    let v = 0; for (let i = -3; i <= 3; i++) for (const e of [-0.5, 0, 0.5]) { const lx = (i / 3) * SCOOP.r, p = out(at, x.p + lx, 0, z.p + e * SCOOP.d); v = Math.max(v, floorAt(Math.atan2(p.x, p.z) - spin, Math.hypot(p.x, p.z)) + Math.sqrt(SCOOP.r ** 2 - lx * lx) + DIG); } return v;
  }
  /** いま下ろすと、中へ入りそうな数 */
  function chance(): number {
    const b = phase === 'down' ? low : bottom(), h = b - SCOOP.r * 0.85;
    return candies.reduce((n, { mesh: { position: p } }) => n + (p.y > h && p.y < b + 0.04 && Math.abs(localX(at, p) - x.p) < SCOOP.r * 0.8 && Math.abs(localZ(at, p) - z.p) < SCOOP.d / 2 ? 1 : 0), 0);
  }
  function show(): void {
    const { car, beam, rod } = at; car.position.x = x.p; car.position.z = beam.position.z = z.p; rod.position.set(x.p, (1.5 + y.p) / 2, z.p); rod.scaling.y = 1.5 - y.p;
    const aiming = phase === 'ready' || phase === 'move' || phase === 'down', px = x.p, pz = z.p; green = aiming && chance() >= HIGH;
    const under = candies.reduce((v, { mesh: { position: p } }) => (Math.hypot(localX(at, p) - px, localZ(at, p) - pz) < 0.045 && p.y < y.p ? Math.max(v, p.y + 0.024) : v), TABLE.y + 0.005);
    marker.set(aiming, px, pz, under, y.p - 0.02, green ? '#3dff7a' : '#ff2f6e');
    const text: Record<Phase, string> = { ready: `決定で始める（1 回 ${COST} 枚）${total ? `　獲得 ${total} 個` : ''}`, move: '← → で場所を決め、山が来たら決定', down: '降ります', close: 'すくう！', up: '戻ります', carry: load ? `${load} 個すくった！` : '空っぽ…', dump: '押し出し台へ', back: '押し出し台へ' };
    ui.status(text[phase]); ui.okLabel(phase === 'move' ? 'すくう' : '始める'); sound.loop('motor', phase === 'down' || phase === 'up' || phase === 'carry');
  }

  fill(); marker.set(false); for (const s of sides) { s.rod.scaling.y = 1.5 - TOP; s.rod.position.y = (1.5 + TOP) / 2; }
  const machine = {
    id: 'sweets' as const, name: 'お菓子すくい', size: { w: 1.9, d: 1.9 }, walls: [{ w: 1.9, d: 0.8 }, { w: 0.8, d: 1.9 }, { w: 1.34, d: 1.34 }], sides: 4, physics: true,
    help: [['決定', '始める・すくう'], ['← →', '爪を動かす']] as const,
    guide: [
      '印が緑になったら決定。真下に 3 個以上ある合図',
      'お菓子がたまった所の真ん中をねらう。床が見えている所はほとんど取れない',
      '待っても時間切れはない。次の山は約 10 秒で回ってくる',
      '押し出し台に残ったお菓子は、次の回に押されて落ちることがある',
      '大物の缶は、なくなっても約 12 回ごとに 1 個足される',
    ] as readonly string[],
    camera: { pos: [0, 1.72, -1.5], target: [0, 0.97, -0.5], w: 0.8, h: 0.72 } as { pos: [number, number, number]; target: [number, number, number]; w: number; h: number },
    enter(side: number) { if (group) group.thaw(); else build(); const s = sides[side]; if (s !== at || !s.ready) turnTo(s); total = 0; show(); },
    update(dt: number, { held, pressed }: MachineInput) {
      if (phase === 'ready' && pressed.ok) {
        if (wallet.spend(COST)) { sound.play('coin'); load = 0; go('move'); } else { ui.toast('メダルが足りません。入口側の両替機で補充できます'); sound.play('lose'); }
      } else if (phase === 'move' && pressed.ok) { go('down'); aimed = x.p; low = bottom(); untilTin--; tinWait = 0.3; sound.play('start', 0.6); }
      else if (phase === 'ready' && (pressed.left || pressed.right)) ui.toast('決定を押すと始まります', 1.4);
      dir = (held.right ? 1 : 0) - (held.left ? 1 : 0); if (wins.length && (winT -= dt) <= 0) tell(); show();
    },
    fixedUpdate: tick,
    exit() {
      if (!group) return; quiet = resting = true; dir = 0;
      if (phase === 'move') { wallet.earn(COST); ui.toast(`${COST} 枚を返しました`); go('ready'); }
      // 残りを一気に進めて結果を決め、宙にあるお菓子も落ち着かせる
      for (let i = 0; i < 900 && phase !== 'ready'; i++) physics.advance(STEP, tick); for (let i = 0; i < 40; i++) physics.advance(STEP, tick);
      quiet = resting = false; for (const c of [...candies]) if (c.got) remove(c); tell();
      for (const a of [x, y, z]) a.stop(); x.p = 0; y.p = TOP; z.p = AIM_Z; angle = OPEN; at.hub.position.set(0, TOP, AIM_Z); at.jaws.forEach((j, i) => { j.position.copyFrom(at.hub.position); j.rotationQuaternion = Quaternion.RotationAxis(Vector3.Forward(), i ? -OPEN : OPEN); group!.teleport(at.bodies[i + 1]); });
      show(); marker.set(false); group.freeze();
    },
  };
  return machine;
};
