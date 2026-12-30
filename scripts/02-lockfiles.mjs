// Makes the app and its lockfiles while only the long-lived versions exist
// (registry phase "before"), the way a project looks before an attack.
// Writes build/app/ with package.json, .npmrc, package-lock.json,
// pnpm-workspace.yaml and pnpm-lock.yaml.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startRegistry } from '../lib/registry.mjs';
import { isolatedEnv } from '../lib/env.mjs';
import { run } from '../lib/run.mjs';

const ROOT = join(import.meta.dirname, '..');
const APP = join(ROOT, 'build', 'app');
rmSync(APP, { recursive: true, force: true });
mkdirSync(APP, { recursive: true });

const reg = await startRegistry({ phase: 'before' });
const tmp = mkdtempSync(join(tmpdir(), 'npm-controls-lock-'));
try {
  writeFileSync(join(APP, 'package.json'), JSON.stringify({
    name: 'demo-app', version: '1.0.0', private: true,
    dependencies: { 'fakepkg-http-kit': '^2.0.0', 'fakepkg-color-text': '^5.0.0', 'fakepkg-native-build': '1.0.0' },
    // The one install script this project has reviewed and approved.
    allowScripts: { 'fakepkg-native-build@1.0.0': true },
  }, null, 2) + '\n');
  writeFileSync(join(APP, '.npmrc'), `registry=${reg.url}\n`);
  // pnpm 10 reads its settings from pnpm-workspace.yaml.
  writeFileSync(join(APP, 'pnpm-workspace.yaml'), 'onlyBuiltDependencies:\n  - fakepkg-native-build\n');
  const env = isolatedEnv(tmp, reg.url);
  for (const [cmd, args] of [['npm', ['install', '--package-lock-only']],
    ['pnpm', ['install', '--lockfile-only', `--store-dir=${join(tmp, 'store')}`]]]) {
    const r = await run(cmd, args, { cwd: APP, env });
    if (r.code !== 0) throw new Error(`${cmd} failed:\n${r.out}`);
  }
  const lock = JSON.parse(readFileSync(join(APP, 'package-lock.json'), 'utf8'));
  console.log('locked:', Object.entries(lock.packages).filter(([k]) => k).map(([k, v]) => `${k.replace('node_modules/', '')}@${v.version}`).join(', '));
} finally {
  await reg.close();
  rmSync(tmp, { recursive: true, force: true });
}
