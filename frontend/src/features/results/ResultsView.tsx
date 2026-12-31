import { Link } from 'react-router-dom';
import type { Rate, Results } from '../../api/types';
import { CountUp } from '../../components/CountUp';
import { OutcomeBadge } from '../../components/OutcomeBadge';
import { ERROR_TYPE_LABEL, formatPercent, SECTION_LABEL } from '../../lib/format';

function Metric({
  title,
  big,
  raw,
  note,
  icon,
  testId,
}: {
  title: string;
  big: string;
  raw: string;
  note: string;
  icon: 'caught' | 'alarm' | 'reason' | 'missed';
  testId: string;
}) {
  return (
    <div className="metric card" data-testid={testId}>
      <h3 className="metric__title">
        <MetricIcon kind={icon} />
        {title}
      </h3>
      <p className="metric__big">
        <CountUp text={big} />
      </p>
      <p className="metric__raw">{raw}</p>
      <p className="muted metric__note">{note}</p>
    </div>
  );
}

function MetricIcon({ kind }: { kind: 'caught' | 'alarm' | 'reason' | 'missed' }) {
  const paths = {
    caught: 'M4 10.5l4 4 8-9',
    missed: 'M5 5l10 10M15 5L5 15',
    reason: 'M10 4v7M10 15v.5',
    alarm: 'M5 16V4h9l-2 3.5L14 11H5',
  } as const;
  return (
    <svg width="18" height="18" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[kind]} />
    </svg>
  );
}

/** "50%" from a rate, or "No data" when there was nothing to measure. */
function rateBig(rate: Rate): string {
  return formatPercent(rate.value);
}

export function ResultsView({ results, sessionId }: { results: Results; sessionId: string }) {
  const { catch_rate: catchRate, false_alarm_rate: falseAlarm } = results;
  const firstMissed = results.items.find((i) => i.outcome === 'missed');
  const plantedTotal = catchRate.total;
  const genuineTotal = falseAlarm.total;

  return (
    <>
      <div className="metrics">
        <Metric
          testId="metric-catch"
          title="Catch rate"
          icon="caught"
          big={rateBig(catchRate)}
          raw={`${catchRate.count} of ${catchRate.total}`}
          note="planted errors you flagged on the right part of the summary"
        />
        <Metric
          testId="metric-false-alarm"
          title="False alarm rate"
          icon="alarm"
          big={rateBig(falseAlarm)}
          raw={`${falseAlarm.count} of ${falseAlarm.total}`}
          note="genuine claims you flagged anyway"
        />
        <Metric
          testId="metric-wrong-reason"
          title="Right alarm, wrong reason"
          icon="reason"
          big={String(results.wrong_reason)}
          raw={`${results.wrong_reason} of ${plantedTotal}`}
          note="you flagged a claim with a planted error, but chose the wrong part"
        />
        <Metric
          testId="metric-missed"
          title="Missed"
          icon="missed"
          big={String(results.missed)}
          raw={`${results.missed} of ${plantedTotal}`}
          note="planted errors you approved"
        />
      </div>
      {(plantedTotal === 0 || genuineTotal === 0) && (
        <p className="banner" data-testid="null-rate-note">
          Some rates have nothing to measure in this round (a rate needs at least one claim of that kind), so they show
          “No data”.
        </p>
      )}

      <section className="card by-type" aria-labelledby="by-type-title">
        <h2 className="h2 card__title" id="by-type-title">
          Results by error type
        </h2>
        {results.by_type.length === 0 ? (
          <p className="muted by-type__empty">No planted errors in this round.</p>
        ) : (
          <table className="table table--types" aria-labelledby="by-type-title">
            <thead>
              <tr>
                <th scope="col">Error type</th>
                <th scope="col" className="num">Planted</th>
                <th scope="col" className="num">Caught</th>
                <th scope="col" className="num">Wrong reason</th>
                <th scope="col" className="num">Missed</th>
                <th scope="col">Result</th>
              </tr>
            </thead>
            <tbody>
              {results.by_type.map((t) => {
                const outcome = t.caught === t.planted ? 'caught' : t.missed > 0 ? 'missed' : 'wrong_reason';
                return (
                  <tr key={t.error_type}>
                    <th scope="row" data-label="Error type">
                      {ERROR_TYPE_LABEL[t.error_type]}
                    </th>
                    <td className="num" data-label="Planted">{t.planted}</td>
                    <td className="num" data-label="Caught">{t.caught}</td>
                    <td className="num" data-label="Wrong reason">{t.wrong_reason}</td>
                    <td className="num" data-label="Missed">{t.missed}</td>
                    <td data-label="Result">
                      {t.planted === 0 ? (
                        <span className="muted" data-testid="none-planted-row">
                          No planted errors in this round
                        </span>
                      ) : (
                        <OutcomeBadge outcome={outcome} />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      <section className="card by-type" aria-labelledby="claims-title">
        <h2 className="h2 card__title" id="claims-title">
          Claim by claim
        </h2>
        {firstMissed && (
          <div className="attention" data-testid="replay-callout">
            <p>
              <strong>Start here:</strong> claim {firstMissed.claim_ref} had a planted error that you approved. The
              replay shows what you opened before you decided.
            </p>
            <Link
              className="btn btn--primary btn--sm"
              to={`/replay/${sessionId}/${firstMissed.item_id}?round=${results.round}`}
              aria-label={`Watch the replay of claim ${firstMissed.claim_ref}`}
            >
              Watch the replay
            </Link>
          </div>
        )}
        {results.items.length === 0 ? (
          <p className="muted by-type__empty">No claims in this round.</p>
        ) : (
          <table className="table table--claims" aria-labelledby="claims-title">
            <thead>
              <tr>
                <th scope="col">Claim</th>
                <th scope="col">Planted error</th>
                <th scope="col">Your decision</th>
                <th scope="col">Result</th>
                <th scope="col">Replay</th>
              </tr>
            </thead>
            <tbody>
              {results.items.map((item) => (
                <tr key={item.item_id} className={item.outcome === 'missed' ? 'row--attention' : undefined}>
                  <th scope="row" data-label="Claim">
                    {item.position}. {item.claim_ref}
                  </th>
                  <td data-label="Planted error" className={item.planted ? undefined : 'cell--none'}>
                    {item.planted ? ERROR_TYPE_LABEL[item.planted.error_type] : 'None, genuine claim'}
                  </td>
                  <td data-label="Your decision">
                    {item.decision === 'flag'
                      ? `Flagged: ${item.flagged_field ? SECTION_LABEL[item.flagged_field] : 'no part chosen'}`
                      : 'Approved'}
                  </td>
                  <td data-label="Result">
                    <OutcomeBadge outcome={item.outcome} />
                  </td>
                  <td data-label="Replay">
                    {item.outcome === 'missed' ? (
                      <Link
                        className="btn btn--primary btn--sm"
                        to={`/replay/${sessionId}/${item.item_id}?round=${results.round}`}
                        aria-label={`Watch replay of claim ${item.claim_ref}`}
                      >
                        Watch replay
                      </Link>
                    ) : (
                      <Link to={`/replay/${sessionId}/${item.item_id}?round=${results.round}`} aria-label={`Replay claim ${item.claim_ref}`}>
                        Replay
                      </Link>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
