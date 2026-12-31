import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api/endpoints';
import { EmptyState, QueryState } from '../components/QueryState';
import { ReviewScreen } from '../features/review/ReviewScreen';
import { getTokenFor, setRound } from '../session/sessionStore';

export default function Review() {
  const { id = '' } = useParams();
  const hasToken = getTokenFor(id) !== null;

  if (!hasToken) {
    return (
      <EmptyState
        title="No session found"
        action={
          <Link className="btn btn--primary" to="/start">
            Start a session
          </Link>
        }
      >
        Sessions are kept only while this browser tab is open. Start a new one to review claims.
      </EmptyState>
    );
  }
  return <ReviewLoader sessionId={id} />;
}

function ReviewLoader({ sessionId }: { sessionId: string }) {
  const navigate = useNavigate();
  const query = useQuery({
    queryKey: ['next', sessionId],
    queryFn: () => api.getNext(sessionId),
    // Always ask the server: after a refresh it tells us which claim we are on.
    staleTime: 0,
    refetchOnMount: 'always',
    // Never keep an answer once this page is left. Coming back (the Round 2 button, or the Back button) must wait
    // for the server instead of showing the claim that was current last time, which it no longer accepts.
    gcTime: 0,
  });

  // The server says which round we are in, so this also works after a refresh or in a new tab.
  const done = query.data?.done === true;
  const round = query.data?.round;
  useEffect(() => {
    if (round) setRound(round);
    if (done && round) void navigate(`/results/${sessionId}?round=${round}`, { replace: true });
  }, [done, round, sessionId, navigate]);

  return (
    <QueryState query={query} loadingLabel="Loading your claim">
      {(data) =>
        data.done || !data.item ? (
          <EmptyState title="All claims reviewed">Taking you to your results…</EmptyState>
        ) : (
          <ReviewScreen key={data.item.item_id} sessionId={sessionId} item={data.item} />
        )
      }
    </QueryState>
  );
}
