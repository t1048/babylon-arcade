import { comingSoon } from './stub.ts';
import type { MachineFactory } from './machine.ts';

export const createRoulette: MachineFactory = (ctx) => comingSoon(ctx, { id: 'roulette', name: 'ルーレット', color: '#8a3b1e', w: 2.2, d: 1.4, h: 0.9, table: true });
