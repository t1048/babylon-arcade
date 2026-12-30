/** 「準備中」の台。中身ができた台からこれを使わなくする */
import type { Machine, MachineCtx, MachineId } from './machine.ts';
export function comingSoon({ root, kit, ui, sound }: MachineCtx, o: { id: MachineId; name: string; color: string; w: number; d: number; h: number; table?: boolean }): Machine {
  const b = kit.node('body', root), { w, d, h } = o;
  if (o.table) { kit.box(b, [w, h, d], [0, h / 2, 0], o.color); kit.box(b, [w + 0.06, 0.06, d + 0.06], [0, h, 0], '#ffc928'); kit.box(b, [w - 0.1, 0.02, d - 0.1], [0, h + 0.03, 0], '#14703c'); }
  else {
    kit.box(b, [w, 0.8, d], [0, 0.4, 0], o.color); kit.box(b, [w, 0.3, d], [0, h - 0.15, 0], o.color); kit.box(b, [w - 0.05, h - 1.1, 0.04], [0, 0.8 + (h - 1.1) / 2, d / 2 - 0.02], '#ffe9f5');
    for (const x of [-1, 1]) for (const z of [-1, 1]) kit.box(b, [0.06, h - 1.1, 0.06], [x * (w / 2 - 0.03), 0.8 + (h - 1.1) / 2, z * (d / 2 - 0.03)], '#d8dde8');
    kit.box(b, [w - 0.1, h - 1.1, 0.01], [0, 0.8 + (h - 1.1) / 2, -d / 2 + 0.02], '#bfefff', 'glass');
  }
  kit.sign(b, Math.min(w, 1.3) * 0.94, 0.26, [0, o.table ? h * 0.6 : h - 0.15, -d / 2 - 0.006], o.name, '#ffe14d', '#7a1466'); kit.sign(b, 0.7, 0.26, [0, o.table ? h * 0.25 : 0.45, -d / 2 - 0.006], '準備中', '#ffffff', '#3a2370'); kit.merge(b);
  return {
    id: o.id, name: o.name, size: { w, d }, help: [['決定', '（準備中）']],
    camera: { pos: [0, o.table ? 2.3 : 1.75, -d / 2 - 1.3], target: [0, o.table ? h : 1.2, 0], w: w + 0.1, h: 1.3 },
    enter() { ui.big('準備中', 'info'); },
    update(_dt, input) { if (input.pressed.ok) { sound.play('button'); ui.toast('この台は準備中です'); } },
    exit() {},
  };
}
