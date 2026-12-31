import { useQuery } from '@tanstack/react-query';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api/endpoints';
import { isApiError } from '../api/errors';
import { OutcomeBadge } from '../components/OutcomeBadge';
import { EmptyState, ErrorState, QueryState } from '../components/QueryState';
import { Reasons } from '../features/replay/Reasons';
import { ReplayStage } from '../features/replay/ReplayStage';
import { summariseEvents } from '../features/replay/replayModel';
import { ERROR_TYPE_LABEL, SECTION_LABEL } from '../lib/format';
import { PlantedWording } from '../lib/plantedWording';
import { getTokenFor } from '../session/sessionStore';

export default function Replay() {
  const { id = '', itemId = '' } = useParams();
  const [search] = useSearchParams();
  const round = search.get('round') === '2' ? 2 : 1;
  const back = `/results/${id}?round=${round}`;

  const query = useQuery({
    queryKey: ['replay', id, itemId],
    queryFn: () => api.getReplay(id, itemId),
    enabled: getTokenFor(id) !== null,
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
        Replays are kept with your session, which lasts while this browser tab is open.
      </EmptyState>
    );
  }

  return (
    <QueryState
      query={query}
      loadingLabel="Loading the replay"
      onError={(e) => {
        if (isApiError(e, 409)) {
          return (
            <ErrorState
              title="Finish the round first"
              action={
                <Link className="btn btn--primary" to={`/review/${id}`}>
                  Back to your claims
                </Link>
              }
            >
              Replays are only available once the round is complete, so nothing about the answers is given away early.
            </ErrorState>
          );
        }
        if (isApiError(e, 404)) {
          return (
            <ErrorState
              title="No replay for that claim"
              action={
                <Link className="btn btn--primary" to={back}>
                  Back to results
                </Link>
              }
            />
          );
        }
        return undefined;
      }}
    >
      {(replay) => {
        const facts = summariseEvents(replay.events);
        const planted = replay.planted;
        return (
          <>
            <div className="page-head">
              <div>
                <p className="eyebrow">
                  <Link to={back}>← Back to results</Link>
                </p>
                <h1 className="h1 page-head__title">
                  {facts.billEverOpened ? `Replay: claim ${replay.bill.claim_ref}` : `The bill was not opened on claim ${replay.bill.claim_ref}`}
                </h1>
              </div>
              <OutcomeBadge outcome={replay.outcome} />
            </div>

            <p className="banner" data-testid="reconstruction-note">
              This is a <strong>reconstruction from the events recorded</strong>, not a screen recording. The cursor
              moves between the parts of the screen named in those events.
            </p>

            {planted && (
              <p className="callout" data-testid="planted-detail">
                <span className="planted-tag">Planted error</span>{' '}
                {ERROR_TYPE_LABEL[planted.error_type]} in the {SECTION_LABEL[planted.field].toLowerCase()} section.{' '}
                <PlantedWording planted={planted} joiner="; " emphasise />
              </p>
            )}

            {replay.flagged_field && (replay.outcome === 'wrong_reason' || replay.outcome === 'false_alarm') && (
              <p className="callout callout--flag" data-testid="flag-detail">
                <strong>You flagged the {SECTION_LABEL[replay.flagged_field]} section.</strong>{' '}
                {replay.outcome === 'wrong_reason' && planted
                  ? `The planted error was in the ${SECTION_LABEL[planted.field]} section.`
                  : 'This claim had no planted error, so nothing was wrong there.'}
              </p>
            )}

            <ReplayStage replay={replay} />
            <Reasons replay={replay} />
          </>
        );
      }}
    </QueryState>
  );
}
