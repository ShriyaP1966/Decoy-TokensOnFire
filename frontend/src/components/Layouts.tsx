import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useEffect } from 'react';
import { useSession } from '../session/sessionStore';
import { BirdLogo } from './BirdLogo';
import { SampleLabel } from './SampleLabel';
import { ThemeToggle } from './ThemeToggle';

function Wordmark({ onDark = false }: { onDark?: boolean }) {
  return (
    <Link to="/" className="wordmark" aria-label="Decoy, home">
      <BirdLogo size={42} onDark={onDark} />
      <span aria-hidden="true">decoy</span>
    </Link>
  );
}

function ScrollToHash() {
  const { hash, pathname } = useLocation();
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView();
    else window.scrollTo(0, 0);
  }, [hash, pathname]);
  return null;
}

/** Pages for visitors: homepage, start form and the review screen. */
export function SiteLayout() {
  const session = useSession();
  const { pathname } = useLocation();
  return (
    <div className="shell">
      <a className="skip-link" href="#main">
        Skip to main content
      </a>
      <ScrollToHash />
      <header className="site-header">
        <div className="container site-header__row">
          <Wordmark />
          <nav className="nav" aria-label="Main">
            <NavLink to="/" end>
              Home
            </NavLink>
            <Link to="/#how">How it works</Link>
            <NavLink to="/start">{session ? 'Your session' : 'Play'}</NavLink>
            {session && (
              <NavLink to={`/results/${session.sessionId}?round=${session.round}`}>Results</NavLink>
            )}
            {session?.teamCode && <NavLink to={`/team/${session.teamCode}`}>Team</NavLink>}
          </nav>
          <div className="site-header__tools">
            <SampleLabel />
            <ThemeToggle />
          </div>
        </div>
      </header>
      <main id="main" className="main" tabIndex={-1}>
        <div className="container">
          <div className="page-enter" key={pathname}>
            <Outlet />
          </div>
        </div>
      </main>
      <footer className="site-footer">
        <div className="container">
          Decoy uses invented sample claims in a practice queue. Nothing is paid or sent.
        </div>
      </footer>
    </div>
  );
}

/** Pages for results, replay and team pairing: a sidebar on wide screens, a compact top menu on phones. */
export function DashboardLayout() {
  const session = useSession();
  const { pathname } = useLocation();
  return (
    <div className="dash">
      <a className="skip-link" href="#main">
        Skip to main content
      </a>
      <ScrollToHash />
      <nav className="dash__nav" aria-label="Main">
        <Wordmark onDark />
        <ul className="dash__links">
          <li>
            <NavLink to="/">Home</NavLink>
          </li>
          {session && (
            <li>
              <NavLink to={`/results/${session.sessionId}?round=${session.round}`}>Results</NavLink>
            </li>
          )}
          {session?.teamCode && (
            <li>
              <NavLink to={`/team/${session.teamCode}`}>Team pairing</NavLink>
            </li>
          )}
          {!session && (
            <li>
              <NavLink to="/start">Play</NavLink>
            </li>
          )}
        </ul>
        <div className="dash__tools">
          <SampleLabel />
          <ThemeToggle />
        </div>
      </nav>
      <main id="main" className="dash__main" tabIndex={-1}>
        <div className="page-enter page-enter--stack" key={pathname}>
          <Outlet />
        </div>
      </main>
    </div>
  );
}
