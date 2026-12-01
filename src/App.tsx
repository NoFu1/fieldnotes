import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open } from '@tauri-apps/plugin-dialog';
import { Aperture, ArrowRight, Check, CheckCheck, ChevronDown, Copyright, FolderOpen, ImagePlus, Info, LoaderCircle, MapPin, Plus, RotateCcw, ShieldCheck, X } from 'lucide-react';
import PhotoMap from './Map';
import UpdatesDialog from './UpdatesDialog';
import { appVersion } from './version';
import { readBackupPreference, saveBackupPreference } from './preferences';
import AddressSearch from './AddressSearch';
import CurrentLocation from './CurrentLocation';
import { formatLocationAccuracy } from './location';
import { commonValue, coordinateChanges, validateTextMetadata, type Changes, type Photo, type WriteResult } from './model';
const desktop = isTauri();
function loadPreset() {
  try {
    return JSON.parse(localStorage.getItem('fieldnotes-preset') || localStorage.getItem('fieldnote-preset') || '{}') as {
      author?: string;
      copyright?: string;
    };
  } catch {
    return {};
  }
}
const thumbnailCache = new Map<string, string>();
function Thumbnail({
  photo
}: {
  photo: Photo;
}) {
  const [src, setSrc] = useState(() => thumbnailCache.get(photo.path) || '');
  const target = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (src || !target.current) return;
    let active = true,
      started = false;
    const observer = new IntersectionObserver(entries => {
      if (started || !entries.some(e => e.isIntersecting)) return;
      started = true;
      observer.disconnect();
      invoke<string>('thumbnail', {
        path: photo.path
      }).then(s => {
        if (thumbnailCache.size >= 200) thumbnailCache.delete(thumbnailCache.keys().next().value!);
        thumbnailCache.set(photo.path, s);
        if (active) setSrc(s);
      }).catch(() => {});
    }, {
      rootMargin: '120px'
    });
    observer.observe(target.current);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [photo.path, src]);
  return src ? <img src={src} alt={photo.name} loading="lazy" /> : <div ref={target} className="thumbnail-placeholder"><Aperture size={30} /></div>;
}
export default function App() {
  const [photos, setPhotos] = useState<Photo[]>([]),
    [selection, setSelection] = useState<Set<string>>(new Set());
  const [status, setStatus] = useState('Checking metadata engine…'),
    [engineReady, setEngineReady] = useState(false);
  const [createBackup, setCreateBackup] = useState(() => readBackupPreference());
  const [operation, setOperation] = useState<'read' | 'write'>('read');
  const [busy, setBusy] = useState(false),
    [progress, setProgress] = useState<{
      completed: number;
      total: number;
    } | null>(null);
  const [author, setAuthor] = useState(''),
    [copyright, setCopyright] = useState('');
  const [editAuthor, setEditAuthor] = useState(false),
    [editCopyright, setEditCopyright] = useState(false);
  const [latitude, setLatitude] = useState(''),
    [longitude, setLongitude] = useState(''),
    [gpsMode, setGpsMode] = useState<'keep' | 'set' | 'clear'>('keep');
  const [focusLocation, setFocusLocation] = useState<[number, number] | null>(null);
  const [gpsRevision, setGpsRevision] = useState(0);
  const [locationAccuracy, setLocationAccuracy] = useState<number | null>(null);
  const [online, setOnline] = useState(false),
    [search, setSearch] = useState('');
  const [messages, setMessages] = useState<string[]>([]),
    [review, setReview] = useState<{
      changes: Changes;
      paths: string[];
      createBackup: boolean;
    } | null>(null),
    [notice, setNotice] = useState('');
  const [showUpdates, setShowUpdates] = useState(false);
  const reviewDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (review && reviewDialog.current && !reviewDialog.current.open) reviewDialog.current.showModal();
  }, [review]);
  const [results, setResults] = useState<WriteResult[] | null>(null);
  const selected = useMemo(() => photos.filter(p => selection.has(p.path)), [photos, selection]);
  const visible = useMemo(() => photos.filter(p => p.name.toLowerCase().includes(search.toLowerCase())), [photos, search]);
  const point = useMemo<[number, number] | null>(() => {
    try {
      const p = coordinateChanges(latitude, longitude);
      return [p.latitude!, p.longitude!];
    } catch {
      return null;
    }
  }, [latitude, longitude]);
  useEffect(() => {
    if (!desktop) {
      setStatus('Browser preview · open the desktop app to edit files');
      return;
    }
    invoke<{
      version: string;
    }>('get_status').then(s => {
      setStatus(`ExifTool ${s.version} · ready`);
      setEngineReady(true);
    }).catch(e => setStatus(String(e)));
    const pending = Promise.all([listen<{
      completed: number;
      total: number;
    }>('batch-progress', e => setProgress(e.payload)), listen<{
      completed: number;
      total: number;
    }>('scan-progress', e => setProgress(e.payload))]);
    return () => {
      void pending.then(stops => stops.forEach(stop => stop())).catch(() => {});
    };
  }, []);
  async function importPhotos(directory: boolean) {
    setMessages([]);
    setNotice('');
    try {
      const chosen = await open({
        directory,
        multiple: !directory,
        filters: directory ? undefined : [{
          name: 'JPEG images',
          extensions: ['jpg', 'jpeg', 'JPG', 'JPEG']
        }]
      });
      if (!chosen) return;
      setOperation('read');
      setProgress(null);
      setBusy(true);
      const data = await invoke<{
        photos: Photo[];
        errors: {
          path: string;
          error: string;
        }[];
      }>('scan_paths', {
        paths: Array.isArray(chosen) ? chosen : [chosen]
      });
      setPhotos(old => [...new Map([...old, ...data.photos].map(p => [p.path, p])).values()]);
      setSelection(old => new Set([...old, ...data.photos.map(p => p.path)]));
      setMessages(data.errors.map(e => `${e.path}: ${e.error}`));
      setNotice(data.photos.length ? `Imported ${data.photos.length} photo${data.photos.length === 1 ? '' : 's'}.` : 'No JPEG images found.');
    } catch (e) {
      setMessages([String(e)]);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }
  function markGpsChanged() {
    setGpsRevision(value => value + 1);
    setLocationAccuracy(null);
  }
  function choosePoint(lat: number, lng: number) {
    if (busy) return;
    markGpsChanged();
    setLatitude(lat.toFixed(6));
    setLongitude(lng.toFixed(6));
    setGpsMode('set');
  }
  function toggle(path: string) {
    setSelection(prev => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);else next.add(path);
      return next;
    });
  }
  function reset() {
    markGpsChanged();
    setEditAuthor(false);
    setEditCopyright(false);
    setAuthor('');
    setCopyright('');
    setLatitude('');
    setLongitude('');
    setGpsMode('keep');
  }
  function prepare() {
    try {
      if (!selected.length) throw new Error('Select at least one photo.');
      const changes: Changes = {};
      if (editAuthor) changes.author = author;
      if (editCopyright) changes.copyright = copyright;
      if (gpsMode === 'set') Object.assign(changes, coordinateChanges(latitude, longitude));
      if (gpsMode === 'clear') changes.clearGps = true;
      if (!Object.keys(changes).length) throw new Error('Choose at least one field to change.');
      validateTextMetadata(changes);
      setMessages([]);
      setReview({
        changes,
        paths: selected.map(p => p.path),
        createBackup
      });
    } catch (e) {
      setMessages([e instanceof Error ? e.message : String(e)]);
    }
  }
  async function apply() {
    if (!review) return;
    const {
      changes,
      paths,
      createBackup: reviewedBackup
    } = review;
    setReview(null);
    setOperation('write');
    setBusy(true);
    setResults(null);
    setProgress({
      completed: 0,
      total: paths.length
    });
    try {
      const result = await invoke<WriteResult[]>('apply_changes', {
        paths,
        changes,
        createBackup: reviewedBackup
      });
      setResults(result);
      setPhotos(old => old.map(p => result.find(r => r.path === p.path && r.success)?.photo || p));
      if (result.every(r => r.success)) reset();
      const backupCount = result.filter(r => r.backupPath).length;
      const backupSummary = backupCount ? `${backupCount} original backup${backupCount === 1 ? '' : 's'} retained beside the JPEGs.` : 'No new backups were created.';
      setNotice(`${result.filter(r => r.success).length} of ${result.length} photos updated. ${backupSummary}`);
    } catch (e) {
      setMessages([String(e)]);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }
  function preset(save: boolean) {
    if (save) {
      try {
        localStorage.setItem('fieldnotes-preset', JSON.stringify({
          author,
          copyright
        }));
        setNotice('Author and copyright preset saved on this computer.');
      } catch {
        setMessages(['Could not save preset.']);
      }
    } else {
      const p = loadPreset();
      if (p.author !== undefined) {
        setAuthor(p.author);
        setEditAuthor(true);
      }
      if (p.copyright !== undefined) {
        setCopyright(p.copyright);
        setEditCopyright(true);
      }
    }
  }
  const changesCount = Number(editAuthor) + Number(editCopyright) + Number(gpsMode !== 'keep');
  return <div className="app-shell">
    <aside className="sidebar"><a className="brand" href="#"><span className="brand-icon"><Aperture size={25} /></span>fieldnotes<span className="brand-dot">.</span></a>
      <div className="sidebar-label">YOUR WORKSPACE</div><div className="nav-active"><FolderOpen size={18} /> Photo editor <span>{photos.length}</span></div>
      <div className="sidebar-note"><div className="small-icon"><ShieldCheck size={21} /></div><strong>At home on your Mac.</strong><p>Your photos stay here. Metadata is edited directly on your computer.</p><span className="local-tag"><i /> LOCAL WORKSPACE</span></div>
      <div className="sidebar-bottom">FIELDNOTES <button type="button" className="version-button" onClick={() => setShowUpdates(true)}>v{appVersion} · Updates</button></div>
    </aside>
    <main>
      <header><div className="breadcrumb">Workspace <span>/</span> <strong>Photo editor</strong></div><div className={`engine ${engineReady ? 'ready' : ''}`}><i />{status}</div></header>
      <div className="page-heading"><div><div className="eyebrow">THE DETAILS BELONG TO YOU</div><h1>A little context.<br />For every photo.</h1><p>Add your name, protect your work, and put your photos on the map.</p></div><button className="button primary" disabled={!engineReady || busy} onClick={() => importPhotos(true)}><FolderOpen size={17} /> Open folder</button></div>
      {!desktop && <div className="banner"><Info size={17} /><span>This is the interface preview. Run <code>npm run desktop</code> locally to open and edit your JPEG files.</span></div>}
      <div className="workbench">
        <section className="library panel"><div className="panel-title"><div><h2>Your photos <span className="count">{photos.length}</span></h2><p>{selection.size ? `${selection.size} selected for editing` : 'Start with a folder of JPEGs'}</p></div><button className="icon-button" aria-label="Add JPEG files" title="Add JPEG files" disabled={!engineReady || busy} onClick={() => importPhotos(false)}><Plus size={20} /></button></div>
          {photos.length > 0 && <div className="library-tools"><input aria-label="Filter photos" placeholder="Find a photo…" value={search} onChange={e => setSearch(e.target.value)} /><button disabled={busy} onClick={() => setSelection(new Set(visible.map(p => p.path)))}>Select visible</button><button disabled={busy} onClick={() => setSelection(new Set())}>Clear</button></div>}
          {photos.length === 0 ? <div className="empty-state"><div className="empty-illustration"><div className="image-card back" /><div className="image-card front"><ImagePlus size={38} strokeWidth={1.2} /></div><span className="little-plus">+</span></div><h3>Good photos. Your signature.</h3><p>Open a folder or choose JPEG files<br />to start editing their details.</p><button className="button secondary" disabled={!engineReady || busy} onClick={() => importPhotos(false)}><ImagePlus size={16} /> Choose photos</button><span className="format-note">JPG & JPEG · Multiple files welcome</span></div> : <div className="photo-grid">{visible.map(photo => <button key={photo.path} className={`photo-card ${selection.has(photo.path) ? 'selected' : ''}`} onClick={() => toggle(photo.path)} disabled={busy} aria-pressed={selection.has(photo.path)} title={photo.path}><div className="photo-image"><Thumbnail photo={photo} /><span className="selection-check">{selection.has(photo.path) && <Check size={12} />}</span>{photo.latitude != null && <span className="geotag"><MapPin size={12} /></span>}</div><div className="photo-caption"><strong>{photo.name}</strong><span>{photo.author || 'No author'}{photo.conflicts.length ? ' · Conflicting tags' : ''}</span></div></button>)}</div>}
          <div className="library-footer">{createBackup ? <ShieldCheck size={14} /> : <Info size={14} />}<span>{createBackup ? 'Original-file backups enabled' : 'New backup creation disabled'}</span><span className="jpeg-label">JPEG</span></div>
        </section>
        <section className="editor panel"><div className="panel-title"><div><h2>Photo details</h2><p>Apply to {selected.length ? `${selected.length} selected photo${selected.length === 1 ? '' : 's'}` : 'your selection'}</p></div><span className="small-icon"><CheckCheck size={21} /></span></div>
          <fieldset disabled={busy} className="metadata-form"><div className="section-label"><span>01</span> MAKE IT YOURS</div>
            <label className="field-toggle"><input type="checkbox" checked={editAuthor} onChange={e => setEditAuthor(e.target.checked)} /> Author <span>{editAuthor ? 'Will update' : 'Keep existing'}</span></label>
            <input className="text-input" aria-label="Author" placeholder={commonValue(selected, 'author') || 'e.g. Max Mustermann'} value={author} onChange={e => {
              setAuthor(e.target.value);
              setEditAuthor(true);
            }} />
            <label className="field-toggle"><input type="checkbox" checked={editCopyright} onChange={e => setEditCopyright(e.target.checked)} /> Copyright <span>{editCopyright ? 'Will update' : 'Keep existing'}</span></label>
            <div className="input-with-icon"><Copyright size={15} /><input aria-label="Copyright" placeholder={commonValue(selected, 'copyright') || `© ${new Date().getFullYear()} Max Mustermann`} value={copyright} onChange={e => {
                setCopyright(e.target.value);
                setEditCopyright(true);
              }} /></div>
            <p className="field-hint">IPTC limits: author 32 UTF-8 bytes; copyright 128. Accented characters may use more than one byte.</p>
            <div className="preset-row"><button onClick={() => preset(false)}>Use saved preset <ChevronDown size={12} /></button><button onClick={() => preset(true)}>Save preset</button></div>
            {(editAuthor && !author || editCopyright && !copyright) && <p className="field-hint">An enabled empty field clears its existing value.</p>}
            {selected.some(p => p.conflicts.length) && <p className="field-hint">Some selected photos have conflicting metadata. Editing a field synchronizes its EXIF, IPTC, and XMP values.</p>}
            <div className="section-label location-label"><span>02</span> PUT IT ON THE MAP <MapPin size={14} /></div>
            <div className="location-mode"><select aria-label="GPS action" value={gpsMode} onChange={e => { markGpsChanged(); setGpsMode(e.target.value as typeof gpsMode); }}><option value="keep">Keep existing GPS</option><option value="set">Set GPS coordinates</option><option value="clear">Remove GPS metadata</option></select></div>
            <CurrentLocation available={desktop} disabled={busy || !!review} revision={gpsRevision} onSelect={location => {
              choosePoint(location.latitude, location.longitude);
              setLocationAccuracy(location.accuracy);
              setOnline(true);
              setFocusLocation([location.latitude, location.longitude]);
            }} />
            {locationAccuracy !== null && <p className="field-hint" role="status">Estimated accuracy: {formatLocationAccuracy(locationAccuracy)}. Check the pin before applying.</p>}
            <AddressSearch disabled={busy} onSelect={(lat, lon) => { if (busy) return; choosePoint(lat, lon); setOnline(true); setFocusLocation([lat, lon]); }} />
            <div className="coordinate-row"><label>Latitude<input aria-label="Latitude" placeholder="0.000000" value={latitude} onChange={e => {
                  markGpsChanged();
                  setLatitude(e.target.value);
                  setGpsMode('set');
                }} /></label><label>Longitude<input aria-label="Longitude" placeholder="0.000000" value={longitude} onChange={e => {
                  markGpsChanged();
                  setLongitude(e.target.value);
                  setGpsMode('set');
                }} /></label></div>
            <p className="field-hint">Choose a point on the map or enter coordinates.</p>
          </fieldset>
          <div className="map-wrapper"><PhotoMap photos={selected} point={gpsMode === 'set' ? point : null} onPoint={choosePoint} online={online} focusLocation={focusLocation} />{!online && <div className="map-overlay"><MapPin size={24} /><strong>Every photo has a place.</strong><button className="button secondary" onClick={() => setOnline(true)}>Enable online map <ArrowRight size={14} /></button><span>Map tiles need an internet connection.</span></div>}</div>
          {online && <div className="map-footer"><span>Click to place · drag to adjust</span><button onClick={() => setOnline(false)}>Go offline</button></div>}
        </section>
      </div>
      <section className={`backup-setting ${createBackup ? '' : 'backup-setting-off'}`} aria-label="Backup settings">
        <label htmlFor="create-backups">
          <input id="create-backups" type="checkbox" checked={createBackup} disabled={busy} onChange={event => {
            setCreateBackup(event.target.checked);
            saveBackupPreference(event.target.checked);
          }} />
          <span><strong>Create backup files</strong><span className="backup-setting-description">{createBackup ? 'Keep an original copy beside each edited JPEG.' : 'Save edits without creating new original-file backups. Existing backups are kept.'} Your choice is remembered on this computer.</span></span>
        </label>
        <span className="backup-setting-status">{createBackup ? 'On' : 'Off'}</span>
      </section>
      {notice && <div className="notice" role="status"><Check size={16} />{notice}<button aria-label="Dismiss notice" onClick={() => setNotice('')}><X size={14} /></button></div>}
      {messages.length > 0 && <div className="errors" role="alert">{messages.map((m, i) => <p key={i}>{m}</p>)}</div>}
      {results && results.some(r => !r.success) && <div className="errors" role="alert">{results.filter(r => !r.success).map(r => <p key={r.path}>{r.path}: {r.error}</p>)}</div>}
      {results && results.some(r => r.backupPath) && <details className="backup-results"><summary>Original backup locations ({results.filter(r => r.backupPath).length})</summary><p>To restore a photo, quit Fieldnotes and replace the JPEG with its corresponding backup in Finder. Keep a copy of the edited JPEG if needed.</p><ul>{results.filter(r => r.backupPath).map(r => <li key={r.path}><code>{r.backupPath}</code>{!r.success && ' · write failed; inspect the JPEG before continuing'}</li>)}</ul></details>}
      <footer className="action-bar"><div><span className="action-icon">{createBackup ? <ShieldCheck size={20} /> : <Info size={20} />}</span><div><strong>{busy ? progress ? `${operation === 'read' ? 'Reading' : 'Updating'} ${progress.completed} of ${progress.total} photos…` : 'Reading your photos…' : createBackup ? 'Original-file backups enabled.' : 'Original-file backups disabled.'}</strong><p>{busy ? 'Please keep Fieldnotes open until the operation finishes.' : createBackup ? 'Only the fields you choose will change. Originals will be backed up.' : 'Only the fields you choose will change. No new backups will be created.'}</p></div></div><div><button className="button quiet" disabled={busy} onClick={reset}><RotateCcw size={14} /> Reset</button><button className="button primary" disabled={!engineReady || busy || !selected.length || !changesCount} onClick={prepare}>{busy ? <LoaderCircle size={16} className="spin" /> : <Check size={16} />} Review changes {selected.length > 0 && <span className="button-count">{selected.length}</span>}</button></div></footer>
      <div className="page-footnote">A place for the details that matter.<span>Made for your local photo library.</span></div>
    </main>
    {review && <dialog ref={reviewDialog} onCancel={() => setReview(null)} className="modal-shade" style={{
      border: 0,
      margin: 0,
      width: "100vw",
      height: "100vh",
      maxWidth: "none",
      maxHeight: "none"
    }}><section className="review-dialog" aria-labelledby="review-title"><span className="small-icon"><ShieldCheck size={25} /></span><h2 id="review-title">Update {review.paths.length} photo{review.paths.length === 1 ? '' : 's'}?</h2><p>These changes will be written into your JPEG files.</p><dl>{review.changes.author !== undefined && <><dt>Author</dt><dd>{review.changes.author || '(clear author)'}</dd></>}{review.changes.copyright !== undefined && <><dt>Copyright</dt><dd>{review.changes.copyright || '(clear copyright)'}</dd></>}{review.changes.latitude !== undefined && <><dt>GPS</dt><dd>{review.changes.latitude}, {review.changes.longitude}</dd></>}{review.changes.clearGps && <><dt>GPS</dt><dd>Remove existing GPS metadata</dd></>}</dl><p className="review-backup">{review.createBackup ? <>Originals are saved as <code>filename.jpg.fieldnotes-TIMESTAMP.bak</code>. Existing backups are preserved.</> : <>Backups are disabled for this batch. No new original-file backups will be created.</>}</p><div className="dialog-actions"><button autoFocus className="button secondary" onClick={() => setReview(null)}>Cancel</button><button className="button primary" onClick={apply}>Apply changes <ArrowRight size={15} /></button></div></section></dialog>}
    {showUpdates && <UpdatesDialog onClose={() => setShowUpdates(false)} />}
  </div>;
}
