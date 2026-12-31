// Fails if the production build in dist/ contains any mock data or mock tooling.
// Run after `npm run build`.
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Optional first argument: a directory to scan (used by the tests). Defaults to dist/.
const dist = process.argv[2] ?? fileURLToPath(new URL('../dist', import.meta.url));
if (!existsSync(dist)) {
  console.error('dist/ not found. Run "npm run build" first.');
  process.exit(2);
}

// Strings that only exist in src/mocks or in MSW itself.
const FORBIDDEN_TEXT = [
  'mockServiceWorker',
  'SAMPLE-1042',
  'Sample City Hospital',
  'setupWorker',
  'MOCK_DB_KEY',
  'mock-v1',
];
const FORBIDDEN_FILES = [/mockServiceWorker/i, /\/mocks?\//i];

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const problems = [];
for (const file of walk(dist)) {
  const rel = file.slice(dist.length).replace(/\\/g, '/');
  if (FORBIDDEN_FILES.some((re) => re.test(rel))) problems.push(`forbidden file: ${rel}`);
  if (!/\.(js|css|html|map|json|svg|txt)$/.test(file)) continue;
  const text = readFileSync(file, 'utf8');
  for (const needle of FORBIDDEN_TEXT) {
    if (text.includes(needle)) problems.push(`"${needle}" found in ${rel}`);
  }
}

if (problems.length) {
  console.error('Mock data leaked into the production build:\n - ' + problems.join('\n - '));
  process.exit(1);
}
console.log(`check-no-mocks: OK (${walk(dist).length} files scanned, no mock data found)`);
