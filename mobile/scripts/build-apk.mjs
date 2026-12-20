import { Buffer } from 'node:buffer';
import console from 'node:console';
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, linkSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { URL, fileURLToPath } from 'node:url';

const mobileDir = dirname(dirname(fileURLToPath(import.meta.url)));
const version = JSON.parse(readFileSync(join(mobileDir, 'app.json'), 'utf8')).expo.version;
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  throw new Error('Set expo.version in mobile/app.json to MAJOR.MINOR.PATCH.');
}
const outputDir = join(mobileDir, 'dist', 'apk');
const output = join(outputDir, `taquanto_v${version}.apk`);
mkdirSync(outputDir, { recursive: true });
if (existsSync(output)) {
  throw new Error(`APK already exists: ${output}. Move it or bump expo.version before starting another build.`);
}

const build = spawnSync('eas', [
  'build', '--platform', 'android', '--profile', 'preview',
  '--wait', '--non-interactive', '--json',
], { cwd: mobileDir, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
if (build.error) throw build.error;
if (build.status !== 0) throw new Error('EAS build failed. No APK was downloaded.');

const result = JSON.parse(build.stdout);
const builds = Array.isArray(result) ? result : [result];
const artifact = builds.find(item => item.platform?.toUpperCase() === 'ANDROID'
  && item.status?.toUpperCase() === 'FINISHED');
if (!artifact || !artifact.artifacts?.buildUrl) {
  throw new Error('EAS did not return a finished Android build with an artifact.');
}
if (artifact.appVersion && artifact.appVersion !== version) {
  throw new Error('EAS returned an unexpected application version.');
}
const url = new URL(artifact.artifacts.buildUrl);
if (url.protocol !== 'https:' || !url.pathname.endsWith('.apk')) {
  throw new Error('EAS did not return an HTTPS APK URL.');
}

const temporaryDir = mkdtempSync(join(outputDir, '.download-'));
const temporaryFile = join(temporaryDir, 'app.apk');
try {
  const download = spawnSync('curl', [
    '--fail', '--location', '--proto', '=https', '--proto-redir', '=https',
    '--output', temporaryFile, url.href,
  ], { stdio: 'inherit' });
  if (download.error) throw download.error;
  if (download.status !== 0) throw new Error('APK download failed.');
  const fd = openSync(temporaryFile, 'r');
  try {
    const magic = Buffer.alloc(4);
    if (readSync(fd, magic, 0, magic.length, 0) !== 4 || magic.toString('hex') !== '504b0304') {
      throw new Error('The downloaded file is not an APK/ZIP archive.');
    }
  } finally {
    closeSync(fd);
  }
  // Atomically publish a complete file; never overwrite an existing release.
  linkSync(temporaryFile, output);
  console.log(`APK: ${output}\nExpo download URL: ${url.href}`);
} finally {
  rmSync(temporaryDir, { recursive: true, force: true });
}
