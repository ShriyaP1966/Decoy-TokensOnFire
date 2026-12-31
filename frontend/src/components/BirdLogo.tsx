interface BirdLogoProps {
  /** Pixel width. Height follows the artwork's proportions. */
  size?: number;
  /** Side view (logo) or front view (Round 2 reveal). */
  facing?: 'side' | 'front';
  /** Use the dark-mode palette regardless of theme (for the dark sidebar). */
  onDark?: boolean;
  className?: string;
  /** Accessible name. Leave empty when the bird is decorative. */
  title?: string;
}

/** The Decoy bird. Colours come from theme tokens, so it follows light and dark mode. */
export function BirdLogo({ size = 42, facing = 'side', onDark = false, className = '', title }: BirdLogoProps) {
  const cls = `bird ${onDark ? 'bird--on-dark' : ''} ${className}`.trim();
  const a11y = title ? { role: 'img', 'aria-label': title } : { 'aria-hidden': true as const };

  if (facing === 'front') {
    return (
      <svg className={cls} width={size} height={(size * 64) / 70} viewBox="0 0 70 64" {...a11y}>
        <path d="M8 34H62A27 27 0 0 1 35 58A27 27 0 0 1 8 34Z" fill="var(--bird-body)" />
        <circle cx="35" cy="22" r="15" fill="var(--bird-head)" />
        <circle cx="29" cy="19" r="2.6" fill="var(--bird-eye)" />
        <circle cx="41" cy="19" r="2.6" fill="var(--bird-eye)" />
        <path d="M30 26H40L35 33Z" fill="var(--planted)" />
      </svg>
    );
  }

  return (
    <svg className={cls} width={size} height={(size * 64) / 70} viewBox="0 0 70 64" {...a11y}>
      <path d="M4 30H54A25 25 0 0 1 29 56A25 25 0 0 1 4 30Z" fill="var(--bird-body)" />
      <path d="M30 30V19A12 12 0 0 1 54 19V30Z" fill="var(--bird-head)" />
      <path d="M54 15L68 21.5L54 25Z" fill="var(--planted)" />
      <circle cx="45" cy="17" r="2.4" fill="var(--bird-eye)" />
    </svg>
  );
}
