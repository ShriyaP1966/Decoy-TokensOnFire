/**
 * The model_version the backend reports while its explanation model is only a stand-in.
 * The exact text is not confirmed yet, so "stub" is a guess. If the backend uses different wording,
 * change it here: it is the only place the app checks.
 */
export const STUB_MODEL_VERSION = 'stub';

export function isStubModel(modelVersion: string): boolean {
  return modelVersion === STUB_MODEL_VERSION;
}

/** A model_version that starts with "sim" is a model trained on simulated reviewers, not on real people. */
export function isSimulatedModel(modelVersion: string): boolean {
  return modelVersion.startsWith('sim');
}
