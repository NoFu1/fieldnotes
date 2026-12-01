import test from 'node:test';
import assert from 'node:assert/strict';
import { readBackupPreference, saveBackupPreference } from '../src/preferences.ts';

test('backup creation defaults on unless an explicit disabled preference is stored', () => {
  for (const value of [null, '', 'true', '0', 'invalid']) assert.equal(readBackupPreference({ getItem: () => value }), true);
  assert.equal(readBackupPreference({ getItem: () => 'false' }), false);
  assert.equal(readBackupPreference({ getItem: () => { throw new Error('Storage unavailable'); } }), true);
});

test('an explicit backup choice is remembered and storage failure is harmless', () => {
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  saveBackupPreference(false, storage);
  assert.equal(readBackupPreference(storage), false);
  saveBackupPreference(true, storage);
  assert.equal(readBackupPreference(storage), true);
  assert.doesNotThrow(() => saveBackupPreference(false, { setItem: () => { throw new Error('Storage unavailable'); } }));
});
