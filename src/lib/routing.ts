import type { RouteResult } from './types';

const MAN: Record<string, string> = { turn: 'Turn', 'new name': 'Continue', depart: 'Head', arrive: 'Arrive', merge: 'Merge', 'on ramp': 'Take ramp', 'off ramp': 'Exit', fork: 'Keep', 'end of road': 'Turn', continue: 'Continue', roundabout: 'Enter roundabout', rotary: 'Enter rotary', 'roundabout turn': 'At roundabout turn' };

// Free public OSRM demo server
export async function routeOSRM(from: { lng: number; lat: number; name: string }, to: { lng: number; lat: number; name: string }): Promise<RouteResult> {
  const url = `https://router.project-osrm.org/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson&steps=true`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`OSRM HTTP ${r.status}`);
  const j = await r.json();
  if (j.code !== 'Ok' || !j.routes?.length) throw new Error(j.message || 'No road route found between these points');
  const route = j.routes[0];
  const steps = (route.legs as any[]).flatMap((l) => l.steps as any[]).map((s) => {
    const m = s.maneuver;
    const verb = MAN[m.type] ?? 'Continue';
    const dir = m.modifier ? ` ${m.modifier}` : '';
    const road = s.name ? ` onto ${s.name}` : '';
    return { text: m.type === 'arrive' ? 'Arrive at destination' : `${verb}${m.type === 'depart' ? ` ${m.modifier ?? ''}`.trimEnd() : dir}${road}`, distanceM: s.distance };
  });
  return { coords: route.geometry.coordinates, distanceM: route.distance, durationS: route.duration, steps, from, to };
}
