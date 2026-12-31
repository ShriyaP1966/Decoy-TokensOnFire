/** Loading animation: the bird dips under the water and comes back up. */
export function BirdLoader({ label }: { label: string }) {
  return (
    <div className="bird-loader-wrap" role="status">
      <svg className="bird-loader" viewBox="0 0 120 90" aria-hidden="true">
        <g className="bird-loader__bird">
          <g transform="translate(26 4) scale(1)">
            <path d="M4 30H54A25 25 0 0 1 29 56A25 25 0 0 1 4 30Z" fill="var(--bird-body)" />
            <path d="M30 30V19A12 12 0 0 1 54 19V30Z" fill="var(--bird-head)" />
            <path d="M54 15L68 21.5L54 25Z" fill="var(--planted)" />
            <circle cx="45" cy="17" r="2.4" fill="var(--bird-eye)" />
          </g>
        </g>
        <path d="M0 52 Q15 46 30 52 T60 52 T90 52 T120 52 V90 H0Z" fill="var(--water)" />
        <path d="M0 52 Q15 46 30 52 T60 52 T90 52 T120 52" fill="none" stroke="var(--brand)" strokeWidth="2" />
      </svg>
      <span className="sr-only">{label}</span>
    </div>
  );
}
