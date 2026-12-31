/** 起動と、歩く／遊ぶの切り替え */
import { Engine } from '@babylonjs/core/Engines/engine';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Color4 } from '@babylonjs/core/Maths/math.color';
import { Input } from './input.ts';
import { EYE, Player } from './player.ts';
import { Wallet } from './wallet.ts';
import { Sound } from './audio.ts';
import { Ui } from './ui.ts';
import { Physics } from './physics.ts';
import { Kit } from './world/kit.ts';
import { EXCHANGE, Hall, ROOM, SPOTS } from './world/hall.ts';
import type { Machine, MachineFactory, MachineId } from './machines/machine.ts';
import { createSlot } from './machines/slot.ts';
import { createPusher } from './machines/pusher.ts';
import { createUfo } from './machines/ufo.ts';
import { createCrane } from './machines/crane.ts';
import { createRoulette } from './machines/roulette.ts';
import { createSweets } from './machines/sweets.ts';

const FACTORIES: Record<MachineId, MachineFactory> = { slot: createSlot, pusher: createPusher, ufo: createUfo, crane: createCrane, roulette: createRoulette, sweets: createSweets };

const canvas = document.getElementById('view') as HTMLCanvasElement;
const engine = new Engine(canvas, true, { stencil: false, powerPreference: 'high-performance' });
const resize = () => { engine.setHardwareScalingLevel(1 / Math.min(window.devicePixelRatio || 1, 1.5)); engine.resize(); };
resize(); new ResizeObserver(resize).observe(canvas);
const scene = new Scene(engine); scene.clearColor = new Color4(0.1, 0.06, 0.2, 1); scene.skipPointerMovePicking = true;
const cam = new FreeCamera('eye', new Vector3(0, EYE, -3.8), scene); cam.minZ = 0.05; cam.maxZ = 40; cam.inputs.clear();

const input = new Input(canvas), wallet = new Wallet(), sound = new Sound(wallet.volume), ui = new Ui(input, wallet.volume);
const physics = new Physics(scene), kit = new Kit(scene), hall = new Hall(kit, wallet), player = new Player();
const machines = (Object.keys(FACTORIES) as MachineId[]).map((id) => { const s = SPOTS[id], root = kit.node(id, null, [s.x, 0, s.z]); return { m: FACTORIES[id]({ scene, root, kit, wallet, sound, ui, physics }), ...s }; });
player.room = ROOM; player.walls = [...hall.walls, ...machines.flatMap(({ m, x, z }) => (m.walls ?? [m.size]).map((r) => ({ x, z, ...r })))];

type Spot = (typeof machines)[number];
interface Pose { x: number; y: number; z: number; yaw: number; pitch: number; fov: number }
let state: 'title' | 'walk' | 'loading' | 'play' = 'title';
let paused = false; // 設定か攻略を開いている間は台を止める
let settled: { before: number; after: number } | null = null; // 裏に回って精算を済ませた台。戻ったら始め直す
let current: Spot | null = null, target: Spot | 'exchange' | null = null, blend = 0, wasLocked = false;
let side = 0, targetSide = 0; // 遊んでいる面と、近くの面（四方から遊べる台）
let pose: Pose | null = null; // 台を見るカメラ（なめらかに追う）
let medals = wallet.medals; ui.medals(medals);

const setInput = () => { input.releaseAll(); input.enabled = !paused && (state === 'walk' || state === 'play'); input.walking = state === 'walk'; };

