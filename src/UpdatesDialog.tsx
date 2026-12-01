import { useEffect, useRef, useState } from 'react';
import { Aperture, Copy, Check } from 'lucide-react';
import { appVersion } from './version';

const updateCommand = 'git pull --ff-only\nnpm ci\nnpm run bundle -- --bundles app';
export default function UpdatesDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [copied, setCopied] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => { if (dialog.current && !dialog.current.open) dialog.current.showModal(); }, []);
  async function copyCommand() {
    try {
      await navigator.clipboard.writeText(updateCommand);
      setCopied(true); setMessage('Rebuild commands copied. Run them in your source checkout after quitting Fieldnotes.');
    } catch { setMessage('Select and copy the commands above, then run them in your source checkout after quitting Fieldnotes.'); }
  }
  return <dialog ref={dialog} className="modal-shade updates-dialog" aria-labelledby="updates-title" onCancel={onClose}>
    <section className="review-dialog">
      <span className="small-icon"><Aperture size={28} /></span>
      <h2 id="updates-title">Fieldnotes <span className="about-version">{appVersion}</span></h2>
      <p>Batch photo details, on your Mac.</p>
      <h3>Update from source</h3>
      <p>Quit Fieldnotes, open Terminal in your cloned fieldnotes directory, and run:</p>
      <pre className="update-command"><code>{updateCommand}</code></pre>
      <p>Then replace the app in Applications with Fieldnotes.app from src-tauri/target/release/bundle/macos. Your photo files, backups, and saved preset are retained.</p>
      <p className="field-hint" role="status">{message}</p>
      <div className="dialog-actions">
        <button type="button" className="button secondary" onClick={copyCommand}>{copied ? <Check size={14} /> : <Copy size={14} />}{copied ? 'Copied' : 'Copy command'}</button>
        <button type="button" autoFocus className="button primary" onClick={onClose}>Close</button>
      </div>
    </section>
  </dialog>;
}
