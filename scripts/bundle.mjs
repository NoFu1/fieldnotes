// Public bundles should not expose the builder's local account/source paths.
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function releaseEnvironment(environment, project, userHome) {
  const existing = environment.CARGO_ENCODED_RUSTFLAGS !== undefined
    ? environment.CARGO_ENCODED_RUSTFLAGS.split('\x1f').filter(Boolean)
    : (environment.RUSTFLAGS || '').split(/\s+/).filter(Boolean);
  const mappings = [`--remap-path-prefix=${userHome}=/build/user`, `--remap-path-prefix=${project}=/build/fieldnotes`];
  return { ...environment, CARGO_ENCODED_RUSTFLAGS: [...existing, ...mappings].join('\x1f') };
}

function main() {
  const project = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const environment = releaseEnvironment(process.env, project, homedir());
  for (const args of [
    [join(project, 'scripts/prepare-exiftool.mjs')],
    [join(project, 'node_modules/@tauri-apps/cli/tauri.js'), 'build', ...process.argv.slice(2)],
  ]) {
    const result = spawnSync(process.execPath, args, { cwd: project, stdio: 'inherit', env: environment });
    if (result.error) throw result.error;
    if (result.status !== 0) { process.exitCode = result.status || 1; return; }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
