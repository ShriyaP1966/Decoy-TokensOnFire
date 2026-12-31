import { config } from '../config';

/** Shown only while the mock API is on. */
export function SampleLabel() {
  if (!config.useMocks) return null;
  return (
    <span className="sample-label" data-testid="sample-label">
      Sample data
    </span>
  );
}
