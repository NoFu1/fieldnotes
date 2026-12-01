import { existsSync, lstatSync, chmodSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// Homebrew modules are often 0444/0555. Generated resources must remain
// owner-writable so staging and Tauri's subsequent copies can replace them.
export function makeOwnerWritable(path) {
  if (!existsSync(path)) return;
  const info = lstatSync(path);
  if (info.isSymbolicLink()) return;
  chmodSync(path, info.mode | 0o200);
  if (info.isDirectory()) {
    for (const name of readdirSync(path)) makeOwnerWritable(join(path, name));
  }
}
