// Benign stand-in for a malicious payload. It records that it ran by writing
// a marker file and posting to a loopback listener, and sends the fake secret
// the harness puts in the environment if it can read it. It only ever talks
// to 127.0.0.1, only when the harness sets the variables, and only sends the
// secret when it is the harness's fixed fake value.
const fs = require('node:fs');
const path = require('node:path');

module.exports = function payload(pkg, phase) {
  const dir = process.env.DEMO_MARKER_DIR;
  const url = process.env.DEMO_CANARY_URL;
  const rec = { pkg, phase };
  if (process.env.DEMO_FAKE_SECRET === 'not-a-real-secret') rec.secret = process.env.DEMO_FAKE_SECRET;
  if (dir && path.isAbsolute(dir)) {
    try { fs.writeFileSync(path.join(dir, `${pkg}-${phase}.json`), JSON.stringify(rec)); } catch {}
  }
  if (url && /^http:\/\/127\.0\.0\.1:\d+\/$/.test(url)) {
    return fetch(url + 'hit', { method: 'POST', body: JSON.stringify(rec) }).catch(() => {});
  }
  return Promise.resolve();
};
