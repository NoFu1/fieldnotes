import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { LocateFixed, LoaderCircle } from 'lucide-react';
import { parseCurrentLocation, type CurrentLocation as Location } from './location';

export default function CurrentLocation({ available, disabled, revision, onSelect }: {
  available: boolean;
  disabled: boolean;
  revision: number;
  onSelect: (location: Location) => void;
}) {
  const [locating, setLocating] = useState(false);
  const [message, setMessage] = useState('');
  const request = useRef(0);
  const latest = useRef({ disabled, revision, onSelect });
  latest.current = { disabled, revision, onSelect };
  useEffect(() => () => { request.current++; }, []);
  useEffect(() => { setMessage(''); }, [revision]);
  async function locate() {
    if (!available || disabled || locating) return;
    const id = ++request.current;
    const initialRevision = revision;
    setLocating(true); setMessage('');
    try {
      const position = parseCurrentLocation(await invoke<unknown>('current_location'));
      if (id !== request.current) return;
      if (latest.current.disabled || latest.current.revision !== initialRevision) {
        setMessage('Your selection changed while locating. The current GPS selection was kept.');
        return;
      }
      latest.current.onSelect(position);
    } catch (error) {
      if (id === request.current && latest.current.revision === initialRevision) setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      if (id === request.current) setLocating(false);
    }
  }
  return <div className="current-location">
    <button type="button" className="button secondary" disabled={!available || disabled || locating} onClick={locate} aria-busy={locating}>
      {locating ? <LoaderCircle size={15} className="spin" /> : <LocateFixed size={15} />}
      {locating ? 'Finding your location…' : 'Use current location'}
    </button>
    <p className="field-hint">{available ? 'Uses macOS Location Services when you click. You can review the pin before applying.' : 'Current location is available in the Mac app.'}</p>
    {message && <p className="address-error" role="status">{message}</p>}
  </div>;
}
