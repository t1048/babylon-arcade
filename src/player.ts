/** 店内を歩く人。壁と筐体は上から見た矩形で、めり込んだ分だけ押し戻す */
import type { Input } from './input.ts';
/** 中心と幅・奥行き（回転なし） */
export interface Rect { x: number; z: number; w: number; d: number }
export const EYE = 1.6;
const RADIUS = 0.3, SPEED = 2.8;

export class Player {
  x = 0; z = -3.8; yaw = 0; pitch = 0.02;
  private vx = 0; private vz = 0;
  walls: Rect[] = [];
  /** 店の内側の広さ（中心から壁まで） */
  room = { x: 7, z: 5 };

  update(dt: number, input: Input): void {
    this.yaw += input.look.x; this.yaw = Math.atan2(Math.sin(this.yaw), Math.cos(this.yaw));
    this.pitch = Math.max(-1.2, Math.min(1.2, this.pitch + input.look.y));
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw), m = input.move, k = 1 - Math.exp(-dt * 14);
    this.vx += ((m.x * c + m.y * s) * SPEED - this.vx) * k; this.vz += ((m.y * c - m.x * s) * SPEED - this.vz) * k;
    this.x += this.vx * dt; this.z += this.vz * dt; this.collide();
  }
  stop(): void { this.vx = this.vz = 0; }
  private collide(): void {
    for (let i = 0; i < 2; i++) {
      for (const r of this.walls) {
        const hw = r.w / 2, hd = r.d / 2, dx = this.x - r.x, dz = this.z - r.z;
        const cx = Math.max(-hw, Math.min(hw, dx)), cz = Math.max(-hd, Math.min(hd, dz)), ex = dx - cx, ez = dz - cz, l = Math.hypot(ex, ez);
        if (l >= RADIUS) continue;
        if (l > 1e-5) { this.x += (ex / l) * (RADIUS - l); this.z += (ez / l) * (RADIUS - l); }
        // 中に入ってしまったときは、近い辺から出す
        else if (hw - Math.abs(dx) < hd - Math.abs(dz)) this.x = r.x + Math.sign(dx || 1) * (hw + RADIUS);
        else this.z = r.z + Math.sign(dz || -1) * (hd + RADIUS);
      }
      this.x = Math.max(RADIUS - this.room.x, Math.min(this.room.x - RADIUS, this.x)); this.z = Math.max(RADIUS - this.room.z, Math.min(this.room.z - RADIUS, this.z));
    }
  }
}
