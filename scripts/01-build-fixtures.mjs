// Builds the test packages with `npm pack` and writes build/registry.json,
// which lib/registry.mjs serves. Every package is local and benign: the
// "malicious" ones run lib/payload.js, which only writes a marker file and
// posts to a loopback listener.
//
// Versions marked phase "after" do not exist when the lockfiles are made
// (scripts/02-lockfiles.mjs); they appear later, like a compromised release.
// ageHours is relative to the moment the registry starts, so the fixtures
// behave the same on any date.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const B = join(ROOT, 'build');
rmSync(B, { recursive: true, force: true });
mkdirSync(join(B, 'tarballs'), { recursive: true });

const plainIndex = (name) => `module.exports = function ${name.replace(/-/g, '_')}(x) { return String(x); };\n`;
const PKGS = [
  // A long-lived HTTP helper. Its compromised patch release only adds a new
  // dependency whose postinstall is the dropper (the axios 1.14.1 shape).
  { name: 'fakepkg-http-kit', version: '2.0.0', ageHours: 4000, phase: 'before', files: { 'index.js': plainIndex('fakepkg-http-kit') } },
  { name: 'fakepkg-http-kit', version: '2.0.1', ageHours: 1, phase: 'after', deps: { 'fakepkg-crypto-helper': '^4.2.1' },
    files: { 'index.js': plainIndex('fakepkg-http-kit') } },
  { name: 'fakepkg-crypto-helper', version: '4.2.1', ageHours: 2, phase: 'after', payload: true,
    scripts: { postinstall: 'node postinstall.js' },
    files: { 'index.js': plainIndex('fakepkg-crypto-helper'),
      'postinstall.js': "require('./payload.js')('fakepkg-crypto-helper', 'install');\n" } },
  // A popular formatting library whose fresh patch release runs its payload
  // when the code is loaded, with no install script (the chalk/debug shape).
  { name: 'fakepkg-color-text', version: '5.0.0', ageHours: 3000, phase: 'before', files: { 'index.js': plainIndex('fakepkg-color-text') } },
  { name: 'fakepkg-color-text', version: '5.0.1', ageHours: 2, phase: 'after', payload: true,
    files: { 'index.js': "require('./payload.js')('fakepkg-color-text', 'require');\n" + plainIndex('fakepkg-color-text') } },
  // A legitimate package that needs its install script (a native build).
  { name: 'fakepkg-native-build', version: '1.0.0', ageHours: 5000, phase: 'before',
    scripts: { install: 'node build.js' },
    files: { 'index.js': plainIndex('fakepkg-native-build'),
      'build.js': "const fs=require('node:fs'),p=require('node:path');const d=process.env.DEMO_MARKER_DIR;" +
        "if(d&&p.isAbsolute(d))fs.writeFileSync(p.join(d,'fakepkg-native-build-build.json'),'{}');\n" } },
  // Same name and version as fakepkg-color-text 5.0.0 but different bytes: what a
  // poisoned mirror or cache would serve. Only used by the tamper scenario.
  { name: 'fakepkg-color-text', version: '5.0.0', ageHours: 3000, phase: 'tampered', payload: true,
    files: { 'index.js': "require('./payload.js')('fakepkg-color-text-tampered', 'require');\n" + plainIndex('fakepkg-color-text') } },
];

const registry = {};
for (const p of PKGS) {
  const dir = join(B, 'src', `${p.name}-${p.version}-${p.phase}`);
  mkdirSync(dir, { recursive: true });
  // private: npm refuses to publish these by accident.
  const manifest = { name: p.name, version: p.version, private: true, main: 'index.js', license: 'MIT',
    description: 'Test fixture for npm-install-controls. Benign. Never published.' };
  if (p.deps) manifest.dependencies = p.deps;
  if (p.scripts) manifest.scripts = p.scripts;
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest, null, 2));
  // If someone runs npm in this folder, it talks to the local registry only.
  writeFileSync(join(dir, '.npmrc'), 'registry=http://127.0.0.1:48731/\n');
  for (const [f, body] of Object.entries(p.files)) writeFileSync(join(dir, f), body);
  if (p.payload) cpSync(join(ROOT, 'lib', 'payload.js'), join(dir, 'payload.js'));
  const out = join(B, 'tarballs', p.phase);
  mkdirSync(out, { recursive: true });
  execFileSync('npm', ['pack', '--silent', '--ignore-scripts', '--pack-destination', out], { cwd: dir });
  const file = readdirSync(out).find((f) => f === `${p.name}-${p.version}.tgz`);
  const bytes = readFileSync(join(out, file));
  (registry[p.name] ??= {})[`${p.version}@${p.phase}`] = {
    manifest, phase: p.phase, ageHours: p.ageHours,
    tarball: join('tarballs', p.phase, file),
    integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64'),
    shasum: createHash('sha1').update(bytes).digest('hex'),
  };
}
writeFileSync(join(B, 'registry.json'), JSON.stringify(registry, null, 2));
console.log(`built ${PKGS.length} tarballs into build/`);
