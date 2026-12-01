import test from 'node:test';
import assert from 'node:assert/strict';
import { releaseEnvironment } from '../scripts/bundle.mjs';

test('release remapping preserves source paths containing spaces as single flags', () => {
  const result = releaseEnvironment({ PATH: '/bin' }, '/Users/example/My Project', '/Users/example');
  assert.deepEqual(result.CARGO_ENCODED_RUSTFLAGS.split('\x1f'), [
    '--remap-path-prefix=/Users/example=/build/user',
    '--remap-path-prefix=/Users/example/My Project=/build/fieldnotes',
  ]);
  assert.equal(result.PATH, '/bin');
});

test('release remapping preserves existing Rust flags and their Cargo precedence', () => {
  const result = releaseEnvironment({ CARGO_ENCODED_RUSTFLAGS: '-C\x1ftarget-cpu=generic', RUSTFLAGS: '--cfg ignored' }, '/project', '/home/example');
  assert.deepEqual(result.CARGO_ENCODED_RUSTFLAGS.split('\x1f').slice(0, 2), ['-C', 'target-cpu=generic']);
  assert.equal(result.CARGO_ENCODED_RUSTFLAGS.includes('--cfg ignored'), false);
  const normal = releaseEnvironment({ RUSTFLAGS: '-C opt-level=2' }, '/project', '/home/example');
  assert.deepEqual(normal.CARGO_ENCODED_RUSTFLAGS.split('\x1f').slice(0, 2), ['-C', 'opt-level=2']);
});
