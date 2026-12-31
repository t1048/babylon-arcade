/** お菓子すくいの寸法・見た目・当たり判定の形。動きは sweets.ts */
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { PhysicsShapeBox, PhysicsShapeContainer, PhysicsShapeCylinder, PhysicsShapeSphere, type PhysicsShape } from '@babylonjs/core/Physics/v2/physicsShape';
import type { Scene } from '@babylonjs/core/scene';
import type { Kit } from '../world/kit.ts';
import type { V3 } from './machine.ts';

/** 回る台: 半径、床の高さ、中央のふくらみ */
export const TABLE = { r: 0.41, y: 0.95, dome: 0.2, domeH: 0.12 };
/** 床を 3 つのくぼみに分ける、放射状の丸い峰。お菓子がくぼみにたまり、いつまでも「山」のまま回る。r = 峰の幅の半分 */
export const RIDGE = { n: 3, r: 0.15, h: 0.075 };
/** 押し出し台。z は面の正面が -z。front = 前へ出たときのふち、lip = 落ちるふち */
export const LANE = { half: 0.26, bed: 0.86, plateH: 0.045, front: -0.595, stroke: 0.08, lip: -0.79, glass: -0.91 };
/** すくう爪。半径 r の半円の筒を 2 つに割った形。奥行き d */
export const SCOOP = { r: 0.105, d: 0.145, t: 0.01 };
/** ふもとの半径 r、高さ h の丸い丘になる、球の半径 */
const cap = (r: number, h: number) => (r * r + h * h) / (2 * h);
/** 回る台の床の高さ。a は台と一緒に回る角度、r は中心からの距離 */
export function floorAt(a: number, r: number): number {
  const bump = (d: number, w: number, h: number) => { const R = cap(w, h); return d < w ? h - R + Math.sqrt(R * R - d * d) : 0; }, turn = (Math.PI * 2) / RIDGE.n, off = (((a % turn) + turn) % turn) - turn / 2; // 峰の中心からの角度
  return TABLE.y + Math.max(bump(r, TABLE.dome, TABLE.domeH), bump(Math.abs(Math.sin(off)) * r, RIDGE.r, RIDGE.h), r > TABLE.r - 0.015 ? 0.07 : 0);
}
const ridges = () => Array.from({ length: RIDGE.n }, (_, i) => { const a = ((i + 0.5) / RIDGE.n) * Math.PI * 2, y = TABLE.y + RIDGE.h - cap(RIDGE.r, RIDGE.h); return { a, from: new Vector3(Math.sin(a) * 0.1, y, Math.cos(a) * 0.1), to: new Vector3(Math.sin(a) * 0.4, y, Math.cos(a) * 0.4) }; });
const DRUM = 0.435, OUT = 0.95, RIMS = 24;

/** 箱の集まり。見た目と当たり判定を同じ数から作る */
interface Part { size: V3; pos: V3; rot: Quaternion }
const rotZ = (a: number) => Quaternion.RotationAxis(Vector3.Forward(), a), rotY = (a: number) => Quaternion.RotationAxis(Vector3.Up(), a);
/** 爪の片側（s = 1 が右）。底の丸い板 4 枚と、前後のふた */
function jawParts(s: number): { arc: Part[]; caps: Part[] } {
  const { r, d, t } = SCOOP, at = (deg: number, l: number, size: V3, z: number, turn: number): Part => { const a = (deg * Math.PI) / 180; return { size, pos: [s * Math.cos(a) * l, Math.sin(a) * l, z], rot: rotZ(s * (a + turn)) }; };
  return { arc: [-77, -55, -33, -11].map((g) => at(g, r, [r * 0.45, t, d + t], 0, Math.PI / 2)), caps: [-1, 1].flatMap((e) => [-74, -45, -16].map((g) => at(g, r / 2, [r, r * 0.52, t * 0.8], e * (d / 2), 0))) };
}
const ringParts = (r: number, low: number, high: number, t: number): Part[] => Array.from({ length: RIMS }, (_, i) => { const a = (i / RIMS) * Math.PI * 2; return { size: [(2 * Math.PI * r) / RIMS + 0.008, high - low, t], pos: [Math.sin(a) * r, (low + high) / 2, Math.cos(a) * r], rot: rotY(a) }; });

