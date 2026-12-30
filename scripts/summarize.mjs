// Reads results/*.jsonl and writes results/summary.md.
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readRun } from '../lib/runlog.mjs';

const R = join(import.meta.dirname, '..', 'results');
const has = (f) => existsSync(join(R, f));
const med = (xs) => { const s = [...xs].sort((a, b) => a - b); const n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
const yn = (xs) => (xs.every(Boolean) ? 'yes' : xs.some(Boolean) ? `MIXED (${xs.filter(Boolean).length}/${xs.length})` : 'no');
const out = ['# Results', ''];

if (has('scenarios.jsonl')) {
  const r = readRun('scenarios.jsonl');
  if (!r.some((x) => x.done)) throw new Error('scenarios.jsonl has no completion record');
  const meta = r.find((x) => x.meta);
  const rows = r.filter((x) => x.control);
  out.push(`## What each control let through, stamp ${r[0].stamp}`, '',
    `npm ${meta.versions.npm11} and ${meta.versions.npm12}, pnpm ${meta.versions.pnpm}, Node ${meta.versions.node}, ${meta.cpu}. ${meta.reps} runs per control, local registry. ` +
    `Runs matching the expected outcome: ${r.filter((x) => x.control && x.expected_ok).length} of ${r.filter((x) => x.control).length}.`, '',
    'Install payload: `fakepkg-crypto-helper` postinstall ran. Require payload: the payload in `fakepkg-color-text` ran when the test step loaded it. ' +
    'Secret sent: a payload read the fake secret from the environment and posted it to the loopback listener. Legit build: the approved `fakepkg-native-build` install script ran. ' +
    'n/a: the install failed, so the test step did not run.', '',
    '| Control | Install exit | Installed (fakepkg-http-kit, fakepkg-color-text, fakepkg-crypto-helper) | Install payload | Require payload | Secret sent | Legit build ran | Integrity error | Install time, median s |',
    '|---|---|---|---|---|---|---|---|---|');
  for (const id of [...new Set(rows.map((x) => x.control))]) {
    const xs = rows.filter((x) => x.control === id);
    const v = [...new Set(xs.map((x) => `${x.versions['fakepkg-http-kit'] ?? '-'}, ${x.versions['fakepkg-color-text'] ?? '-'}, ${x.versions['fakepkg-crypto-helper'] ?? '-'}`))].join(' / ');
    out.push(`| ${xs[0].label} | ${[...new Set(xs.map((x) => x.install_exit))].join('/')} | ${v} | ${yn(xs.map((x) => x.payload_install))} | ` +
      `${xs.every((x) => x.payload_require === null) ? 'n/a' : yn(xs.map((x) => x.payload_require))} | ${yn(xs.map((x) => x.secret_reached_canary))} | ${yn(xs.map((x) => x.legit_build_ran))} | ` +
      `${yn(xs.map((x) => x.integrity_error))} | ${(med(xs.map((x) => x.install_ms)) / 1000).toFixed(1)} |`);
  }
  out.push('');
}

if (has('overhead.jsonl')) {
  const r = readRun('overhead.jsonl');
  if (!r.some((x) => x.done)) throw new Error('overhead.jsonl has no completion record');
  const meta = r.find((x) => x.meta);
  const rows = r.filter((x) => x.config);
  out.push(`## Cost on a real install from registry.npmjs.org, stamp ${r[0].stamp}`, '',
    `${meta.packages_in_lockfile} packages in the lockfile, npm ${meta.versions.npm11} and ${meta.versions.npm12}, Node ${meta.versions.node}, ` +
    `${meta.cpu}, ${meta.cores} cores. Empty cache every run, ${meta.reps} interleaved rounds. MB are HTTP response body bytes counted at the proxy, headers excluded.`, '',
    '| Config | ok runs | Total time, median s (min to max) | Metadata requests | Metadata MB, median | Tarball MB, median |',
    '|---|---|---|---|---|---|');
  for (const id of [...new Set(rows.map((x) => x.config))]) {
    const xs = rows.filter((x) => x.config === id);
    const ok = xs.filter((x) => x.ok);
    const t = ok.map((x) => x.total_ms / 1000);
    out.push(`| ${id} | ${ok.length}/${xs.length} | ${t.length ? `${med(t).toFixed(1)} (${Math.min(...t).toFixed(1)} to ${Math.max(...t).toFixed(1)})` : 'n/a'} | ` +
      `${ok.length ? med(ok.map((x) => x.metaReq)) : 'n/a'} | ${ok.length ? (med(ok.map((x) => x.metaBytes)) / 1e6).toFixed(2) : 'n/a'} | ` +
      `${ok.length ? (med(ok.map((x) => x.tarBytes)) / 1e6).toFixed(2) : 'n/a'} |`);
    const audit = ok.map((x) => x.steps.find((s) => s.cmd.includes('audit signatures'))).filter(Boolean);
    if (audit.length) out.push(`| (of which \`npm audit signatures\`) | | ${med(audit.map((s) => s.ms / 1000)).toFixed(1)} | | | |`);
  }
  const fails = rows.filter((x) => !x.ok);
  if (fails.length) out.push('', 'Failed runs:', '', ...fails.map((x) => `- ${x.config} rep ${x.rep}: ${JSON.stringify(x.steps.at(-1))}`));
  const audit = rows.flatMap((x) => x.steps.filter((s) => s.cmd.includes('audit signatures')));
  if (audit.length) out.push('', '`npm audit signatures` output (last run):', '', '```text', ...audit.at(-1).tail, '```');
  out.push('');
}

writeFileSync(join(R, 'summary.md'), out.join('\n'));
console.log(out.join('\n'));
