import { useEffect, useRef, useState } from 'react';
import { Aperture, Copy, Check } from 'lucide-react';
import { appVersion } from './version';

const commands = {
  homebrew: 'brew update\nbrew upgrade NoFu1/fieldnotes/fieldnotes',
  source: 'git pull --ff-only\nnpm ci\nnpm run bundle -- --bundles app',
};
export default function UpdatesDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [method, setMethod] = useState<'homebrew' | 'source'>(() => import.meta.env.VITE_FIELDNOTES_INSTALL_METHOD === 'homebrew' ? 'homebrew' : 'source');
  const [copied, setCopied] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => { if (dialog.current && !dialog.current.open) dialog.current.showModal(); }, []);
  async function copyCommand() {
    try {
      await navigator.clipboard.writeText(commands[method]);
      setCopied(true);
      setMessage(method === 'homebrew' ? 'Update commands copied. Quit Fieldnotes before running them in Terminal.' : 'Rebuild commands copied. Run them in your source checkout after quitting Fieldnotes.');
    } catch { setMessage('Select and copy the commands above, then run them in Terminal after quitting Fieldnotes.'); }
  }
  return <dialog ref={dialog} className="modal-shade updates-dialog" aria-labelledby="updates-title" onCancel={onClose}>
    <section className="review-dialog">
      <span className="small-icon"><Aperture size={28} /></span>
      <h2 id="updates-title">Fieldnotes <span className="about-version">{appVersion}</span></h2>
      <p>Batch photo details, on your Mac.</p>
      <label className="update-method-label" htmlFor="update-method">How did you install Fieldnotes?</label>
      <select id="update-method" className="update-method" value={method} onChange={event => { setMethod(event.target.value as typeof method); setCopied(false); setMessage(''); }}>
        <option value="homebrew">Homebrew</option>
        <option value="source">Direct clone / source build</option>
      </select>
      <h3>{method === 'homebrew' ? 'Update with Homebrew' : 'Update your source checkout'}</h3>
      <p>{method === 'homebrew' ? 'Quit Fieldnotes and run these commands in Terminal. Homebrew builds the newer source version locally; this can take several minutes.' : 'Quit Fieldnotes, open Terminal in your cloned fieldnotes directory, and run:'}</p>
      <pre className="update-command"><code>{commands[method]}</code></pre>
      <p>{method === 'homebrew' ? 'Reopen with the fieldnotes command after the upgrade. Homebrew replaces the app automatically; your settings, photos, and backups are retained.' : 'Replace the app in Applications with Fieldnotes.app from src-tauri/target/release/bundle/macos. Your settings, photos, and backups are retained.'}</p>
      <p className="field-hint" role="status">{message}</p>
      <div className="dialog-actions">
        <button type="button" className="button secondary" onClick={copyCommand}>{copied ? <Check size={14} /> : <Copy size={14} />}{copied ? 'Copied' : 'Copy commands'}</button>
        <button type="button" autoFocus className="button primary" onClick={onClose}>Close</button>
      </div>
    </section>
  </dialog>;
}
