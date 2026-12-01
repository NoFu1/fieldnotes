import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, statSync, chmodSync, symlinkSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeOwnerWritable } from '../scripts/resource-permissions.mjs';

test('staged read-only modules can be overwritten repeatedly and executables stay executable', t => {
  const root = mkdtempSync(join(tmpdir(), 'fieldnotes-permissions-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const lib = join(root, 'lib'); mkdirSync(lib);
  const module = join(lib, 'ExifTool.pm'), launcher = join(root, 'exiftool'), replacement = join(root, 'replacement');
  writeFileSync(module, 'old'); chmodSync(module, 0o444);
  writeFileSync(launcher, '#!/bin/sh\n'); chmodSync(launcher, 0o555);
  writeFileSync(replacement, 'updated');
  for (let i = 0; i < 2; i++) {
    makeOwnerWritable(root);
    copyFileSync(replacement, module);
    assert.equal(readFileSync(module, 'utf8'), 'updated');
    assert.equal(statSync(launcher).mode & 0o777, 0o755);
  }
});

test('resource permission repair never follows symlinks', t => {
  const root = mkdtempSync(join(tmpdir(), 'fieldnotes-symlink-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const resources = join(root, 'resources'); mkdirSync(resources);
  const external = join(root, 'external'); writeFileSync(external, 'private'); chmodSync(external, 0o444);
  symlinkSync(external, join(resources, 'link'));
  makeOwnerWritable(resources);
  assert.equal(statSync(external).mode & 0o777, 0o444);
});
