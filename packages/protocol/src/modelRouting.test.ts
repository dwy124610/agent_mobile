import { expect, test } from 'bun:test';
import { modelComparison, planModelArguments } from './modelRouting';

test('explicit choice replaces old flags without touching other flags or positional arguments', () => {
  const plan = planModelArguments('agy', ['--mode','plan','--model=old','-m','older','--','--model=literal'], 'gemini-4-neon-high', 'profile');
  expect(plan.args).toEqual(['--mode','plan','--model','gemini-4-neon-high','--','--model=literal']);
  expect(plan.model).toEqual({ requested: 'gemini-4-neon-high', configured:'gemini-4-neon-high', source:'explicit' });
  expect(planModelArguments('agy', ['--model', 'given'], undefined, 'profile').model.configured).toBe('given');
  expect(planModelArguments('agy', [], undefined, 'profile').model.configured).toBe('profile');
  expect(planModelArguments('agy', []).model.configured).toBeUndefined();
  expect(planModelArguments('codex', ['resume','xyz'], 'gpt-5').args).toEqual(['-m','gpt-5','resume','xyz']);
  expect(planModelArguments('agy', [], '--flag').invalid).toBe(true);
  expect(planModelArguments('claude', [], 'sonnet[1m]').model.configured).toBe('sonnet[1m]');
  expect(planModelArguments('agy', ['--model','--mode','plan']).invalid).toBe(true);
});

test('provider evidence never inferred and aliases differ from a proven fallback', () => {
  const target = { configured:'claude-sonnet-4-6', source:'explicit' as const };
  const proof = { id:'claude-opus-4-6', observedAt:1, evidence:'provider-response' as const };
  expect(modelComparison('claude', target)).toBe('unverified');
  expect(modelComparison('claude', { ...target, confirmed:proof })).toBe('mismatch');
  expect(modelComparison('claude', { ...target, configured:'opus', confirmed:proof })).toBe('unverified');
  expect(modelComparison('claude', { ...target, configured:proof.id, confirmed:proof })).toBe('match');
});
