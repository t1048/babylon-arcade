import { comingSoon } from './stub.ts';
import type { MachineFactory } from './machine.ts';

export const createCrane: MachineFactory = (ctx) => comingSoon(ctx, { id: 'crane', name: 'クレーン', color: '#2f8fe0', w: 1.4, d: 1.2, h: 2.1 });
