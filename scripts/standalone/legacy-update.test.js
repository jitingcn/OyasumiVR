import assert from 'node:assert/strict';
import test from 'node:test';
import { legacyManifest } from './legacy-update.js';

const base = 'https://github.com/Raphiiko/OyasumiVR/releases/download/oyasumivr-v26.12.0';

test('Tauri 1 downloads the zip, Tauri 2 NSIS downloads the executable with its own signature', () => {
  const manifest = legacyManifest('26.12.0', 'Release notes', base, new Map([
    ['OyasumiVR_26.12.0_x64-setup.exe', 'signed-exe'],
    ['OyasumiVR_26.12.0_x64-setup.nsis.zip', 'signed-zip'],
  ]));
  assert.equal(manifest.version, '26.12.0');
  assert.deepEqual(manifest.platforms, {
    'windows-x86_64': { signature: 'signed-zip', url: `${base}/OyasumiVR_26.12.0_x64-setup.nsis.zip` },
    'windows-x86_64-nsis': { signature: 'signed-exe', url: `${base}/OyasumiVR_26.12.0_x64-setup.exe` },
  });
});

test('a missing executable signature blocks the migration offer', () => {
  const signatures = new Map([['OyasumiVR_26.12.0_x64-setup.nsis.zip', 'signed-zip']]);
  assert.throws(() => legacyManifest('26.12.0', '', base, signatures), /setup\.exe/);
});
