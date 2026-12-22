import { useState } from 'react';
import { ChevronLeft, ChevronRight, Sun, Moon, Sunrise, Sunset, CloudRain, Footprints, Clapperboard, Route as RouteIcon, Home, Trees, Waves, Satellite, Map as MapIcon, Crosshair, Printer, MapPin } from 'lucide-react';
import type { Facility } from '../lib/health';
import type { FloodMeta } from '../lib/types';
import { BUILDING_CLASSES, CONTOUR_INTERVALS, type Basemap } from '../map/MapEngine';

function timeLabel(h: number) {
  const hh = Math.floor(h), mm = Math.round((h - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}
function phase(h: number) {
  if (h < 8) return { n: 'Sunrise', I: Sunrise };
  if (h < 16) return { n: h >= 11 && h <= 13 ? 'Noon' : 'Day', I: Sun };
  if (h < 19) return { n: 'Golden hour', I: Sunset };
  return { n: 'Night', I: Moon };
}

interface Props {
  hour: number; setHour: (h: number) => void;
  rainy: boolean; setRainy: (r: boolean) => void;
  meta: FloodMeta; treeCount: number;
  survey: boolean; setSurvey: (b: boolean) => void; onZoomSurvey: () => void;
  streetPick: boolean; setStreetPick: (b: boolean) => void;
  touring: boolean; tourLabel: string | null; onTour: () => void;
  routeOpen: boolean; onRoute: () => void; onHome: () => void;
  onPrint: () => void; printing: boolean;
  health: Facility[]; healthCached: boolean; healthOn: boolean; setHealthOn: (b: boolean) => void; onFacility: (f: Facility) => void;
  contours: boolean; setContours: (b: boolean) => void; contourStep: number; setContourStep: (n: number) => void;
  basemap: Basemap | 'google'; onBasemap: (b: Basemap | 'google') => Promise<string | null>;
}

export default function ControlHUD(p: Props) {
  const [open, setOpen] = useState(true);
  const pick = (b: Basemap | 'google') => { void p.onBasemap(b); };
  const only3d = p.basemap === 'google'; // these controls act on the 3D map and cannot affect the Google embed
  const off = 'min-w-0 transition-opacity disabled:opacity-35';
  const ph = phase(p.hour);
  return (
    <div className="pointer-events-auto flex items-start gap-2">
      <div className={`glass overflow-hidden rounded-2xl transition-all duration-300 ${open ? 'w-[300px] p-4' : 'w-0 p-0 border-0'}`} style={{ maxHeight: 'calc(100vh - 110px)', overflowY: open ? 'auto' : 'hidden' }}>
        <div className="min-w-[268px] pr-1">
          <div className="mb-1 text-[11px] uppercase tracking-[0.2em] text-amber-300/90">Dadaab · Garissa County</div>
          <h1 className="mb-4 text-lg font-semibold leading-tight">Dadaab 3D GIS</h1>

          <fieldset disabled={only3d} className={off}>
          <section className="mb-4">
            <div className="mb-1 flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5 font-semibold"><ph.I size={14} className="text-amber-300" /> {ph.n}</span>
              <span className="font-mono text-white/70">{timeLabel(p.hour)}</span>
            </div>
            <input type="range" min={6} max={22} step={0.25} value={p.hour} onChange={(e) => p.setHour(parseFloat(e.target.value))} className="w-full" aria-label="Time of day" />
            <div className="flex justify-between text-[10px] text-white/45"><span>06:00</span><span>12:00</span><span>18:00</span><span>22:00</span></div>
          </section>

          <section className="mb-4">
            <div className="mb-1.5 text-[11px] uppercase tracking-wider text-white/45">Season</div>
            <div className="grid grid-cols-2 gap-1 rounded-xl bg-black/25 p-1">
              <button className={`btn justify-center ${!p.rainy ? 'btn-primary' : ''}`} onClick={() => p.setRainy(false)}><Sun size={13} /> Dry</button>
              <button className={`btn justify-center ${p.rainy ? 'btn-on' : ''}`} onClick={() => p.setRainy(true)}><CloudRain size={13} /> Rainy Season</button>
            </div>
          </section>

          {p.rainy && (
            <section className="mb-4 rounded-xl border border-cyan-300/25 bg-cyan-400/10 p-3 text-xs leading-relaxed">
              <div className="mb-1 flex items-center gap-1.5 font-semibold text-cyan-200"><Satellite size={13} /> Flood simulation · satellite analysis</div>
              <div className="text-white/55">{p.meta.analysisDate}</div>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <Stat v={`${p.meta.floodedAreaKm2} km²`} l={`flooded of ${p.meta.analyzedAreaKm2} km²`} />
                <Stat v={p.meta.populationExposed?.toLocaleString('en')} l={`people exposed (of ${p.meta.populationInAnalyzedArea?.toLocaleString('en')})`} />
              </div>
              <p className="mt-2 text-white/70">{p.meta.summary}</p>
              <p className="mt-1.5 text-[11px] text-white/45">{p.meta.sensor}. {p.meta.status}.</p>
            </section>
          )}

          </fieldset>

          <section className="mb-4">
            <div className="mb-1.5 text-[11px] uppercase tracking-wider text-white/45">Base map</div>
            <div className="grid grid-cols-3 gap-1 rounded-xl bg-black/25 p-1">
              <button className={`btn justify-center px-1 ${p.basemap === 'esri' ? 'btn-primary' : ''}`} onClick={() => pick('esri')}>Satellite</button>
              <button className={`btn justify-center px-1 ${p.basemap === 'streets' ? 'btn-primary' : ''}`} onClick={() => pick('streets')}>Streets</button>
              <button className={`btn justify-center whitespace-nowrap px-1 ${only3d ? 'btn-primary' : ''}`} onClick={() => pick('google')} aria-pressed={only3d}>Google Map</button>
            </div>
            {only3d && <p className="mt-1.5 rounded-lg border border-amber-300/25 bg-amber-300/10 p-2 text-[11px] leading-snug text-amber-100/90" role="status">Google Map is a flat reference view. Time and season lighting, contours, survey plots, 3D buildings, tour, route, street view and print apply to the 3D map only.</p>}
          </section>

          <section className="mb-4">
            <div className="mb-1.5 flex items-center justify-between text-[11px] uppercase tracking-wider text-white/45">
              <span className="flex items-center gap-1"><MapPin size={13} className="text-red-400" /> Hospitals &amp; Clinics</span>
              <button className={`btn px-2 py-0.5 text-[11px] ${p.healthOn ? 'btn-on' : ''}`} onClick={() => p.setHealthOn(!p.healthOn)} aria-pressed={p.healthOn}>{p.healthOn ? 'On' : 'Off'}</button>
            </div>
            {p.healthCached && <div className="mb-1.5 inline-block rounded-full border border-amber-300/40 bg-amber-300/15 px-2 py-0.5 text-[10.5px] font-semibold text-amber-200">Estimated / cached POIs</div>}
            {p.healthOn && (
              <ul className="space-y-1">
                {p.health.map((f) => (
                  <li key={f.name}>
                    <button className="btn w-full justify-between gap-2 text-left" onClick={() => p.onFacility(f)}>
                      <span className="min-w-0"><span className="block truncate">{f.name}</span><span className="block text-[10px] font-normal text-white/50">{f.camp}{f.lng == null ? ' · position not in open data' : ''}</span></span>
                      <MapPin size={12} className={`shrink-0 ${f.lng == null ? 'text-white/35' : 'text-red-400'}`} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <fieldset disabled={only3d} className={off}>

          <section className="mb-4">
            <div className="mb-1.5 flex items-center justify-between text-[11px] uppercase tracking-wider text-white/45">
              <span>Elevation contours</span>
              <button className={`btn px-2 py-0.5 text-[11px] ${p.contours ? 'btn-on' : ''}`} onClick={() => p.setContours(!p.contours)} aria-pressed={p.contours}>{p.contours ? 'On' : 'Off'}</button>
            </div>
            {p.contours && (
              <>
                <div className="grid grid-cols-4 gap-1 rounded-xl bg-black/25 p-1 text-[11px]">
                  {CONTOUR_INTERVALS.map((n) => <button key={n} className={`btn justify-center px-1 ${p.contourStep === n ? 'btn-primary' : ''}`} onClick={() => p.setContourStep(n)}>{n} m</button>)}
                </div>
                <p className="mt-1 text-[10.5px] leading-snug text-white/45">
                  {p.contourStep === 100 ? 'The whole area lies at about 110–165 m above sea level, so no 100 m line crosses it. Use 10 m to see the relief.' : 'Heights in metres above sea level. Bold lines every 50 m. Click the map for a point height.'}
                </p>
              </>
            )}
          </section>

          <section className="mb-4">
            <div className="mb-1.5 text-[11px] uppercase tracking-wider text-white/45">Survey boundary &amp; plots</div>
            <div className="grid grid-cols-2 gap-2">
              <button className={`btn justify-center ${p.survey ? 'btn-on' : ''}`} onClick={() => p.setSurvey(!p.survey)} aria-pressed={p.survey}><MapIcon size={13} /> {p.survey ? 'Layer on' : 'Layer off'}</button>
              <button className="btn justify-center" onClick={p.onZoomSurvey}><Crosshair size={13} /> Zoom to Survey Area</button>
            </div>
          </section>

          <section className="grid grid-cols-2 gap-2">
            <button className={`btn justify-center ${p.touring ? 'btn-on' : ''}`} onClick={p.onTour}><Clapperboard size={13} /> {p.touring ? 'Stop tour' : 'Cinematic tour'}</button>
            <button className={`btn justify-center ${p.routeOpen ? 'btn-on' : ''}`} onClick={p.onRoute}><RouteIcon size={13} /> Route</button>
            <button className={`btn justify-center ${p.streetPick ? 'btn-on' : ''}`} onClick={() => p.setStreetPick(!p.streetPick)}><Footprints size={13} /> Street view mode</button>
            <button className="btn justify-center" onClick={p.onHome}><Home size={13} /> Overview</button>
            <button className="btn btn-primary col-span-2 justify-center" onClick={p.onPrint} disabled={p.printing}><Printer size={13} /> {p.printing ? 'Preparing print…' : 'Print map'}</button>
          </section>
          {p.streetPick && <p className="mt-2 text-[11px] text-amber-200/90">Click anywhere on the map to drop to ground level (2 m eye height).</p>}

          <section className="mt-4 rounded-xl bg-black/20 p-2.5">
            <div className="mb-1.5 text-[11px] uppercase tracking-wider text-white/45">Buildings (estimated)</div>
            <ul className="space-y-1">
              {BUILDING_CLASSES.map((c) => (
                <li key={c.id} className="flex items-center gap-2 text-[11.5px] leading-tight"><span className="h-3 w-3 shrink-0 rounded-sm ring-1 ring-white/25" style={{ background: c.color }} />{c.label}</li>
              ))}
            </ul>
            <p className="mt-1.5 text-[10px] leading-snug text-white/40">Type is inferred from footprint size and shape. No open dataset records roof or wall material.</p>
          </section>

          </fieldset>

          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-white/45">
            <span className="flex items-center gap-1"><Trees size={12} /> {p.treeCount ? p.treeCount.toLocaleString('en') + ' 3D trees' : 'growing trees…'}</span>
            <span className="flex items-center gap-1"><Waves size={12} /> OSM · ESRI · AWS</span>
          </div>
        </div>
      </div>
      <button onClick={() => setOpen(!open)} aria-label={open ? 'Collapse panel' : 'Expand panel'} className="glass mt-1 rounded-xl p-2">
        {open ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
      </button>
      {p.tourLabel && (
        <div className="glass ml-2 mt-1 rounded-xl px-4 py-2 text-sm"><span className="mr-2 text-amber-300">●</span>{p.tourLabel}</div>
      )}
    </div>
  );
}

function Stat({ v, l }: { v?: string; l: string }) {
  return <div><div className="text-base font-semibold text-white">{v}</div><div className="text-[10.5px] leading-tight text-white/55">{l}</div></div>;
}
