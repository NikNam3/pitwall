import { BATTLE, BATTLE_CONFIG } from '@pitwall/analysis';
import { carId, unknown, type BattleCard } from '@pitwall/domain';
import { describe, expect, it } from 'vitest';
import type { TopicBinding } from '../../../src/features/feature.ts';
import { FEATURES } from '../../../src/features/index.generated.ts';
import battle from '../../../src/features/battle/register.ts';

const card = (n: number): BattleCard => ({
  carId: carId(n),
  ahead: unknown('notApplicable'),
  behind: unknown('notApplicable'),
  drs: { enabled: true },
});

describe('battle feature', () => {
  it('registers the battle calculator, its config and the topic battle.cards', () => {
    expect(battle.name).toBe('battle');
    expect(battle.calculators.map((c) => c.id)).toEqual([BATTLE]);
    expect(battle.config).toEqual([BATTLE_CONFIG]);
    expect(battle.topics.map((t) => t.topic)).toEqual(['battle.cards']);
  });

  it("every calculator battle reads (the pass curve's refined outputs included, simulator switch Task H) is registered by a feature (C63)", () => {
    const read = battle.calculators[0]!.reads.flatMap((d) => (typeof d === 'object' ? [d.calculator] : []));
    const registered = new Set(FEATURES.flatMap((f) => f.calculators.map((c) => c.id)));
    for (const id of read) expect(registered.has(id), id).toBe(true);
    expect(battle.calculators[0]!.reads).toContain('decisions');
  });

  it('select returns the card for params.carId and undefined for an unknown car', () => {
    const binding = battle.topics[0] as Extract<TopicBinding, { from: string }>;
    expect(binding.from).toBe(BATTLE);
    const out = { 0: card(0), 1: card(1) };
    expect(binding.select?.(out, { carId: 1 })).toEqual(card(1));
    expect(binding.select?.(out, { carId: 7 })).toBeUndefined();
    expect(binding.select?.(out, {})).toBeUndefined();
  });
});
