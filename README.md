# Buildable — what you can build on a Bangkok plot

A browser tool that takes a plot, a zone and a building type, applies the Bangkok
Comprehensive Plan (B.E. 2556 / 2013) and the building-control regulations, draws
the space the rules allow, and fits concept massings inside it — in 3D, on the
real site, updating live.

No build step, no server, no API keys. Static files and ES modules.

## Run it

```bash
cd site
python3 -m http.server 8123
# open http://localhost:8123
```

Any static host works (GitHub Pages, Netlify, Cloudflare Pages, S3). There is
nothing to compile and nothing to configure.

**View:** scroll to zoom, drag to pan, **right-drag to rotate and tilt**, click
the compass to face north, and *Plan* / *3D* in the toolbar to drop straight
down over the plot. Plan view is the quickest way to check the envelope against
the plot boundary.

## What it does

1. **Plot** — draw a polygon on the map, drag its corners, or click any building
   to adopt its footprint. Areas are computed in a local metric frame, not in
   Web Mercator.
2. **Context** — the fronting road is detected from the map tiles (widest road
   that touches the plot; expressways excluded), and the nearest mass-transit
   station is found in a bundled station set. Both drive the plan's conditional
   permissions.
3. **Rules** — the plan's FAR and OSR, the FAR bonus, the land-use permission
   cell for the building type and size band, the setbacks from MR 33 / MR 55,
   and the MR 55 §44 height line.
4. **Envelope** — the plot minus setbacks, cut down to the open-space footprint
   budget. This is the space the building may fill.
5. **Concepts** — two or three massings grown floor by floor under the height
   line, each with a pass/fail checklist against every rule that produced it.

## How the numbers are produced

| Rule | Source | How it is applied |
| --- | --- | --- |
| FAR, OSR, BAF | Comprehensive Plan 2556, land-use summary table | per zone, with the +20% bonus cap for public open space / public parking |
| Land use permitted | same table, size-class rows | the plan's cell is shown verbatim (`1d,2`), each condition is evaluated live: road right-of-way, 500 m to a station |
| Setbacks, high-rise | MR 33 §4 | 6.00 m from every boundary and from the road |
| Setbacks, low-rise | MR 55 §41, §50 | front from the road width, 2–3 m sides and rear |
| Open space | Plan OSR + MR 33 §6 | the stricter of the two binds the footprint |
| Height | MR 55 §44 | height ≤ 2 × the horizontal distance to the opposite edge of the public road, applied per floor |
| Fire access | MR 33 §3 | 6.00 m clear around the building |

The height line is the interesting one: it is a wedge, not a flat cap. On a 30 m
road the frontage is limited to 60 m and the limit rises 2 m for every metre you
move inland, so the massing steps back as it rises. Every floor plate is clipped
by that half-plane before it is accepted.

## Layout

```
site/
  index.html            panel markup
  styles.css            UI
  src/app.js            map, input, panel, drawing
  src/geo.js            metric frame, offsets, erosion field, contours
  src/rules.js          the regulation model
  src/design.js         massing generation and the checklist
  src/data.js           zone table, permission table, road defaults
  data/stations.js      225 Bangkok stations, fetched once from OSM
  vendor/               MapLibre GL JS, Noto Sans Thai
  tests/logic.mjs       27 checks over geometry and rules (bun)
  tools/cdp.mjs         headless-Chrome driver used for screenshots
```

## Tests

```bash
bun tests/logic.mjs
```

Covers exact miter offsets, per-edge setbacks, collapse of narrow outlines,
half-plane clipping, the erosion fallback, the setback thresholds per road
width, the permission cells for a sample of types and zones, the demo site's
FAR/OSR arithmetic, and a sweep that every zone produces designs whose
checklists do not contradict the rules.

## Known limits

- The zone is an input, not a lookup. The BMA zoning map is the authority.
- Road right-of-way is assumed from the OSM road class; OSM rarely carries
  `width` in Bangkok. It is editable in the panel.
- §44 is measured from one frontage road. On corner sites the wider road
  governs (MR 55 §46), which is what the tool selects, but a plot fronting two
  roads of equal width is a judgement call.
- Parking, EIA, accessibility and the fire-code requirements beyond access
  width are not modelled.
- Massing is prismatic concept geometry, not an architectural design.
