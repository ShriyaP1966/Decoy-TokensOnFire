import type { ReactNode } from 'react';
import { Shield } from '../pairing/Shield';
import { coverageFromTypes } from '../pairing/pairingModel';

/*
  The previews below are ILLUSTRATIONS, labelled "Example" on screen. The figures in them are made up
  to show the idea; they are not claims from the API and not results of anyone. They deliberately
  differ from the homepage challenge so they never give its answer away.
*/

function Example() {
  return <span className="example-tag">Example</span>;
}

function TestPreview() {
  return (
    <div className="pv pv-test" aria-hidden="true">
      <div className="pv-test__pane">
        <span className="pv__cap">Bill</span>
        <span className="pv-test__amount">₹24,600</span>
      </div>
      <div className="pv-test__pane">
        <span className="pv__cap">AI summary</span>
        <span className="pv-test__amount">
          ₹<span className="pv-test__d pv-test__d1">4</span>
          <span className="pv-test__d pv-test__d2">2</span>,600
        </span>
      </div>
    </div>
  );
}

function ReplayPreview() {
  return (
    <div className="pv pv-replay" aria-hidden="true">
      <div className="pv-replay__stage">
        <div className="pv-replay__box pv-replay__box--a">Summary</div>
        <div className="pv-replay__box pv-replay__box--b">Bill</div>
        <div className="pv-replay__box pv-replay__box--c">Decision</div>
        <svg className="pv-replay__cursor" width="18" height="21" viewBox="0 0 26 30">
          <path d="M3 2L22 17L13 18.5L9 27Z" fill="var(--text)" stroke="var(--surface)" strokeWidth="2" strokeLinejoin="round" />
        </svg>
      </div>
      <div className="pv-replay__line">
        <span className="pv-replay__head" />
      </div>
    </div>
  );
}

const CHIPS = ['Digits', 'Date', 'Exclusion', 'Patient'];

function AdaptPreview() {
  return (
    <div className="pv pv-adapt" aria-hidden="true">
      <div className="pv-adapt__chips">
        {CHIPS.map((c, i) => (
          <span key={c} className={`pv-adapt__chip${i === 2 ? ' pv-adapt__chip--aimed' : ''}`}>
            {c}
          </span>
        ))}
        <span className="pv-adapt__ring" />
      </div>
      <span className="pv__cap">Round 2 aims at your weak spot</span>
    </div>
  );
}

function PairPreview() {
  return (
    <div className="pv pv-pair" aria-hidden="true">
      <div className="pv-pair__half pv-pair__half--a">
        <Shield coverage={coverageFromTypes(['swapped_digits', 'wrong_date'])} name="Example shield A" />
      </div>
      <div className="pv-pair__half pv-pair__half--b">
        <Shield coverage={coverageFromTypes(['missing_exclusion', 'wrong_patient_detail'])} name="Example shield B" />
      </div>
    </div>
  );
}

interface Step {
  title: string;
  text: string;
  preview: ReactNode;
}

const STEPS: Step[] = [
  {
    title: 'Test',
    text: 'Realistic mistakes are planted in AI-written claim summaries. You review them like any other claim.',
    preview: <TestPreview />,
  },
  {
    title: 'Replay',
    text: 'See what you opened, what you skipped and where you decided, rebuilt from the events recorded.',
    preview: <ReplayPreview />,
  },
  {
    title: 'Adapt',
    text: 'Round 2 adapts to you. It aims at the kind of mistake you were most likely to miss.',
    preview: <AdaptPreview />,
  },
  {
    title: 'Pair',
    text: 'See which teammate catches what you miss, so a team can cover for each other.',
    preview: <PairPreview />,
  },
];

export function HowItWorks() {
  return (
    <section id="how" className="story" aria-labelledby="how-title">
      <h2 className="h2 story__title" id="how-title">
        How Decoy works
      </h2>
      <ol className="story__steps">
        {STEPS.map((step, i) => (
          <li className="story__step" key={step.title}>
            <div className="story__head">
              <span className="story__num" aria-hidden="true">
                {i + 1}
              </span>
              <h3 className="h3">{step.title}</h3>
            </div>
            <div className="story__visual">
              <Example />
              {step.preview}
            </div>
            <p className="muted">{step.text}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
