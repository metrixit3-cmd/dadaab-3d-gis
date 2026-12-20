import * as maplibregl from 'maplibre-gl';
import type { Zone } from '../lib/types';

type Token = { cancelled: boolean };
const wait = (ms: number, token: Token) =>
  new Promise<void>((res) => {
    const t0 = performance.now();
    const iv = setInterval(() => {
      if (token.cancelled || performance.now() - t0 >= ms) { clearInterval(iv); res(); }
    }, 80);
  });

/** Cinematic guided tour: satellite overview -> canopy/street level in every zone. */
export class CameraTour {
  private token: Token = { cancelled: false };
  private marker?: maplibregl.Marker;
  running = false;
  onStep?: (label: string | null, index: number, total: number) => void;

  constructor(private map: maplibregl.Map, private zones: Zone[], private cleanup: () => void) {}

  private move(opts: Record<string, unknown>, fly = true) {
    return new Promise<void>((res) => {
      this.map.once('moveend', () => res());
      if (fly) this.map.flyTo({ ...opts, essential: true } as any);
      else this.map.easeTo({ ...opts, essential: true } as any);
    });
  }

  private callout(z: Zone) {
    this.marker?.remove();
    const el = document.createElement('div');
    el.className = 'callout';
    el.innerHTML = `<div>${z.name}<span style="display:block;font-weight:400;font-size:11px;opacity:.8;max-width:240px;white-space:normal;margin-top:2px">${z.blurb}</span></div><i></i>`;
    this.marker = new maplibregl.Marker({ element: el, anchor: 'bottom', offset: [0, -4] }).setLngLat([z.lng, z.lat]).addTo(this.map);
  }

  async start() {
    if (this.running) return;
    this.running = true;
    const tk: Token = (this.token = { cancelled: false });
    const stopOnUser = () => this.stop();
    const canvas = this.map.getCanvas();
    canvas.addEventListener('pointerdown', stopOnUser, { once: true });
    canvas.addEventListener('wheel', stopOnUser, { once: true });
    try {
      const total = this.zones.length;
      this.onStep?.('High-altitude overview of Dadaab', 0, total);
      await this.move({ center: [40.31, 0.07], zoom: 9.4, pitch: 35, bearing: 0, duration: 3500 });
      if (tk.cancelled) return;
      await wait(900, tk);
      for (let i = 0; i < this.zones.length; i++) {
        if (tk.cancelled) return;
        const z = this.zones[i];
        this.onStep?.(z.name, i + 1, total);
        this.callout(z);
        const b = (i * 70 + 20) % 360;
        await this.move({ center: [z.lng, z.lat], zoom: 13.9, pitch: 64, bearing: b, duration: 5000, curve: 1.6 });
        if (tk.cancelled) return;
        await this.move({ center: [z.lng, z.lat], zoom: 15.4, pitch: 70, bearing: b + 80, duration: 5200, easing: (t: number) => t }, false);
        if (tk.cancelled) return;
        await this.move({ center: [z.lng + 0.0006, z.lat + 0.0004], zoom: 18.2, pitch: 78, bearing: b + 120, duration: 4200, curve: 1.2 });
        if (tk.cancelled) return;
        await wait(1400, tk);
        this.marker?.remove();
      }
      if (tk.cancelled) return;
      this.onStep?.('Returning to overview', total, total);
      await this.move({ center: [40.3, 0.07], zoom: 10.6, pitch: 67.5, bearing: 25, duration: 4500 });
    } finally {
      canvas.removeEventListener('pointerdown', stopOnUser);
      canvas.removeEventListener('wheel', stopOnUser);
      this.finish();
    }
  }

  private finish() {
    if (!this.running) return;
    this.running = false;
    this.marker?.remove();
    this.marker = undefined;
    this.cleanup();
    this.onStep?.(null, 0, 0);
  }

  stop() {
    if (!this.running) return;
    this.token.cancelled = true;
    this.map.stop();
    this.finish();
  }
}
