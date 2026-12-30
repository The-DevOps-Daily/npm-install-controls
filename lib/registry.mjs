// A minimal npm registry on 127.0.0.1 serving build/registry.json.
//   phase "before": only the long-lived versions exist (lockfiles are made here)
//   phase "after":  the fresh compromised versions are published too
//   tamper: fakepkg-color-text 5.0.0 is served with different bytes and a matching
//           packument integrity, as a poisoned mirror would
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');

export function startRegistry({ phase = 'after', tamper = false, port = 48731 } = {}) {
  const reg = JSON.parse(readFileSync(join(ROOT, 'build', 'registry.json'), 'utf8'));
  const started = Date.now();
  const requests = [];
  let base;

  const pick = (name) => {
    const out = {};
    for (const e of Object.values(reg[name] ?? {})) {
      const v = e.manifest.version;
      if (e.phase === 'tampered') continue;
      if (e.phase === 'after' && phase !== 'after') continue;
      out[v] = (tamper && name === 'fakepkg-color-text' && v === '5.0.0') ? reg[name]['5.0.0@tampered'] : e;
    }
    return out;
  };

  const packument = (name) => {
    const vs = pick(name);
    const keys = Object.keys(vs).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    if (!keys.length) return null;
    const iso = (e) => new Date(started - e.ageHours * 3600_000).toISOString();
    const versions = {};
    const time = {};
    for (const k of keys) {
      const e = vs[k];
      versions[k] = { ...e.manifest, _id: `${name}@${k}`,
        hasInstallScript: !!(e.manifest.scripts?.install || e.manifest.scripts?.preinstall || e.manifest.scripts?.postinstall),
        dist: { tarball: `${base}/${name}/-/${name}-${k}.tgz`, integrity: e.integrity, shasum: e.shasum } };
      time[k] = iso(e);
    }
    const ages = keys.map((k) => vs[k].ageHours);
    time.created = new Date(started - Math.max(...ages) * 3600_000).toISOString();
    time.modified = new Date(started - Math.min(...ages) * 3600_000).toISOString();
    return { _id: name, name, 'dist-tags': { latest: keys.at(-1) }, versions, time };
  };

  const server = createServer((req, res) => {
    const u = new URL(req.url, 'http://local');
    requests.push({ method: req.method, path: u.pathname, accept: req.headers.accept ?? '' });
    const parts = u.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    if (req.method === 'GET' && parts.length === 1 && reg[parts[0]]) {
      const doc = packument(parts[0]);
      if (doc) {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify(doc));
      }
    }
    if (req.method === 'GET' && parts.length === 3 && parts[1] === '-' && reg[parts[0]]) {
      const m = parts[2].match(/^(.+)-(\d+\.\d+\.\d+)\.tgz$/);
      const e = m && m[1] === parts[0] && pick(parts[0])[m[2]];
      if (e) {
        res.writeHead(200, { 'content-type': 'application/octet-stream' });
        return res.end(readFileSync(join(ROOT, 'build', e.tarball)));
      }
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end('{"error":"Not found"}');
  });

  // A fixed port, because lockfiles record the tarball URL.
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => {
    base = `http://127.0.0.1:${server.address().port}`;
    resolve({ url: base + '/', requests, close: () => new Promise((r) => server.close(r)) });
  }));
}

// Loopback listener that records what the payloads post.
export function startCanary() {
  const hits = [];
  const server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (c) => { if (body.length < 4096) body += c; });
    req.on('end', () => {
      try { hits.push(JSON.parse(body)); } catch { hits.push({ unparsed: true }); }
      res.writeHead(204).end();
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    url: `http://127.0.0.1:${server.address().port}/`, hits, close: () => new Promise((r) => server.close(r)),
  })));
}
