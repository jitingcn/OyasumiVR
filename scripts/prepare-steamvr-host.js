import { execFileSync } from 'node:child_process';
import { appendFileSync, copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const crate = 'nsh-platform-windows';
const version = '0.10.1';
const registry = join(process.env.CARGO_HOME || join(homedir(), '.cargo'), 'registry', 'src');
function source() {
  return existsSync(registry) && readdirSync(registry)
    .map(dir => join(registry, dir, `${crate}-${version}`))
    .find(dir => existsSync(join(dir, 'src', 'app_window.rs')));
}
let upstream = source();
if (!upstream) {
  execFileSync('cargo', ['info', `${crate}@${version}`], { stdio: 'inherit' });
  upstream = source();
}
if (!upstream) throw new Error(`${crate} ${version} not found in ${registry}`);

// Keep the pinned crate and the user's Cargo registry intact. Only this app uses the patch.
const host = resolve('.nsh', crate);
cpSync(upstream, host, { recursive: true });
execFileSync('git', [
  'apply', '--no-index', `--directory=.nsh/${crate}`, 'scripts/steamvr/nsh.patch',
], { stdio: 'inherit' });
mkdirSync(join(host, 'src', 'app_window'), { recursive: true });
copyFileSync('scripts/steamvr/steamvr.rs', join(host, 'src', 'app_window', 'steamvr.rs'));
appendFileSync(join(host, 'Cargo.toml'), `
[target.'cfg(windows)'.dependencies.oyasumi-vr-overlay]
path = "../../crates/oyasumi-vr-overlay"
`);
writeFileSync('.nsh/steamvr-host.toml', `[patch.crates-io]\n${crate} = { path = ".nsh/${crate}" }\n`);
