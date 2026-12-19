import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { flavours, flavourFile } from './build-flavour.js';

const flavour = flavours.find((name) => name.toUpperCase() === process.argv[2]?.toUpperCase());
if (!flavour) throw new Error('Usage: node scripts/set-flavour.js Dev|Standalone|Steam');

const config = JSON.parse(readFileSync('nsh.json', 'utf8'));
if (flavour === 'Standalone') {
  const publicKey = process.env.NSH_UPDATE_PUBLIC_KEY?.trim() || config.updater?.publicKey;
  if (!publicKey) throw new Error('Set NSH_UPDATE_PUBLIC_KEY to the contents of the NSH update .pub file.');
  config.updater = { github: 'Raphiiko/OyasumiVR', publicKey };
} else {
  delete config.updater;
}

const appKey = `steam.overlay.2538150-${flavour.toUpperCase()}`;
const files = ['resources/manifest.vrmanifest', ...readdirSync('resources/input')
  .filter((name) => name.endsWith('.json'))
  .map((name) => `resources/input/${name}`)];
for (const path of files) {
  const source = readFileSync(path, 'utf8');
  const updated = source.replace(/("app_key"\s*:\s*")[^"]+"/g, `$1${appKey}"`);
  if (source !== updated) writeFileSync(path, updated);
}
writeFileSync('nsh.json', JSON.stringify(config, null, 2) + '\n');
writeFileSync(flavourFile, flavour + '\n');
console.log(`Selected ${flavour} (${appKey})`);
