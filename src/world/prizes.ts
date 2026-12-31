/** 景品の見た目。makePrize(kit, id) で 1 個できる。中心が原点、正面が -z。同じ景品は形を使い回すので、何個並べても軽い。
 *  物理の寸法は PRIZES[id].size（幅・高さ・奥行き）を使う。scale を付けたら寸法にも同じ倍率を掛ける */
import '@babylonjs/core/Meshes/instancedMesh';
import type { InstancedMesh } from '@babylonjs/core/Meshes/instancedMesh';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { Quaternion } from '@babylonjs/core/Maths/math.vector';
import type { Kit } from './kit.ts';
import { PRIZES, type PrizeId } from './prize-list.ts';
export * from './prize-list.ts';

const cache = new WeakMap<Kit, Map<PrizeId, Mesh>>();

/** 景品を 1 個作る。消すときは dispose()。向きは rotationQuaternion（物理に渡しやすい形） */
export function makePrize(kit: Kit, id: PrizeId, parent: TransformNode | null = null, scale = 1): InstancedMesh {
  let made = cache.get(kit); if (!made) cache.set(kit, (made = new Map()));
  let src = made.get(id); if (!src) { src = build(kit, id); src.isVisible = false; made.set(id, src); }
  const m = src.createInstance('prize-' + id); m.parent = parent; m.scaling.setAll(scale); m.rotationQuaternion = Quaternion.Identity(); m.isPickable = false; return m;
}

