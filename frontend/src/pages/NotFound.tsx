import { Link } from 'react-router-dom';
import { BirdLogo } from '../components/BirdLogo';

export default function NotFound() {
  return (
    <div className="state" data-testid="not-found">
      <BirdLogo size={72} />
      <h1 className="h2">This page does not exist</h1>
      <p>The address may be mistyped, or the link may be old.</p>
      <Link className="btn btn--primary" to="/">
        Back to the homepage
      </Link>
    </div>
  );
}