function container(scene: Scene, parts: Part[], friction: number, more: PhysicsShape[] = [], slippery: PhysicsShape[] = []): PhysicsShapeContainer {
  const c = new PhysicsShapeContainer(scene);
  for (const s of [...parts.map((p) => new PhysicsShapeBox(new Vector3(...p.pos), p.rot, new Vector3(...p.size), scene)), ...more]) { s.material = { friction, restitution: 0.02 }; c.addChild(s); }
  for (const s of slippery) { s.material = { friction: 0.05, restitution: 0 }; c.addChild(s); } return c;
}
export const jawShape = (scene: Scene, s: number) => { const { arc, caps } = jawParts(s); return container(scene, [...arc, ...caps], 0.3); };
export const drumShape = (scene: Scene) => container(scene, ringParts(DRUM, LANE.bed + LANE.plateH + 0.005, TABLE.y + 0.08, 0.014), 0.2);
export function tableShape(scene: Scene): PhysicsShape {
  const { r, y, dome, domeH } = TABLE, R = cap(dome, domeH);
  return container(scene, ringParts(r, y - 0.03, y + 0.07, 0.014), 0.8, [new PhysicsShapeCylinder(new Vector3(0, y - 0.04, 0), new Vector3(0, y, 0), r, scene), new PhysicsShapeSphere(new Vector3(0, y + domeH - R, 0), R, scene)], ridges().map(({ from, to }) => new PhysicsShapeCylinder(from, to, cap(RIDGE.r, RIDGE.h), scene)));
}

const lay = (kit: Kit, n: TransformNode, parts: Part[], color: (i: number) => string, look: 'lit' | 'glow' | 'glass' = 'lit') => parts.forEach((p, i) => { kit.box(n, p.size, p.pos, color(i), look).rotationQuaternion = p.rot; });
/** 部品を 1 つの形にまとめて、動く node に付ける */
function join(kit: Kit, to: TransformNode, draw: (n: TransformNode) => void): void { const n = kit.node('parts', null); draw(n); const m = Mesh.MergeMeshes(n.getChildMeshes(false) as Mesh[], true, true)!; m.parent = to; m.isPickable = false; n.dispose(); }
export function drawJaw(kit: Kit, jaw: TransformNode, s: number): void { const { arc, caps } = jawParts(s); join(kit, jaw, (n) => lay(kit, n, arc, (i) => (i ? '#ffd21f' : '#ff7a1e'))); join(kit, jaw, (n) => lay(kit, n, caps, () => '#ffffff', 'glass')); }
/** 回る台。ふちを 2 色にして、回っているのが分かるようにする */
export function drawTable(kit: Kit, table: TransformNode): void {
  const { r, y, dome, domeH } = TABLE, R = cap(dome, domeH);
  join(kit, table, (n) => {
    for (const { a, from, to } of ridges()) { const p = from.add(to).scale(0.5); kit.cyl(n, cap(RIDGE.r, RIDGE.h) * 2, 0.3, [p.x, p.y, p.z], '#ffd9a0', 'lit', { sides: 36 }).rotation.set(Math.PI / 2, a, 0); }
    kit.cyl(n, r * 2, 0.04, [0, y - 0.02, 0], '#fff0d8', 'lit', { sides: 32 }); kit.ball(n, R * 2, [0, y + domeH - R, 0], '#ff9ac4'); lay(kit, n, ringParts(r, y - 0.03, y + 0.07, 0.014), (i) => (i % 2 ? '#ffffff' : '#ff4f8f'));
  });
}