// ---- 遊ぶ・やめる ----
async function play(s: Spot, from = 0): Promise<void> {
  if (state !== 'walk') return;
  side = from; wasLocked = !!document.pointerLockElement; input.unlock(); player.stop(); ui.prompt(''); sound.play('button');
  if (s.m.physics && !physics.ready) {
    state = 'loading'; setInput(); ui.toast('読み込み中…', 60);
    try { await physics.load(); ui.toast('準備ができました', 0.8); } catch (e) { console.warn('物理の読み込みに失敗', e); state = 'walk'; setInput(); ui.toast('読み込めませんでした。通信を確かめて、もう一度押してください', 4); return; }
  }
  state = 'play'; current = s; pose = null; settled = null; setInput(); begin(s.m); if (s.m.guide && s.m.guideFirst && firstTime(s.m.id)) ui.openGuide(true);
}
/** その台の攻略をまだ見ていなければ true を返し、見たことを残す。保存できなくても、開いている間は 1 回だけ */
const seen = new Set<string>();
function firstTime(id: string): boolean {
  const key = `babylon-arcade-guide-${id}`; if (seen.has(id)) return false; seen.add(id);
  try { if (localStorage.getItem(key)) return false; localStorage.setItem(key, '1'); } catch { /* 残せなくても遊べる */ } return true;
}
function begin(m: Machine): void { ui.setPlaying(true); ui.guide(m.name, m.guide); ui.help(m.name, m.help); m.enter(side); }
function leave(): void {
  if (state !== 'play' || !current) return;
  if (!settled) current.m.exit(); settled = null; sound.stopLoops(); state = 'walk';
  if (ui.closeGuide()) { paused = false; sound.muteLoops(false); } // 攻略を開いたままページを離れたとき
  setInput(); ui.setPlaying(false); player.stop(); if (wasLocked && !paused) input.lock();
}
/** 裏に回ったまま破棄されると pagehide が来ないので、裏に回った時点で精算する。戻ったら同じ台の始めから続ける */
function onVisibility(): void {
  if (state !== 'play' || !current) return;
  if (document.hidden) { if (settled) return; settled = { before: wallet.medals, after: wallet.medals }; current.m.exit(); sound.stopLoops(); settled.after = wallet.medals; }
  else if (settled) { const n = settled.after - settled.before; settled = null; begin(current.m); ui.toast(`中断したので精算しました${n > 0 ? `（+${n} 枚）` : ''}`); }
}
function act(): void {
  if (state !== 'walk' || !target) return; if (target !== 'exchange') { void play(target, targetSide); return; }
  const n = wallet.exchange(); if (n) { ui.big(`+${n} 枚`, 'win'); sound.play('win'); } else { ui.toast(`メダルが 10 枚未満になったら使えます（いま ${wallet.medals} 枚）`); sound.play('button'); }
}
/** 面 k の向き（90 度 × k）のコサインとサイン。(x, z) を (x*c + z*n, z*c - x*n) へ回す */
const turn = (k: number) => ({ c: [1, 0, -1, 0][k], n: [0, 1, 0, -1][k] });
/** 正面の近くにいて、そちらを向いている台を探す */
function findTarget(): Spot | 'exchange' | null {
  const near = (x: number, z: number, reach: number) => { const dx = x - player.x, dz = z - player.z, l = Math.hypot(dx, dz); return l < reach && (dx * Math.sin(player.yaw) + dz * Math.cos(player.yaw)) / (l || 1) > 0.55 ? l : Infinity; };
  let hit: Spot | 'exchange' | null = null, min = Infinity;
  for (const s of machines) for (let k = 0; k < (s.m.sides ?? 1); k++) {
    // 面 k の正面が -z になる向きへ、人の位置を回して考える
    const { c, n } = turn(k), dx = player.x - s.x, dz = player.z - s.z, px = dx * c - dz * n, pz = dx * n + dz * c, front = -s.m.size.d / 2, inner = s.m.sides ? 0.4 : 0; // 丸い台は斜めにも立てるので、少し内側の点を見る
    if (pz > (s.m.sides ? -Math.abs(px) : front)) continue;
    const x = Math.max(-s.m.size.w * 0.3, Math.min(s.m.size.w * 0.3, px)), z = front + inner, l = near(s.x + x * c + z * n, s.z - x * n + z * c, 1.6 + inner) - inner; if (l < min) { min = l; hit = s; targetSide = k; }
  }
  if (near(EXCHANGE.x + 0.35, EXCHANGE.z, 1.6) < min) hit = 'exchange';
  return hit;
}

