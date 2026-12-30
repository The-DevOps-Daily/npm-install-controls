# Results

## What each control let through, stamp 435ff7ac59d3c62a

npm 11.21.3 and 12.2.3, pnpm 10.33.0, Node v24.24.0, Cortex-A72. 3 runs per control, local registry. Runs matching the expected outcome: 33 of 33.

Install payload: `fakepkg-crypto-helper` postinstall ran. Require payload: the payload in `fakepkg-color-text` ran when the test step loaded it. Secret sent: a payload read the fake secret from the environment and posted it to the loopback listener. Legit build: the approved `fakepkg-native-build` install script ran. n/a: the install failed, so the test step did not run.

| Control | Install exit | Installed (fakepkg-http-kit, fakepkg-color-text, fakepkg-crypto-helper) | Install payload | Require payload | Secret sent | Legit build ran | Integrity error | Install time, median s |
|---|---|---|---|---|---|---|---|---|
| npm 11 install, no lockfile | 0 | 2.0.1, 5.0.1, 4.2.1 | yes | yes | yes | yes | no | 2.0 |
| npm 11 ci, lockfile | 0 | 2.0.0, 5.0.0, - | no | no | no | yes | no | 1.6 |
| npm 11 install --ignore-scripts | 0 | 2.0.1, 5.0.1, 4.2.1 | no | yes | yes | no | no | 1.5 |
| npm 11 install --strict-allow-scripts | 1 | -, -, - | no | n/a | no | no | no | 1.4 |
| npm 11 install --min-release-age=3 | 0 | 2.0.0, 5.0.0, - | no | no | no | yes | no | 1.6 |
| npm 12 install (scripts blocked by default) | 0 | 2.0.1, 5.0.1, 4.2.1 | no | yes | yes | yes | no | 1.7 |
| pnpm 10 install (dep builds blocked by default) | 0 | 2.0.1, 5.0.1, 4.2.1 | no | yes | yes | yes | no | 2.5 |
| pnpm 10 install, minimumReleaseAge 3 days | 0 | 2.0.0, 5.0.0, - | no | no | no | yes | no | 2.6 |
| tampered tarball, npm 11 install, no lockfile | 0 | 2.0.0, 5.0.0, - | no | yes | yes | yes | no | 1.6 |
| tampered tarball, npm 11 ci, lockfile | 1 | -, -, - | no | n/a | no | no | yes | 141.6 |
| tampered tarball, pnpm 10 frozen lockfile | 1 | 2.0.0, 5.0.0, - | no | n/a | no | no | yes | 71.9 |

## Cost on a real install from registry.npmjs.org, stamp 41ecbe3c561d0913

264 packages in the lockfile, npm 11.21.3 and 12.2.3, Node v24.24.0, Cortex-A72, 4 cores. Empty cache every run, 5 interleaved rounds. MB are HTTP response body bytes counted at the proxy, headers excluded.

| Config | ok runs | Total time, median s (min to max) | Metadata requests | Metadata MB, median | Tarball MB, median |
|---|---|---|---|---|---|
| npm11-ci | 5/5 | 12.0 (10.6 to 14.3) | 0 | 0.00 | 12.27 |
| npm11-ci-ignore-scripts | 5/5 | 10.7 (10.2 to 15.1) | 0 | 0.00 | 12.27 |
| npm11-ci+audit-signatures | 5/5 | 28.4 (26.2 to 32.6) | 213 | 11.22 | 12.27 |
| (of which `npm audit signatures`) | | 15.5 | | | |
| npm12-ci | 5/5 | 10.9 (10.8 to 14.4) | 0 | 0.00 | 12.27 |
| npm11-install-nolock | 5/5 | 24.2 (22.0 to 25.5) | 287 | 16.10 | 12.27 |
| npm11-install-nolock-min-release-age | 5/5 | 24.1 (21.7 to 25.6) | 287 | 16.10 | 12.26 |

`npm audit signatures` output (last run):

```text
213 packages have verified registry signatures

49 packages have verified attestations
(use --json --include-attestations to view attestation details)
```
