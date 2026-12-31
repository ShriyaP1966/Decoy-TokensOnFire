import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api/endpoints';
import { isApiError } from '../api/errors';
import type { Pairs } from '../api/types';
import { ERROR_TYPES } from '../api/types';
import { EmptyState, ErrorState, QueryState } from '../components/QueryState';
import { PairShields } from '../features/pairing/PairShields';
import { Shield } from '../features/pairing/Shield';
import { coverageFromTypes, listWords, summarisePair } from '../features/pairing/pairingModel';
import { ERROR_TYPE_LABEL, formatRate } from '../lib/format';
import { teamInsight, type TeamInsight } from '../lib/insights';
import { displayNames } from '../lib/reviewerNames';
import { TEAM_CODE_PATTERN } from '../lib/validation';

const label = (types: readonly (typeof ERROR_TYPES)[number][]) => listWords(types.map((t) => ERROR_TYPE_LABEL[t]));

export default function Team() {
  const { code = '' } = useParams();
  const valid = TEAM_CODE_PATTERN.test(code);
  const query = useQuery({
    queryKey: ['pairs', code],
    queryFn: () => api.getPairs(code),
    enabled: valid,
  });

  return (
    <>
      <div className="page-head">
        <div>
          <p className="eyebrow">Manager view</p>
          <h1 className="h1 page-head__title">Team coverage</h1>
          <p className="muted page-head__sub">Team code {code}</p>
        </div>
        <span className="badge badge--signal">Early signal</span>
      </div>

      {!valid ? (
        <ErrorState title="That is not a team code">A team code is 4 to 12 letters or numbers.</ErrorState>
      ) : (
        <QueryState
          query={query}
          loadingLabel="Loading your team"
          onError={(e) =>
            isApiError(e, 422) ? (
              <ErrorState title="That is not a team code">A team code is 4 to 12 letters or numbers.</ErrorState>
            ) : isApiError(e, 404) ? (
              <ErrorState
                title="No team with that code"
                action={
                  <Link className="btn btn--primary" to="/start">
                    Start a session
                  </Link>
                }
              >
                Nobody has joined a team with this code yet. Check the code with your teammates.
              </ErrorState>
            ) : undefined
          }
        >
          {(pairs) => <TeamBody code={code} pairs={pairs} />}
        </QueryState>
      )}
    </>
  );
}

function GapHeadline({ insight }: { insight: TeamInsight }) {
  const icon =
    insight.tone === 'ok' ? 'M4 10.5l4 4 8-9' : insight.tone === 'waiting' || insight.tone === 'empty' ? 'M10 5v5l3 2' : 'M10 4v7M10 15v.5';
  return (
    <div className={`gap gap--${insight.tone}`} data-testid="team-gap" data-tone={insight.tone}>
      <svg width="28" height="28" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d={icon} />
      </svg>
      <p className="gap__text">{insight.text}</p>
    </div>
  );
}

