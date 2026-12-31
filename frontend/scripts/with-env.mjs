// Runs a command with extra environment variables, on any OS.
// Usage: node scripts/with-env.mjs KEY=value KEY2=value -- command arg arg
import { spawn } from 'node:child_process';

const args = process.argv.slice(2);
const sep = args.indexOf('--');
if (sep === -1 || sep === args.length - 1) {
  console.error('Usage: with-env.mjs KEY=value ... -- command [args]');
  process.exit(2);
}
const env = { ...process.env };
for (const pair of args.slice(0, sep)) {
  const i = pair.indexOf('=');
  env[pair.slice(0, i)] = pair.slice(i + 1);
}
const [cmd, ...rest] = args.slice(sep + 1);
// One command string with shell: true is how Windows finds vite.cmd without a deprecation warning.
const child = spawn([cmd, ...rest].join(' '), { stdio: 'inherit', env, shell: true });
child.on('exit', (code) => process.exit(code ?? 1));
