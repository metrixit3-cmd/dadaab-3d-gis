import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X } from 'lucide-react';
import type { MapCapture } from '../map/MapEngine';

interface Props {
  cap: MapCapture;
  rainy: boolean;
  survey: boolean;
  /** contour interval in metres while the contour layer is on, otherwise null */
  contourStep: number | null;
  routeLabel: string | null;
  onClose: () => void;
}

const NICE = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];

function fmtDist(m: number) { return m >= 1000 ? `${m / 1000} km` : `${m} m`; }
function fmtCoord(v: number, pos: string, neg: string) { return `${Math.abs(v).toFixed(4)}° ${v >= 0 ? pos : neg}`; }

export default function PrintMap({ cap, rainy, survey, contourStep, routeLabel, onClose }: Props) {
  const [title, setTitle] = useState('Dadaab, Garissa County');
  const [paper, setPaper] = useState<'A4' | 'A3'>('A4');
  const [landscape, setLandscape] = useState(cap.w >= cap.h);

  /* @page can't be set from a class, so inject it for the chosen paper/orientation */
  useEffect(() => {
    const el = document.createElement('style');
    el.textContent = `@page { size: ${paper} ${landscape ? 'landscape' : 'portrait'}; margin: 8mm; }`;
    document.head.appendChild(el);
    return () => { el.remove(); };
  }, [paper, landscape]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);

  const scale = useMemo(() => {
    const widthM = cap.w * cap.metersPerPx;
    const target = widthM * 0.2;
    const nice = [...NICE].reverse().find((n) => n <= target) ?? NICE[0];
    return { nice, frac: nice / widthM };
  }, [cap]);

  const today = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const tilted = cap.pitch > 10;

  const legend: [string, string][] = [
    ['#e0c13a', 'Makuti / thatched hut (est.)'],
    ['#b85a3a', 'Local build: mud, timber, iron sheet (est.)'],
    ['#ebe6d8', 'Permanent building (est.)'],
    ['#ffb627', 'Roads'],
    ['#2f9e9a', 'Schools, clinics & services'],
  ];
  if (survey) legend.push(['#ff4d6d', 'Survey boundary'], ['#ff8a5b', 'Survey buildings'], ['#00e5ff', 'Landmarks']);
  if (routeLabel) legend.push(['#38e1ff', 'Route']);
  if (contourStep) legend.push(['#4a2000', `Contours every ${contourStep} m (m above sea level)`]);
  if (rainy) legend.push(['#4aa8ff', 'Flood extent (rainy season)']);
  legend.push(['#6f8a35', 'Acacia trees']);

  return createPortal(
    <div className="print-root fixed inset-0 z-[100] overflow-auto bg-neutral-800/95">
      <div className="print-ui sticky top-0 z-10 flex flex-wrap items-center gap-3 border-b border-white/10 bg-neutral-900 px-4 py-2 text-sm text-white">
        <Printer size={16} className="text-amber-300" />
        <span className="font-semibold">Print map</span>
        <input value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Map title" className="min-w-[200px] flex-1 rounded-md bg-white/10 px-2 py-1 outline-none ring-amber-300/60 focus:ring-1" />
        <select value={paper} onChange={(e) => setPaper(e.target.value as 'A4' | 'A3')} aria-label="Paper size" className="rounded-md bg-white/10 px-2 py-1">
          <option className="text-black">A4</option><option className="text-black">A3</option>
        </select>
        <select value={landscape ? 'l' : 'p'} onChange={(e) => setLandscape(e.target.value === 'l')} aria-label="Orientation" className="rounded-md bg-white/10 px-2 py-1">
          <option value="l" className="text-black">Landscape</option><option value="p" className="text-black">Portrait</option>
        </select>
        <button className="btn btn-primary" onClick={() => window.print()}><Printer size={13} /> Print / Save as PDF</button>
        <button className="btn" onClick={onClose} aria-label="Close print preview"><X size={13} /> Close</button>
      </div>

      <div className="p-4">
        <div className="print-sheet mx-auto bg-white text-neutral-900 shadow-2xl" style={{ width: landscape ? '1100px' : '780px', maxWidth: '100%', padding: '18px' }}>
          <div className="mb-2 flex items-end justify-between gap-4 border-b-2 border-neutral-900 pb-2">
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-[0.2em] text-neutral-500">Dadaab 3D GIS</div>
              <h1 className="text-2xl font-bold leading-tight">{title || ' '}</h1>
            </div>
            <div className="text-right text-[11px] leading-snug text-neutral-600">
              <div>{today}</div>
              <div>{fmtCoord(cap.lat, 'N', 'S')} · {fmtCoord(cap.lng, 'E', 'W')}</div>
              <div>Zoom {cap.zoom.toFixed(1)}{tilted ? ` · tilt ${Math.round(cap.pitch)}°` : ''}</div>
            </div>
          </div>

          <div className="relative border border-neutral-900" style={{ containerType: 'inline-size' }}>
            <img src={cap.dataUrl} alt="Map view" className="block w-full" style={{ aspectRatio: `${cap.w} / ${cap.h}` }} />

            {/* north arrow, rotated with the map bearing */}
            <div className="absolute right-3 top-3 grid place-items-center rounded-lg bg-white/90 p-1.5 shadow" style={{ width: 46 }}>
              <svg viewBox="-20 -24 40 48" width="30" height="36" style={{ transform: `rotate(${-cap.bearing}deg)` }} aria-label="North arrow">
                <path d="M0 -20 L9 14 L0 8 L-9 14 Z" fill="#111" />
                <path d="M0 -20 L9 14 L0 8 Z" fill="#fff" stroke="#111" strokeWidth="1.5" />
              </svg>
              <div className="-mt-0.5 text-[11px] font-bold leading-none">N</div>
            </div>

            {/* scale bar */}
            <div className="absolute bottom-3 left-3 rounded-lg bg-white/90 px-2.5 py-1.5 shadow">
              <ScaleBar frac={scale.frac} label={fmtDist(scale.nice)} approx={tilted} />
            </div>

            {/* legend */}
            <div className="absolute bottom-3 right-3 rounded-lg bg-white/92 px-3 py-2 text-[10.5px] shadow" style={{ background: 'rgba(255,255,255,.93)' }}>
              <div className="mb-1 font-bold uppercase tracking-wider text-neutral-500">Legend</div>
              {legend.map(([c, t]) => (
                <div key={t} className="flex items-center gap-2 leading-[1.5]"><i className="inline-block h-2.5 w-4 rounded-sm border border-black/40" style={{ background: c }} />{t}</div>
              ))}
              {routeLabel && <div className="mt-1 max-w-[190px] border-t border-neutral-300 pt-1 text-neutral-600">{routeLabel}</div>}
            </div>
          </div>

          <div className="mt-2 flex flex-wrap justify-between gap-2 text-[9.5px] leading-snug text-neutral-500">
            <span>Imagery © Esri, Maxar, Earthstar Geographics · Map data © OpenStreetMap contributors · Terrain: AWS Terrain Tiles (1.6× vertical exaggeration)</span>
            <span>{tilted ? 'Scale is approximate on a tilted view.' : `Scale at map centre · 1 px ≈ ${cap.metersPerPx.toFixed(1)} m`}</span>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/* scale bar sized in container-query units (% of the map image width), so it stays correct at any printed size */
function ScaleBar({ frac, label, approx }: { frac: number; label: string; approx: boolean }) {
  return (
    <div>
      <div className="text-[10px] font-semibold leading-none">{approx ? '≈ ' : ''}{label}</div>
      <div className="mt-1 h-1.5 border border-neutral-900" style={{ width: `${frac * 100}cqw`, background: 'linear-gradient(90deg,#111 50%,#fff 50%)' }} />
    </div>
  );
}
