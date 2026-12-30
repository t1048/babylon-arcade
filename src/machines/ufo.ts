import { comingSoon } from './stub.ts';
import type { MachineFactory } from './machine.ts';

export const createUfo: MachineFactory = (ctx) => comingSoon(ctx, { id: 'ufo', name: 'UFO キャッチャー', color: '#ff5fa8', w: 1.4, d: 1.2, h: 2.1 });
