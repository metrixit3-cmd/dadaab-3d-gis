import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Hospital, MapPin, Route as RoadIcon, Landmark, Globe2, X } from 'lucide-react';
import type { DadaabData, SearchHit } from '../lib/types';
import { buildIndex, searchLocal, searchPhoton } from '../lib/search';
import type { Facility } from '../lib/health';

const ICON = { zone: Landmark, road: RoadIcon, place: MapPin, geocoder: Globe2, parcel: MapPin, landmark: Landmark, health: Hospital } as const;

export default function SearchBar({ data, health, onSelect }: { data: DadaabData; health: Facility[]; onSelect: (h: SearchHit) => void }) {
  const idx = useMemo(() => buildIndex(data, health), [data, health]);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const ab = useRef<AbortController | null>(null);

  useEffect(() => {
    const local = searchLocal(idx, q, 6);
    setHits(local);
    ab.current?.abort();
    if (q.trim().length < 3) { setBusy(false); return; }
    const c = (ab.current = new AbortController());
    setBusy(true);
    const t = setTimeout(async () => {
      const remote = await searchPhoton(q, c.signal);
      if (c.signal.aborted) return;
      setBusy(false);
      const seen = new Set(local.map((l) => l.label.toLowerCase()));
      setHits([...local, ...remote.filter((r) => !seen.has(r.label.toLowerCase()))]);
    }, 350);
    return () => { clearTimeout(t); c.abort(); };
  }, [q, idx]);

  const pick = (h: SearchHit) => { onSelect(h); setQ(h.label); setOpen(false); };

  return (
    <div className="relative w-[min(560px,92vw)]">
      <div className="glass flex items-center gap-2 rounded-2xl px-4 py-2.5">
        <Search size={16} className="opacity-70" />
        <input
          value={q}
          onChange={(e) => { setQ(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => { if (e.key === 'Enter' && hits[0]) pick(hits[0]); if (e.key === 'Escape') setOpen(false); }}
          placeholder="Search Dadaab — camps, hospitals, roads, plots…"
          className="w-full bg-transparent text-sm outline-none placeholder:text-white/40"
          aria-label="Search places"
        />
        {busy && <span className="h-3 w-3 animate-spin rounded-full border-2 border-white/30 border-t-white" />}
        {q && <button aria-label="Clear" onClick={() => { setQ(''); setHits([]); }}><X size={14} className="opacity-60" /></button>}
      </div>
      {open && hits.length > 0 && (
        <ul className="glass absolute mt-2 w-full overflow-hidden rounded-2xl py-1">
          {hits.map((h, i) => {
            const I = ICON[h.kind];
            return (
              <li key={i}>
                <button onClick={() => pick(h)} className="flex w-full items-center gap-3 px-4 py-2 text-left text-sm hover:bg-white/10">
                  <I size={15} className={`shrink-0 ${h.kind === 'health' ? 'text-red-400' : 'text-amber-300'}`} />
                  <span className="truncate font-medium">{h.label}</span>
                  <span className="ml-auto shrink-0 text-xs text-white/45">{h.sub}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
