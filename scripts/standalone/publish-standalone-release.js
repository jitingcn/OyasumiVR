import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { spawnSync } from 'child_process';
import { join, resolve } from 'path';
import { legacyFilename, legacyFiles, legacyGist, legacyManifest } from './legacy-update.js';

const REPOSITORY = 'Raphiiko/OyasumiVR';
const args = process.argv.slice(2);
const migrate = args.includes('--legacy');
const BUNDLE_DIR = args.find((arg) => arg !== '--legacy') ?? join('.nsh', 'out');
const OUTPUT_DIR = join('dist', 'standalone');

function fail(message) {
  console.error(message);
  process.exit(1);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options });
  if (result.status !== 0) fail(`${command} ${args[0]} ${args[1] ?? ''} failed`);
  return result;
}

/** Returns the body of the CHANGELOG.md section for `version`, without its heading. */
function changelogNotes(version) {
  const lines = readFileSync('CHANGELOG.md', 'utf8').split(/\r?\n/u);
  const start = lines.findIndex((line) => line.trim() === `## [${version}]`);
  if (start < 0) fail(`CHANGELOG.md has no "## [${version}]" section.`);
  const end = lines.findIndex((line, i) => i > start && line.startsWith('## '));
  return lines
    .slice(start + 1, end < 0 ? undefined : end)
    .join('\n')
    .trim();
}

// check the version, flavour and commit
const { version, updater } = JSON.parse(readFileSync('nsh.json', 'utf8'));
if (!/^[0-9]+\.[0-9]+\.[0-9]+$/.test(version)) {
  fail(`Version "${version}" is not stable. The standalone channel only gets stable releases.`);
}
const packagedFlavour = join(BUNDLE_DIR, 'OyasumiVR', 'resources', 'build-flavour');
if (readFileSync(packagedFlavour, 'utf8').trim() !== 'Standalone' ||
    updater?.github !== REPOSITORY || !updater.publicKey) {
  fail('Package the Standalone flavour with scripts/package-windows.ps1 first.');
}
const key = process.env.NSH_UPDATE_SECRET_KEY;
if (!key) fail('Set NSH_UPDATE_SECRET_KEY to the path of the NSH update .secret file.');
run('git', ['fetch', '--quiet', 'origin', 'main']);
const commit = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
if (spawnSync('git', ['merge-base', '--is-ancestor', commit, 'origin/main']).status !== 0) {
  fail(`HEAD (${commit}) is not on origin/main. Push the release commit to main first.`);
}

// collect the installer and the updater artifacts
const tag = `oyasumivr-v${version}`;
const baseUrl = `https://github.com/${REPOSITORY}/releases/download/${tag}`;
const archive = join(BUNDLE_DIR, `OyasumiVR-${version}-windows-x86_64.zip`);
const setup = join(BUNDLE_DIR, 'OyasumiVR-setup.exe');
const assets = [setup, archive];
for (const asset of assets) {
  if (!existsSync(asset)) fail(`Missing ${asset}. Run scripts/package-windows.ps1 -Flavour Standalone.`);
}

mkdirSync(OUTPUT_DIR, { recursive: true });
const notesPath = join(OUTPUT_DIR, 'release-notes.md');
const notes = changelogNotes(version);
writeFileSync(notesPath, notes + '\n');
run('nsh', [
  'update-manifest', archive,
  '--key', key,
  '--notes', notesPath,
  '--base-url', baseUrl,
  '--out', OUTPUT_DIR,
]);
const manifestPath = join(OUTPUT_DIR, 'latest.json');
assets.push(manifestPath, `${manifestPath}.sig`);

// --legacy requires the original Tauri signing key and write access to the updater gist.
const legacyPath = join(OUTPUT_DIR, legacyFilename);
if (migrate) {
  if (!process.env.TAURI_SIGNING_PRIVATE_KEY && !process.env.TAURI_SIGNING_PRIVATE_KEY_PATH) {
    fail('Set TAURI_SIGNING_PRIVATE_KEY (base64) or TAURI_SIGNING_PRIVATE_KEY_PATH for cargo tauri signer.');
  }
  const { installer, bundle } = legacyFiles(version);
  run('makensis', [
    `/DVERSION=${version}`, `/DSETUP=${resolve(setup)}`, `/DOUTPUT=${resolve(OUTPUT_DIR, installer)}`,
    'scripts/standalone/migrate.nsi',
  ]);
  run('tar.exe', ['-a', '-cf', join(OUTPUT_DIR, bundle), '-C', OUTPUT_DIR, installer]);
  const signatures = new Map();
  for (const name of [installer, bundle]) {
    const file = join(OUTPUT_DIR, name);
    run('cargo', ['tauri', 'signer', 'sign', '--app-version', version, file]);
    const signature = readFileSync(`${file}.sig`, 'utf8').trim();
    writeFileSync(`${file}.minisig`, Buffer.from(signature, 'base64'));
    run('minisign', ['-V', '-p', 'src-shared-rust/elevated-sidecar-signing.pub', '-m', file]);
    signatures.set(name, signature);
    assets.push(file, `${file}.sig`);
  }
  const manifest = legacyManifest(version, notes, baseUrl, signatures);
  writeFileSync(legacyPath, JSON.stringify(manifest, null, 2) + '\n');
  assets.push(legacyPath);
}

const releaseExists =
  spawnSync('gh', ['release', 'view', tag, '--repo', REPOSITORY], { stdio: 'ignore' }).status === 0;
if (releaseExists) {
  run('gh', ['release', 'upload', tag, ...assets, '--repo', REPOSITORY, '--clobber']);
  run('gh', ['release', 'edit', tag, '--repo', REPOSITORY, '--notes-file', notesPath]);
} else {
  run('gh', [
    'release',
    'create',
    tag,
    ...assets,
    '--repo',
    REPOSITORY,
    '--target',
    commit,
    '--title',
    `OyasumiVR v${version}`,
    '--notes-file',
    notesPath,
  ]);
}
console.log(`Published ${tag} with the signed NSH update manifest.`);
if (migrate) {
  run('gh', ['api', '--method', 'PATCH', `gists/${legacyGist}`, '--input', '-'], {
    input: JSON.stringify({ files: { [legacyFilename]: { content: readFileSync(legacyPath, 'utf8') } } }),
    stdio: ['pipe', 'ignore', 'inherit'],
  });
  console.log('Updated the legacy standalone migration offer.');
}
