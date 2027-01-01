import { useReducedMotion } from 'motion/react';
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Planted, Replay, Section } from '../../api/types';
import { SECTIONS } from '../../api/types';
import { formatDate, formatRupees, formatSeconds, SECTION_LABEL } from '../../lib/format';
import { findPlanted, markedParts } from '../../lib/summaryText';
import {
  anchorFor,
  cursorAt,
  describeEvent,
  replayDuration,
  sortEvents,
  stateAt,
  type AnchorKey,
  type Point,
} from './replayModel';

const SPEEDS = [1, 2] as const;

function BillSectionBody({ replay, section }: { replay: Replay; section: Section }): ReactNode {
  const { bill } = replay;
  switch (section) {
    case 'patient':
      return `${bill.patient.name}, ${bill.patient.age}, ${bill.patient.gender}`;
    case 'dates':
      return `Admitted ${formatDate(bill.admission_date)}, discharged ${formatDate(bill.discharge_date)}`;
    case 'amounts':
      return `Total ${formatRupees(bill.total_amount)}`;
    case 'exclusions':
      return bill.exclusions.length ? bill.exclusions.join(', ') : 'No exclusions listed';
  }
}

/** Highlights exactly the planted value inside the summary text (amber plus the words "Planted error"). Dates read in long form. */
function Marked({ text, planted }: { text: string; planted: Planted | null }) {
  const parts = markedParts(text, findPlanted(text, planted));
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

export function ReplayStage({ replay }: { replay: Replay }) {
  const reduce = useReducedMotion() ?? false;
  const events = useMemo(() => sortEvents(replay.events), [replay.events]);
  const duration = replayDuration(events);

  // Reduced motion: show the finished state straight away.
  const [time, setTime] = useState(reduce ? duration : 0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);

  const stageRef = useRef<HTMLDivElement>(null);
  const anchors = useRef(new Map<AnchorKey, HTMLElement>());
  const [points, setPoints] = useState<Point[]>([]);

  const register = useCallback(
    (key: AnchorKey) => (el: HTMLElement | null) => {
      if (el) anchors.current.set(key, el);
      else anchors.current.delete(key);
    },
    [],
  );

  // Work out where each event happened on the stage, and again when the layout changes.
  useLayoutEffect(() => {
    const measure = () => {
      const stage = stageRef.current;
      if (!stage) return;
      const box = stage.getBoundingClientRect();
      const next: Point[] = [];
      for (const e of events) {
        const el = anchors.current.get(anchorFor(e));
        if (!el) continue;
        const r = el.getBoundingClientRect();
        next.push({
          t: e.t_ms,
          x: r.left - box.left + Math.min(r.width * 0.3, 48),
          y: r.top - box.top + r.height / 2,
        });
      }
      setPoints(next);
    };
    measure();
    window.addEventListener('resize', measure);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    if (observer && stageRef.current) observer.observe(stageRef.current);
    return () => {
      window.removeEventListener('resize', measure);
      observer?.disconnect();
    };
  }, [events]);

  // The playback clock.
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      const dt = now - last;
      last = now;
      setTime((t) => {
        const next = Math.min(duration, t + dt * speed);
        if (next >= duration) setPlaying(false);
        return next;
      });
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing, speed, duration]);

  const state = stateAt(events, time);
  const cursor = cursorAt(points, time, !reduce);
  const planted = replay.planted;
  const billEverOpened = events.some((e) => e.type === 'bill_opened' || e.type === 'section_opened');
  const decisionLabel =
    replay.decision === 'flag'
      ? `Flag a problem${replay.flagged_field ? `: ${SECTION_LABEL[replay.flagged_field]}` : ''}`
      : 'Approve';

  function togglePlay() {
    if (!playing && time >= duration) setTime(0);
    setPlaying((p) => !p);
  }

  return (
    <section className="card replay" aria-labelledby="replay-title">
      <h2 className="sr-only" id="replay-title">
        Replay
      </h2>

      <div className="stage" ref={stageRef} data-testid="replay-stage">
        <div className={`stage__pane stage__bill${state.billOpened ? '' : ' stage__bill--closed'}`}>
          <h3 className="h3" ref={register('bill')}>
            Original bill{' '}
            <span className="stage__state">{state.billOpened ? '(opened)' : billEverOpened ? '(not opened yet)' : '(not opened)'}</span>
          </h3>
          <ul className="stage__sections">
            {SECTIONS.map((s) => {
              const opened = state.openedSections.has(s);
              return (
                <li key={s} className={opened ? 'is-opened' : ''}>
                  <span className="stage__label" ref={register(`section:${s}`)}>
                    {SECTION_LABEL[s]} <span className="stage__state">{opened ? '(opened)' : '(not opened)'}</span>
                  </span>
                  <span className="stage__value">{BillSectionBody({ replay, section: s })}</span>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="stage__pane stage__summary">
          <h3 className="h3" ref={register('summary-top')}>
            AI summary
          </h3>
          <ul className="stage__sections" ref={register('summary-list')}>
            {SECTIONS.map((s) => {
              const isPlanted = planted?.field === s;
              const picked = replay.flagged_field === s;
              return (
                <li key={s} className={`${isPlanted ? 'is-planted' : ''}${picked ? ' is-picked' : ''}`.trim()}>
                  <span className="stage__label">{SECTION_LABEL[s]}</span>
                  <span className="stage__value">
                    <Marked text={replay.summary[s]} planted={isPlanted ? planted : null} />
                    {isPlanted && <span className="planted-tag">Planted error</span>}
                    {picked && <span className="picked-tag">You flagged this</span>}
                  </span>
                </li>
              );
            })}
            <li>
              <span className="stage__label">Recommendation</span>
              <span className="stage__value">{replay.summary.recommendation}</span>
            </li>
          </ul>
          <div className="stage__decision" ref={register('decision')}>
            <span className="muted">Decision:</span>{' '}
            <span className={`chip${state.decided ? ' chip--on' : ''}`}>
              {state.decided ? decisionLabel : 'not decided yet'}
            </span>
          </div>
        </div>

        {cursor && (
          <svg
            className="ghost"
            width="26"
            height="30"
            viewBox="0 0 26 30"
            role="img"
            aria-label="Replayed cursor"
            style={{ transform: `translate(${cursor.x}px, ${cursor.y}px)` }}
            data-testid="ghost-cursor"
          >
            <path d="M3 2L22 17L13 18.5L9 27Z" fill="var(--text)" stroke="var(--surface)" strokeWidth="2" strokeLinejoin="round" />
          </svg>
        )}
      </div>

      <div className="controls">
        <button type="button" className="btn btn--primary" onClick={togglePlay} aria-pressed={playing}>
          {playing ? 'Pause' : time >= duration ? 'Replay again' : 'Play'}
        </button>
        <div className="controls__scrub">
          <label htmlFor="scrubber" className="sr-only">
            Replay position
          </label>
          {/* One timeline: the slider itself, with a marker on it for every recorded event. */}
          <div className="scrub" data-testid="timeline">
            <div className="scrub__rail" aria-hidden="true">
              <span className="scrub__fill" style={{ width: `${(time / duration) * 100}%` }} />
              {events.map((e, i) => (
                <span
                  key={i}
                  className={`scrub__mark${e.t_ms <= time ? ' is-past' : ''}`}
                  style={{ left: `${(e.t_ms / duration) * 100}%` }}
                  title={`${formatSeconds(e.t_ms)}: ${describeEvent(e, replay.decision)}`}
                />
              ))}
            </div>
            <input
              id="scrubber"
              className="scrub__input"
              type="range"
              min={0}
              max={duration}
              step={50}
              value={Math.round(time)}
              aria-valuetext={`${formatSeconds(time)} of ${formatSeconds(duration)}`}
              aria-describedby="scrub-note"
              onChange={(e) => {
                setPlaying(false);
                setTime(Number(e.target.value));
              }}
            />
          </div>
          <p className="sr-only" id="scrub-note">
            {events.length} recorded {events.length === 1 ? 'event is' : 'events are'} marked on the timeline. They are
            listed under Recorded events.
          </p>
          <div className="controls__time" aria-hidden="true">
            {formatSeconds(time)} / {formatSeconds(duration)}
          </div>
        </div>
        <div className="controls__speed" role="group" aria-label="Playback speed">
          {SPEEDS.map((s) => (
            <button key={s} type="button" className="btn btn--ghost" aria-pressed={speed === s} onClick={() => setSpeed(s)}>
              {s}×
            </button>
          ))}
        </div>
      </div>

      <div className="events">
        <h3 className="h3" id="events-title">
          Recorded events
        </h3>
        {events.length === 0 ? (
          <p className="muted">No events were recorded for this claim.</p>
        ) : (
          <ol aria-labelledby="events-title" className="events__list">
            {events.map((e, i) => (
              <li key={i} aria-current={state.currentIndex === i && (playing || time < duration) ? 'step' : undefined} className={state.currentIndex === i ? 'is-now' : ''}>
                <span className="events__time">{formatSeconds(e.t_ms)}</span>
                <span>{describeEvent(e, replay.decision)}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}
