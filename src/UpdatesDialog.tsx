import { useEffect, useRef, useState } from 'react';
import { Aperture, Copy, Check } from 'lucide-react';
import { appVersion } from './version';

const updateCommand = 'brew update && brew upgrade --cask fieldnotes';
export default function UpdatesDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [copied, setCopied] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => { if (dialog.current && !dialog.current.open) dialog.current.showModal(); }, []);
  async function copyCommand() {
    try {
      await navigator.clipboard.writeText(updateCommand);
      setCopied(true); setMessage('Update command copied. Quit Fieldnotes before running it in Terminal.');
    } catch { setMessage('Select and copy the command above, then run it in Terminal after quitting Fieldnotes.'); }
  }
  return <dialog ref={dialog} className="modal-shade updates-dialog" aria-labelledby="updates-title" onCancel={onClose}>
    <section className="review-dialog">
      <span className="small-icon"><Aperture size={28} /></span>
      <h2 id="updates-title">Fieldnotes <span className="about-version">{appVersion}</span></h2>
      <p>Batch photo details, on your Mac.</p>
      <h3>Updates with Homebrew</h3>
      <p>If you installed Fieldnotes with Homebrew, quit the app and run this in Terminal:</p>
      <pre className="update-command"><code>{updateCommand}</code></pre>
      <p>Your photo files, backups, and saved preset are retained during normal upgrades. You can check the installed version here after reopening.</p>
      <p className="field-hint" role="status">{message}</p>
      <div className="dialog-actions">
        <button type="button" className="button secondary" onClick={copyCommand}>{copied ? <Check size={14} /> : <Copy size={14} />}{copied ? 'Copied' : 'Copy command'}</button>
        <button type="button" autoFocus className="button primary" onClick={onClose}>Close</button>
      </div>
    </section>
  </dialog>;
}
