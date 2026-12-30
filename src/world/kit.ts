/** 店と台を作る部品。色は頂点に塗り、材質を数個だけにして描画の回数を減らす */
import type { Scene } from '@babylonjs/core/scene';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder';
import { CreateTorus } from '@babylonjs/core/Meshes/Builders/torusBuilder';
import { CreatePlane } from '@babylonjs/core/Meshes/Builders/planeBuilder';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { V3 } from '../machines/machine.ts';

/** lit = 光を受ける、glow = 光って見える（ネオン・ランプ）、glass = 半透明 */
export type Look = 'lit' | 'glow' | 'glass';
export type Draw = (g: CanvasRenderingContext2D, w: number, h: number) => void;
export const FONT = '"Yu Gothic UI","Hiragino Sans","Noto Sans JP",sans-serif';

export class Kit {
  readonly scene: Scene;
  private mats: Record<Look, StandardMaterial>;
  constructor(scene: Scene) {
    this.scene = scene;
    const mat = (n: Look) => new StandardMaterial(n, scene), lit = mat('lit'), glow = mat('glow'), glass = mat('glass');
    lit.specularColor = new Color3(0.12, 0.12, 0.12);
    glow.disableLighting = true; glow.emissiveColor = Color3.White();
    glass.alpha = 0.16; glass.disableLighting = true; glass.emissiveColor = Color3.White(); glass.backFaceCulling = false;
    this.mats = { lit, glow, glass };
  }
  node(name: string, parent: TransformNode | null, pos: V3 = [0, 0, 0]): TransformNode { const n = new TransformNode(name, this.scene); n.parent = parent; n.position.set(...pos); return n; }
  box(parent: TransformNode | null, size: V3, pos: V3, color: string, look: Look = 'lit'): Mesh {
    return this.finish(CreateBox('box', { width: size[0], height: size[1], depth: size[2] }, this.scene), parent, pos, color, look);
  }
  /** 立った円柱。top を変えると円すい台になる。横に倒すときは rotation を使う */
  cyl(parent: TransformNode | null, dia: number, height: number, pos: V3, color: string, look: Look = 'lit', o: { top?: number; sides?: number } = {}): Mesh {
    return this.finish(CreateCylinder('cyl', { diameterBottom: dia, diameterTop: o.top ?? dia, height, tessellation: o.sides ?? 16 }, this.scene), parent, pos, color, look);
  }
  ball(parent: TransformNode | null, dia: number, pos: V3, color: string, look: Look = 'lit', scale: V3 = [1, 1, 1]): Mesh {
    const m = this.finish(CreateSphere('ball', { diameter: dia, segments: 6 }, this.scene), parent, pos, color, look); m.scaling.set(...scale); return m;
  }
  ring(parent: TransformNode | null, dia: number, thick: number, pos: V3, color: string, look: Look = 'lit'): Mesh {
    return this.finish(CreateTorus('ring', { diameter: dia, thickness: thick, tessellation: 32 }, this.scene), parent, pos, color, look);
  }
  /** 色を塗り替える。ランプの点滅など、動く物（merge していない物）に使う。毎フレームではなく変わったときだけ呼ぶ */
  paint(m: Mesh, color: string): void {
    const c = Color3.FromHexString(color), n = m.getTotalVertices(), a = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { a[i * 4] = c.r; a[i * 4 + 1] = c.g; a[i * 4 + 2] = c.b; a[i * 4 + 3] = 1; }
    m.setVerticesData(VertexBuffer.ColorKind, a, true); m.hasVertexAlpha = false;
  }
  /** 自分で描く絵。画面の明るさに関係なく見える材質になる。描き直すときは draw を呼ぶ */
  picture(w: number, h: number, draw: Draw): { mat: StandardMaterial; draw: (d: Draw) => void } {
    const t = new DynamicTexture('pic', { width: w, height: h }, this.scene, true), g = t.getContext() as unknown as CanvasRenderingContext2D;
    t.anisotropicFilteringLevel = 4;
    const again = (d: Draw) => { g.clearRect(0, 0, w, h); d(g, w, h); t.update(); }; again(draw);
    const mat = new StandardMaterial('pic', this.scene); mat.disableLighting = true; mat.emissiveTexture = t; return { mat, draw: again };
  }
  /** 絵の板。表は -z 側（rotation で向きを変える）。px は 1 m あたりの画素数 */
  panel(parent: TransformNode | null, w: number, h: number, pos: V3, draw: Draw, px = 512): Mesh & { redraw: (d: Draw) => void } {
    const p = this.picture(Math.round(w * px), Math.round(h * px), draw), m = CreatePlane('panel', { width: w, height: h }, this.scene);
    m.material = p.mat; m.parent = parent; m.position.set(...pos); m.isPickable = false; return Object.assign(m, { redraw: p.draw });
  }
  /** 文字の看板。長い文字は幅に合わせて縮む。\n で改行 */
  sign(parent: TransformNode | null, w: number, h: number, pos: V3, text: string, fg = '#ffffff', bg = '#b3105c'): Mesh { return this.panel(parent, w, h, pos, (g, W, H) => drawSign(g, W, H, text, fg, bg)); }
  /** parent の下の動かない物を材質ごとに 1 つへまとめて固める。以後は動かせない */
  merge(parent: TransformNode): void {
    const chain: TransformNode[] = []; for (let n: TransformNode | null = parent; n; n = n.parent as TransformNode | null) chain.unshift(n);
    for (const n of [...chain, ...parent.getChildTransformNodes(false)]) n.computeWorldMatrix(true);
    const by = new Map<unknown, Mesh[]>();
    for (const m of parent.getChildMeshes(false)) if (m instanceof Mesh && !m.hasInstances) by.set(m.material, [...(by.get(m.material) ?? []), m]);
    for (const list of by.values()) { const m = list.length > 1 ? Mesh.MergeMeshes(list, true, true)! : list[0]; if (list.length > 1) m.setParent(parent); this.freeze(m); }
  }
  freeze(m: AbstractMesh): void { m.isPickable = false; m.computeWorldMatrix(true); m.freezeWorldMatrix(); m.doNotSyncBoundingInfo = true; }
  private finish(m: Mesh, parent: TransformNode | null, pos: V3, color: string, look: Look): Mesh { m.material = this.mats[look]; m.parent = parent; m.position.set(...pos); m.isPickable = false; this.paint(m, color); return m; }
}

/** 地の色・明るい縁・中央の文字 */
export function drawSign(g: CanvasRenderingContext2D, w: number, h: number, text: string, fg: string, bg: string): void {
  g.fillStyle = bg; g.fillRect(0, 0, w, h); const b = Math.max(3, Math.min(w, h) * 0.05); g.strokeStyle = fg; g.lineWidth = b; g.strokeRect(b, b, w - b * 2, h - b * 2);
  const lines = text.split('\n'); let s = (h * 0.62) / lines.length; g.font = `900 ${s}px ${FONT}`;
  const wide = Math.max(...lines.map((l) => g.measureText(l).width)); if (wide > w * 0.88) s *= (w * 0.88) / wide;
  g.font = `900 ${s}px ${FONT}`; g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
  lines.forEach((l, i) => g.fillText(l, w / 2, h / 2 + (i - (lines.length - 1) / 2) * s * 1.2 + s * 0.04));
}
