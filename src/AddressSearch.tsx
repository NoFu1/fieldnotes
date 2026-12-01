import { useEffect, useRef, useState, type FormEvent } from 'react';
import { LoaderCircle, MapPin, Search } from 'lucide-react';
import { searchAddresses, type AddressResult } from './geocoding';

export default function AddressSearch({ disabled, onSelect }: { disabled: boolean; onSelect: (latitude: number, longitude: number) => void }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<AddressResult[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const current = useRef<AbortController | null>(null);
  const generation = useRef(0);
  useEffect(() => () => current.current?.abort(), []);
  useEffect(() => {
    if (disabled) { generation.current++; current.current?.abort(); setLoading(false); }
  }, [disabled]);

  async function search(event: FormEvent) {
    event.preventDefault();
    if (disabled || loading) return;
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    const request = ++generation.current;
    const timeout = setTimeout(() => controller.abort(), 12000);
    setLoading(true); setError(''); setResults(null);
    try {
      const matches = await searchAddresses(query, controller.signal);
      if (generation.current === request) setResults(matches);
    } catch (e) {
      if (generation.current === request) setError(controller.signal.aborted ? 'Address search timed out. Check your connection and try again.' : e instanceof TypeError ? 'Could not reach address search. Check your internet connection.' : e instanceof Error ? e.message : String(e));
    } finally {
      clearTimeout(timeout);
      if (generation.current === request) setLoading(false);
    }
  }
  return <div className="address-search">
    <label htmlFor="address-query">Find an address or place</label>
    <form className="address-search-form" onSubmit={search}>
      <input id="address-query" type="search" placeholder="Street, city, or landmark" value={query} maxLength={300} disabled={disabled} onChange={e => {
        generation.current++; current.current?.abort(); setLoading(false);
        setQuery(e.target.value); setResults(null); setError('');
      }} />
      <button className="button secondary" type="submit" disabled={disabled || loading || query.trim().length < 3} aria-label="Search address">{loading ? <LoaderCircle size={15} className="spin" /> : <Search size={15} />}</button>
    </form>
    <p className="field-hint">Online search sends your query to <a href="https://photon.komoot.io" target="_blank" rel="noreferrer">Photon</a>. Results © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>.</p>
    <div aria-live="polite" aria-busy={loading}>
      {loading && <p className="field-hint">Searching addresses…</p>}
      {error && <p className="address-error" role="alert">{error}</p>}
      {results && results.length === 0 && <p className="field-hint">No matches. Try adding the city or country.</p>}
      {results && results.length > 0 && <ul className="address-results" aria-label="Matching addresses">{results.map(result => <li key={result.id}><button type="button" disabled={disabled} onClick={() => { onSelect(result.latitude, result.longitude); setResults(null); }}><MapPin size={14} /><span>{result.label}</span></button></li>)}</ul>}
    </div>
  </div>;
}