// ---- カメラ ----
/** 台の camera.w × h が、文字やボタンに隠れない範囲へ入る距離まで引く */
function playPose(s: Spot): Pose {
  const c = s.m.camera, W = innerWidth, H = innerHeight, i = ui.insets, fov = 0.8, tv = Math.tan(fov / 2), th = (tv * W) / H;
  const { c: cs, n } = turn(side), ox = c.pos[0] - c.target[0], oz = c.pos[2] - c.target[2], dx = ox * cs + oz * n, dy = c.pos[1] - c.target[1], dz = oz * cs - ox * n, len = Math.hypot(dx, dy, dz) || 1;
  const fw = Math.max(0.2, (W - i.l - i.r) / W), fh = Math.max(0.2, (H - i.t - i.b) / H), dist = Math.max(len, c.w / 2 / (th * fw), c.h / 2 / (tv * fh)), k = dist / len;
  return {
    x: s.x + c.target[0] * cs + c.target[2] * n + dx * k, y: Math.min(ROOM.h - 0.15, c.target[1] + dy * k), z: Math.max(0.2 - ROOM.z, s.z + c.target[2] * cs - c.target[0] * n + dz * k), fov,
    // 空いている範囲の中央に target が来るよう、向きをずらす
    yaw: Math.atan2(-dx, -dz) - Math.atan(((i.l - i.r) / W) * th), pitch: Math.atan2(dy, Math.hypot(dx, dz)) + Math.atan(((i.b - i.t) / H) * tv),
  };
}
const mix = (a: Pose, b: Pose, k: number): Pose => { const o = {} as Pose; for (const n of ['x', 'y', 'z', 'yaw', 'pitch', 'fov'] as const) o[n] = a[n] + (n === 'yaw' ? Math.atan2(Math.sin(b[n] - a[n]), Math.cos(b[n] - a[n])) : b[n] - a[n]) * k; return o; }; // 向きは近い側へ回す
function moveCamera(dt: number): void {
  const walk: Pose = { x: player.x, y: EYE, z: player.z, yaw: player.yaw, pitch: player.pitch, fov: innerHeight > innerWidth ? 1.25 : 0.98 };
  if (state === 'play' && current) { const want = playPose(current); pose = pose ? mix(pose, want, 1 - Math.exp(-dt * 7)) : want; }
  blend = Math.max(0, Math.min(1, blend + (state === 'play' ? dt : -dt) / 0.45));
  const p = pose && blend > 0 ? mix(walk, pose, blend * blend * (3 - 2 * blend)) : walk;
  cam.position.set(p.x, p.y, p.z); cam.rotation.set(p.pitch, p.yaw, 0); cam.fov = p.fov;
}

// ---- 毎フレーム ----
function frame(): void {
  const dt = Math.min(0.05, engine.getDeltaTime() / 1000); input.begin(); sound.update();
  if (state === 'walk') {
    player.update(dt, input); target = findTarget();
    ui.prompt(target === null ? '' : target === 'exchange' ? '両替する' : `${target.m.name}で遊ぶ`); if (input.pressed.ok) act();
  } else if (state === 'play' && current && !paused && !settled) {
    if (input.pressed.back) leave();
    else { const m = current.m; m.update(dt, input); if (m.physics) physics.advance(dt, (step) => m.fixedUpdate?.(step)); }
  }
  ui.stick(input.stick); moveCamera(dt);
}
scene.onBeforeRenderObservable.add(frame); engine.runRenderLoop(() => scene.render());

wallet.onChange((kind) => { if (kind === 'volume') { sound.setVolume(wallet.volume); ui.setVolume(wallet.volume); } if (kind !== 'medals') return; ui.medals(wallet.medals, wallet.medals > medals); medals = wallet.medals; });
ui.onStart = () => { sound.start(); ui.closeTitle(); state = 'walk'; setInput(); if (!ui.touch) input.lock(); };
ui.onPrompt = act; ui.onQuit = leave;
ui.onVolume = (v) => wallet.setVolume(v);
ui.onSettings = ui.onGuide = (open) => { paused = open; sound.muteLoops(open); if (open) { input.releaseAll(); input.enabled = false; input.unlock(); } else { setInput(); sound.play('button'); } };
document.addEventListener('visibilitychange', onVisibility);
addEventListener('pagehide', leave); // タブを閉じるとき、賭けの途中を精算する

if (import.meta.env.DEV) {
  Object.assign(window, { game: {
    engine, scene, cam, kit, hall, player, input, wallet, sound, ui, physics, machines, play, leave,
    get state() { return state; }, get current() { return current?.m ?? null; },
    /** 台の前へ移る（確認用）。from は面の番号 */
    goto(id: MachineId, from = 0) { const s = machines.find((v) => v.m.id === id)!, { c, n } = turn(from), r = s.m.size.d / 2 + 0.9; player.x = s.x - r * n; player.z = s.z - r * c; player.yaw = Math.atan2(n, c); player.pitch = 0.05; },
  } });
}
export type { Machine };