/** 動かない外側。side ごとの部品は、正面を -z とした node の下に描く */
export function drawBody(kit: Kit, b: TransformNode, sides: TransformNode[]): void {
  const pink = '#ff6fa5', mint = '#5fd9c4', cream = '#fff3dc', oct = (apothem: number, h: number, y: number, c: string) => { kit.cyl(b, (apothem * 2) / Math.cos(Math.PI / 8), h, [0, y, 0], c, 'lit', { sides: 8 }).rotation.y = Math.PI / 8; };
  oct(OUT - 0.05, 0.1, 0.05, '#7a2a5a'); oct(OUT, 0.54, 0.37, pink); oct(OUT + 0.01, 0.03, 0.62, '#ffe14d'); kit.cyl(b, 0.72, 0.26, [0, 0.77, 0], '#c94a80');
  // 屋根: 奥の台が見えるように薄くする
  kit.cyl(b, 1.5, 0.05, [0, 1.6, 0], cream, 'lit', { sides: 32 }); kit.cyl(b, 1.56, 0.13, [0, 1.69, 0], pink, 'lit', { top: 0.5, sides: 16 }); kit.cyl(b, 1.44, 0.01, [0, 1.572, 0], '#fff6e0', 'glow', { sides: 32 }); kit.cyl(b, 0.07, 0.6, [0, 1.3, 0], '#ffffff');
  for (let i = 0; i < 5; i++) kit.cyl(b, 0.074, 0.05, [0, 1.1 + i * 0.11, 0], '#ff4f8f'); // 中央の柱
  for (let i = 0; i < 16; i++) { const a = ((i + 0.5) / 16) * Math.PI * 2; kit.ball(b, 0.045, [Math.sin(a) * 0.765, 1.625, Math.cos(a) * 0.765], ['#ffe14d', '#36e0ff', '#ffffff', '#7fffa0'][i % 4], 'glow'); }
  for (const n of sides) {
    const box = (s: V3, p: V3, c: string, look: 'lit' | 'glow' | 'glass' = 'lit') => kit.box(n, s, p, c, look), { half: H, bed, lip, glass } = LANE, top = TABLE.y + 0.03;
    // 角の胴（八角形の斜めの部分）と柱
    const up = top - 0.62, uy = 0.62 + up / 2; box([0.335, up, 0.335], [0.4675, uy, -0.4675], mint); box([0.5, up, 0.17], [0.55, uy - 0.002, -0.385], mint); box([0.17, up, 0.5], [0.385, uy - 0.004, -0.55], mint);
    const slant = kit.node('slant', n); slant.rotation.y = -Math.PI / 4; const w = 2 * OUT * Math.tan(Math.PI / 8); kit.box(slant, [w, up, 0.16], [0, uy - 0.006, 0.08 - OUT], mint); kit.box(slant, [w + 0.01, 0.025, 0.05], [0, top + 0.005, 0.025 - OUT], '#ffe14d'); kit.cyl(slant, 0.032, 1.6 - top, [0, (1.6 + top) / 2, -0.7], '#ffffff');
    kit.sign(slant, 0.56, 0.22, [0, 0.8, -OUT - 0.006], 'くるくる\nすくって GET', '#ffffff', '#e0407a');
    // 押し出し台の下段、左右の壁、取り出し口
    box([H * 2, 0.1, -0.33 - lip], [0, bed - 0.05, (lip - 0.33) / 2], '#6a4bd0'); box([H * 2, 0.022, 0.006], [0, bed - 0.013, lip - 0.003], '#ffe14d', 'glow');
    for (const s of [-1, 1]) { box([0.05, top - 0.6, glass + 0.36], [s * (H + 0.025), (top + 0.6) / 2, (glass - 0.36) / 2], '#ffffff'); box([0.05, 0.012, glass + 0.36], [s * (H + 0.025), top + 0.006, (glass - 0.36) / 2], '#ff4f8f', 'glow'); box([0.006, 0.15, 0.4], [s * (H + 0.006), top + 0.08, -0.66], '#ffffff', 'glass'); }
    const slope = box([H * 2, 0.02, 0.15], [0, 0.7, (lip + glass) / 2], '#5a2a9a'); slope.rotation.x = -0.25; const get = kit.sign(n, 0.46, 0.09, [0, 0.712, (lip + glass) / 2], '▼ GET ▼', '#ffe14d', '#5a2a9a'); get.rotation.x = Math.PI / 2 - 0.25;
    box([H * 2 + 0.1, 0.17, 0.035], [0, 0.705, glass - 0.02], pink); box([H * 2 + 0.1, 0.02, 0.045], [0, 0.795, glass - 0.02], '#ffe14d');
    box([0.42, 0.2, 0.02], [0, 0.42, -OUT - 0.004], '#5a1a40'); box([0.36, 0.14, 0.02], [0, 0.42, -OUT - 0.01], '#2a1030'); kit.sign(n, 0.5, 0.09, [0, 0.555, -OUT - 0.008], '1回 3枚', '#7a1466', '#ffe14d');
    const sign = kit.sign(n, 0.8, 0.15, [0, 1.675, -0.79], 'お菓子すくい', '#ffffff', '#e0207a'); sign.isPickable = false;
  }
  // 台を囲む輪（押し出し台の奥の壁を兼ねる）
  lay(kit, b, ringParts(DRUM, LANE.bed + LANE.plateH + 0.005, TABLE.y + 0.08, 0.014), () => '#8fe3ff', 'glass'); kit.ring(b, DRUM * 2, 0.016, [0, TABLE.y + 0.08, 0], '#36e0ff', 'glow');
}
