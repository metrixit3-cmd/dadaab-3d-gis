import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Route as RouteIcon } from 'lucide-react';
import { loadData } from './lib/data';
import type { DadaabData, PickedPlace, RouteResult, SearchHit } from './lib/types';
import { describePlace } from './lib/geo';
import { routeOSRM } from './lib/routing';
import { DEFAULT_WATER, coverageCsv, loadBoreholes, nearestBorehole, season, type Borehole, type WaterState } from './lib/water';
import { nearbyPhotos, type GroundPhoto } from './lib/photos';
import { MapEngine, type MapCapture, type Basemap } from './map/MapEngine';
import ControlHUD from './components/ControlHUD';
import SearchBar from './components/SearchBar';
import InfoCard from './components/InfoCard';
import RouteVisualizer, { buildEndpoints } from './components/RouteVisualizer';
import StreetPanel from './components/StreetPanel';
import PrintMap from './components/PrintMap';
import { cachedFacilities, loadFacilities, mapsSearchUrl, type Facility } from './lib/health';

function ProgressBar({ pct }: { pct: number }) {
  return <div className="h-1.5 w-56 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-amber-300 transition-all duration-300" style={{ width: `${Math.max(4, pct)}%` }} /></div>;
}

export default function App() {
  const [data, setData] = useState<DadaabData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const engine = useRef<MapEngine | null>(null);
  const streetPickRef = useRef(false);
  const dataRef = useRef<DadaabData | null>(null);

  const [hour, setHour] = useState(11);
  const [rainy, setRainy] = useState(false);
  const [basemap, setBasemap] = useState<Basemap>('esri');
  const [health, setHealth] = useState<Facility[]>([]);
  const [healthCached, setHealthCached] = useState(false);
  const [healthOn, setHealthOn] = useState(true);
  const [contours, setContours] = useState(true);
  useEffect(() => { engine.current?.loaded.then(() => engine.current?.setContours(contours)); }, [contours]);
  const [visuals, setVisuals] = useState({ relief: true, runway: true, houses: true });
  const toggleVisual = (k: keyof typeof visuals) => { const on = !visuals[k]; setVisuals((v) => ({ ...v, [k]: on })); engine.current?.setVisual(k, on); };
  const [water, setWaterState] = useState<WaterState>(DEFAULT_WATER);
  const [boreholes, setBoreholes] = useState<Borehole[]>([]);
  const boreholesRef = useRef<Borehole[]>([]);
  const [exporting, setExporting] = useState(false);
  useEffect(() => { loadBoreholes().then((l) => { boreholesRef.current = l; setBoreholes(l); }).catch((e) => setErr(String(e))); }, []);
  // timeline and Dry / Rainy buttons stay in step
  const changeWater = (n: Partial<WaterState>) => { setWaterState((w) => ({ ...w, ...n })); if (n.window) setRainy(season(n.window).wet); };
  const changeRainy = (r: boolean) => { setRainy(r); setWaterState((w) => (season(w.window).wet === r ? w : { ...w, window: r ? 'am' : 'jfm' })); };
  const [treeCount, setTreeCount] = useState(0);
  const [picked, setPicked] = useState<PickedPlace | null>(null);
  const [streetPick, setStreetPick] = useState(false);
  const [street, setStreet] = useState(false);
  const [drive, setDrive] = useState(false);
  const [photos, setPhotos] = useState<GroundPhoto[]>([]);
  const [photosLoading, setPhotosLoading] = useState(false);
  const [touring, setTouring] = useState(false);
  const [tourLabel, setTourLabel] = useState<string | null>(null);
  const [routeOpen, setRouteOpen] = useState(false);
  const [fromKey, setFromKey] = useState('dadaab-town');
  const [toKey, setToKey] = useState('hagadera');
  const [route, setRoute] = useState<RouteResult | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeErr, setRouteErr] = useState<string | null>(null);
  const [flying, setFlying] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [survey, setSurveyOn] = useState(true);
  const [progress, setProgress] = useState(0);
  const [printCap, setPrintCap] = useState<MapCapture | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [stage, setStage] = useState('Loading Dadaab data');
  const lastPhotoPos = useRef<[number, number] | null>(null);

  useEffect(() => {
    const onErr = (e: ErrorEvent) => setErr(e.message || 'Unknown error');
    const onRej = (e: PromiseRejectionEvent) => setErr(String((e.reason && e.reason.message) || e.reason));
    window.addEventListener('error', onErr); window.addEventListener('unhandledrejection', onRej);
    return () => { window.removeEventListener('error', onErr); window.removeEventListener('unhandledrejection', onRej); };
  }, []);
  useEffect(() => { loadData((done, total) => { setProgress(Math.round((done / total) * 30)); }).then((d) => { dataRef.current = d; setProgress(32); setStage('Starting 3D engine'); setData(d); }).catch((e) => setErr(String(e))); }, []);
  useEffect(() => { streetPickRef.current = streetPick; }, [streetPick]);
  // bundled list at once, live OpenStreetMap answer replaces it when it arrives
  useEffect(() => {
    if (!data) return;
    setHealth(cachedFacilities(data)); setHealthCached(true);
    loadFacilities(data).then((r) => { setHealth(r.list); setHealthCached(r.cached); });
  }, [data]);

  const loadPhotos = useCallback(async (lng: number, lat: number) => {
    lastPhotoPos.current = [lng, lat];
    setPhotosLoading(true);
    try { setPhotos(await nearbyPhotos(lng, lat)); } finally { setPhotosLoading(false); }
  }, []);

  const startStreet = useCallback((lng: number, lat: number) => {
    const e = engine.current; if (!e) return;
    e.tour.stop(); e.stopFly(); setFlying(false);
    e.enterStreet(lng, lat);
    setStreet(true); setStreetPick(false); setPicked(null); e.setPin(null);
    loadPhotos(lng, lat);
  }, [loadPhotos]);

  useEffect(() => {
    if (!data || !host.current || engine.current) return;
    try { const c = document.createElement('canvas'); if (!(c.getContext('webgl2') || c.getContext('webgl'))) { setErr('WebGL is unavailable in this browser. Enable hardware acceleration in Chrome settings (chrome://settings/system) and reload.'); return; } } catch { /* ignore */ }
    const e = new MapEngine(host.current, data, {
      onPick: (lng, lat, f) => {
        if (streetPickRef.current) { startStreet(lng, lat); return; }
        const d = dataRef.current!;
        setPicked({ ...describePlace(d, lng, lat, f?.name, f?.kind), elevation: e.elevationAt(lng, lat), slope: e.slopeAt(lng, lat), borehole: nearestBorehole(boreholesRef.current, lng, lat) });
        e.setPin({ lng, lat });
      },
      onStreetMove: (lng, lat) => {
        const l = lastPhotoPos.current;
        if (!l || Math.hypot((lng - l[0]) * 111320, (lat - l[1]) * 110574) > 1500) loadPhotos(lng, lat);
      },
      onTreesReady: setTreeCount,
      onStage: (t, p) => { setStage(t); setProgress(p); },
      onError: setErr,
    });
    e.tour.onStep = (label) => { setTourLabel(label); setTouring(label !== null); };
    engine.current = e;
    (window as any).__engine = e;
    e.loaded.then(() => { e.setTime(11); setMapReady(true); });
    window.setTimeout(() => setMapReady(true), 9000);
    return () => { e.destroy(); engine.current = null; };
  }, [data, startStreet, loadPhotos]);

  useEffect(() => { engine.current?.setHealth(health, healthOn); }, [health, healthOn, mapReady]);
  useEffect(() => { engine.current?.loaded.then(() => engine.current?.setTime(hour)); }, [hour]);
  useEffect(() => { engine.current?.loaded.then(() => engine.current?.setRainy(rainy)); }, [rainy]);
  useEffect(() => { engine.current?.setDrive(drive); }, [drive]);
  useEffect(() => { engine.current?.loaded.then(() => engine.current?.setWater(water, boreholes)); }, [water, boreholes, mapReady]);

  const exportCsv = async () => {
    const d = dataRef.current; if (!d || exporting) return;
    setExporting(true);
    try {
      const r = await fetch(`${import.meta.env.BASE_URL}data/dadaab-survey.geojson`);
      if (!r.ok) throw new Error(`survey file ${r.status}`);
      const csv = coverageCsv(await r.json(), d.zones, boreholesRef.current, rainy, water.window);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      a.download = `dadaab-borehole-coverage-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e: any) { setErr(`Could not build the CSV: ${e?.message ?? e}`); }
    finally { setExporting(false); }
  };

  const endpoints = useMemo(() => (data ? buildEndpoints(data, picked ? { lng: picked.lng, lat: picked.lat, name: picked.name } : null) : []), [data, picked]);

  const openExternal = (query: string) => window.open(mapsSearchUrl(query), '_blank', 'noopener,noreferrer'); // no surveyed position yet

  const onFacility = (f: Facility) => {
    if (f.lng == null) { openExternal(f.query); return; }
    onSearch({ label: f.name, sub: `Health facility · ${f.camp}`, lng: f.lng, lat: f.lat!, kind: 'health' });
  };

  const onSearch = (h: SearchHit) => {
    if (Number.isNaN(h.lng)) { openExternal(h.query ?? h.label); return; }
    if (h.kind === 'health') setHealthOn(true);
    const e = engine.current, d = dataRef.current; if (!e || !d) return;
    e.flyTo(h.lng, h.lat, { zoom: h.zoom ?? (h.kind === 'zone' ? 14.6 : 17) });
    setPicked({ ...describePlace(d, h.lng, h.lat, h.label, h.sub), elevation: engine.current?.elevationAt(h.lng, h.lat), slope: engine.current?.slopeAt(h.lng, h.lat), borehole: nearestBorehole(boreholesRef.current, h.lng, h.lat) });
    e.setPin({ lng: h.lng, lat: h.lat });
  };

  const computeRoute = async () => {
    const f = endpoints.find((x) => x.key === fromKey), t = endpoints.find((x) => x.key === toKey);
    if (!f || !t) return;
    setRouteLoading(true); setRouteErr(null);
    try {
      const r = await routeOSRM({ lng: f.lng, lat: f.lat, name: f.name }, { lng: t.lng, lat: t.lat, name: t.name });
      setRoute(r); engine.current?.showRoute(r);
    } catch (e: any) { setRouteErr(e?.message ?? 'Routing failed'); } finally { setRouteLoading(false); }
  };
  const doPrint = async () => {
    const e = engine.current; if (!e || capturing) return;
    setCapturing(true);
    try { setPrintCap(await e.capture()); }
    catch (x: any) { setErr(`Could not capture the map for printing: ${x?.message ?? x}`); }
    finally { setCapturing(false); }
  };
  const clearRoute = () => { setRoute(null); setFlying(false); engine.current?.showRoute(null); };

  if (err && !data) return <div className="p-8 text-red-300">Failed to load data: {err}. Run <code>npm run data</code>.</div>;

  return (
    <div className="relative h-full w-full">
      <div ref={host} className="absolute inset-0" style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />
      {printCap && <PrintMap cap={printCap} rainy={rainy} survey={survey} contourStep={contours ? 5 : null} routeLabel={route ? `${route.from?.name ?? 'Start'} → ${route.to?.name ?? 'End'}` : null} onClose={() => setPrintCap(null)} />}
      {err && data && <div className="absolute bottom-16 left-1/2 z-50 max-w-xl -translate-x-1/2 rounded-lg border border-red-400/40 bg-red-950/90 px-4 py-2 text-sm text-red-100" onClick={() => setErr(null)}>Map problem: {err} <span className="opacity-60">(click to dismiss)</span></div>}
      {!data && <div className="absolute inset-0 z-20 grid place-items-center"><div className="flex flex-col items-center gap-3 text-sm text-amber-100/80"><Loader2 className="animate-spin" /><div>Loading Dadaab 3D GIS…</div><ProgressBar pct={progress} /></div></div>}
      {data && !mapReady && !err && <div className="pointer-events-none absolute inset-x-0 bottom-20 z-20 flex justify-center"><div className="glass flex items-center gap-2 rounded-full px-4 py-2 text-sm"><Loader2 className="h-4 w-4 animate-spin" />{stage}… <span className="font-mono text-white/60">{progress}%</span></div></div>}
      {data && (
        <>
          {!street && (
            <>
              <div className="pointer-events-none absolute inset-x-0 top-4 z-20 flex justify-center"><div className="pointer-events-auto"><SearchBar data={data} health={health} onSelect={onSearch} /></div></div>
              <div className="pointer-events-none absolute left-3 top-3 z-10">
                <ControlHUD
                  hour={hour} setHour={setHour} rainy={rainy} setRainy={changeRainy} meta={data.meta} treeCount={treeCount}
                  survey={survey} setSurvey={(b) => { setSurveyOn(b); engine.current?.setSurveyVisible(b); }} onZoomSurvey={() => { setSurveyOn(true); engine.current?.zoomToSurvey(); }}
                  streetPick={streetPick} setStreetPick={setStreetPick}
                  touring={touring} tourLabel={tourLabel}
                  onTour={() => (touring ? engine.current?.tour.stop() : (setPicked(null), engine.current?.setPin(null), engine.current?.tour.start()))}
                  routeOpen={routeOpen} onRoute={() => setRouteOpen((o) => !o)} onHome={() => engine.current?.home()}
                  onPrint={doPrint} printing={capturing}
                  visuals={visuals} onVisual={toggleVisual}
                  contours={contours} setContours={setContours}
                  water={water} onWater={changeWater} boreholes={boreholes} onExportCsv={exportCsv} exporting={exporting}
                  health={health} healthCached={healthCached} healthOn={healthOn} setHealthOn={setHealthOn} onFacility={onFacility}
                  basemap={basemap} onBasemap={async (b) => { const e = await engine.current?.setBasemap(b); if (!e) setBasemap(b); return e ?? null; }}
                />
              </div>
              <div className="pointer-events-none absolute bottom-10 right-3 z-10 flex flex-col items-end gap-3">
                {routeOpen && (
                  <div className="pointer-events-auto">
                    <RouteVisualizer
                      endpoints={endpoints} fromKey={fromKey} toKey={toKey} setFrom={setFromKey} setTo={setToKey}
                      route={route} loading={routeLoading} error={routeErr} flying={flying}
                      onCompute={computeRoute}
                      onFly={() => { if (route) { setFlying(true); engine.current?.flyRoute(route, () => setFlying(false)); } }}
                      onStopFly={() => { engine.current?.stopFly(); setFlying(false); }}
                      onClear={clearRoute} onClose={() => setRouteOpen(false)}
                    />
                  </div>
                )}
                {picked && (
                  <div className="pointer-events-auto max-h-[calc(100vh-130px)] overflow-y-auto">
                    <InfoCard
                      place={picked}
                      onClose={() => { setPicked(null); engine.current?.setPin(null); engine.current?.highlightBuilding(null); }}
                      onDirections={() => { setToKey('picked'); setRouteOpen(true); if (fromKey === 'picked') setFromKey('dadaab-town'); }}
                      onFrom={() => { setFromKey('picked'); setRouteOpen(true); if (toKey === 'picked') setToKey('hagadera'); }}
                      onStreet={() => startStreet(picked.lng, picked.lat)}
                    />
                  </div>
                )}
              </div>
              {!routeOpen && !picked && (
                <button className="btn glass pointer-events-auto absolute bottom-10 right-3 z-10" onClick={() => setRouteOpen(true)}><RouteIcon size={13} /> Plan a route</button>
              )}
            </>
          )}
          {street && (
            <StreetPanel drive={drive} setDrive={setDrive} photos={photos} loading={photosLoading} hasMapillary={!!import.meta.env.VITE_MAPILLARY_TOKEN}
              onExit={() => { engine.current?.exitStreet(); setStreet(false); }} />
          )}
          {err && <div className="glass absolute bottom-3 left-1/2 z-20 -translate-x-1/2 rounded-lg px-3 py-1.5 text-xs text-red-200">{err}</div>}
        </>
      )}
    </div>
  );
}
