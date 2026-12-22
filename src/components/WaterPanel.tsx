import { Droplets, CloudRain, Download } from 'lucide-react';
import { RAIN_MM, SEASONS, STATUS_META, season, type Borehole, type BoreholeStatus, type WaterState } from '../lib/water';

export default function WaterPanel({ state, onChange, boreholes, onExport, exporting }: {
  state: WaterState; onChange: (next: Partial<WaterState>) => void; boreholes: Borehole[]; onExport: () => void; exporting: boolean;
}) {
  const toggle = (on: boolean, label: string, click: () => void) => (
    <button className={`btn px-2 py-0.5 text-[11px] ${on ? 'btn-on' : ''}`} onClick={click} aria-pressed={on} aria-label={label}>{on ? 'On' : 'Off'}</button>
  );
  const head = 'mb-1.5 flex items-center justify-between text-[11px] uppercase tracking-wider text-white/45';
  const note = 'mt-1 text-[10.5px] leading-snug text-white/45';
  const active = season(state.window);
  const max = Math.max(...RAIN_MM);
  return (
    <>
      <section className="mb-4">
        <div className={head}><span className="flex items-center gap-1"><Droplets size={13} className="text-sky-300" /> Boreholes</span>{toggle(state.boreholes, 'Boreholes', () => onChange({ boreholes: !state.boreholes }))}</div>
        {state.boreholes && (
          <div className="grid grid-cols-3 gap-1">
            {(Object.keys(STATUS_META) as BoreholeStatus[]).map((k) => (
              <button key={k} className={`btn justify-center gap-1 px-1 text-[11px] ${state.show[k] ? 'btn-on' : 'opacity-55'}`} aria-pressed={state.show[k]} onClick={() => onChange({ show: { ...state.show, [k]: !state.show[k] } })}>
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: STATUS_META[k].color }} />{STATUS_META[k].label} {boreholes.filter((b) => b.status === k).length}
              </button>
            ))}
          </div>
        )}
        <div className="mt-1.5 flex items-center justify-between text-[11.5px]"><span>Walking rings, 500 m and 1 km</span>{toggle(state.rings, 'Walking rings', () => onChange({ rings: !state.rings }))}</div>
        <p className={note}>Open records only, many old or unverified. "Estimated" means current working state is unknown; its rings are dashed. Click a borehole to ring just that one. Missing points are not proof there is no water.</p>
      </section>

      <section className="mb-4">
        <div className={head}><span className="flex items-center gap-1"><CloudRain size={13} className="text-cyan-300" /> Rainfall (modelled)</span>{toggle(state.rain, 'Rainfall', () => onChange({ rain: !state.rain }))}</div>
        {state.rain && (
          <>
            <div className="flex h-14 items-end gap-0.5" role="img" aria-label={`Average monthly rainfall in millimetres, January to December: ${RAIN_MM.join(', ')}`}>
              {RAIN_MM.map((v, i) => (
                <div key={i} className="flex flex-1 flex-col items-center justify-end" title={`${v} mm`}>
                  <div className={`w-full rounded-t-sm ${active.idx.includes(i) ? 'bg-cyan-300' : 'bg-white/25'}`} style={{ height: `${Math.max(2, (v / max) * 44)}px` }} />
                  <span className="text-[9px] text-white/45">{'JFMAMJJASOND'[i]}</span>
                </div>
              ))}
            </div>
            <p className={note}>Average mm per month, 1991–2020, ERA5 model via Open-Meteo.com. In rainy windows the Dagahaley flood area (seen in March 2023) is highlighted harder. It is not a runoff forecast, and there is no flood data outside Dagahaley.</p>
          </>
        )}
      </section>

      <section className="mb-4">
        <div className={head}><span>Season timeline</span></div>
        <div className="grid grid-cols-4 gap-1 rounded-xl bg-black/25 p-1">
          {SEASONS.map((s) => (
            <button key={s.id} title={s.label} className={`btn flex-col gap-0 px-0 py-1 text-[10.5px] leading-tight ${state.window === s.id ? (s.wet ? 'btn-on' : 'btn-primary') : ''}`} aria-pressed={state.window === s.id} onClick={() => onChange({ window: s.id })}>{s.months}</button>
          ))}
        </div>
        <p className={note}>{active.months}: {active.label}.</p>
        <button className="btn mt-1.5 w-full justify-center" onClick={onExport} disabled={exporting}><Download size={13} /> {exporting ? 'Counting plots…' : 'Coverage gap CSV'}</button>
        <p className={note}>Survey plots farther than 1 km from a working or estimated borehole. Surveyed plots exist only around Dadaab Town and Lagh Dera.</p>
      </section>
    </>
  );
}
