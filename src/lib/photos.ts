export interface GroundPhoto { id: string; url: string; thumb: string; title: string; source: 'Mapillary' | 'Wikimedia Commons'; lng: number; lat: number; link: string }

const MLY = import.meta.env.VITE_MAPILLARY_TOKEN as string | undefined;

export async function nearbyPhotos(lng: number, lat: number, radiusM = 4000): Promise<GroundPhoto[]> {
  const out: GroundPhoto[] = [];
  const jobs: Promise<void>[] = [];
  if (MLY) {
    jobs.push((async () => {
      const d = radiusM / 111320;
      const bbox = [lng - d, lat - d, lng + d, lat + d].join(',');
      const r = await fetch(`https://graph.mapillary.com/images?access_token=${MLY}&fields=id,thumb_1024_url,thumb_256_url,computed_geometry&bbox=${bbox}&limit=24`);
      if (!r.ok) return;
      const j = await r.json();
      for (const i of j.data ?? []) {
        if (!i.computed_geometry) continue;
        out.push({ id: 'mly' + i.id, url: i.thumb_1024_url, thumb: i.thumb_256_url, title: 'Mapillary street-level photo', source: 'Mapillary', lng: i.computed_geometry.coordinates[0], lat: i.computed_geometry.coordinates[1], link: `https://www.mapillary.com/app/?pKey=${i.id}` });
      }
    })().catch(() => {}));
  }
  jobs.push((async () => {
    const g = `https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&generator=geosearch&ggscoord=${lat}%7C${lng}&ggsradius=${Math.min(radiusM * 2.5, 10000)}&ggslimit=20&ggsnamespace=6&prop=coordinates%7Cimageinfo&iiprop=url%7Cthumburl&iiurlwidth=640&colimit=20`;
    const r = await fetch(g);
    if (!r.ok) return;
    const j = await r.json();
    for (const p of Object.values<any>(j.query?.pages ?? {})) {
      const ii = p.imageinfo?.[0], c = p.coordinates?.[0];
      if (!ii || !c) continue;
      out.push({ id: 'wc' + p.pageid, url: ii.thumburl ?? ii.url, thumb: ii.thumburl ?? ii.url, title: String(p.title).replace(/^File:/, '').replace(/\.\w+$/, ''), source: 'Wikimedia Commons', lng: c.lon, lat: c.lat, link: ii.descriptionurl ?? ii.url });
    }
  })().catch(() => {}));
  await Promise.all(jobs);
  return out;
}
