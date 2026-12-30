/** 物理（Havok）。最初に必要になったとき 1 回だけ読み込み、遊んでいる台があるときだけ 1/60 秒ずつ進める。
 *  読み込みと時間の進行は main が行う。台は machine.physics = true にし、enter() 以降で下の関数を使う。 */
import HavokPhysics from '@babylonjs/havok';
import wasmUrl from '@babylonjs/havok/lib/esm/HavokPhysics.wasm?url';
import '@babylonjs/core/Physics/joinedPhysicsEngineComponent';
import '@babylonjs/core/Physics/v2/physicsEngineComponent';
import { HavokPlugin } from '@babylonjs/core/Physics/v2/Plugins/havokPlugin';
import { PhysicsBody } from '@babylonjs/core/Physics/v2/physicsBody';
import { PhysicsShapeBox, type PhysicsShape } from '@babylonjs/core/Physics/v2/physicsShape';
import { PhysicsMotionType } from '@babylonjs/core/Physics/v2/IPhysicsEnginePlugin';
import type { PhysicsEngine } from '@babylonjs/core/Physics/v2/physicsEngine';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Scene } from '@babylonjs/core/scene';

export const STEP = 1 / 60;
const MAX_STEPS = 4; // 1 フレームで進める上限。遅い端末ではゆっくり動く
export type Motion = 'dynamic' | 'kinematic' | 'static';
const MOTION = { dynamic: PhysicsMotionType.DYNAMIC, kinematic: PhysicsMotionType.ANIMATED, static: PhysicsMotionType.STATIC };
export interface BodyOpts { motion?: Motion; mass?: number; friction?: number; restitution?: number; linearDamping?: number; angularDamping?: number }

export class Physics {
  ready = false;
  private scene: Scene; private loading: Promise<void> | null = null; private rest = 0;
  constructor(scene: Scene) { this.scene = scene; }

  /** 何度呼んでも読み込みは 1 回。失敗したら次の呼び出しで読み直す */
  load(): Promise<void> {
    return (this.loading ??= (async () => {
      const hk = await HavokPhysics({ locateFile: () => wasmUrl });
      this.scene.enablePhysics(new Vector3(0, -9.81, 0), new HavokPlugin(false, hk));
      this.scene.physicsEnabled = false; // 描画ごとの自動の計算は止め、advance で進める
      this.ready = true;
    })().catch((e: unknown) => { this.loading = null; throw e; }));
  }
  /** main が毎フレーム呼ぶ。before は 1 刻みごとの計算の直前（machine.fixedUpdate） */
  advance(dt: number, before: (step: number) => void): void {
    const e = this.scene.getPhysicsEngine() as PhysicsEngine | null; if (!e) return;
    this.rest = Math.min(this.rest + dt, STEP * MAX_STEPS);
    while (this.rest >= STEP) { this.rest -= STEP; before(STEP); e._step(STEP); }
  }
  /** 台ごとの体のまとまりを作る */
  group(): BodyGroup { return new BodyGroup(this.scene); }
}

/** 1 つの台が持つ体のまとまり。exit() で freeze()、次の enter() で thaw() を呼ぶ */
export class BodyGroup {
  private items = new Map<PhysicsBody, Motion>(); private scene: Scene; private frozen = false;
  constructor(scene: Scene) { this.scene = scene; }
  /** node に体を付ける。形は PhysicsShapeBox などを台の側で作る（同じ形は 1 つを使い回してよい。摩擦と跳ね返りは形ごと） */
  add(node: TransformNode, shape: PhysicsShape, o: BodyOpts = {}): PhysicsBody {
    const motion = o.motion ?? 'dynamic'; node.computeWorldMatrix(true);
    const b = new PhysicsBody(node, MOTION[motion], false, this.scene);
    shape.material = { friction: o.friction ?? 0.5, restitution: o.restitution ?? 0.05 }; b.shape = shape;
    if (motion === 'dynamic') b.setMassProperties({ ...b.computeMassProperties(), mass: o.mass ?? 0.1 });
    if (o.linearDamping !== undefined) b.setLinearDamping(o.linearDamping); if (o.angularDamping !== undefined) b.setAngularDamping(o.angularDamping);
    this.items.set(b, motion); return b;
  }
  /** 見えない固定の箱（床・壁・棒）。pos は parent の中の位置。すり抜け防止に厚め（0.05 以上）にする */
  wall(parent: TransformNode, size: [number, number, number], pos: [number, number, number], o: BodyOpts = {}, rotX = 0): PhysicsBody {
    const n = new TransformNode('wall', this.scene); n.parent = parent; n.position.set(...pos); n.rotation.x = rotX;
    return this.add(n, new PhysicsShapeBox(Vector3.Zero(), Quaternion.Identity(), new Vector3(...size), this.scene), { ...o, motion: 'static' });
  }
  /** 体だけを消す。見た目（node）は台の側で dispose する */
  remove(b: PhysicsBody): void { this.items.delete(b); b.dispose(); }
  /** 体を瞬間移動させる。先に node の位置と向きを決めてから呼ぶ。速さは 0 になる */
  teleport(b: PhysicsBody): void {
    const plugin = (this.scene.getPhysicsEngine() as PhysicsEngine).getPhysicsPlugin() as HavokPlugin; b.transformNode.computeWorldMatrix(true);
    b.disablePreStep = false; plugin.setPhysicsBodyTransformation(b, b.transformNode); b.disablePreStep = true;
    b.setLinearVelocity(Vector3.Zero()); b.setAngularVelocity(Vector3.Zero());
  }
  /** 動く体をその場で固める。遊んでいない間、ほかの台の計算の邪魔をしない */
  freeze(): void { if (this.frozen) return; this.frozen = true; for (const [b, m] of this.items) if (m !== 'static') { b.setLinearVelocity(Vector3.Zero()); b.setAngularVelocity(Vector3.Zero()); b.setMotionType(PhysicsMotionType.STATIC); } }
  thaw(): void { if (!this.frozen) return; this.frozen = false; for (const [b, m] of this.items) if (m !== 'static') b.setMotionType(MOTION[m]); }
}