function Grid({ pairs, insight }: { pairs: Pairs; insight: TeamInsight }) {
  const names = displayNames(pairs.reviewers);
  return (
    <section className="card coverage" aria-labelledby="who-title">
      <h2 className="h2 card__title" id="who-title">
        Who caught what
      </h2>
      <table className="table grid" aria-labelledby="who-title">
        <thead>
          <tr>
            <th scope="col">Reviewer</th>
            {ERROR_TYPES.map((t) => (
              <th scope="col" key={t}>
                {ERROR_TYPE_LABEL[t]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {pairs.reviewers.map((r) => (
            <tr key={r.reviewer_id}>
              <th scope="row" data-label="Reviewer">
                {names.get(r.reviewer_id) ?? r.nickname}
              </th>
              {ERROR_TYPES.map((t) => {
                const caught = r.caught_types.includes(t);
                return (
                  <td key={t} data-label={ERROR_TYPE_LABEL[t]} className={caught ? 'cell cell--yes' : 'cell cell--no'}>
                    <span className="cell__mark" aria-hidden="true">
                      {caught ? '✓' : '—'}
                    </span>{' '}
                    {caught ? 'Caught' : 'Not caught'}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" data-label="Reviewer">
              Team
            </th>
            {ERROR_TYPES.map((t) => {
              const n = insight.catchers[t].length;
              return (
                <td key={t} data-label={ERROR_TYPE_LABEL[t]} className={n === 0 ? 'cell cell--gap' : n === 1 ? 'cell cell--thin' : 'cell cell--yes'}>
                  {n === 0 ? 'Uncovered' : n === 1 ? `Only ${insight.catchers[t][0]}` : `${n} reviewers`}
                </td>
              );
            })}
          </tr>
        </tfoot>
      </table>
    </section>
  );
}

function TeamBody({ code, pairs }: { code: string; pairs: Pairs }) {
  const { reviewers, best_pair: best } = pairs;

  if (reviewers.length === 0) {
    return (
      <>
        <GapHeadline insight={teamInsight(pairs)} />
        <EmptyState
          title="Nobody has finished Round 1 yet"
          action={
            <Link className="btn btn--primary" to="/start">
              Play Round 1
            </Link>
          }
        >
          Pairing needs finished reviewers. Once two teammates have finished Round 1 with code {code}, you will see who
          covers for whom.
        </EmptyState>
      </>
    );
  }

  const insight = teamInsight(pairs);
  return (
    <>
      <GapHeadline insight={insight} />
      <Grid pairs={pairs} insight={insight} />

      {insight.uncovered.length > 0 && reviewers.length > 1 && (
        <section className="card card--pad uncovered" data-testid="team-uncovered" aria-labelledby="unc-title">
          <h2 className="h2" id="unc-title">
            Not covered by anyone
          </h2>
          <ul className="uncovered__list">
            {insight.uncovered.map((t) => (
              <li key={t}>{ERROR_TYPE_LABEL[t]}</li>
            ))}
          </ul>
          <p className="muted">
            No reviewer on this team caught {label(insight.uncovered)}. A teammate who does would close the gap.
          </p>
        </section>
      )}

      {best ? <PairBody pairs={pairs} /> : <WaitingBody code={code} pairs={pairs} />}
    </>
  );
}

function WaitingBody({ code, pairs }: { code: string; pairs: Pairs }) {
  const only = pairs.reviewers[0];
  return (
    <section className="card card--pad waiting" data-testid="waiting">
      <div className="waiting__shield">
        {only && <Shield coverage={coverageFromTypes(only.caught_types)} name={`${only.nickname}'s shield`} />}
      </div>
      <div className="waiting__text">
        <h2 className="h2">Waiting for a second reviewer</h2>
        <p className="lede">
          {pairs.reviewers.length} reviewer{pairs.reviewers.length === 1 ? ' has' : 's have'} finished Round 1 so far. A
          pair needs two. Share the team code <strong>{code}</strong> so a teammate can join.
        </p>
        {only && (
          <p>
            {only.nickname} caught: {only.caught_types.length ? label(only.caught_types) : 'nothing yet'}.
          </p>
        )}
      </div>
    </section>
  );
}

function PairBody({ pairs }: { pairs: Pairs }) {
  const best = pairs.best_pair;
  if (!best) return null;
  const s = summarisePair(pairs, best);
  return (
    <section className="card card--pad pairing" aria-labelledby="pair-title">
      <h2 className="h2" id="pair-title">
        Best pair: {s.nameA} and {s.nameB}
      </h2>
      <p className="lede pairing__score" data-testid="pair-coverage">
        Together they cover {formatRate(best.coverage).replace(/^(\d+) of (\d+)/, '$1 of $2 error types')}.
      </p>

      <PairShields summary={s} />

      <ul className="pairing__words" data-testid="pair-words">
        <li>
          <strong>{s.nameA}</strong> covers {label(ERROR_TYPES.filter((t) => s.a[t]))}.
        </li>
        <li>
          <strong>{s.nameB}</strong> covers {label(ERROR_TYPES.filter((t) => s.b[t]))}.
        </li>
        {s.both.length > 0 && <li>Both cover {label(s.both)}.</li>}
        {s.onlyA.length > 0 && (
          <li>
            Only {s.nameA} covers {label(s.onlyA)}, so {s.nameB} relies on {s.nameA} for that.
          </li>
        )}
        {s.onlyB.length > 0 && (
          <li>
            Only {s.nameB} covers {label(s.onlyB)}, so {s.nameA} relies on {s.nameB} for that.
          </li>
        )}
      </ul>

      {s.uncovered.length > 0 && (
        <p className="banner banner--warn" role="note" data-testid="uncovered">
          <strong>Gap:</strong> nobody in this pair caught {label(s.uncovered)}. A third reviewer could close it.
        </p>
      )}
    </section>
  );
}
