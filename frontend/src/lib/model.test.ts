import { describe, expect, it } from 'vitest';
import { isSimulatedModel, isStubModel } from './model';

describe('model version checks', () => {
  it('a version that starts with "sim" is a model trained on simulated reviewers', () => {
    expect(isSimulatedModel('sim')).toBe(true);
    expect(isSimulatedModel('sim-v1')).toBe(true);
    expect(isSimulatedModel('simulated-2027')).toBe(true);
  });
  it('anything else is not (failure cases)', () => {
    expect(isSimulatedModel('')).toBe(false);
    expect(isSimulatedModel('stub')).toBe(false);
    expect(isSimulatedModel('v1.0')).toBe(false);
    expect(isSimulatedModel('my-sim-model')).toBe(false);
    expect(isSimulatedModel('Sim-v1')).toBe(false);
  });
  it('a simulated model is not the stand-in "stub", so it never gets the sample-values wording', () => {
    expect(isStubModel('sim-v1')).toBe(false);
  });
});
