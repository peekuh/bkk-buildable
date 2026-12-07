# Buildable — one-pager

## 1. What I understood

A Bangkok developer wants to know what a plot can become before they pay an
architect. The answer is not one number; it is a chain: which uses the zone
allows, at what size, how much floor area the plan permits, how far the building
must sit from each boundary, how tall it may be, and how much of the site must
stay open. Each link changes the next. The tool has to show that chain, not just
its last value, and it has to do it on the real plot with the real neighbours.

Three things decide whether it is useful: the rules have to be the actual rules,
the allowed space has to follow the plot's real outline, and changing one input
has to move everything at once. A pretty massing with wrong numbers is worse than
a spreadsheet.

## 2. What I did, and why

I read the primary sources rather than summaries of them: the ministerial
regulation that enacts the plan (2556), its land-use summary table, MR 33 for
high-rise buildings and MR 55 for setbacks and the height line. I found the
plan's own permission cells — `1d,2`, `1c,2`, `X` — and decoded them into
checkable conditions: a road right-of-way of at least 30 m, a transit station
within 500 m, and so on. That is why the tool reacts to the road you pick and the
station distance: in พ.3 a condo above 10,000 m² is only allowed if both hold.

Then I built the geometry the rules need. Setbacks are per edge, so a front
setback is not a side setback. Offsetting a polygon per edge is exact for normal
outlines and breaks on concave ones, so there is a second path: a distance field
plus marching squares, which is conservative and always valid. The height line is
applied as a half-plane per floor, which is exact for the rule as written and
produces the stepped massing Bangkok actually builds.

## 3. Technical decisions, and why

**Stack.** Static files, ES modules, MapLibre GL JS, no framework, no build step.
The whole tool is a few thousand lines that a reviewer can read, and any static
host serves it. Massing is rendered as GeoJSON fill-extrusions from the same
vector tiles that draw the city, so the plot sits among real buildings and real
roads at no extra data cost.

**The allowed space.** The plot is converted once into a local metric frame
(111,320 m/deg, cosine-corrected longitude), so areas and offsets are in metres.
The setback envelope is a per-edge miter offset; when that self-intersects the
tool falls back to a squared-distance erosion and says so in the panel. The
footprint budget is an area, not a shape, so it is expressed as a centred inset.
The height envelope is the MR 55 §44 half-plane applied at every storey.

**Site data.** OpenFreeMap vector tiles for buildings, roads and labels, queried
in screen space (a geographic box query misses pitched views — it took a while to
find that). Road widths are not in the tiles, so they are assumed from the road
class and made editable; the two OSM things that matter for the plan's conditions
— road class and a station set — are handled explicitly, with the station set
bundled so the 500 m test needs no network.

**Smoothness.** A full recompute is ~270 ms; during a drag only the rules and the
envelope follow the cursor (~52 ms), and the massing regenerates on release with
the stale geometry dimmed. The expensive parts are a 274-vertex envelope, a
distance field, and a square-placement search; all three are bounded and measured.

## 4. What's still wrong, and what I'd do next

- The zone is typed in, not looked up. The next step is the BMA zoning GeoJSON,
  so the zone is read from the plot's location and the input becomes an override.
- §44 is measured from one road. A corner plot with two roads of equal width is
  handled as the wider road, which is right most of the time, not always.
- Road width is a class default. A real product needs the BMA road-layer
  right-of-way, which is published per road, not per class.
- Parking minimums, EIA thresholds and accessible-design rules are not modelled;
  they are the next checks a scheme would fail.
- The massing is prismatic. A real concept would taper lifts, plant and cores;
  the spine for that is there (per-floor plates), the detailing is not.
