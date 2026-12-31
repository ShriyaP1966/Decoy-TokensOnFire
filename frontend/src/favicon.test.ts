import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const read = (f: string) => readFileSync(join(root, f));

describe('browser tab icon', () => {
  const html = read('index.html').toString('utf8');

  it('links the bird icon in every common format, versioned so an old cached icon is replaced', () => {
    expect(html).toMatch(/rel="icon"[^>]*href="\/favicon\.svg\?v=\d+"/);
    expect(html).toMatch(/href="\/favicon-32\.png\?v=\d+"/);
    expect(html).toMatch(/rel="shortcut icon" href="\/favicon\.ico\?v=\d+"/);
    expect(html).toMatch(/rel="apple-touch-icon" href="\/apple-touch-icon\.png\?v=\d+"/);
  });

  it('the SVG is the bird: teal body, dark head, amber beak', () => {
    const svg = read('public/favicon.svg').toString('utf8');
    for (const part of ['#0E6B70', '#12303A', '#E9A21B']) expect(svg).toContain(part);
    expect(svg).not.toMatch(/<text/i); // not a letter
  });

  it('the PNG and ICO files are real images of the right kind', () => {
    const png = (f: string) => read(`public/${f}`).subarray(0, 8).toString('hex');
    for (const f of ['favicon-32.png', 'favicon-192.png', 'apple-touch-icon.png']) expect(png(f)).toBe('89504e470d0a1a0a');
    expect(read('public/favicon.ico').subarray(0, 4).toString('hex')).toBe('00000100');
    expect(read('public/favicon-192.png').length).toBeGreaterThan(1000);
  });
});
