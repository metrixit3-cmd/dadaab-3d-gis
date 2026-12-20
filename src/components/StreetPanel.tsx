import { ArrowLeft, Car, Footprints, Camera, ExternalLink } from 'lucide-react';
import type { GroundPhoto } from '../lib/photos';

export default function StreetPanel({ drive, setDrive, onExit, photos, loading, hasMapillary }: {
  drive: boolean; setDrive: (d: boolean) => void; onExit: () => void; photos: GroundPhoto[]; loading: boolean; hasMapillary: boolean;
}) {
  return (
    <>
      <div className="pointer-events-auto absolute left-1/2 top-4 z-10 flex -translate-x-1/2 items-center gap-3">
        <button onClick={onExit} className="btn btn-primary shadow-lg"><ArrowLeft size={14} /> Return to 3D aerial</button>
        <div className="glass flex items-center gap-1 rounded-xl p-1">
          <button className={`btn ${!drive ? 'btn-on' : ''}`} onClick={() => setDrive(false)}><Footprints size={13} /> Walk</button>
          <button className={`btn ${drive ? 'btn-on' : ''}`} onClick={() => setDrive(true)}><Car size={13} /> Drive</button>
        </div>
      </div>
      <div className="glass pointer-events-none absolute bottom-6 left-1/2 z-10 -translate-x-1/2 rounded-xl px-4 py-2 text-xs text-white/80">
        <b>W A S D</b> / arrows move · <b>Q E</b> or ← → turn · <b>Shift</b> run · drag to look around
      </div>
      <div className="pointer-events-auto absolute right-3 top-20 z-10 w-[230px]">
        <div className="glass rounded-2xl p-3">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold"><Camera size={13} className="text-amber-300" /> Nearby ground photos</div>
          {loading && <p className="text-[11px] text-white/50">Searching Wikimedia Commons{hasMapillary ? ' & Mapillary' : ''}…</p>}
          {!loading && photos.length === 0 && <p className="text-[11px] leading-snug text-white/50">No geotagged photos near here{hasMapillary ? '' : '. Add VITE_MAPILLARY_TOKEN to .env for Mapillary street imagery'}.</p>}
          <div className="grid max-h-[46vh] grid-cols-1 gap-2 overflow-auto">
            {photos.slice(0, 12).map((p) => (
              <a key={p.id} href={p.link} target="_blank" rel="noreferrer" className="group relative block overflow-hidden rounded-lg">
                <img src={p.thumb} alt={p.title} loading="lazy" className="h-24 w-full object-cover transition group-hover:scale-105" />
                <span className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-black/60 px-2 py-1 text-[10px]"><span className="truncate">{p.title}</span><ExternalLink size={10} /></span>
                <span className="absolute left-1 top-1 rounded bg-black/60 px-1.5 text-[9px]">{p.source}</span>
              </a>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
