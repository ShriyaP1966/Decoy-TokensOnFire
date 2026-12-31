import { Link } from 'react-router-dom';
import { Challenge } from '../features/challenge/Challenge';
import { HowItWorks } from '../features/home/HowItWorks';

export default function Home() {
  return (
    <div className="home">
      <div className="hero">
        <h1 className="h1">You are the human check. Approve this?</h1>
        <div className="hero__side">
          <p className="lede">
            Companies rely on people to check what AI writes. <strong>Decoy tests whether they really do.</strong> It
            plants realistic mistakes in AI-written insurance claims, then shows who caught them and who just clicked
            approve.
          </p>
        </div>
      </div>

      <Challenge />

      <div className="home__cta">
        <Link to="/start" className="btn btn--primary btn--lg">
          Review a full set of claims
        </Link>
      </div>

      <HowItWorks />
    </div>
  );
}
