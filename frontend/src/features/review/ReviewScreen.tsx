import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/endpoints';
import { ApiError } from '../../api/errors';
import type { DecisionKind, ReviewItem, Section } from '../../api/types';
import { SECTIONS } from '../../api/types';
import { useOnline } from '../../lib/hooks';
import { SECTION_LABEL } from '../../lib/format';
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

    recorder.record('decision_made');
    // A failed or slow event upload must never block the decision.
    await recorder.flushWithin(FLUSH_TIMEOUT_MS);

    try {
      const result = await api.recordDecision(sessionId, item.item_id, decision, recorder.elapsedMs(), field);
      recorder.forget();
      if (result.remaining === 0) {
        void navigate(`/results/${sessionId}?round=${item.round}`, { replace: true });
      } else {
        await queryClient.invalidateQueries({ queryKey: ['next', sessionId] });
        release();
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        // Already recorded (for example, a retry after a lost response). Move on to the current claim.
        recorder.forget();
        await queryClient.invalidateQueries({ queryKey: ['next', sessionId] });
        release();
        return;
      }
      setError('Your decision was not saved. Check your connection and try again.');
      release();
    }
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
                <dd>{summary[s]}</dd>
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

      <div className="decide" aria-live="polite">
        {error && (
          <p className="banner banner--warn" role="alert" data-testid="decision-error">
            {error}
          </p>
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
