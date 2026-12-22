import { X, Navigation, Footprints, MapPin, Waves, MapPinned } from 'lucide-react';
import type { PickedPlace } from '../lib/types';

const LV = { high: 'bg-red-500/80', elevated: 'bg-amber-500/80', low: 'bg-emerald-600/80', unknown: 'bg-slate-500/80' } as const;

export default function InfoCard({ place, onClose, onDirections, onStreet, onFrom }: {
  place: PickedPlace; onClose: () => void; onDirections: () => void; onStreet: () => void; onFrom: () => void;
}) {
  return (
    <div className="glass w-[min(340px,92vw)] rounded-2xl p-4">
      <div className="flex items-start gap-2">
        <MapPin size={18} className="mt-0.5 shrink-0 text-amber-300" />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-semibold">{place.name}</h3>
          {place.sub && <p className="text-xs capitalize text-white/55">{place.sub}</p>}
        </div>
        <button onClick={onClose} aria-label="Close" className="opacity-60 hover:opacity-100"><X size={16} /></button>
      </div>
      <dl className="mt-3 space-y-1.5 text-xs">
        {place.elevation != null && <div className="flex justify-between gap-3"><dt className="text-white/50">Elevation</dt><dd className="font-mono">{place.elevation} m above sea level</dd></div>}
        {place.slope && <div className="flex justify-between gap-3"><dt className="text-white/50">Slope</dt><dd className="text-right font-mono">{place.slope.percent < 1 ? 'nearly flat (under 1%)' : `${place.slope.percent}% down to the ${place.slope.facing}`}</dd></div>}
        {place.elevation != null && <p className="text-[10.5px] leading-snug text-white/45">Satellite elevation: expect about ±5 m. Slope is approximate.</p>}
        <div className="flex justify-between gap-3"><dt className="text-white/50">Coordinates</dt><dd className="font-mono">{place.lat.toFixed(5)}°N, {place.lng.toFixed(5)}°E</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-white/50">Zone</dt><dd className="text-right">{place.zone}</dd></div>
        {place.borehole && <div className="flex justify-between gap-3"><dt className="shrink-0 text-white/50">Nearest borehole</dt><dd className="text-right">{place.borehole.meters < 1000 ? `${place.borehole.meters} m` : `${(place.borehole.meters / 1000).toFixed(1)} km`} straight line, {place.borehole.status === 'functional' ? 'working' : 'state unverified'}</dd></div>}
        <div className="flex items-center justify-between gap-3"><dt className="flex items-center gap-1 text-white/50"><Waves size={12} /> Flood risk</dt>
          <dd className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${LV[place.floodLevel]}`}>{place.flood}</dd></div>
        {place.floodLevel === 'unknown' && <p className="text-[10.5px] leading-snug text-white/45">The satellite flood analysis only covers the Dagahaley area, so there is no flood data for this spot (it is not necessarily safe).</p>}
      </dl>
      <div className="mt-3 flex flex-wrap gap-2">
        <button className="btn btn-primary" onClick={onDirections}><Navigation size={13} /> Directions</button>
        <button className="btn" onClick={onFrom}><MapPinned size={13} /> Start here</button>
        <a className="btn" href={`https://www.google.com/maps/search/?api=1&query=${place.lat.toFixed(6)},${place.lng.toFixed(6)}`} target="_blank" rel="noopener noreferrer"><MapPin size={13} /> Open in Google Maps</a>
        <button className="btn" onClick={onStreet}><Footprints size={13} /> Street level</button>
      </div>
    </div>
  );
}
