import { comingSoon } from './stub.ts';
import type { MachineFactory } from './machine.ts';

export const createPusher: MachineFactory = (ctx) => comingSoon(ctx, { id: 'pusher', name: 'コインプッシャー', color: '#e08a1e', w: 1.6, d: 1.3, h: 2.1 });
