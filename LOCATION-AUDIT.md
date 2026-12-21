# Dadaab 3D GIS: location audit (report only, nothing fixed yet)

Audited 2026-12-21 against the live site (https://metrixit3-cmd.github.io/dadaab-3d-gis/).

**Method**
- Measured the shipped data in `public/data/*`.
- Clustered the 115,141 building footprints to find where each camp really is.
- Cross-checked against OSM place nodes via the Photon geocoder.
- Looked at the live map on satellite imagery.
- Not verified: field truth (no ground survey), and the hospital locations (not found in any source I could reach).

## Verdict

The survey layer, Dadaab Town, Dagahaley and the building footprints are well placed. The **Ifo and Hagadera zone positions are wrong by about 3 to 4 km**. Several features depend on those two positions (labels, tour, routing, "zone" text), so the error spreads.

## A. Errors (wrong location)

| # | Severity | Finding | Evidence |
|---|---|---|---|
| A1 | High | **"Ifo Camp" zone is about 3.0 km south of the camp.** Pin and label sit in empty bush. | Zone 0.0885 N, 40.3045 E. OSM Ifo Refugee Camp node 0.1133 N, 40.3157 E (3.0 km). Centre of the ~38k-building cluster 0.1156 N, 40.3166 E (3.3 km). Screenshot: label in scrub, real camp visible to the north. |
| A2 | High | **"Hagadera Camp" zone is about 3.9 km south-west of the camp.** Pin is in open desert, about 1 km outside the camp's southern edge. | Zone -0.0245 N, 40.348 E. OSM Hagadera Refugee Camp node 0.0031 N, 40.3702 E (3.9 km). Building cluster centre 0.0002 N, 40.3707 E (3.7 km), spanning lat -0.015 to 0.015. Screenshot confirms. |
| A3 | Medium | Dagahaley zone is about 1.1 km off but still inside the camp. Dadaab Town is 0.6 km off. Acceptable, but worth centring. | Zone 0.1815 N, 40.292 E vs OSM camp 0.1901 N, 40.2863 E; building cluster centre 0.1895 N, 40.2855 E. |
| A4 | Medium | **Zones missing for Ifo 2 and Kambioos.** The Ifo building cluster is Ifo plus Ifo 2 (lat 0.095 to 0.160) but has one zone. | OSM: Ifo 2 0.1459 N, 40.3185 E; Kambioos -0.0422 N, 40.3812 E. |

## B. Knock-on mistakes caused by A1/A2

| # | Severity | Finding | Evidence |
|---|---|---|---|
| B1 | High | **16 of 37 POIs are labelled with the wrong or a far-away zone.** | Examples: Ifo 2 Refugee Camp is shown as "Dagahaley Camp (4.9 km away)"; the Dagahley mosque, school and dispensary show "Dagahaley Camp (4.4 to 5.5 km away)"; Umoja school and Kambioos show "Hagadera Camp (4.2 to 5.4 km away)". |
| B2 | High | **Routes to "Ifo Camp" or "Hagadera Camp" end in the wrong place.** The default route (Dadaab Town to Hagadera) targets the bad centre, which is 300 m from the nearest mapped road vertex. OSRM then snaps it to whatever road is nearest. | `buildEndpoints()` uses zone centres. Nearest road to zone: Ifo 213 m, Hagadera 300 m. |
| B3 | Medium | **Cinematic tour visits the wrong spots.** It flies to each zone centre and ends at street level there, so the Ifo and Hagadera stops land in empty land. | `CameraTour` uses `zone.lng/lat`. |
| B4 | Low | Duplicate, inconsistent labels. "Ifo Camp" (zone) and "Ifo Refugee Camp" (OSM) are drawn about 3 km apart. Same for Hagadera. | Screenshot. |

## C. Data and labelling problems

| # | Severity | Finding | Evidence |
|---|---|---|---|
| C1 | High | **"Outside mapped flood extent" is misleading.** The flood analysis covers only the Dagahaley area (lat 0.146 to 0.210, lng 40.252 to 40.311, about 45 km²). Everywhere else reports "Outside mapped flood extent" simply because it was never analysed. That includes the laga channel itself. | `flood-meta.json` bbox; screenshots show the Lagh Dera and Hagadera popups saying "Outside mapped flood extent". |
| C2 | Medium | **Lagh Dera layers don't match the visible channel.** The zone pin is on a clear dry riverbed in the imagery, so the pin itself is plausible. But no corridor polygon or waterway line exists within 7 km of it. The corridor polygons are elsewhere (near Hagadera and north of Dagahaley). | Nearest waterway to zone: 7.0 km. Zone is inside no corridor polygon. OSM waterway data for this area is missing (one tile never downloaded). |
| C3 | Low | Dead data: 141 of 383 waterway vertices and the corridor polygons extend beyond `maxBounds` (east of 40.75 E, up to 41.05 E). They load but can never be seen. | `maxBounds` [[39.9,-0.45],[40.75,0.5]]. |
| C4 | Medium | **POI layer is thin and partly junk.** 37 POIs, only 2 health. Junk or odd names: "qq", "rayan enterprises ltd", "J 6", "J 7 & 8", "Fafhagin" (about 18 km from anything). Camp place nodes are typed "shelter". Umoja Primary School is typed "admin". Spelling variants: "Dagahley", "Despensary", "Orphange". | `pois.geojson`. Only 2 health endpoints reach the route picker. |
| C5 | Medium | **No hospitals in the data**, yet the Hagadera blurb claims "the largest hospital complex". I could not find hospital positions to check this. Treat the claim as unverified. | Photon returned nothing for hospital queries; building data has 1 health building. |
| C6 | Medium | **Search misses spelling variants.** Matching is plain substring, so "Dagahaley" finds the zone but not the "Dagahley" places, and the reverse. Road search jumps to one mid-vertex of the first way with that name, so a long road like Garissa-Dadaab Road can land far from town. | `searchLocal()`; `buildIndex()`. |
| C7 | Medium | **Photon geocoder results are mislabelled by OSM.** Searching "Hagadera" returns "Hagadera Airport" at 0.0582 N, 40.3179 E. That is the Dadaab airstrip, about 20 km from Hagadera. | Live Photon query. The survey layer calls the same feature "Airstrip". |
| C8 | Low | Survey "landmarks" mix real places (UNHCR HQ, mosques, district HQ) with **proposed, unbuilt planning zones**, and all are searchable as places. Several have non-unique or meaningless names ("PROPOSED", "MOSQUE" x2, "PUBLIC PURPOSE USE" x2, "Agtalehel Road" is a road label) and source typos ("DEFFERED"). 55 parcels have no plot number. One parcel is 281 ha, so it is likely an outline rather than a plot. | `dadaab-survey.geojson`. |

## D. Checked and fine

- **Survey georeferencing is accurate.** 153 of 163 survey buildings have an OSM building within 200 m. Median distance 13 m. Median shift about 4 m (2 m E, 3 m N). The DWG to WGS84 conversion is sound.
- Survey parcels and plot numbers: no duplicate plot numbers (2,922 unique). Survey boundary, airstrip and planned-area outline all fall in sensible places.
- Dadaab Town zone vs OSM town node: 0.6 km.
- Building clusters line up with the OSM camp nodes for Dagahaley and Hagadera. This is why the zone centres, not the building data, are the faulty part.

## E. Suggested fixes (not done)

1. Move zone centres to the building-cluster or OSM positions: Ifo about 0.1133, 40.3157; Hagadera about 0.0031, 40.3702; Dagahaley about 0.19, 40.2863.
2. Add Ifo 2 and Kambioos zones, and widen zone radii to match camp extents (camp clusters are 4 to 7 km across).
3. Change flood wording to "Not covered by the flood analysis" outside the Dagahaley bbox.
4. Clean the POI layer: drop "qq", "rayan", "J 6", "J 7 & 8", fix typed kinds, normalise spellings; re-run the OSM fetch for the missing tiles.
5. Make search tolerant of spelling variants and use sensible road anchors.
6. Mark "PROPOSED" survey features as planned, not as existing places.
7. Re-fetch the missing waterway tile and clip corridor data to `maxBounds`.

## F. Fix status (2026-12-21)

| Finding | Status |
|---|---|
| A1-A4 zone positions, missing Ifo 2 / Kambioos | **Fixed.** Zone centres now sit 0.0 to 0.3 km from the building-cluster centres (was 3 to 4 km). Ifo 2 and Kambioos added. Radii widened to camp extents. |
| B1-B4 zone labels, routes, tour | **Fixed** by A. Default route Dadaab Town to Hagadera: 9.7 km, ends inside the camp. Mislabelled POIs 16 of 37 down to 9, and the rest are genuine outlying villages. |
| C1 flood wording | **Fixed.** Outside the analysed area the card says "Not covered by flood analysis" with an explanation. |
| C2 Lagh Dera data | **Not fixable from available data.** OSM has no waterway there (the tile was fetched; there is simply nothing mapped). The marker is on the visible channel; the corridor layer stays the OSM stream buffers. |
| C3 dead data | **Fixed.** Waterways and corridor clipped to the map bounds (0 vertices outside, was 141). |
| C4 POI junk / kinds / spelling | **Fixed.** Junk removed (qq, rayan enterprises, J 6, J 7 & 8), camps and villages typed "place", schools/health/worship retyped by name, spellings corrected with the original kept as a search alias. Fafhagin kept as a village. |
| C5 hospitals | **Cannot add.** OSM has only 2 health facilities here. The unverified "largest hospital complex" claim was removed from the Hagadera blurb. |
| C6 search | **Fixed.** Spelling-tolerant matching and aliases; roads anchor on the segment nearest Dadaab Town. |
| C7 Photon airport | **Fixed.** Stray result dropped, aerodrome relabelled "Dadaab Airstrip"; also added locally with "Hagadera Airport" as an alias. |
| C8 survey landmarks | **Fixed.** Typos corrected, proposed vs existing flagged (amber vs cyan), duplicates numbered, road label removed, 281 ha outline reclassified so it no longer behaves as a plot. 55 parcels remain without a plot number because the source plan has none. |
| Extra | Search results list was partly hidden behind the control panel; fixed. |
