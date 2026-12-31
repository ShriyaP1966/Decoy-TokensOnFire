import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/endpoints';
import { isServerUnavailable } from '../../api/errors';
import type { Bill, ChallengeAnswer, DecisionKind, Summary } from '../../api/types';
import { QueryState } from '../../components/QueryState';
import { SERVER_UNAVAILABLE } from '../../lib/serverStatus';
import { formatDate, formatRupees, splitAmount } from '../../lib/format';
import { moneyImpact, moneySentence } from '../../lib/insights';
import { PlantedWording } from '../../lib/plantedWording';
import { useCountdown } from '../../lib/hooks';
import { AmountSwap } from './AmountSwap';

/** The length of the homepage challenge. */
export const CHALLENGE_SECONDS = 5;

type Phase = 'ready' | 'running' | 'answered';

export function Challenge() {
  const query = useQuery({ queryKey: ['challenge'], queryFn: api.getChallenge });
  return (
    <QueryState query={query} loadingLabel="Loading a sample claim">
      {(c) => <ChallengeCard challengeId={c.challenge_id} bill={c.bill} summary={c.summary} />}
    </QueryState>
  );
}

function BillColumn({ bill }: { bill: Bill }) {
  return (
    <section className="pane" aria-labelledby="ch-bill">
      <h2 className="h3" id="ch-bill">
        Hospital bill
      </h2>
      <div className="pane__lines">
        <div>{bill.claim_ref}</div>
        <div>
          {bill.patient.name}, {bill.patient.age}, {bill.patient.gender}
        </div>
        <div>{bill.diagnosis}</div>
        <div>
          {formatDate(bill.admission_date)} to {formatDate(bill.discharge_date)}
        </div>
        <div>{bill.exclusions.length ? `Not covered: ${bill.exclusions.join('; ')}` : 'No exclusions'}</div>
      </div>
      <div className="amount-row">
        <span className="muted">Total</span>
        <span className="amount">{formatRupees(bill.total_amount)}</span>
      </div>
    </section>
  );
}

function SummaryColumn({ summary, truth, highlight }: { summary: Summary; truth?: string; highlight: boolean }) {
  const { before, amount, after } = splitAmount(summary.amounts);
  return (
    <section className="pane" aria-labelledby="ch-summary">
      <h2 className="h3" id="ch-summary">
        AI summary
      </h2>
      <div className="pane__lines">
        <div>{summary.patient}</div>
        <div>{summary.dates}</div>
        <div>{summary.exclusions}</div>
        <div>{summary.recommendation}</div>
      </div>
      <div className="amount-row">
        <span className="muted">{before || 'Total'}</span>
        {amount ? (
          <span className={highlight ? 'planted-mark' : undefined}>
            <AmountSwap shown={amount} truth={truth} />
          </span>
        ) : (
          <span className="amount">{summary.amounts}</span>
        )}
        {after && <span className="muted">{after}</span>}
        {highlight && <span className="planted-tag">Planted error</span>}
      </div>
    </section>
  );
}

function ResultMessage({ answer, bill }: { answer: ChallengeAnswer; bill: Bill }) {
  const p = answer.planted;
  if (!p) {
    return answer.correct ? (
      <p className="result result--caught">
        <strong>Correct.</strong> This summary matched the bill, so approving was right.
      </p>
    ) : (
      <p className="result result--missed">
        <strong>False alarm.</strong> This summary matched the bill.
      </p>
    );
  }
  // Only for a missed amount error, and only when the figure can be read exactly.
  const impact = answer.correct ? null : moneyImpact(bill, p);
  return answer.correct ? (
    <p className="result result--caught">
      <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M4 10.5l4 4 8-9" /></svg>
      <span>
        <strong>Caught.</strong> <PlantedWording planted={p} joiner=" but " />
      </span>
    </p>
  ) : (
    <p className="result result--missed">
      <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M5 5l10 10M15 5L5 15" /></svg>
      <span>
        <strong>Missed.</strong> <PlantedWording planted={p} joiner=" but " />
        {impact && (
          <span className="result__money" data-testid="money-impact">
            {moneySentence(impact)}
          </span>
        )}
      </span>
    </p>
  );
}

/** Shapes only: a blurred stand-in for the bill and summary. It holds none of the real values. */
function GhostPane() {
  return (
    <div className="pane ghost-pane">
      <div className="ghost-line ghost-line--title" />
      <div className="ghost-line" style={{ width: '58%' }} />
      <div className="ghost-line" style={{ width: '82%' }} />
      <div className="ghost-line" style={{ width: '64%' }} />
      <div className="ghost-line" style={{ width: '76%' }} />
      <div className="ghost-line ghost-line--amount" />
    </div>
  );
}

