import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api/endpoints';
import { isApiError } from '../api/errors';
import { EmptyState, ErrorState, QueryState } from '../components/QueryState';
import { Round2Reveal } from '../features/round2/Round2Reveal';
import { ResultsView } from '../features/results/ResultsView';
import { resultsFinding } from '../lib/insights';
import { getSession, getTokenFor, setRound, setTeamCode, useSession } from '../session/sessionStore';

export default function Results() {
  const { id = '' } = useParams();
  const [search] = useSearchParams();
  const session = useSession();
  const navigate = useNavigate();
  const stored = session && session.sessionId === id ? session : null;
  const requested = search.get('round');
  const round: 1 | 2 = requested === '2' ? 2 : requested === '1' ? 1 : (stored?.round ?? 1);

  const query = useQuery({
    queryKey: ['results', id, round],
    queryFn: () => api.getResults(id, round),
    enabled: getTokenFor(id) !== null,
  });

  // The server's team_code (possibly null) is the one to trust; keep the saved session in step with it.
  const serverTeam = query.data ? query.data.team_code : undefined;
  useEffect(() => {
    if (serverTeam !== undefined) setTeamCode(serverTeam);
  }, [serverTeam]);

  const roundTwo = useMutation({
    mutationFn: () => api.startRoundTwo(id),
    onSuccess: () => {
      setRound(2);
      void navigate(`/review/${id}`);
    },
  });

  if (getTokenFor(id) === null) {
    return (
      <EmptyState
        title="No session found"
        action={
          <Link className="btn btn--primary" to="/start">
            Start a session
          </Link>
        }
      >
        Results are kept with your session, which lasts while this browser tab is open.
      </EmptyState>
    );
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="h1 page-head__title">Your Round {round} results</h1>
          <p className="muted page-head__sub">
            {stored ? `Reviewer: ${stored.nickname}` : ''}
          </p>
        </div>
        <span className="badge badge--signal" data-testid="early-signal">
          Early signal
        </span>
      </div>

      {getSession()?.round === 2 && (
        <nav className="round-tabs" aria-label="Round">
          <Link to={`/results/${id}?round=1`} aria-current={round === 1 ? 'page' : undefined}>
            Round 1
          </Link>
          <Link to={`/results/${id}?round=2`} aria-current={round === 2 ? 'page' : undefined}>
            Round 2
          </Link>
        </nav>
      )}

      <QueryState
        query={query}
        loadingLabel="Loading your results"
        onError={(e) => {
          if (isApiError(e, 409)) {
            return (
              <ErrorState
                title="Finish the round to see results"
                action={
                  <Link className="btn btn--primary" to={`/review/${id}`}>
                    Back to your claims
                  </Link>
                }
              >
                Results appear once every claim has a decision, so nothing is given away early.
              </ErrorState>
            );
          }
          return undefined;
        }}
      >
        {(results) => {
          const finding = resultsFinding(results);
          return (
          <>
            {round === 2 && <Round2Reveal results={results} />}

            <div className={`finding finding--${finding.kind}`} data-testid="finding">
              <p className="finding__text">{finding.text}</p>
              {finding.kind === 'perfect' && round === 1 && (
                <button
                  type="button"
                  className="btn btn--primary btn--lg"
                  disabled={roundTwo.isPending}
                  onClick={() => roundTwo.mutate()}
                >
                  {roundTwo.isPending ? 'Starting…' : 'Play Round 2'}
                </button>
              )}
            </div>

            <p className="banner" data-testid="early-signal-note">
              <strong>Early signal.</strong> These numbers come from a small set of claims. Treat them as a hint about
              where to look, not a verdict about you.
              {round === 2 && ' Round 2 is built from your Round 1 answers, so it is never used to compare people.'}
            </p>

            <ResultsView results={results} sessionId={id} />

            <div className="next-steps">
              {round === 1 && (
                <div className="card card--pad next-steps__card">
                  <h2 className="h2">Ready for Round 2?</h2>
                  <p className="muted">
                    Round 2 adapts to you: the same kind of claims, chosen using how you did in this round.
                  </p>
                  {roundTwo.isError && (
                    <p className="banner banner--warn" role="alert">
                      Could not start Round 2. Try again in a moment.
                    </p>
                  )}
                  <button
                    type="button"
                    className="btn btn--primary btn--lg"
                    disabled={roundTwo.isPending}
                    onClick={() => roundTwo.mutate()}
                  >
                    {roundTwo.isPending ? 'Starting…' : 'Play Round 2'}
                  </button>
                </div>
              )}
              {results.team_code !== null && (
                <div className="card card--pad next-steps__card">
                  <h2 className="h2">Who covers for whom?</h2>
                  <p className="muted">See which teammate catches what you tend to miss.</p>
                  <Link className="btn btn--lg" to={`/team/${results.team_code}`}>
                    See team pairing
                  </Link>
                </div>
              )}
            </div>
          </>
          );
        }}
      </QueryState>
    </>
  );
}
