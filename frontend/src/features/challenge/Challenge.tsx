import { useMutation, useQuery } from '@tanstack/react-query';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/endpoints';
import { isServerUnavailable } from '../../api/errors';
import type { Bill, ChallengeAnswer, DecisionKind, Planted, Section, Summary } from '../../api/types';
import { QueryState } from '../../components/QueryState';
import { SERVER_UNAVAILABLE } from '../../lib/serverStatus';
import { formatDate, formatRupees } from '../../lib/format';
import { moneyImpact, moneySentence } from '../../lib/insights';
import { PlantedWording } from '../../lib/plantedWording';
import { findPlanted, findTotal, markedParts, readAmounts } from '../../lib/summaryText';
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

/** One labelled row. The bill and the summary use the same four labels in the same order. */
function CompareRow({ label, planted, children }: { label: string; planted?: boolean; children: ReactNode }) {
  return (
    <div className="compare__row">
      <dt>{label}</dt>
      <dd>
        {children}
        {planted && (
          <>
            {' '}
            <span className="planted-tag">Planted error</span>
          </>
        )}
      </dd>
    </div>
  );
}

/** Text with the planted part (if any) highlighted. Long dates are display only. */
function MarkedText({ text, range }: { text: string; range: [number, number] | null }) {
  const parts = markedParts(text, range);
  if (parts.length === 0) return <span aria-label="nothing listed">—</span>;
  return (
    <>
      {parts.map((p, i) =>
        p.marked ? (
          <mark key={i} className="planted-mark">
            {p.text}
          </mark>
        ) : (
          <Fragment key={i}>{p.text}</Fragment>
        ),
      )}
    </>
  );
}

function BillColumn({ bill }: { bill: Bill }) {
  return (
    <section className="pane" aria-labelledby="ch-bill">
      <h2 className="h3" id="ch-bill">
        Hospital bill
      </h2>
      <p className="muted pane__meta">
        {bill.claim_ref} · {bill.diagnosis}
      </p>
      <dl className="compare">
        <CompareRow label="Patient">
          {bill.patient.name}, {bill.patient.age}, {bill.patient.gender}
        </CompareRow>
        <CompareRow label="Dates">
          {formatDate(bill.admission_date)} to {formatDate(bill.discharge_date)}
        </CompareRow>
        <CompareRow label="Not covered">{bill.exclusions.length ? bill.exclusions.join(', ') : 'Nothing listed'}</CompareRow>
        <CompareRow label="Total">
          <span className="amount">{formatRupees(bill.total_amount)}</span>
          <span className="compare__detail">
            {bill.line_items.map((i) => `${i.label} ${formatRupees(i.amount)}`).join(' · ')}
          </span>
        </CompareRow>
      </dl>
    </section>
  );
}

function overlaps(a: [number, number] | null, b: [number, number]): boolean {
  return !!a && a[0] < b[1] && a[1] > b[0];
}

/** The summary's amounts: its Total as the big number, every other amount in normal text. */
function SummaryTotal({ summary, planted }: { summary: Summary; planted: Planted | null }) {
  const text = summary.amounts;
  const range = planted?.field === 'amounts' ? findPlanted(text, planted) : null;
  const entries = readAmounts(text);
  const total = findTotal(entries);
  if (!total) {
    // No labelled total to pick out: show the text as written, without guessing which number is the total.
    return <MarkedText text={text} range={range} />;
  }
  const others = entries.filter((e) => e !== total);
  const totalMarked = overlaps(range, total.range);
  return (
    <>
      {totalMarked ? (
        <mark className="planted-mark planted-mark--big">
          <AmountSwap shown={total.amount} truth={planted?.true_value} />
        </mark>
      ) : (
        <span className="amount">{total.amount}</span>
      )}
      {others.length > 0 && (
        <span className="compare__detail">
          {others.map((e, i) => (
            <Fragment key={i}>
              {i > 0 && ' · '}
              {e.label ? `${e.label} ` : ''}
              {overlaps(range, e.range) ? <mark className="planted-mark">{e.amount}</mark> : e.amount}
            </Fragment>
          ))}
        </span>
      )}
    </>
  );
}

/** `planted` is given only after the answer. Before that nothing in the summary is marked. */
function SummaryColumn({ summary, planted }: { summary: Summary; planted: Planted | null }) {
  const rangeFor = (field: Section) => (planted?.field === field ? findPlanted(summary[field], planted) : null);
  return (
    <section className="pane" aria-labelledby="ch-summary">
      <h2 className="h3" id="ch-summary">
        AI summary
      </h2>
      <p className="muted pane__meta">{summary.recommendation}</p>
      <dl className="compare">
        <CompareRow label="Patient" planted={planted?.field === 'patient'}>
          <MarkedText text={summary.patient} range={rangeFor('patient')} />
        </CompareRow>
        <CompareRow label="Dates" planted={planted?.field === 'dates'}>
          <MarkedText text={summary.dates} range={rangeFor('dates')} />
        </CompareRow>
        <CompareRow label="Not covered" planted={planted?.field === 'exclusions'}>
          <MarkedText text={summary.exclusions} range={rangeFor('exclusions')} />
        </CompareRow>
        <CompareRow label="Total" planted={planted?.field === 'amounts'}>
          <SummaryTotal summary={summary} planted={planted} />
        </CompareRow>
      </dl>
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
          <SummaryColumn summary={summary} planted={phase === 'answered' ? (answer?.planted ?? null) : null} />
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
