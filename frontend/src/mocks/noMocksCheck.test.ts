import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const script = join(process.cwd(), 'scripts', 'check-no-mocks.mjs');

function run(dir: string) {
  return spawnSync(process.execPath, [script, dir], { encoding: 'utf8' });
}

describe('check-no-mocks script', () => {
  it('passes on a clean build folder', () => {
    const dir = mkdtempSync(join(tmpdir(), 'decoy-dist-'));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'assets', 'app.js'), 'console.log("hello")');
    expect(run(dir).status).toBe(0);
    rmSync(dir, { recursive: true });
  });

  it('fails when mock claim data is in the bundle (failure case)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'decoy-dist-'));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'assets', 'app.js'), 'const x = "SAMPLE-1042"');
    const r = run(dir);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('SAMPLE-1042');
    rmSync(dir, { recursive: true });
  });

  it('fails when the mock service worker file is shipped (failure case)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'decoy-dist-'));
    writeFileSync(join(dir, 'mockServiceWorker.js'), '// worker');
    expect(run(dir).status).toBe(1);
    rmSync(dir, { recursive: true });
  });

  it('exits with an error when there is no folder to scan (failure case)', () => {
    expect(run(join(tmpdir(), 'does-not-exist-decoy')).status).toBe(2);
  });
});

