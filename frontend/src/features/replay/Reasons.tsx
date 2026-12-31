import type { Replay } from '../../api/types';
import { formatEstimate } from '../../lib/format';
import { isSimulatedModel, isStubModel } from '../../lib/model';

/** Marks numbers and reasons from the stand-in model so they never look like real model output. */
function SampleValues() {
  return (
    <span className="sample-tag" data-testid="sample-values">
      Sample values
    </span>
  );
}

/** Why this claim was (or was not) missed. Always worded as "linked with", never "caused". */
export function Reasons({ replay }: { replay: Replay }) {
  const { reasons, miss_probability: p, model_version: version, planted } = replay;
  const sample = isStubModel(version);
  // "this miss" only when it was a miss: a caught claim, or a genuine one, is not a miss.
  const title = replay.outcome === 'missed' ? 'What was linked with this miss' : 'What was linked with this result';
  const max = Math.max(0.0001, ...reasons.map((r) => Math.abs(r.contribution)));

  // A genuine claim has no planted error, so the API sends miss_probability null and no reasons.
  if (!planted) {
    return (
      <section className="card card--pad reasons" aria-labelledby="reasons-title">
        <h2 className="h2" id="reasons-title">
          {title}
        </h2>
        <p className="muted" data-testid="no-planted">
          There was no planted error in this claim, so there is no miss probability or reasons to show.
        </p>
      </section>
    );
  }

  return (
    <section className="card card--pad reasons" aria-labelledby="reasons-title">
      <h2 className="h2" id="reasons-title">
        {title} {sample && <SampleValues />}
      </h2>
      {reasons.length === 0 ? (
        <p className="muted">No reasons are available for this claim.</p>
      ) : (
        <ul className="reasons__list">
          {reasons.map((r) => {
            const toward = r.contribution >= 0;
            return (
              <li key={r.feature}>
                <div className="reasons__label">
                  <span>{r.label}</span>
                  <span className="reasons__sign">
                    {toward ? 'Linked with missing this' : 'Linked with catching this'} ({r.contribution > 0 ? '+' : ''}
                    {r.contribution.toFixed(1)})
                  </span>
                </div>
                <div className="reasons__track" aria-hidden="true">
                  <div
                    className={`reasons__bar ${toward ? 'reasons__bar--miss' : 'reasons__bar--catch'}`}
                    style={{ width: `${(Math.abs(r.contribution) / max) * 100}%` }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {/* 0 is a real probability. Only null hides it (never a truthy check). */}
      {p !== null && (
        <p className="reasons__estimate" data-testid="miss-probability">
          {sample
            ? 'Stand-in estimate (not from a trained model) of how likely a reviewer like this was to miss it: '
            : 'Model estimate of how likely a reviewer like this was to miss it: '}
          <strong>{formatEstimate(p)}</strong>{' '}
          {sample && <SampleValues />}
        </p>
      )}
      {p !== null && isSimulatedModel(version) && (
        <p className="muted reasons__note" data-testid="simulated-note">
          This estimate comes from a model trained on simulated reviewers, not real people.
        </p>
      )}
      <p className="muted reasons__note">
        {sample
          ? 'These come from a simple stand-in rule, not a trained model, and are not proof of why it happened.'
          : 'These are patterns linked with the outcome in a model, not proof of why it happened.'}{' '}
        Model version: {version}.
      </p>
    </section>
  );
}