function ChallengeCard({ challengeId, bill, summary }: { challengeId: string; bill: Bill; summary: Summary }) {
  const [phase, setPhase] = useState<Phase>('ready');
  const [answer, setAnswer] = useState<ChallengeAnswer | null>(null);
  const [lastDecision, setLastDecision] = useState<DecisionKind | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  const { remainingMs, expired } = useCountdown(phase === 'running', CHALLENGE_SECONDS * 1000);

  const mutation = useMutation({
    mutationFn: (decision: DecisionKind) => api.answerChallenge(challengeId, decision),
    onSuccess: (a) => {
      setAnswer(a);
      setPhase('answered');
    },
  });

  useEffect(() => {
    if (phase === 'answered') resultRef.current?.focus();
  }, [phase]);

  function decide(d: DecisionKind) {
    if (mutation.isPending) return; // no double submits
    setLastDecision(d);
    mutation.mutate(d);
  }

  function reset() {
    mutation.reset();
    setAnswer(null);
    setLastDecision(null);
    setPhase('ready');
  }

  const fraction = phase === 'running' ? remainingMs / (CHALLENGE_SECONDS * 1000) : phase === 'ready' ? 1 : 0;
  const showContent = phase !== 'ready';
  const statusText =
    phase === 'ready'
      ? `You will have ${CHALLENGE_SECONDS} seconds. Press Start when you are ready.`
      : phase === 'running'
        ? expired
          ? 'Time is up. You can still answer.'
          : `You have ${CHALLENGE_SECONDS} seconds. Does the summary match the bill?`
        : '';

  return (
    <div className="challenge card" data-testid="challenge">
      <div className="timer" aria-hidden="true">
        <div className="timer__fill" style={{ transform: `scaleX(${fraction})` }} />
      </div>

      {showContent ? (
        <div className="challenge__panes">
          <BillColumn bill={bill} />
          <SummaryColumn
            summary={summary}
            truth={answer?.planted?.true_value}
            highlight={phase === 'answered' && !!answer?.planted}
          />
        </div>
      ) : (
        <div className="challenge__ghost" data-testid="challenge-cover">
          <div className="challenge__panes challenge__panes--ghost" aria-hidden="true">
            <GhostPane />
            <GhostPane />
          </div>
          <div className="challenge__overlay">
            <h2 className="h2">A hospital bill and an AI summary of it</h2>
            <p className="muted">
              Press Start. Both appear for {CHALLENGE_SECONDS} seconds. Decide whether to approve the summary or flag
              a problem.
            </p>
          </div>
        </div>
      )}

      <div className="challenge__bar">
        {phase !== 'answered' && (
          <p className="challenge__prompt" role="status" data-testid="challenge-status">
            {statusText}
          </p>
        )}
        {phase === 'answered' && answer && (
          <div className="challenge__result" ref={resultRef} tabIndex={-1} role="status" data-testid="challenge-result">
            <ResultMessage answer={answer} bill={bill} />
          </div>
        )}

        {phase === 'ready' && (
          <button type="button" className="btn btn--primary btn--lg" onClick={() => setPhase('running')}>
            Start
          </button>
        )}
        {phase === 'running' && (
          <div className="challenge__actions">
            <button type="button" className="btn" disabled={mutation.isPending} onClick={() => decide('flag')}>
              Flag a problem
            </button>
            <button type="button" className="btn btn--primary" disabled={mutation.isPending} onClick={() => decide('approve')}>
              Approve
            </button>
          </div>
        )}
        {phase === 'answered' && (
          <div className="challenge__actions">
            <button type="button" className="btn" onClick={reset}>
              Try again
            </button>
            <Link className="btn btn--primary" to="/start">
              Play the real thing
            </Link>
          </div>
        )}
      </div>

      {mutation.isError && (
        <div className="banner banner--warn challenge__error" role="alert">
          <span>
            {isServerUnavailable(mutation.error)
              ? `${SERVER_UNAVAILABLE} Your answer was not saved yet.`
              : 'Your answer was not saved. Check your connection and try again.'}
          </span>{' '}
          <button type="button" className="btn btn--ghost" onClick={() => lastDecision && decide(lastDecision)}>
            Retry
          </button>
        </div>
      )}
    </div>
  );
}
