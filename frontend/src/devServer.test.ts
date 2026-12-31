import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('dev server settings', () => {
  const config = readFileSync(join(process.cwd(), 'vite.config.ts'), 'utf8');

  it('runs on port 5173 and refuses to move to another port (the backend allows only that origin)', () => {
    expect(config).toMatch(/server:\s*\{[^}]*port:\s*5173/);
    expect(config).toMatch(/server:\s*\{[^}]*strictPort:\s*true/);
  });

  it('.env.example documents VITE_API_URL', () => {
    const env = readFileSync(join(process.cwd(), '.env.example'), 'utf8');
    expect(env).toMatch(/^VITE_API_URL=/m);
    expect(env).toMatch(/\/api\/v1/);
  });
});
