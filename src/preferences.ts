const backupKey = 'fieldnotes-create-backups';

export function readBackupPreference(storage?: Pick<Storage, 'getItem'>): boolean {
  try {
    // An explicit opt-out is required; missing/unreadable/invalid settings keep backups on.
    return (storage ?? localStorage).getItem(backupKey) !== 'false';
  } catch {
    return true;
  }
}

export function saveBackupPreference(createBackup: boolean, storage?: Pick<Storage, 'setItem'>): void {
  try { (storage ?? localStorage).setItem(backupKey, String(createBackup)); }
  catch { /* The selected value still applies for the current session. */ }
}
