import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/endpoints';
import { ApiError, isServerUnavailable } from '../../api/errors';
import type { DecisionKind, ReviewItem, Section } from '../../api/types';
import { SECTIONS } from '../../api/types';
import { useOnline } from '../../lib/hooks';
import { SECTION_LABEL } from '../../lib/format';
import { showDates } from '../../lib/summaryText';
import { SERVER_UNAVAILABLE } from '../../lib/serverStatus';
import { setRound } from '../../session/sessionStore';
import { BirdLogo } from '../../components/BirdLogo';
import { BillPanel } from './BillPanel';
import { FlagPicker } from './FlagPicker';
import { useEventRecorder } from './useEventRecorder';

/** How long a decision waits for the event upload before going ahead without it. */
export const FLUSH_TIMEOUT_MS = 1500;

interface ReviewScreenProps {
  sessionId: string;
  item: ReviewItem;
}

export function ReviewScreen({ sessionId, item }: ReviewScreenProps) {
  const { summary, bill } = item;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const online = useOnline();
  const recorder = useEventRecorder(sessionId, item.item_id);
  const [flagging, setFlagging] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The decision that could not be saved yet, so "Try again" sends exactly that one. */
  const [retry, setRetry] = useState<{ decision: DecisionKind; field?: Section } | null>(null);
  const submittingRef = useRef(false);
  const scrolledRef = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Keep the saved round in step with what the server says.
  useEffect(() => setRound(item.round), [item.round]);

  // Each new claim: move focus to its heading so keyboard and screen reader users start at the top.
  useEffect(() => {
    headingRef.current?.focus();
  }, [item.item_id]);

  // summary_scrolled: once per claim, the first time the page or the summary is scrolled.
  useEffect(() => {
    const onScroll = () => {
      if (scrolledRef.current) return;
      scrolledRef.current = true;
      recorder.record('summary_scrolled');
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [recorder]);

  async function decide(decision: DecisionKind, field?: Section) {
    if (submittingRef.current) return; // never submit twice
    submittingRef.current = true;
    setSubmitting(true);
    setError(null);
    setRetry(null);

    // decision_made is recorded once per claim, at a fixed time: pressing "Try again" sends the same event again
    // (the server ignores a copy it already has), never a second one with a new time.
    const decidedAt = recorder.recordDecisionMade();
    // A slow event upload must never hold up the decision.
    await recorder.flushWithin(FLUSH_TIMEOUT_MS);

    // The server only takes a claim's events until its decision is saved. If the events could not get through
    // because the server is unreachable, send nothing yet: they stay saved, and "Try again" sends them first.
    if (recorder.blockedByOutage()) {
      fail(true, decision, field);
      return;
    }

    try {
      const result = await api.recordDecision(sessionId, item.item_id, decision, decidedAt, field);
      recorder.forget();
      if (result.remaining === 0) {
        void navigate(`/results/${sessionId}?round=${item.round}`, { replace: true });
      } else {
        await moveOn();
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        // Already recorded (for example, a retry after a lost response). Move on to the current claim.
        recorder.forget();
        await moveOn();
        return;
      }
      fail(isServerUnavailable(e), decision, field);
    }
  }

  /**
   * Ask the server for the next claim. This claim stays on screen, with its buttons off, until that claim
   * replaces it: it is decided, so it must not be answerable again, and nothing more is sent for it.
   * Only if the server did not give a different claim (the same one is still current, or it could not be asked) are
   * the buttons turned back on.
   */
  async function moveOn() {
    await queryClient.invalidateQueries({ queryKey: ['next', sessionId] });
    const next = queryClient.getQueryData<{ item?: { item_id: string } | null }>(['next', sessionId]);
    const nextId = next?.item?.item_id;
    if (nextId === undefined || nextId === item.item_id) release();
  }

  /** Nothing is lost: the claim stays on screen and "Try again" sends the same decision. */
  function fail(unavailable: boolean, decision: DecisionKind, field?: Section) {
    setError(
      unavailable
        ? `${SERVER_UNAVAILABLE} Your decision was not saved yet. Try again in a moment.`
        : 'Your decision was not saved. Check your connection and try again.',
    );
    setRetry(field ? { decision, field } : { decision });
    release();
  }

  /** Allow another decision (used after a failure, or if the same claim is still showing). */
  function release() {
    submittingRef.current = false;
    setSubmitting(false);
  }

  return (
    <div className="review" data-testid="review-screen">
      {!online && (
        <p className="banner banner--warn" role="status" data-testid="offline-banner">
          You are offline. You can keep reading, but your decision cannot be saved until you reconnect.
        </p>
      )}

      {item.round === 2 && (
        <p className="adapt-note" data-testid="adapts-note">
          <BirdLogo size={26} />
          This round adapts to you.
        </p>
      )}

      <header className="review__head">
        <div>
          <p className="eyebrow">Reference {bill.claim_ref}</p>
          <h1 className="h1 review__title" tabIndex={-1} ref={headingRef}>
            Claim {item.position} of {item.total}
          </h1>
        </div>
        <div
          className="progress"
          role="progressbar"
          aria-label={`Claim ${item.position} of ${item.total}`}
          aria-valuemin={0}
          aria-valuemax={item.total}
          aria-valuenow={item.position - 1}
          aria-valuetext={`${item.position - 1} of ${item.total} claims done`}
        >
          <div className="progress__fill" style={{ width: `${((item.position - 1) / item.total) * 100}%` }} />
        </div>
      </header>

      <div className="review__grid">
        <section className="card summary" aria-labelledby="summary-title" onWheel={() => {
          if (!scrolledRef.current) {
            scrolledRef.current = true;
            recorder.record('summary_scrolled');
          }
        }}>
          <h2 className="h2" id="summary-title">
            AI summary
          </h2>
          <dl className="summary__list">
            {SECTIONS.map((s) => (
              <div className="summary__row" key={s}>
                <dt>{SECTION_LABEL[s]}</dt>
                <dd>{showDates(summary[s])}</dd>
              </div>
            ))}
            <div className="summary__row summary__row--rec">
              <dt>Recommendation</dt>
              <dd>{summary.recommendation}</dd>
            </div>
          </dl>
        </section>

        <BillPanel
          bill={bill}
          onBillOpened={() => recorder.record('bill_opened')}
          onSectionOpened={(s) => recorder.record('section_opened', s)}
        />
      </div>

      <div className={`decide${flagging ? '' : ' decide--bar'}`} aria-live="polite">
        {error && (
          <div className="banner banner--warn" role="alert" data-testid="decision-error">
            <span>{error}</span>
            {retry && (
              <>
                {' '}
                <button
                  type="button"
                  className="btn btn--ghost"
                  disabled={submitting}
                  onClick={() => void decide(retry.decision, retry.field)}
                >
                  Try again
                </button>
              </>
            )}
          </div>
        )}
        {flagging ? (
          <FlagPicker
            disabled={submitting}
            onCancel={() => setFlagging(false)}
            onConfirm={(field) => void decide('flag', field)}
          />
        ) : (
          <div className="decide__buttons">
            <button
              type="button"
              className="btn btn--lg decide__flag"
              disabled={submitting}
              onClick={() => setFlagging(true)}
            >
              Flag a problem
            </button>
            <button
              type="button"
              className="btn btn--primary btn--lg decide__approve"
              disabled={submitting}
              onClick={() => void decide('approve')}
            >
              Approve
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
