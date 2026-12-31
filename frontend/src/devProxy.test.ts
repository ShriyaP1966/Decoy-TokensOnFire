import { afterEach, describe, expect, it } from 'vitest';
import { API_PREFIX, devProxy } from '../vite.dev-proxy';

describe('devProxy (development-only API proxy)', () => {
  it('does nothing when no target is set', () => {
    expect(devProxy(undefined)).toBeUndefined();
    expect(devProxy('')).toBeUndefined();
    expect(devProxy('   ')).toBeUndefined();
  });

  it('forwards /api/v1 to the backend address', () => {
    expect(devProxy('http://localhost:8000')).toEqual({
      [API_PREFIX]: { target: 'http://localhost:8000', changeOrigin: true },
    });
    expect(API_PREFIX).toBe('/api/v1');
  });

  it('tidies the address: spaces and trailing slashes are removed', () => {
    expect(devProxy('  https://decoy-api.example.test///  ')?.[API_PREFIX]?.target).toBe('https://decoy-api.example.test');
  });

  it('refuses something that is not an address (failure case)', () => {
    expect(() => devProxy('localhost:8000')).toThrow(/http:\/\/ or https:\/\//);
    expect(() => devProxy('8000')).toThrow(/http:\/\/ or https:\/\//);
    expect(() => devProxy('ftp://localhost')).toThrow();
  });

  it('refuses an address that already ends in /api/v1 and says what to use instead (failure case)', () => {
    expect(() => devProxy('http://localhost:8000/api/v1')).toThrow(/NOT end with \/api\/v1.*http:\/\/localhost:8000/);
    expect(() => devProxy('http://localhost:8000/api/v1/')).toThrow(/NOT end with/);
  });
});

describe('vite.config: the proxy exists only for the dev server', () => {
  afterEach(() => {
    delete process.env.DEV_API_PROXY_TARGET;
  });

  async function configFor(args: { command: 'serve' | 'build'; mode: string; isPreview?: boolean }) {
    const mod = await import('../vite.config');
    const fn = mod.default as unknown as (env: Record<string, unknown>) => { server: { port: number; strictPort: boolean; proxy?: unknown } };
    return fn({ ...args, isSsrBuild: false, isPreview: args.isPreview ?? false });
  }

  it('the dev server proxies /api/v1 when DEV_API_PROXY_TARGET is set, on port 5173 with strictPort', async () => {
    process.env.DEV_API_PROXY_TARGET = 'http://localhost:8000';
    const cfg = await configFor({ command: 'serve', mode: 'development' });
    expect(cfg.server.proxy).toEqual({ '/api/v1': { target: 'http://localhost:8000', changeOrigin: true } });
    expect(cfg.server.port).toBe(5173);
    expect(cfg.server.strictPort).toBe(true);
  });

  it('the dev server has no proxy when it is not set', async () => {
    // Vite also reads frontend/.env.local, which a developer fills in to run against the real backend.
    // An empty value in the process environment wins over that file, so this test does not depend on it.
    process.env.DEV_API_PROXY_TARGET = '';
    const cfg = await configFor({ command: 'serve', mode: 'development' });
    expect(cfg.server.proxy).toBeUndefined();
  });

  it('a production build has NO proxy, even when DEV_API_PROXY_TARGET is set', async () => {
    process.env.DEV_API_PROXY_TARGET = 'http://localhost:8000';
    const cfg = await configFor({ command: 'build', mode: 'production' });
    expect(cfg.server.proxy).toBeUndefined();
  });

  it('vite preview (a served production build) has no proxy either', async () => {
    process.env.DEV_API_PROXY_TARGET = 'http://localhost:8000';
    const cfg = await configFor({ command: 'serve', mode: 'production', isPreview: true });
    expect(cfg.server.proxy).toBeUndefined();
  });
});
