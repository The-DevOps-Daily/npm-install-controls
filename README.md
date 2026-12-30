# npm install controls, tested

```bash
npm install --prefix tools/npm12 --ignore-scripts npm@12.2.3   # npm 12 next to your npm 11
node scripts/01-build-fixtures.mjs   # benign test packages, packed with npm pack
node scripts/02-lockfiles.mjs        # the app and its lockfiles, before the "attack"
node scripts/03-scenarios.mjs        # 11 install setups x 3 runs against a local registry
node scripts/04-overhead.mjs         # cost of the controls on a real install from registry.npmjs.org
node scripts/summarize.mjs           # writes results/summary.md
```

Node 24, npm 11.21+, pnpm 10. Steps 1 to 3 run offline on 127.0.0.1. Step 4
needs registry.npmjs.org. No Docker, no accounts.

A local registry (`lib/registry.mjs`) serves a small app's dependencies. After
the lockfiles are made, three things change on that registry, each modelled on
a real npm incident:

| Package | What changes | Modelled on |
|---|---|---|
| `fakepkg-http-kit` 2.0.1 | a patch release, 1 hour old, that adds a dependency `fakepkg-crypto-helper` 4.2.1 whose `postinstall` is the payload | axios 1.14.1 adding `plain-crypto-js` 4.2.1 |
| `fakepkg-color-text` 5.0.1 | a patch release, 2 hours old, with the payload in its code, so it runs when a test loads it | the chalk/debug compromise (payload in the code, no install script) |
| `fakepkg-color-text` 5.0.0 | same version, different bytes, matching packument (tamper runs only) | a poisoned mirror or cache |

`fakepkg-native-build` 1.0.0 has a legitimate install script that the app approved in
`allowScripts`, so the runs also show which controls break real builds.

The payload (`lib/payload.js`) is benign. It writes a marker file and posts
`{pkg, phase}` to a listener on 127.0.0.1, and only when the
test runner sets `DEMO_MARKER_DIR` and `DEMO_CANARY_URL`. If it can read the fake
`DEMO_FAKE_SECRET` the test runner puts in the environment, it sends that
value too, and nothing else.

Each install runs in a fresh temp copy with an empty cache and empty user and
global npm config (`lib/env.mjs`), so your own `~/.npmrc` does not leak in.

`04-overhead.mjs` installs a real 264-package project (`real/`) through a
counting proxy on 127.0.0.1 with an empty cache every run, 5 interleaved
rounds, and records time and wire bytes for metadata and tarballs.

`03-scenarios.mjs` checks every run against the outcome it expects for that
control (from the tools' docs and our first run) and exits non-zero on any
mismatch. `npm11-install`, which must show both payloads, is the positive
control for the detection itself.

Every results file is stamped with a hash of the code and tool versions that
wrote it and ends with a completion record; the summarizer refuses mixed
stamps and unfinished runs.

One thing we did not explain: in the first of five `npm12-ci` runs, npm 12
fetched 79 packuments (5.9 MB) before installing; the other four fetched none,
like every `npm ci` run on npm 11.

## Results

See [`results/summary.md`](results/summary.md).

MIT licensed.
