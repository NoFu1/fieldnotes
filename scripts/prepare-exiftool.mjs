// Stage ExifTool's pure Perl distribution, independent of Homebrew's absolute paths.
import { existsSync, realpathSync, mkdirSync, cpSync, writeFileSync, chmodSync, rmSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { makeOwnerWritable } from './resource-permissions.mjs';
const project = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const target = join(project, 'src-tauri/resources/exiftool');
function distribution(root) {
  for (const [script, lib] of [['exiftool', 'lib'], ['bin/exiftool', 'lib/perl5']]) {
    if (existsSync(join(root, script)) && existsSync(join(root, lib, 'Image/ExifTool.pm'))) return { script: join(root, script), lib: join(root, lib), root };
  }
}
function findSource() {
  if (process.argv[2]) return distribution(resolve(process.argv[2]));
  for (const folder of [...(process.env.PATH || '').split(delimiter), '/opt/homebrew/bin', '/usr/local/bin']) {
    const candidate = join(folder, 'exiftool');
    if (!existsSync(candidate)) continue;
    const executable = realpathSync(candidate);
    const parent = dirname(executable);
    for (const root of [parent, resolve(parent, '..', 'libexec'), resolve(parent, '..')]) {
      const found = distribution(root); if (found) return found;
    }
  }
}
function check() {
  const result = spawnSync(join(target, 'exiftool'), ['-ver'], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`Bundled ExifTool cannot run with macOS system Perl: ${result.error || result.stderr}`);
  console.log(`Staged ExifTool ${result.stdout.trim()} with local Perl modules.`);
}
try {
  makeOwnerWritable(target);
  const source = findSource();
  if (source && resolve(source.lib) === join(target, 'lib')) {
    check();
  } else if (!source) {
    if (existsSync(join(target, 'exiftool'))) check();
    else throw new Error('Install ExifTool (brew install exiftool), or pass the path to an extracted ExifTool distribution.');
  } else {
    mkdirSync(target, { recursive: true });
    rmSync(join(target, 'lib'), { recursive: true, force: true });
    mkdirSync(join(target, 'lib'), { recursive: true });
    // ExifTool JPEG support needs these pure Perl modules, not Homebrew's native extensions.
    for (const name of ['Image', 'File']) {
      if (existsSync(join(source.lib, name))) cpSync(join(source.lib, name), join(target, 'lib', name), { recursive: true, filter: path => !/\.(bundle|dylib|so)$/.test(path) });
    }
    cpSync(source.script, join(target, 'exiftool.pl'));
    writeFileSync(join(target, 'exiftool'), '#!/bin/sh\nbase=$(CDPATH= cd "$(dirname "$0")" && pwd)\nexec /usr/bin/perl -I"$base/lib" "$base/exiftool.pl" "$@"\n');
    chmodSync(join(target, 'exiftool'), 0o755);
    for (const name of ['README', 'Changes', 'LICENSE', 'LICENSE.txt']) {
      for (const root of [source.root, resolve(source.root, '..')]) {
        if (existsSync(join(root, name))) { cpSync(join(root, name), join(target, name)); break; }
      }
    }
    writeFileSync(join(target, 'NOTICE.txt'), 'ExifTool by Phil Harvey. https://exiftool.org/\nDistributed under the same terms as Perl itself (Artistic License or GNU GPL).\nOriginal notices remain in the Perl source files and accompanying README.\nThis launcher uses macOS /usr/bin/perl and only the bundled ExifTool modules.\n');
    makeOwnerWritable(target);
    check();
  }
} catch (error) { console.error(error.message); process.exitCode = 1; }
