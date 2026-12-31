import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** WCAG 2.x contrast ratio between two #rrggbb colours. */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) =>
      c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4),
    ) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Reads the custom properties from one block of theme.css. */
function tokens(block: 'light' | 'dark'): Record<string, string> {
  const css = readFileSync(join(process.cwd(), 'src/styles/theme.css'), 'utf8');
  const start = block === 'light' ? css.indexOf(':root {') : css.indexOf(":root[data-theme='dark'] {");
  const end = css.indexOf('}', start);
  const out: Record<string, string> = {};
  for (const m of css.slice(start, end).matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6});/g)) out[m[1] as string] = m[2] as string;
  return out;
}

// [foreground, background, minimum ratio]. 4.5 for text; 3 for large text, borders and focus rings.
const PAIRS: [string, string, number][] = [
  ['text', 'page', 4.5],
  ['text', 'surface', 4.5],
  ['text', 'surface-2', 4.5],
  ['text-muted', 'page', 4.5],
  ['text-muted', 'surface', 4.5],
  ['text-muted', 'surface-2', 4.5],
  ['on-brand', 'brand', 4.5],
  ['on-brand', 'brand-strong', 4.5],
  ['brand', 'page', 4.5], // links
  ['brand', 'surface', 4.5],
  ['caught', 'surface', 4.5],
  ['caught', 'caught-soft', 4.5],
  ['missed', 'surface', 4.5],
  ['missed', 'missed-soft', 4.5],
  ['text', 'planted-soft', 4.5],
  ['on-planted', 'planted', 4.5],
  ['focus', 'page', 3],
  ['focus', 'surface', 3],
  ['sidebar-text', 'sidebar', 4.5],
  ['on-brand', 'sidebar-active', 4.5],
  ['text', 'brand-soft', 4.5],
  ['text', 'caught-soft', 4.5],
  ['text', 'missed-soft', 4.5],
  ['text-muted', 'brand-soft', 4.5],
  ['bird-eye', 'bird-head', 4.5],
];

describe.each(['light', 'dark'] as const)('Lagoon %s theme contrast (WCAG AA)', (mode) => {
  const t = tokens(mode);
  it.each(PAIRS)('%s on %s is at least %s:1', (fg, bg, min) => {
    expect(t[fg], `missing token ${fg}`).toBeDefined();
    expect(t[bg], `missing token ${bg}`).toBeDefined();
    expect(contrast(t[fg] as string, t[bg] as string)).toBeGreaterThanOrEqual(min);
  });

  it('the plan colours are used exactly', () => {
    const plan = mode === 'light'
      ? { page: '#eff5f4', text: '#12303a', brand: '#0e6b70', planted: '#e9a21b', caught: '#1d6b45', missed: '#a83225' }
      : { page: '#0c1d22', text: '#e8f1f1', brand: '#4db6b5', planted: '#f0b23c', caught: '#74bc98', missed: '#ff8f7d' };
    for (const [k, v] of Object.entries(plan)) expect(t[k]).toBe(v);
  });
});

describe('theme file consistency', () => {
  it('the system-dark block and the manual-dark block define identical colours', () => {
    const css = readFileSync(join(process.cwd(), 'src/styles/theme.css'), 'utf8');
    const read = (from: number) => {
      const out: Record<string, string> = {};
      for (const m of css.slice(from, css.indexOf('}', from)).matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6});/g)) out[m[1] as string] = m[2] as string;
      return out;
    };
    const manual = read(css.indexOf(":root[data-theme='dark'] {"));
    const system = read(css.indexOf(":root:not([data-theme='light']) {"));
    expect(Object.keys(manual).length).toBeGreaterThan(20);
    expect(system).toEqual(manual);
  });
});

describe('contrast helper', () => {
  it('knows black on white is 21:1 and the same colour is 1:1 (sanity check)', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 0);
    expect(contrast('#777777', '#777777')).toBeCloseTo(1, 5);
  });
  it('flags a pair that fails (failure case)', () => {
    expect(contrast('#cccccc', '#ffffff')).toBeLessThan(4.5);
  });
});
