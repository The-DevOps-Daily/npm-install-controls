// Stamped, single-writer JSONL result files. A run refuses to append to a
// file written by other code, and the summarizer refuses mixed stamps.
import { createHash } from 'node:crypto';
import { readFileSync, openSync, writeSync, closeSync, existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export function stampOf(files, config) {
  const h = createHash('sha256');
  for (const f of [...files].sort()) {
    h.update(f);
    h.update(readFileSync(join(ROOT, f)));
  }
  h.update(JSON.stringify(config));
  return h.digest('hex').slice(0, 16);
}

// `replace: true` starts a fresh file, but only after taking the lock.
export function openRun(file, stamp, { replace = false } = {}) {
  const path = join(ROOT, 'results', file);
  const lock = `${path}.lock`;
  const lfd = openSync(lock, 'wx'); // throws if another writer holds it
  writeSync(lfd, String(process.pid));
  closeSync(lfd);
  if (replace && existsSync(path)) unlinkSync(path);
  if (existsSync(path)) {
    const first = readFileSync(path, 'utf8').split('\n').find(Boolean);
    if (first && JSON.parse(first).stamp !== stamp) {
      unlinkSync(lock);
      throw new Error(`${file} was written by other code (stamp mismatch); move it away first`);
    }
  }
  const fd = openSync(path, 'a');
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    process.off('exit', release);
    try { closeSync(fd); } catch {}
    try { unlinkSync(lock); } catch {}
  };
  process.on('exit', release);
  return {
    write: (rec) => writeSync(fd, JSON.stringify({ stamp, ts: new Date().toISOString(), ...rec }) + '\n'),
    close: release,
  };
}

export function readRun(file) {
  const path = join(ROOT, 'results', file);
  const recs = readFileSync(path, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const stamps = new Set(recs.map((r) => r.stamp));
  if (stamps.size !== 1 || recs.some((r) => !r.stamp)) {
    throw new Error(`${file}: mixed or missing stamps ${[...stamps].join(',')}`);
  }
  return recs;
}
