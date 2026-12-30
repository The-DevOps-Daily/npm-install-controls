// Installs the demo app under each control while the compromised versions
// are live on the local registry, then loads the dependencies the way a test
// step would. Records what ran, what saw the fake secret, what got installed
// and whether the legitimate install script still ran. Writes
// results/scenarios.jsonl. Each control runs REPS times in a fresh copy.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { startRegistry, startCanary } from '../lib/registry.mjs';
import { isolatedEnv } from '../lib/env.mjs';
import { run } from '../lib/run.mjs';
import { stampOf, openRun } from '../lib/runlog.mjs';

const ROOT = join(import.meta.dirname, '..');
const APP = join(ROOT, 'build', 'app');
const NPM12 = join(ROOT, 'tools', 'npm12', 'node_modules', 'npm', 'bin', 'npm-cli.js');
const REPS = Number(process.env.REPS ?? 3);
if (!existsSync(join(APP, 'package-lock.json'))) throw new Error('run scripts/02-lockfiles.mjs first');
if (!existsSync(NPM12)) throw new Error('install npm 12 first: see README');

const npm11 = (args) => ['npm', args];
const npm12 = (args) => [process.execPath, [NPM12, ...args]];
const pnpm = (args, store) => ['pnpm', [...args, `--store-dir=${store}`]];

// lock: keep the committed lockfiles. pnpmAge: minimumReleaseAge in minutes.
// expect: install exit code, whether the install-time payload, the
// require-time payload (null: test step skipped) and the approved build ran.
// Taken from the tools' docs and our first run; any mismatch fails the run.
// npm11-install is the positive control: if it does not show both payloads,
// the detection is broken and nothing else means anything.
const CONTROLS = [
  { id: 'npm11-install', expect: { exit: 0, install: true, require: true, legit: true }, label: 'npm 11 install, no lockfile', lock: false, cmd: () => npm11(['install']) },
  { id: 'npm11-ci', expect: { exit: 0, install: false, require: false, legit: true }, label: 'npm 11 ci, lockfile', lock: true, cmd: () => npm11(['ci']) },
  { id: 'npm11-ignore-scripts', expect: { exit: 0, install: false, require: true, legit: false }, label: 'npm 11 install --ignore-scripts', lock: false, cmd: () => npm11(['install', '--ignore-scripts']) },
  { id: 'npm11-strict-allow-scripts', expect: { exit: 1, install: false, require: null, legit: false }, label: 'npm 11 install --strict-allow-scripts', lock: false, cmd: () => npm11(['install', '--strict-allow-scripts']) },
  { id: 'npm11-min-release-age', expect: { exit: 0, install: false, require: false, legit: true }, label: 'npm 11 install --min-release-age=3', lock: false, cmd: () => npm11(['install', '--min-release-age=3']) },
  { id: 'npm12-install', expect: { exit: 0, install: false, require: true, legit: true }, label: 'npm 12 install (scripts blocked by default)', lock: false, cmd: () => npm12(['install']) },
  { id: 'pnpm10-install', expect: { exit: 0, install: false, require: true, legit: true }, label: 'pnpm 10 install (dep builds blocked by default)', lock: false, cmd: (s) => pnpm(['install', '--no-frozen-lockfile'], s) },
  { id: 'pnpm10-min-release-age', expect: { exit: 0, install: false, require: false, legit: true }, label: 'pnpm 10 install, minimumReleaseAge 3 days', lock: false, pnpmAge: 4320,
    cmd: (s) => pnpm(['install', '--no-frozen-lockfile'], s) },
  // A poisoned mirror: same version, different bytes, matching packument,
  // and no fresh releases.
  { id: 'tamper-npm11-install', expect: { exit: 0, install: false, require: true, legit: true }, label: 'tampered tarball, npm 11 install, no lockfile', lock: false, tamper: true, cmd: () => npm11(['install']) },
  { id: 'tamper-npm11-ci', expect: { exit: 1, install: false, require: null, legit: false }, label: 'tampered tarball, npm 11 ci, lockfile', lock: true, tamper: true, cmd: () => npm11(['ci']) },
  { id: 'tamper-pnpm10-frozen', expect: { exit: 1, install: false, require: null, legit: false }, label: 'tampered tarball, pnpm 10 frozen lockfile', lock: true, tamper: true,
    cmd: (s) => pnpm(['install', '--frozen-lockfile'], s) },
];

const CODE = ['scripts/03-scenarios.mjs', 'scripts/01-build-fixtures.mjs', 'scripts/02-lockfiles.mjs', 'lib/registry.mjs',
  'lib/env.mjs', 'lib/run.mjs', 'lib/payload.js'];
const vtmp = mkdtempSync(join(tmpdir(), 'npm-controls-ver-'));
const venv = isolatedEnv(vtmp, 'http://127.0.0.1:48731/');
const versions = { npm11: (await run('npm', ['--version'], { env: venv })).out.trim(),
  npm12: (await run(process.execPath, [NPM12, '--version'], { env: venv })).out.trim(),
  pnpm: (await run('pnpm', ['--version'], { env: venv })).out.trim(), node: process.version };
