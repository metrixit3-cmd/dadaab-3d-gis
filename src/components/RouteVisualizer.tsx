import { useMemo } from 'react';
import { Route as RouteIcon, Play, Square, ArrowRight, Loader2, X } from 'lucide-react';
import type { DadaabData, RouteResult } from '../lib/types';
import { fmtKm, fmtMin } from '../lib/geo';

export interface Endpoint { key: string; name: string; lng: number; lat: number }

export function buildEndpoints(data: DadaabData, picked?: { lng: number; lat: number; name: string } | null): Endpoint[] {
  const out: Endpoint[] = data.zones.map((z) => ({ key: z.id, name: z.name, lng: z.lng, lat: z.lat }));
  const seen = new Set<string>();
  for (const f of data.pois.features) {
    if (f.geometry.type !== 'Point' || !f.properties.name || f.properties.kind !== 'health') continue;
    const n = f.properties.name as string;
    if (seen.has(n) || seen.size >= 14) continue;
    seen.add(n);
    out.push({ key: 'poi-' + f.properties.id, name: n, lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] });
  }
  if (picked) out.unshift({ key: 'picked', name: `📍 ${picked.name}`, lng: picked.lng, lat: picked.lat });
  return out;
}

export default function RouteVisualizer(props: {
  endpoints: Endpoint[]; fromKey: string; toKey: string; setFrom: (k: string) => void; setTo: (k: string) => void;
  route: RouteResult | null; loading: boolean; error: string | null; flying: boolean;
  onCompute: () => void; onFly: () => void; onStopFly: () => void; onClear: () => void; onClose: () => void;
}) {
  const { endpoints, fromKey, toKey, route } = props;
  const opts = useMemo(() => endpoints.map((e) => <option key={e.key} value={e.key} className="bg-neutral-900">{e.name}</option>), [endpoints]);
  return (
    <div className="glass w-[min(360px,92vw)] rounded-2xl p-4">
      <div className="mb-3 flex items-center gap-2">
        <RouteIcon size={16} className="text-cyan-300" />
        <h3 className="text-sm font-semibold">3D route &amp; drone flyover</h3>
        <button className="ml-auto opacity-60 hover:opacity-100" aria-label="Close routing" onClick={props.onClose}><X size={16} /></button>
      </div>
      <label className="mb-2 block text-[11px] uppercase tracking-wider text-white/45">From
        <select value={fromKey} onChange={(e) => props.setFrom(e.target.value)} className="mt-1 w-full rounded-lg bg-white/10 px-2 py-1.5 text-sm normal-case tracking-normal text-white outline-none">{opts}</select>
      </label>
      <label className="mb-3 block text-[11px] uppercase tracking-wider text-white/45">To
        <select value={toKey} onChange={(e) => props.setTo(e.target.value)} className="mt-1 w-full rounded-lg bg-white/10 px-2 py-1.5 text-sm normal-case tracking-normal text-white outline-none">{opts}</select>
      </label>
      <div className="flex gap-2">
        <button className="btn btn-primary" disabled={props.loading || fromKey === toKey} onClick={props.onCompute}>
          {props.loading ? <Loader2 size={13} className="animate-spin" /> : <ArrowRight size={13} />} Find route
        </button>
        {route && (props.flying
          ? <button className="btn btn-on" onClick={props.onStopFly}><Square size={13} /> Stop</button>
          : <button className="btn btn-on" onClick={props.onFly}><Play size={13} /> Fly route</button>)}
        {route && <button className="btn" onClick={props.onClear}>Clear</button>}
      </div>
      {props.error && <p className="mt-3 text-xs text-red-300">{props.error}</p>}
      {route && (
        <div className="mt-3">
          <div className="flex items-baseline gap-3">
            <span className="text-2xl font-semibold text-cyan-200">{fmtMin(route.durationS)}</span>
            <span className="text-sm text-white/60">{fmtKm(route.distanceM)} · driving (OSRM)</span>
          </div>
          <ol className="mt-2 max-h-44 space-y-1 overflow-auto pr-1 text-xs">
            {route.steps.map((s, i) => (
              <li key={i} className="flex justify-between gap-3 border-b border-white/5 py-1"><span>{i + 1}. {s.text}</span><span className="shrink-0 text-white/45">{fmtKm(s.distanceM)}</span></li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
