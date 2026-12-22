import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Route as RouteIcon } from 'lucide-react';
import { loadData } from './lib/data';
import type { DadaabData, PickedPlace, RouteResult, SearchHit } from './lib/types';
import { describePlace } from './lib/geo';
import { routeOSRM } from './lib/routing';
import { nearbyPhotos, type GroundPhoto } from './lib/photos';
import { MapEngine, type MapCapture, type Basemap } from './map/MapEngine';
import ControlHUD from './components/ControlHUD';
import SearchBar from './components/SearchBar';
import InfoCard from './components/InfoCard';
import RouteVisualizer, { buildEndpoints } from './components/RouteVisualizer';
import StreetPanel from './components/StreetPanel';
import PrintMap from './components/PrintMap';
import { cachedFacilities, embedSearchUrl, loadFacilities, mapsSearchUrl, type Facility } from './lib/health';

// Google's own key-free "Embed a map" iframe (Dadaab). It shows Google's flat map only: none of the 3D layers reach it.
const GOOGLE_EMBED = 'https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d27840.424388466763!2d40.29269448590139!3d0.05149191761035763!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x17f560af3337327b%3A0x2e8e491a3f22aa39!2sDadaab!5e0!3m2!1sen!2ske!4v1797968518865!5m2!1sen!2ske';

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
  // Google view is an overlay on top of the still-running 3D map, so camera and layers survive the round trip
  const [googleView, setGoogleView] = useState(false);
  const [googleMounted, setGoogleMounted] = useState(false); // mounted on first use, then kept so toggling is instant
  const [embedQuery, setEmbedQuery] = useState<string | null>(null); // null = the default Dadaab embed
  const [health, setHealth] = useState<Facility[]>([]);
  const [healthCached, setHealthCached] = useState(false);
  const [healthOn, setHealthOn] = useState(true);
  const [contours, setContours] = useState(true);
  const [contourStep, setContourStep] = useState(10);
  useEffect(() => { engine.current?.loaded.then(() => engine.current?.setContours(contours, contourStep)); }, [contours, contourStep]);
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
        setPicked({ ...describePlace(d, lng, lat, f?.name, f?.kind), elevation: e.elevationAt(lng, lat) });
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

  const endpoints = useMemo(() => (data ? buildEndpoints(data, picked ? { lng: picked.lng, lat: picked.lat, name: picked.name } : null) : []), [data, picked]);

  const showOnGoogle = (query: string) => {
    engine.current?.tour.stop(); engine.current?.stopFly(); setFlying(false); setStreetPick(false);
    setEmbedQuery(query); setGoogleMounted(true); setGoogleView(true);
  };

  const onFacility = (f: Facility) => {
    if (googleView || f.lng == null) { showOnGoogle(f.query); return; }
    setHealthOn(true);
    onSearch({ label: f.name, sub: `Health facility · ${f.camp}`, lng: f.lng, lat: f.lat!, kind: 'health' });
  };

  const onSearch = (h: SearchHit) => {
    if (googleView) { setEmbedQuery(h.query ?? `${h.label}, Dadaab, Kenya`); return; }
    if (Number.isNaN(h.lng)) { showOnGoogle(h.query ?? h.label); return; } // no open-data position: ask Google
    if (h.kind === 'health') setHealthOn(true);
    const e = engine.current, d = dataRef.current; if (!e || !d) return;
    e.flyTo(h.lng, h.lat, { zoom: h.zoom ?? (h.kind === 'zone' ? 14.6 : 17) });
    setPicked({ ...describePlace(d, h.lng, h.lat, h.label, h.sub), elevation: engine.current?.elevationAt(h.lng, h.lat) });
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
      {googleMounted && (
        <div className="absolute inset-0 z-[5] bg-[#0d1511] transition-[opacity,visibility] duration-300" style={{ opacity: googleView ? 1 : 0, visibility: googleView ? 'visible' : 'hidden' }}>
          <iframe src={embedQuery ? embedSearchUrl(embedQuery) : GOOGLE_EMBED} title="Google Map of Dadaab" className="h-full w-full" style={{ border: 0 }} allowFullScreen loading="lazy" referrerPolicy="strict-origin-when-cross-origin" />
        </div>
      )}
      {printCap && <PrintMap cap={printCap} rainy={rainy} survey={survey} contourStep={contours ? contourStep : null} routeLabel={route ? `${route.from?.name ?? 'Start'} → ${route.to?.name ?? 'End'}` : null} onClose={() => setPrintCap(null)} />}
      {err && data && <div className="absolute bottom-16 left-1/2 z-50 max-w-xl -translate-x-1/2 rounded-lg border border-red-400/40 bg-red-950/90 px-4 py-2 text-sm text-red-100" onClick={() => setErr(null)}>Map problem: {err} <span className="opacity-60">(click to dismiss)</span></div>}
      {!data && <div className="absolute inset-0 z-20 grid place-items-center"><div className="flex flex-col items-center gap-3 text-sm text-amber-100/80"><Loader2 className="animate-spin" /><div>Loading Dadaab 3D GIS…</div><ProgressBar pct={progress} /></div></div>}
      {data && !mapReady && !err && <div className="pointer-events-none absolute inset-x-0 bottom-20 z-20 flex justify-center"><div className="glass flex items-center gap-2 rounded-full px-4 py-2 text-sm"><Loader2 className="h-4 w-4 animate-spin" />{stage}… <span className="font-mono text-white/60">{progress}%</span></div></div>}
      {data && (
        <>
          {!street && (
            <>
              <div className="pointer-events-none absolute inset-x-0 top-4 z-20 flex justify-center"><div className="pointer-events-auto"><SearchBar data={data} health={health} onSelect={onSearch} /></div></div>
              {googleView && (
                <div className="pointer-events-none absolute bottom-8 left-[370px] right-16 z-10 flex justify-center">
                  <div className="glass pointer-events-auto flex flex-wrap items-center justify-center gap-1 rounded-2xl p-2" role="group" aria-label="Hospitals on Google Map">
                    <span className="px-1 text-[11px] uppercase tracking-wider text-red-300">Hospitals</span>
                    {([['All', 'hospitals and clinics in Dadaab, Kenya'], ['Dadaab Town', 'hospital in Dadaab town, Kenya'], ['Dagahaley', 'hospital Dagahaley camp, Dadaab, Kenya'], ['Ifo', 'hospital Ifo camp, Dadaab, Kenya'], ['Hagadera', 'hospital Hagadera camp, Dadaab, Kenya']] as const).map(([label, q]) => (
                      <button key={label} className={`btn ${embedQuery === q ? 'btn-primary' : ''}`} onClick={() => setEmbedQuery(q)}>{label}</button>
                    ))}
                    <button className="btn" onClick={() => setEmbedQuery(null)} disabled={!embedQuery}>Reset</button>
                    {embedQuery && <a className="btn" href={mapsSearchUrl(embedQuery)} target="_blank" rel="noopener noreferrer">Open in Google Maps</a>}
                  </div>
                </div>
              )}
              <div className="pointer-events-none absolute left-3 top-3 z-10">
                <ControlHUD
                  hour={hour} setHour={setHour} rainy={rainy} setRainy={setRainy} meta={data.meta} treeCount={treeCount}
                  survey={survey} setSurvey={(b) => { setSurveyOn(b); engine.current?.setSurveyVisible(b); }} onZoomSurvey={() => { setSurveyOn(true); engine.current?.zoomToSurvey(); }}
                  streetPick={streetPick} setStreetPick={setStreetPick}
                  touring={touring} tourLabel={tourLabel}
                  onTour={() => (touring ? engine.current?.tour.stop() : (setPicked(null), engine.current?.setPin(null), engine.current?.tour.start()))}
                  routeOpen={routeOpen} onRoute={() => setRouteOpen((o) => !o)} onHome={() => engine.current?.home()}
                  onPrint={doPrint} printing={capturing}
                  contours={contours} setContours={setContours} contourStep={contourStep} setContourStep={setContourStep}
                  health={health} healthCached={healthCached} healthOn={healthOn} setHealthOn={setHealthOn} onFacility={onFacility}
                  basemap={googleView ? 'google' : basemap}
                  onBasemap={async (b) => {
                    if (b === 'google') {
                      engine.current?.tour.stop(); engine.current?.stopFly(); setFlying(false); setStreetPick(false);
                      setGoogleMounted(true); setGoogleView(true); return null;
                    }
                    setGoogleView(false);
                    const e = await engine.current?.setBasemap(b); if (!e) setBasemap(b); return e ?? null;
                  }}
                />
              </div>
              {/* route panel, info card and route button belong to the 3D map: hidden (state kept) in Google view */}
              <div className={`pointer-events-none absolute bottom-10 right-3 z-10 flex flex-col items-end gap-3 ${googleView ? 'hidden' : ''}`}>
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
                  <div className="pointer-events-auto">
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
              {!routeOpen && !picked && !googleView && (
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