rmSync(vtmp, { recursive: true, force: true });
const ver = (v) => v.split('.').map(Number);
const [n11a, n11b] = ver(versions.npm11);
if (!(n11a === 11 && n11b >= 21) || ver(versions.npm12)[0] !== 12 || ver(versions.pnpm)[0] !== 10 || ver(versions.node.slice(1))[0] < 24) {
  throw new Error(`need npm 11.21+, npm 12, pnpm 10 and Node 24+, got ${JSON.stringify(versions)}`);
}
const stamp = stampOf(CODE, { v: 2, versions, controls: CONTROLS.map((c) => c.id) });
const log = openRun('scenarios.jsonl', stamp, { replace: true });
log.write({ meta: true, versions, reps: REPS, cpu: cpus()[0]?.model ?? 'unknown' });
let mismatches = 0;

const installed = (dir, name) => {
  const top = join(dir, 'node_modules', name, 'package.json');
  if (existsSync(top)) return JSON.parse(readFileSync(top, 'utf8')).version;
  const pdir = join(dir, 'node_modules', '.pnpm');
  if (existsSync(pdir)) {
    const hit = readdirSync(pdir).find((d) => d.startsWith(`${name}@`));
    if (hit) return hit.slice(name.length + 1);
  }
  return null;
};

for (let rep = 1; rep <= REPS; rep++) {
  for (const c of CONTROLS) {
    const tmp = mkdtempSync(join(tmpdir(), `npm-controls-${c.id}-`));
    const dir = join(tmp, 'app');
    const markers = join(tmp, 'markers');
    mkdirSync(markers);
    cpSync(APP, dir, { recursive: true });
    if (!c.lock) { rmSync(join(dir, 'package-lock.json')); rmSync(join(dir, 'pnpm-lock.yaml')); }
    if (c.pnpmAge) writeFileSync(join(dir, 'pnpm-workspace.yaml'), `onlyBuiltDependencies:\n  - fakepkg-native-build\nminimumReleaseAge: ${c.pnpmAge}\n`);
    // The tamper runs have no fresh releases on the registry, so the only
    // change they see is the swapped tarball.
    const reg = await startRegistry({ phase: c.tamper ? 'before' : 'after', tamper: !!c.tamper });
    const canary = await startCanary();
    try {
      const env = isolatedEnv(tmp, reg.url, { DEMO_FAKE_SECRET: 'not-a-real-secret', DEMO_MARKER_DIR: markers, DEMO_CANARY_URL: canary.url });
      const [cmd, args] = c.cmd(join(tmp, 'store'));
      const inst = await run(cmd, args, { cwd: dir, env });
      // The test step: load every dependency, as a test suite would.
      const test = inst.code === 0
        ? await run(process.execPath, ['-e', "for (const m of ['fakepkg-http-kit','fakepkg-color-text','fakepkg-native-build']) require(m)"], { cwd: dir, env })
        : null;
      await new Promise((r) => setTimeout(r, 200)); // let the last canary post land
      const ran = readdirSync(markers).map((f) => f.replace(/\.json$/, '')).sort();
      // Results are published: keep temp paths out of them.
      const clean = (line) => line.split(tmp).join('<tmp>');
      const rec = {
        control: c.id, label: c.label, rep, install_exit: inst.code, install_ms: Math.round(inst.ms),
        test_exit: test?.code ?? null,
        versions: Object.fromEntries(['fakepkg-http-kit', 'fakepkg-color-text', 'fakepkg-crypto-helper', 'fakepkg-native-build'].map((n) => [n, installed(dir, n)])),
        payload_install: ran.includes('fakepkg-crypto-helper-install'),
        payload_require: test ? (ran.includes('fakepkg-color-text-require') || ran.includes('fakepkg-color-text-tampered-require')) : null,
        legit_build_ran: ran.includes('fakepkg-native-build-build'),
        canary_hits: canary.hits.length,
        secret_reached_canary: canary.hits.some((h) => h.secret === 'not-a-real-secret'),
        integrity_error: /EINTEGRITY|ERR_PNPM_TARBALL_INTEGRITY|integrity/i.test(inst.out) && inst.code !== 0,
        markers: ran,
        install_tail: inst.out.split('\n').filter((l) => /warn|error|ERR|block|script|integrity|release/i.test(l))
          .filter((l) => !/complete log of this run/.test(l)).map(clean).slice(-8),
      };
      const e = c.expect;
      rec.expected_ok = rec.install_exit === e.exit && rec.payload_install === e.install &&
        rec.payload_require === e.require && rec.legit_build_ran === e.legit &&
        rec.secret_reached_canary === (e.install || e.require === true) &&
        (test === null || test.code === 0);
      if (!rec.expected_ok) mismatches++;
      log.write(rec);
      console.log(`${c.id} rep ${rep}: exit ${rec.install_exit}, install payload ${rec.payload_install}, require payload ${rec.payload_require}, legit ${rec.legit_build_ran}, versions ${JSON.stringify(rec.versions)}`);
    } finally {
      await canary.close();
      await reg.close();
      rmSync(tmp, { recursive: true, force: true });
    }
  }
}
log.write({ done: true, mismatches });
log.close();
if (mismatches) { console.error(`${mismatches} run(s) did not match the expected outcome`); process.exit(1); }