function build(kit: Kit, id: PrizeId): Mesh {
  const n = kit.node('prize', null), { w, h, d } = PRIZES[id].size;
  const ball = (dia: number, x: number, y: number, z: number, c: string, sx = 1, sy = 1, sz = 1) => kit.ball(n, dia, [x, y, z], c, 'lit', [sx, sy, sz]);
  const both = (f: (s: 1 | -1) => void) => { f(1); f(-1); };
  /** 目と体。ぬいぐるみに共通の形: 高さ約 0.26、頭が大きい */
  const plush = (body: string, belly: string) => {
    ball(0.16, 0, -0.06, 0, body, 1, 0.95, 0.9); ball(0.11, 0, -0.06, -0.035, belly, 1, 1, 0.8); ball(0.17, 0, 0.055, 0, body, 1.05, 0.9, 0.95);
    both((s) => { ball(0.022, s * 0.038, 0.065, -0.077, '#1a1420'); ball(0.065, s * 0.055, -0.115, -0.04, body, 1, 0.8, 1.2); ball(0.055, s * 0.085, -0.04, -0.01, body, 0.8, 1.3, 0.8); });
  };
  switch (id) {
    case 'bear': plush('#b06a35', '#f0d0a0'); ball(0.07, 0, 0.035, -0.07, '#f0d0a0', 1, 0.8, 0.7); ball(0.024, 0, 0.045, -0.097, '#2a1810'); both((s) => ball(0.06, s * 0.065, 0.115, 0, '#8a4d22', 1, 1, 0.6)); break;
    case 'rabbit': plush('#ffb3cf', '#ffffff'); ball(0.02, 0, 0.04, -0.082, '#e0407a'); both((s) => { ball(0.05, s * 0.035, 0.135, 0.01, '#ffb3cf', 0.9, 2.1, 0.6); ball(0.03, s * 0.035, 0.135, -0.006, '#ffffff', 0.8, 2.4, 0.4); }); break;
    case 'cat': plush('#8f9bb8', '#ffffff'); ball(0.02, 0, 0.04, -0.082, '#ff7a9a'); both((s) => { kit.cyl(n, 0.065, 0.065, [s * 0.052, 0.125, 0], '#8f9bb8', 'lit', { top: 0, sides: 8 }); ball(0.05, s * 0.022, 0.028, -0.068, '#ffffff', 1, 0.7, 0.6); }); break;
    case 'penguin': plush('#28407a', '#ffffff'); ball(0.13, 0, 0.045, -0.026, '#ffffff', 1, 0.8, 0.8); both((s) => { ball(0.022, s * 0.034, 0.065, -0.081, '#1a1420'); ball(0.06, s * 0.045, -0.122, -0.04, '#ffa520', 1, 0.5, 1.3); }); ball(0.045, 0, 0.04, -0.088, '#ffa520', 1, 0.6, 1); break;
    case 'chick': ball(0.2, 0, -0.01, 0, '#ffd92e', 1, 1.02, 0.95); ball(0.045, 0, 0.01, -0.098, '#ff8a1e', 1, 0.7, 1); both((s) => { ball(0.024, s * 0.045, 0.04, -0.082, '#1a1420'); ball(0.07, s * 0.095, -0.02, 0, '#f5b800', 0.5, 1, 1); ball(0.05, s * 0.04, -0.1, -0.03, '#ff8a1e', 1, 0.5, 1.2); ball(0.03, s * 0.068, 0.012, -0.08, '#ff9aa0', 1, 0.7, 0.5); }); break;
    case 'frog': plush('#3fb950', '#d9f5b0'); both((s) => { ball(0.062, s * 0.05, 0.12, -0.02, '#3fb950'); ball(0.042, s * 0.05, 0.125, -0.04, '#ffffff'); ball(0.022, s * 0.05, 0.126, -0.059, '#1a1420'); ball(0.022, s * 0.038, 0.065, -0.076, '#3fb950'); }); kit.box(n, [0.08, 0.008, 0.02], [0, 0.03, -0.075], '#1c6b2a'); break;
    case 'robot': carton('#2456c8', '#ffd21f'); kit.box(n, [0.09, 0.08, 0.012], [0, 0.03, -d / 2], '#d8e4f5'); both((s) => kit.box(n, [0.02, 0.02, 0.016], [s * 0.022, 0.04, -d / 2], '#e0202a')); kit.box(n, [0.07, 0.06, 0.012], [0, -0.05, -d / 2], '#e0202a'); break;
    case 'candy': carton('#ff5fa0', '#fff2b0'); ['#36c5f0', '#ffd21f', '#5fd35f'].forEach((c, i) => ball(0.07, (i - 1) * 0.085, 0, -d / 2, c, 1, 1, 0.25)); break;
    case 'figure': carton('#6b35b8', '#ff9ad5'); kit.box(n, [0.13, 0.18, 0.012], [0, 0, -d / 2], '#ffe8f5'); ball(0.06, 0, 0.045, -d / 2, '#ffcfa5', 1, 1, 0.4); ball(0.075, 0, 0.056, -d / 2 + 0.006, '#4a2a8a', 1, 1, 0.3); kit.cyl(n, 0.09, 0.1, [0, -0.035, -d / 2], '#ff4f8a', 'lit', { top: 0.02, sides: 8 }).scaling.z = 0.3; break;
    case 'car': carton('#e23b2e', '#ffffff'); kit.box(n, [0.18, 0.04, 0.012], [0, -0.01, -d / 2], '#36c5f0'); kit.box(n, [0.09, 0.035, 0.012], [0, 0.025, -d / 2], '#bfefff'); both((s) => ball(0.042, s * 0.05, -0.035, -d / 2, '#1a1420', 1, 1, 0.4)); break;
    // お菓子すくいの小さい景品。数が多いので、面の少ない形にする
    case 'ame': ball(h, 0, 0, 0, '#ff3d6e'); both((s) => { kit.cyl(n, 0.034, 0.022, [s * 0.034, 0, 0], '#ffd0dd', 'lit', { top: 0.006, sides: 6 }).rotation.z = (s * Math.PI) / 2; }); kit.cyl(n, h * 1.03, 0.01, [0, 0, 0], '#ffffff', 'lit', { sides: 10 }).rotation.z = Math.PI / 2; break;
    case 'choco': kit.box(n, [w, h * 0.8, d], [0, 0, 0], '#6a3417'); kit.box(n, [w * 0.55, h, d + 0.002], [-w * 0.225, 0, 0], '#ffc928'); kit.box(n, [w * 0.08, h * 1.02, d + 0.003], [w * 0.05, 0, 0], '#e0202a'); break;
    case 'gum': kit.box(n, [w, h, d], [0, 0, 0], '#2fc46a'); kit.box(n, [w * 0.16, h + 0.002, d + 0.002], [-w * 0.42, 0, 0], '#e8f0f5'); kit.box(n, [w * 0.3, h + 0.002, d + 0.002], [w * 0.05, 0, 0], '#fff3b0'); break;
    case 'ramune': kit.cyl(n, w, h * 0.74, [0, -h * 0.13, 0], '#39b8f5', 'lit', { sides: 10 }); kit.cyl(n, w * 1.02, h * 0.26, [0, -h * 0.14, 0], '#ffffff', 'lit', { sides: 10 }); kit.cyl(n, w * 0.8, h * 0.26, [0, h * 0.37, 0], '#ff5fa8', 'lit', { sides: 10 }); break;
    case 'caramel': kit.box(n, [w, h, d], [0, 0, 0], '#ff9a1f'); kit.box(n, [w * 0.4, h + 0.002, d + 0.002], [0, 0, 0], '#fff0c8'); break;
    case 'cookie': kit.cyl(n, w, h, [0, 0, 0], '#7b3fe0', 'lit', { sides: 24 }); kit.cyl(n, w * 1.02, h * 0.24, [0, h * 0.36, 0], '#ffd21f', 'lit', { sides: 24 }); kit.cyl(n, w * 0.8, 0.004, [0, h / 2, 0], '#fff0d8', 'lit', { sides: 20 }); for (let i = 0; i < 5; i++) kit.cyl(n, 0.034, 0.006, [Math.cos(i * 1.257) * 0.034, h / 2 + 0.002, Math.sin(i * 1.257) * 0.034], '#c47a35', 'lit', { sides: 8 }); break;
  }
  /** 帯の付いた箱 */
  function carton(main: string, band: string): void {
    kit.box(n, [w, h, d], [0, 0, 0], main); kit.box(n, [w + 0.004, h * 0.12, d + 0.004], [0, h * 0.4, 0], band); kit.box(n, [w + 0.004, h * 0.06, d + 0.004], [0, -h * 0.44, 0], band);
  }
  const m = Mesh.MergeMeshes(n.getChildMeshes(false) as Mesh[], true, true)!; m.name = 'src-' + id; n.dispose(); return m;
}
