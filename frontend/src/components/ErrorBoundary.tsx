import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}
interface State {
  failed: boolean;
}

/**
 * Catches rendering crashes. It deliberately does NOT log the error or its details:
 * what is on screen may come from the API, and nothing from a round may be logged.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Intentionally empty. See the class comment.
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="state" role="alert">
        <h1 className="h2">Something went wrong</h1>
        <p>The page hit an unexpected problem. Your progress is saved on the server.</p>
        <button type="button" className="btn btn--primary" onClick={() => window.location.assign('/')}>
          Go to the homepage
        </button>
      </div>
    );
  }
}
