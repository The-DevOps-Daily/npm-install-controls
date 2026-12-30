// What the controls cost on a real install from registry.npmjs.org.
// A counting proxy on 127.0.0.1 forwards every GET to the public registry
// and counts HTTP response body bytes (as sent, compressed or not) for
// metadata and tarballs. Headers are not counted. Every run starts
// with an empty cache and no node_modules, like a CI job without a cache.
// Configs run interleaved, REPS rounds, order rotated each round.
// Writes results/overhead.jsonl.
//
// Needs network access to registry.npmjs.org. Uses real/package.json and
// real/package-lock.json (made by: node scripts/04-overhead.mjs --lock).
import { request as httpsRequest } from 'node:https';
import { createServer } from 'node:http';
import { cpSync, existsSync, mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { isolatedEnv } from '../lib/env.mjs';
import { run } from '../lib/run.mjs';
import { stampOf, openRun } from '../lib/runlog.mjs';

const ROOT = join(import.meta.dirname, '..');
const REAL = join(ROOT, 'real');
const NPM12 = join(ROOT, 'tools', 'npm12', 'node_modules', 'npm', 'bin', 'npm-cli.js');
const REPS = Number(process.env.REPS ?? 5);
const UPSTREAM = 'registry.npmjs.org';

function startProxy(port = 48732) {
  const c = { metaReq: 0, metaBytes: 0, tarReq: 0, tarBytes: 0, otherReq: 0, otherBytes: 0, errors: 0 };
  const server = createServer((req, res) => {
    // Only GETs (and the POST that `npm audit signatures` does not need) go upstream.
    if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405).end(); return; }
    const kind = req.url.endsWith('.tgz') ? 'tar' : (req.url.startsWith('/-/') ? 'other' : 'meta');
    const headers = { accept: req.headers.accept ?? '*/*', 'accept-encoding': req.headers['accept-encoding'] ?? 'identity',
      'user-agent': req.headers['user-agent'] ?? 'npm-install-controls' };
    const up = httpsRequest({ host: UPSTREAM, path: req.url, method: req.method, headers }, (ur) => {
      const h = { 'content-type': ur.headers['content-type'] ?? 'application/octet-stream' };
      if (ur.headers['content-encoding']) h['content-encoding'] = ur.headers['content-encoding'];
      if (ur.headers.location) h.location = ur.headers.location;
      res.writeHead(ur.statusCode, h);
      c[`${kind}Req`]++;
      ur.on('data', (d) => { c[`${kind}Bytes`] += d.length; });
      ur.pipe(res);
    });
    up.on('error', () => { c.errors++; if (!res.headersSent) res.writeHead(502); res.end(); });
    up.end();
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({
    url: `http://127.0.0.1:${port}/`, counters: c,
    reset: () => { for (const k of Object.keys(c)) c[k] = 0; },
    close: () => new Promise((r) => server.close(r)),
  })));
}

const npm11 = (args) => ['npm', args];
const npm12 = (args) => [process.execPath, [NPM12, ...args]];
const CONFIGS = [
  { id: 'npm11-ci', lock: true, steps: [npm11(['ci'])] },
  { id: 'npm11-ci-ignore-scripts', lock: true, steps: [npm11(['ci', '--ignore-scripts'])] },
  { id: 'npm11-ci+audit-signatures', lock: true, steps: [npm11(['ci']), npm11(['audit', 'signatures'])] },
  { id: 'npm12-ci', lock: true, steps: [npm12(['ci'])] },
  { id: 'npm11-install-nolock', lock: false, steps: [npm11(['install'])] },
  { id: 'npm11-install-nolock-min-release-age', lock: false, steps: [npm11(['install', '--min-release-age=3'])] },
];

const proxy = await startProxy();
try {
  if (process.argv.includes('--lock')) {
    const tmp = mkdtempSync(join(tmpdir(), 'npm-controls-reallock-'));
    const r = await run('npm', ['install', '--package-lock-only'], { cwd: REAL, env: isolatedEnv(tmp, proxy.url) });
    rmSync(tmp, { recursive: true, force: true });
    console.log(r.out.slice(-500));
    process.exit(r.code);
  }
  if (!existsSync(join(REAL, 'package-lock.json'))) throw new Error('make the lockfile first: --lock');
  const lock = JSON.parse(readFileSync(join(REAL, 'package-lock.json'), 'utf8'));
  const versions = { npm11: (await run('npm', ['--version'])).out.trim(), npm12: (await run(process.execPath, [NPM12, '--version'])).out.trim(), node: process.version };
  if (!versions.npm11.startsWith('11.') || !versions.npm12.startsWith('12.')) throw new Error(`need npm 11 and npm 12, got ${JSON.stringify(versions)}`);
  const stamp = stampOf(['scripts/04-overhead.mjs', 'lib/env.mjs', 'lib/run.mjs', 'real/package.json', 'real/package-lock.json'],
    { v: 2, versions, configs: CONFIGS.map((c) => c.id) });
  const log = openRun('overhead.jsonl', stamp, { replace: true });
  log.write({ meta: true, versions, reps: REPS, cpu: cpus()[0]?.model ?? 'unknown', cores: cpus().length,
    packages_in_lockfile: Object.keys(lock.packages).filter(Boolean).length });
  let failed = 0;
  for (let rep = 1; rep <= REPS; rep++) {
    const order = CONFIGS.map((_, i) => CONFIGS[(i + rep - 1) % CONFIGS.length]);
    for (const c of order) {
      const tmp = mkdtempSync(join(tmpdir(), `npm-controls-oh-${c.id}-`));
      const dir = join(tmp, 'app');
      cpSync(REAL, dir, { recursive: true });
      if (!c.lock) rmSync(join(dir, 'package-lock.json'));
      const env = isolatedEnv(tmp, proxy.url);
      proxy.reset();
      const steps = [];
      for (const [cmd, args] of c.steps) {
        const r = await run(cmd, args, { cwd: dir, env, timeoutMs: 900_000 });
        steps.push({ cmd: [cmd === process.execPath ? 'npm12' : cmd, ...args.filter((a) => a !== NPM12)].join(' '),
          exit: r.code, ms: Math.round(r.ms),
          tail: r.out.trim().split('\n').filter((l) => !/complete log of this run/.test(l)).slice(-4).map((l) => l.split(tmp).join('<tmp>')) });
        if (r.code !== 0) break;
      }
      const rec = { config: c.id, rep, ok: steps.every((s) => s.exit === 0), total_ms: steps.reduce((a, s) => a + s.ms, 0), steps, ...proxy.counters };
      if (!rec.ok) failed++;
      log.write(rec);
      console.log(`${c.id} rep ${rep}: ${rec.ok ? 'ok' : 'FAILED'} ${rec.total_ms} ms, meta ${rec.metaReq} req ${(rec.metaBytes / 1e6).toFixed(2)} MB, tarballs ${(rec.tarBytes / 1e6).toFixed(2)} MB`);
      rmSync(tmp, { recursive: true, force: true });
    }
  }
  log.write({ done: true, failed });
  log.close();
} finally {
  await proxy.close();
}
