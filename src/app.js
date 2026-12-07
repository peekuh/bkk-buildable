import {
  ZONES, BUILDING_TYPES, ROAD_WIDTH_DEFAULT, ROAD_CLASS_ORDER, FAR_BONUS,
} from './data.js';
import {
  makeFrame, absArea, distPointSegment, isSimpleRing,
} from './geo.js';
import { buildRules, nearestStation, parseRoadClass } from './rules.js';
import { generateDesigns } from './design.js';
import { STATIONS } from '../data/stations.js';

const el = (id) => document.getElementById(id);

window.addEventListener('error', (e) => {
  const box = el('errs');
  if (box) box.textContent += `error: ${e.message} @ ${e.filename}:${e.lineno}\n`;
});
window.addEventListener('unhandledrejection', (e) => {
  const box = el('errs');
  if (box) box.textContent += `rejection: ${e.reason && e.reason.message ? e.reason.message : e.reason}\n`;
});
const $ = (sel, root = document) => root.querySelector(sel);
const fmt = (n, d = 0) => Number(n).toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });

// A real 22,092 m² redevelopment site beside MRT Khlong Toei, from OpenStreetMap.
const DEFAULT_PLOT = [
  [100.555360, 13.721934], [100.554165, 13.722415], [100.554228, 13.722556],
  [100.553922, 13.722697], [100.553882, 13.722688], [100.553821, 13.722555],
  [100.553128, 13.722834], [100.553073, 13.722884], [100.553024, 13.723258],
  [100.555266, 13.723175], [100.555356, 13.723176], [100.555387, 13.721950],
];

const DESIGN_COLORS = ['#2f7cf6', '#f2994a', '#8b74ff'];
const DESIGN_NAMES = ['tower', 'block', 'twins'];

const state = {
  plotLngLat: DEFAULT_PLOT.map((p) => p.slice()),
  frame: null,
  plotXY: [],
  frontageIndex: -1,
  roads: [],
  roadKey: null,
  roadGap: null,
  zone: 'พ.3',
  type: 'condo',
  bonus: false,
  widthOverride: null,
  mode: 'idle',
  designs: [],
  rules: null,
  selected: 0,
  station: null,
  plotVersion: 0,
};

const DEBUG = location.search.includes('debug');
const diag = (...a) => {
  if (!DEBUG) return;
  const box = el('errs');
  if (box) box.textContent += `[diag] ${a.join(' ')}\n`;
};

let map;
let markers = [];
let recomputeQueued = false;
let markersVersion = -1;
let roadLayerIds = [];
let nameLayerIds = [];

/* ------------------------------------------------------------------ map */

map = new maplibregl.Map({
  container: 'map',
  style: 'https://tiles.openfreemap.org/styles/positron',
  center: [100.55405, 13.72235],
  zoom: 16.75,
  pitch: 52,
  bearing: 34,
  maxPitch: 78,
  antialias: true,
  attributionControl: { compact: true },
});
// keep the plot centred in the visible area, not under the panel
function applyPadding() {
  const wide = window.innerWidth > 980;
  map.setPadding({ right: wide ? 436 : 0, bottom: wide ? 0 : Math.round(window.innerHeight * 0.5) });
}
map.on('load', applyPadding);
window.addEventListener('resize', applyPadding);
map.keyboard.disableRotation();
map.touchZoomRotate.disableRotation();
// Rotation is a first-class part of reading a massing: right-drag rotates,
// the compass resets north, and the toolbar toggles between 3D and plan.
map.dragRotate.enable();
map.touchPitch.enable();

const nav = new maplibregl.NavigationControl({
  showCompass: true,
  showZoom: true,
  visualizePitch: true,
});
map.addControl(nav, 'top-left');

map.on('load', () => {
  const compass = document.querySelector('.maplibregl-ctrl-compass');
  if (compass) compass.title = 'Click to face north · right-drag the map to rotate';
});

map.on('load', () => {
  const style = map.getStyle();
  roadLayerIds = style.layers
    .filter((l) => l['source-layer'] === 'transportation' && l.type === 'line'
      && !/rail|pier|area|ferry|aerialway/.test(l.id))
    .map((l) => l.id);
  nameLayerIds = style.layers
    .filter((l) => l['source-layer'] === 'transportation_name' && l.type === 'symbol')
    .map((l) => l.id);

  if (map.getLayer('building')) map.setLayoutProperty('building', 'visibility', 'none');
  map.addLayer({
    id: 'building-3d',
    type: 'fill-extrusion',
    source: 'openmaptiles',
    'source-layer': 'building',
    minzoom: 12.5,
    paint: {
      'fill-extrusion-color': [
        'interpolate', ['linear'], ['coalesce', ['get', 'render_height'], 4],
        3, '#dfe3e9', 20, '#d5dae2', 80, '#c8cfda', 200, '#bcc5d2',
      ],
      'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 4],
      'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
      'fill-extrusion-opacity': 0.96,
    },
  });

  addAppLayers();
  refreshAll();
  map.once('idle', () => { detectRoads(); });
});

map.on('idle', () => {
  if (!state.roads.length) detectRoads();
});

// If the tile service is unreachable the rules still work; say so rather than
// leaving an empty grey screen.
let mapErrorCount = 0;
map.on('error', (e) => {
  mapErrorCount += 1;
  if (mapErrorCount === 4) {
    toast('Map tiles are not loading. The rules still run — set the road width by hand.');
  }
});

function addAppLayers() {
  const empty = { type: 'FeatureCollection', features: [] };

  map.addSource('site', { type: 'geojson', data: empty });
  map.addLayer({
    id: 'site-slab',
    type: 'fill-extrusion',
    source: 'site',
    paint: {
      'fill-extrusion-color': '#ffcf5c',
      'fill-extrusion-height': 0.3,
      'fill-extrusion-base': 0,
      'fill-extrusion-opacity': 0.3,
    },
  });
  map.addLayer({
    id: 'site-line',
    type: 'line',
    source: 'site',
    paint: { 'line-color': '#b8860b', 'line-width': 1.6, 'line-opacity': 0.95 },
  });

  map.addSource('frontage', { type: 'geojson', data: empty });
  map.addLayer({
    id: 'frontage-line',
    type: 'line',
    source: 'frontage',
    paint: { 'line-color': '#e8590c', 'line-width': 5, 'line-opacity': 0.95 },
    layout: { 'line-cap': 'round' },
  });

  map.addSource('ghost', { type: 'geojson', data: empty });
  map.addLayer({
    id: 'ghost',
    type: 'fill-extrusion',
    source: 'ghost',
    paint: {
      'fill-extrusion-color': '#3d86ff',
      'fill-extrusion-height': ['get', 'h'],
      'fill-extrusion-base': ['get', 'b'],
      'fill-extrusion-opacity': 0.2,
    },
  });

  map.addSource('design-plates', { type: 'geojson', data: empty });
  map.addLayer({
    id: 'design-plates',
    type: 'line',
    source: 'design-plates',
    filter: ['==', ['get', 'sel'], 0],
    paint: {
      'line-color': ['get', 'c'],
      'line-width': 1.6,
      'line-dasharray': [3, 2],
      'line-opacity': 0.85,
    },
  });

  map.addSource('design', { type: 'geojson', data: empty });
}

/* -------------------------------------------------------------- geometry */

function refreshGeometry() {
  const ring = state.plotLngLat;
  if (ring.length < 3) {
    state.plotXY = ring.map((p) => p.slice());
    state.frame = null;
    return;
  }
  const c = centroidLngLat(ring);
  state.frame = makeFrame(c[0], c[1]);
  state.plotXY = ring.map(([lon, lat]) => state.frame.toXY(lon, lat));
  // Keep one canonical winding so edge indices mean the same thing everywhere.
  if (ringArea(state.plotXY) < 0) {
    state.plotXY.reverse();
    state.plotLngLat.reverse();
    state.plotVersion += 1;
  }
}

function centroidLngLat(ring) {
  let lon = 0;
  let lat = 0;
  for (const p of ring) { lon += p[0]; lat += p[1]; }
  return [lon / ring.length, lat / ring.length];
}

const toLngLat = (p) => (state.frame ? state.frame.toLngLat(p[0], p[1]) : p);
const ringToLngLat = (r) => r.map(toLngLat).concat([toLngLat(r[0])]);

/* ---------------------------------------------------------------- roads */

function detectRoads() {
  if (state.plotLngLat.length < 3) return;
  const bb = ringBBox(state.plotLngLat);
  const pad = 0.0009;
  // Query in screen space: a geographic box query misses pitched views.
  const c = map.getCanvas();
  const sw = map.project([bb[0] - pad, bb[1] - pad]);
  const ne = map.project([bb[2] + pad, bb[3] + pad]);
  const box = [
    [Math.max(0, Math.min(sw.x, ne.x)), Math.max(0, Math.min(sw.y, ne.y))],
    [Math.min(c.clientWidth, Math.max(sw.x, ne.x)), Math.min(c.clientHeight, Math.max(sw.y, ne.y))],
  ];
  let feats = [];
  let nameFeats = [];
  try {
    feats = map.queryRenderedFeatures(box, { layers: roadLayerIds });
    // labels are collision-culled, so read the tile source directly for names
    nameFeats = map.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation_name' });
  } catch (err) {
    diag('query failed:', err.message);
  }

  // Road geometry carries no name in the tiles; names live in a label layer.
  const nameIndex = nameFeats.map((f) => ({
    name: f.properties['name:en'] || f.properties.name_en || f.properties.name || '',
    nameTh: f.properties['name:th'] || f.properties.name || '',
    cls: parseRoadClass(f.properties.class),
    line: (f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates),
  })).filter((n) => n.name);

  const labelFor = (line, cls) => {
    let best = null;
    for (const n of nameIndex) {
      if (n.cls !== cls) continue;
      let d = Infinity;
      for (const seg of n.line) {
        for (let i = 0; i < line.length; i += 4) {
          const p = state.frame.toXY(line[i][0], line[i][1]);
          for (let j = 0; j < seg.length - 1; j++) {
            d = Math.min(d, distPointSegment(p, state.frame.toXY(seg[j][0], seg[j][1]), state.frame.toXY(seg[j + 1][0], seg[j + 1][1])));
          }
        }
      }
      if (d < 25 && (!best || d < best.d)) best = { d, ...n };
    }
    return best;
  };
  diag('names', nameLayerIds.length, nameFeats.length);
  diag('roadlayers', roadLayerIds.length, 'feats', feats.length, 'box', box.map((p) => p.map((v) => Math.round(v)).join(',')).join(' '));
  const seen = new Map();
  for (const f of feats) {
    const cls = parseRoadClass(f.properties.class);
    if (f.properties.class === 'path' || f.properties.class === 'track') continue;
    const geom = f.geometry;
    const lines = geom.type === 'LineString' ? [geom.coordinates] : geom.coordinates;
    for (const line of lines) {
      if (line.length < 2) continue;
      const d = minDistanceToPlot(line);
      const label = labelFor(line, cls);
      const name = label ? label.name : (f.properties.name || f.properties.ref || '');
      const nameTh = label ? label.nameTh : '';
      const key = `${name}|${cls}`;
      const prev = seen.get(key);
      if (!prev || d < prev.dist) seen.set(key, { key, name, nameTh, cls, dist: d, line });
    }
  }
  const all = [...seen.values()];
  const rank = (r) => ROAD_CLASS_ORDER.indexOf(r.cls);
  // A plot fronts the widest road that actually touches it. Expressways are
  // not frontable, so they only count when nothing else is in reach.
  const fronting = all.filter((r) => r.dist <= 14 && r.cls !== 'motorway' && r.cls !== 'trunk');
  const named = (r) => (r.name ? 0 : 1);
  const candidates = fronting.length
    ? fronting.sort((a, b) => (rank(a) - rank(b)) || (named(a) - named(b)) || (a.dist - b.dist))
    : all.filter((r) => r.cls !== 'motorway' && r.cls !== 'trunk').sort((a, b) => a.dist - b.dist);
  const roads = (candidates.length ? candidates : all.sort((a, b) => a.dist - b.dist)).slice(0, 7);
  state.roads = roads;
  if (!roads.find((r) => r.key === state.roadKey)) {
    state.roadKey = roads[0]?.key || null;
  }
  const chosen = roads.find((r) => r.key === state.roadKey) || null;
  state.roadGap = chosen ? Math.max(0, chosen.dist) : null;
  state.frontageIndex = chosen ? nearestEdge(chosen.line) : -1;
  refreshAll();
}

function ringBBox(ring) {
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (const [x, y] of ring) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y);
    x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return [x0, y0, x1, y1];
}

function minDistanceToPlot(line) {
  const f = state.frame;
  if (!f) return Infinity;
  let best = Infinity;
  const ring = state.plotXY;
  const step = Math.max(1, Math.floor(line.length / 40));
  for (let i = 0; i < line.length; i += step) {
    const p = f.toXY(line[i][0], line[i][1]);
    for (let j = 0; j < ring.length; j++) {
      const d = distPointSegment(p, ring[j], ring[(j + 1) % ring.length]);
      if (d < best) best = d;
    }
  }
  return best;
}

function nearestEdge(line) {
  const f = state.frame;
  const ring = state.plotXY;
  let best = Infinity;
  let bestEdge = -1;
  for (let j = 0; j < ring.length; j++) {
    const a = ring[j];
    const b = ring[(j + 1) % ring.length];
    const samples = [0, 0.25, 0.5, 0.75, 1].map((t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    let d = Infinity;
    for (let i = 0; i < line.length - 1; i++) {
      const p = f.toXY(line[i][0], line[i][1]);
      const q = f.toXY(line[i + 1][0], line[i + 1][1]);
      for (const s of samples) d = Math.min(d, distPointSegment(s, p, q));
    }
    if (d < best) { best = d; bestEdge = j; }
  }
  return bestEdge;
}

function roadWidth() {
  if (state.widthOverride) return state.widthOverride;
  const r = state.roads.find((x) => x.key === state.roadKey);
  return r ? ROAD_WIDTH_DEFAULT[r.cls] ?? 8 : 12;
}

/* --------------------------------------------------------------- compute */

function queueCompute() {
  if (recomputeQueued) return;
  recomputeQueued = true;
  requestAnimationFrame(() => {
    recomputeQueued = false;
    refreshAll();
  });
}

let fastQueued = false;
function queueFast() {
  if (fastQueued) return;
  fastQueued = true;
  setTimeout(() => {
    fastQueued = false;
    refreshAll(true);
  }, 70);
}

function refreshAll(fast = false) {
  state.fast = fast;
  refreshGeometry();
  const ring = state.plotXY;
  if (ring.length < 3 || !state.frame) {
    state.rules = null;
    state.designs = [];
    render();
    updateMap();
    syncMarkers();
    return;
  }
  if (isSimpleRing(ring) === false || ringArea(ring) < 20) {
    state.rules = null;
    state.designs = [];
    render('This outline crosses itself. Move a corner to make a simple polygon.');
    updateMap();
    syncMarkers();
    return;
  }
  if (state.roadKey) {
    const road = state.roads.find((x) => x.key === state.roadKey);
    if (road) state.frontageIndex = nearestEdge(road.line);
  }
  const c = centroidLngLat(state.plotLngLat);
  state.station = nearestStation(STATIONS, c);
  const width = roadWidth();
  const rules = buildRules({
    plotRing: ring,
    type: state.type,
    zone: state.zone,
    roadWidth: width,
    stationDist: state.station ? state.station.dist : null,
    bonus: state.bonus,
    frontageIndex: state.frontageIndex,
  });
  state.rules = rules;
  // While a corner is being dragged only the rules and the envelope chase the
  // cursor; the massing is regenerated on release.
  if (!fast) {
    state.designs = generateDesigns(rules);
    if (state.selected >= state.designs.length) state.selected = 0;
  }
  render();
  updateMap();
  syncMarkers();
}

function ringArea(ring) {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(s / 2);
}

/* ------------------------------------------------------------------ map */

function updateMap() {
  if (!state.frame || !map.getSource('site')) return;
  const src = (id) => map.getSource(id);

  if (state.plotLngLat.length >= 3) {
    src('site').setData({
      type: 'Feature',
      properties: {},
      geometry: { type: 'Polygon', coordinates: [ringToLngLat(state.plotXY)] },
    });
  } else {
    src('site').setData({ type: 'FeatureCollection', features: [] });
  }

  const rules = state.rules;
  const fg = rules?.frontage;
  src('frontage').setData(fg ? {
    type: 'Feature',
    properties: {},
    geometry: { type: 'LineString', coordinates: [toLngLat(fg.a), toLngLat(fg.b)] },
  } : { type: 'FeatureCollection', features: [] });

  // The envelope at grade, as a plate. A translucent volume would write depth
  // and hide the massing inside it, which is exactly what we are showing.
  const ghost = [];
  if (rules?.envelope?.ring) {
    ghost.push({
      type: 'Feature',
      properties: { b: 0, h: 0.55 },
      geometry: { type: 'Polygon', coordinates: [ringToLngLat(rules.envelope.ring)] },
    });
  }
  src('ghost').setData({ type: 'FeatureCollection', features: ghost });

  // selected design: one feature per prism, and one layer per prism so the
  // extrusion heights are constants rather than per-feature expressions
  const sel = state.designs[state.selected];
  const colour = DESIGN_COLORS[state.selected % 3];
  const parts = sel ? sel.parts.map((p, k) => ({
    type: 'Feature',
    properties: { i: k },
    geometry: { type: 'Polygon', coordinates: [ringToLngLat(p.ring)] },
  })) : [];
  src('design').setData({ type: 'FeatureCollection', features: parts });
  syncDesignLayers(sel, colour);

  const plates = state.designs.map((d, i) => ({
    type: 'Feature',
    properties: { c: DESIGN_COLORS[i % 3], sel: i === state.selected ? 1 : 0 },
    geometry: { type: 'Polygon', coordinates: [ringToLngLat(d.parts[0]?.ring || state.plotXY)] },
  }));
  src('design-plates').setData({ type: 'FeatureCollection', features: plates });
}

let designLayers = [];
function syncDesignLayers(sel, colour) {
  if (!map.getLayer('design-plates')) return;
  const want = sel ? sel.parts.length : 0;
  if (designLayers.length !== want || designLayers.some((id) => !map.getLayer(id))) {
    designLayers.forEach((id) => { if (map.getLayer(id)) map.removeLayer(id); });
    designLayers = [];
    for (let k = 0; k < want; k++) {
      const id = `design-solid-${k}`;
      map.addLayer({
        id,
        type: 'fill-extrusion',
        source: 'design',
        filter: ['==', ['get', 'i'], k],
        paint: {
          'fill-extrusion-color': colour,
          'fill-extrusion-height': sel.parts[k].top,
          'fill-extrusion-base': sel.parts[k].base,
          'fill-extrusion-opacity': state.fast ? 0.5 : 1,
          'fill-extrusion-vertical-gradient': true,
        },
      });
      designLayers.push(id);
    }
    return;
  }
  sel.parts.forEach((p, k) => {
    map.setPaintProperty(`design-solid-${k}`, 'fill-extrusion-height', p.top);
    map.setPaintProperty(`design-solid-${k}`, 'fill-extrusion-base', p.base);
    map.setPaintProperty(`design-solid-${k}`, 'fill-extrusion-color', colour);
  });
}

function clipHalf(ring, a, outN, need) {
  const n = [-outN[0], -outN[1]];
  const out = [];
  const val = (p) => (p[0] - a[0]) * n[0] + (p[1] - a[1]) * n[1] - need;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % ring.length];
    const vp = val(p);
    const vq = val(q);
    if (vp >= 0) out.push(p);
    if (vp >= 0 !== vq >= 0) {
      const t = vp / (vp - vq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  return out.length >= 3 ? out : null;
}

/* ------------------------------------------------------------------- ui */

function render(warning) {
  const r = state.rules;
  const area = state.plotXY.length >= 3 && state.frame ? ringArea(state.plotXY) : 0;

  el('zone-chip').textContent = state.zone;
  el('out-area').textContent = area ? fmt(area) : '—';
  el('out-verts').textContent = state.plotLngLat.length;

  const z = ZONES[state.zone];
  el('zone-hint').textContent = `${z.en} · FAR ${z.far.toFixed(1)} · OSR ${z.osr}%${z.hcap ? ` · height cap ${z.hcap} m` : ''}`;

  // roads
  const roadSel = el('road-select');
  if (roadSel.dataset.sig !== roadSig()) {
    roadSel.dataset.sig = roadSig();
    roadSel.innerHTML = state.roads.length
      ? state.roads.map((x) => `<option value="${esc(x.key)}">${esc(x.name || (x.nameTh || 'unnamed road'))} · ${x.cls} · ${Math.round(x.dist)} m away</option>`).join('')
      : '<option value="">no public road seen</option>';
  }
  if (roadSel.value !== (state.roadKey || '')) roadSel.value = state.roadKey || '';

  const w = roadWidth();
  const widthInput = el('road-width');
  if (document.activeElement !== widthInput) widthInput.value = Math.round(w);
  el('row-src').textContent = state.widthOverride ? 'yours' : 'assumed from class';

  const bonusSchemes = FAR_BONUS[state.zone] || [];
  const bonusRow = el('bonus-row');
  bonusRow.hidden = bonusSchemes.length === 0;
  el('bonus-note').textContent = bonusSchemes.length
    ? `(${bonusSchemes.map((s) => (s === 2 ? 'public open space' : 'public parking')).join(' or ')}, +20% max)`
    : '';
  el('bonus').checked = state.bonus && bonusSchemes.length > 0;

  el('out-station').textContent = state.station
    ? `${state.station.name || 'station'} · ${Math.round(state.station.dist)} m`
    : '—';

  const toast = el('toast');
  if (warning) { toast.textContent = warning; toast.hidden = false; }
  else toast.hidden = true;

  if (!r) {
    ['out-far', 'out-osr', 'out-setback', 'out-height', 'out-open',
      'out-env', 'out-budget', 'out-envheight', 'perm-cell', 'perm-band', 'out-far-note']
      .forEach((id) => { el(id).textContent = '—'; });
    el('verdict-gfa').textContent = '—';
    el('verdict-pill').textContent = '—';
    el('verdict-pill').className = 'pill';
    el('verdict-sub').textContent = warning || 'Draw a plot on the map to begin.';
    el('perm-list').innerHTML = '';
    el('why').innerHTML = '';
    el('designs').innerHTML = '<p class="hint">Draw a plot on the map to begin.</p>';
    el('design-count').textContent = '—';
    el('env-note').textContent = '';
    return;
  }

  const perm = r.permission;
  el('perm-cell').textContent = perm.cell;
  el('perm-cell').className = `pill ${perm.status}`;
  el('perm-band').textContent = `${perm.band} · ${perm.status === 'pass' ? 'permitted' : perm.status === 'fail' ? 'not permitted' : 'needs confirmation'}`;
  el('perm-list').innerHTML = perm.checks.length
    ? perm.checks.map((c) => `<li><span class="dot ${c.status}"></span><span><b>${esc(c.code)}</b> ${esc(c.text)}<span class="d">${esc(c.detail)}</span></span></li>`).join('')
    : '<li><span class="dot pass"></span><span>No conditions in this zone for this use and size.</span></li>';

  el('out-far').textContent = `${r.farMax.toFixed(2)} : 1`;
  el('out-far-note').textContent = r.bonusApplied
    ? `${r.farBase.toFixed(1)} base + ${r.bonusApplied}% bonus`
    : `${r.farBase.toFixed(1)} base, no bonus`;
  el('out-osr').textContent = `${r.osr}% of floor area`;
  el('out-setback').textContent = `${r.setbacks.front.toFixed(1)} / ${r.setbacks.side.toFixed(1)} m`;
  el('out-height').textContent = r.height.hasRule
    ? `${Math.round(2 * roadWidth())} m at the frontage, rising inland`
    : (r.height.cap === Infinity ? 'no cap' : `${r.height.cap} m`);
  el('out-open').textContent = `${fmt(r.requiredOpen)} m²`;


  el('verdict-gfa').textContent = fmt(r.maxGfa);
  el('verdict-pill').textContent = perm.status === 'pass' ? 'permitted'
    : perm.status === 'fail' ? 'not permitted' : 'conditional';
  el('verdict-pill').className = `pill ${perm.status}`;
  const plate = state.designs[state.selected]?.stats.height || 0;
  el('verdict-sub').textContent = `${r.z.en} · FAR ${r.farMax.toFixed(2)} · plot ${fmt(r.plotArea)} m²`
    + (plate ? ` · massing to ${Math.round(plate)} m at the plate you picked` : '');

  el('why').innerHTML = whyList(r).map((t) => `<li>${t}</li>`).join('');

  el('out-env').textContent = r.envelope.ring ? `${fmt(absArea(r.envelope.ring))} m²` : 'none';
  el('out-budget').textContent = `${fmt(r.footprintBudget)} m²`;
  const top = r.envelope.ring ? Math.max(...r.envelope.ring.map((p) => r.height.at(p))) : 0;
  el('out-envheight').textContent = Number.isFinite(top) ? `${Math.round(top)} m` : 'uncapped';
  el('env-note').textContent = r.envelope.note
    || `${r.isHigh ? 'High-rise' : 'Low-rise'} setbacks (${r.setbacks.source}). The envelope is the plot minus those setbacks; the height line is MR55 §44, drawn from the far side of the ${Math.round(roadWidth())} m road.`;

  if (state.fast && el('designs').dataset.count === String(state.designs.length)) return;
  el('designs').dataset.count = String(state.designs.length);
  el('design-count').textContent = state.designs.length
    ? `${state.designs.length} options`
    : 'none fit';
  el('designs').innerHTML = state.designs.length
    ? state.designs.map((d, i) => designCard(d, i)).join('')
    : '<p class="hint">No massing fits this envelope. Widen the plot, relax the setback, or pick a bigger road.</p>';
  ['a', 'b', 'c'].forEach((k, i) => {
    const chip = el(`legend-${k}`);
    if (chip) chip.textContent = `${'ABC'[i]} · ${['tower', 'block', 'twins'][i]}`;
  });
}

function roadSig() {
  return state.roads.map((r) => r.key).join('~') + '|' + (state.roadKey || '');
}

function whyList(r) {
  const out = [];
  out.push(`<b>FAR ${r.farBase.toFixed(1)}</b> is fixed by the ${state.zone} zone; the plan's bonus can lift it ${r.bonusApplied ? `by ${r.bonusApplied}% to ${r.farMax.toFixed(2)}` : 'no further (no bonus scheme applies here)'}.`);
  out.push(`<b>OSR ${r.osr}%</b> of total floor area must stay open, so the footprint budget is plot × (1 − OSR × FAR) = ${fmt(r.footprintBudget)} m².`);
  if (r.isHigh) {
    out.push(`<b>High-rise</b> because the plan's FAR on this plot yields ${fmt(r.gfaAtFar)} m², above the 10,000 m² very-large threshold. MR33 then sets 6.00 m clear on every side and 30% open ground.`);
  } else {
    out.push(`<b>Low-rise</b>: MR55 §41 ties the front setback to the road width (${r.setbacks.front.toFixed(2)} m here) and §50 fixes 2–3 m to the side boundaries.`);
  }
  if (r.height.hasRule) {
    out.push(`<b>MR55 §44</b> caps height at twice the distance to the opposite edge of the road. At the frontage that is ${Math.round(2 * roadWidth())} m, and it rises 2 m for every metre you move inland.`);
  }
  if (r.permission.checks.length) {
    out.push(`<b>Land use</b> is conditional: the plan's cell for ${BUILDING_TYPES[state.type].label.toLowerCase()} at ${r.permission.band} is <span class="mono">${esc(r.permission.cell)}</span>.`);
  }
  return out;
}

function designCard(d, i) {
  const c = DESIGN_COLORS[i % 3];
  const failed = d.failed || 0;
  const badge = failed === 0 ? `${d.passes}/${d.checks.length} pass` : `${failed} failed`;
  return `
  <article class="design ${i === state.selected ? 'selected' : ''}" data-i="${i}">
    <button class="design-head" data-select="${i}" type="button">
      <span class="design-swatch" style="background:${c}"></span>
      <span class="design-title">
        <strong>${esc(d.name)}</strong>
        <span>${fmt(d.stats.gfa)} m² · ${d.stats.floors} floors · ${Math.round(d.stats.height)} m</span>
      </span>
      <span class="design-score ${failed ? 'bad' : ''}">${badge}</span>
    </button>
    <div class="design-body">
      <p class="design-blurb">${esc(d.blurb)}</p>
      <div class="design-stats">
        <div><span>Floor area</span><b>${fmt(d.stats.gfa)} m²</b></div>
        <div><span>FAR</span><b>${(d.stats.gfa / state.rules.plotArea).toFixed(2)}</b></div>
        <div><span>Footprint</span><b>${fmt(d.stats.footprint)} m²</b></div>
        <div><span>Height</span><b>${Math.round(d.stats.height)} m</b></div>
      </div>
      <ul class="check-list">
        ${d.checks.map((k) => `
          <li>
            <span class="mark ${k.status}">${mark(k.status)}</span>
            <span class="lbl">${esc(k.label)}</span>
            <span class="val">${esc(k.value)}<small>${esc(k.limit)}</small></span>
            <span class="src">${esc(k.source)}${k.detail ? ` · ${esc(k.detail)}` : ''}</span>
          </li>`).join('')}
      </ul>
    </div>
  </article>`;
}

const mark = (s) => ({ pass: '✓', fail: '✕', note: '·', conditional: '?', unknown: '?' }[s] || '·');
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

/* ----------------------------------------------------------- interaction */

el('designs').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-select]');
  if (!btn) return;
  state.selected = Number(btn.dataset.select);
  render();
  updateMap();
});

el('zone-select').addEventListener('change', (e) => { state.zone = e.target.value; refreshAll(); });
el('type-select').addEventListener('change', (e) => { state.type = e.target.value; refreshAll(); });
el('road-select').addEventListener('change', (e) => {
  state.roadKey = e.target.value;
  state.widthOverride = null;
  const r = state.roads.find((x) => x.key === state.roadKey);
  state.frontageIndex = r ? nearestEdge(r.line) : -1;
  refreshAll();
});
el('road-width').addEventListener('input', (e) => {
  const v = Number(e.target.value);
  state.widthOverride = Number.isFinite(v) && v > 1 ? v : null;
  queueCompute();
});
el('road-width').addEventListener('change', (e) => {
  const v = Number(e.target.value);
  state.widthOverride = Number.isFinite(v) && v > 1 ? v : null;
  refreshAll();
});
el('bonus').addEventListener('change', (e) => { state.bonus = e.target.checked; refreshAll(); });

el('btn-draw').addEventListener('click', () => {
  if (state.mode === 'draw') { finishDraw(); return; }
  startDraw();
});
el('btn-pick').addEventListener('click', () => {
  setMode(state.mode === 'pick' ? 'idle' : 'pick');
  toast(state.mode === 'pick' ? 'Click any building to adopt its footprint as the plot.' : '');
});
let planView = false;
let savedBearing = 34;
el('btn-view').addEventListener('click', () => {
  planView = !planView;
  const b = el('btn-view');
  b.textContent = planView ? '3D' : 'Plan';
  b.setAttribute('aria-pressed', String(planView));
  b.title = planView ? 'Back to the 3D view' : 'Look straight down at the plot';
  if (planView) {
    savedBearing = map.getBearing();
    map.easeTo({ pitch: 0, bearing: 0, duration: 650 });
  } else {
    map.easeTo({ pitch: 52, bearing: savedBearing, duration: 650 });
  }
});

el('btn-reset').addEventListener('click', () => {
  state.plotLngLat = DEFAULT_PLOT.map((p) => p.slice());
  state.plotVersion++;
  setMode('idle');
  clearMarkers();
  refreshAll();
  detectRoads();
  planView = false;
  el('btn-view').textContent = 'Plan';
  el('btn-view').setAttribute('aria-pressed', 'false');
  map.easeTo({ center: [100.55405, 13.72235], zoom: 16.75, pitch: 52, bearing: 34, duration: 700 });
});

function setMode(m) {
  state.mode = m;
  el('btn-draw').setAttribute('aria-pressed', String(m === 'draw'));
  el('btn-pick').setAttribute('aria-pressed', String(m === 'pick'));
  map.getCanvas().style.cursor = m === 'idle' ? '' : 'crosshair';
  map.doubleClickZoom[m === 'draw' ? 'disable' : 'enable']();
}

function startDraw() {
  state.plotLngLat = [];
  state.plotVersion++;
  clearMarkers();
  setMode('draw');
  refreshAll();
  toast('Click to place corners. Double-click or press Enter to close the plot.');
}

function finishDraw() {
  setMode('idle');
  if (state.plotLngLat.length < 3) {
    state.plotLngLat = DEFAULT_PLOT.map((p) => p.slice());
    state.plotVersion++;
    refreshAll();
    toast('A plot needs three corners. Restored the default site.');
    return;
  }
  toast('');
  state.roads = [];
  state.roadKey = null;
  refreshAll();
  map.once('idle', detectRoads);
  setTimeout(detectRoads, 900);
}

map.on('click', (e) => {
  if (state.mode === 'draw') {
    state.plotLngLat.push([e.lngLat.lng, e.lngLat.lat]);
    state.plotVersion++;
    refreshAll();
    return;
  }
  if (state.mode === 'pick') {
    const feats = map.queryRenderedFeatures(e.point, { layers: ['building-3d'] });
    if (!feats.length) { toast('No building under the cursor.'); return; }
    const g = feats[0].geometry;
    const ring = g.type === 'Polygon' ? g.coordinates[0] : g.coordinates[0][0];
    if (!ring || ring.length < 4) return;
    state.plotLngLat = ring.slice(0, ring.length - 1).map((p) => [p[0], p[1]]);
    state.plotVersion++;
    setMode('idle');
    state.roads = [];
    state.roadKey = null;
    refreshAll();
    toast(`Adopted a ${fmt(ringArea(state.plotXY))} m² footprint as the plot.`);
    setTimeout(detectRoads, 400);
  }
});

map.on('mousemove', (e) => {
  if (state.mode === 'draw') {
    map.getCanvas().style.cursor = 'crosshair';
  }
});

map.on('dblclick', (e) => {
  if (state.mode !== 'draw') return;
  const last = state.plotLngLat[state.plotLngLat.length - 2];
  if (last && Math.abs(last[0] - e.lngLat.lng) < 1e-9 && Math.abs(last[1] - e.lngLat.lat) < 1e-9) {
    state.plotLngLat.pop();
  }
  state.plotVersion++;
  finishDraw();
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && state.mode === 'draw') finishDraw();
  if (e.key === 'Escape') { setMode('idle'); toast(''); }
});

function clearMarkers() {
  markers.forEach((m) => m.remove());
  markers = [];
}

function syncMarkers() {
  if (state.plotVersion === markersVersion && markers.length === state.plotLngLat.length) return;
  clearMarkers();
  markersVersion = state.plotVersion;
  if (state.plotLngLat.length > 12) return;
  state.plotLngLat.forEach((p, i) => {
    const node = document.createElement('div');
    node.className = 'vertex';
    const marker = new maplibregl.Marker({ element: node, draggable: true })
      .setLngLat(p)
      .addTo(map);
    marker.on('drag', () => {
      const ll = marker.getLngLat();
      state.plotLngLat[i] = [ll.lng, ll.lat];
      queueFast();
    });
    marker.on('dragend', () => {
      state.roads = [];
      refreshAll();
      map.once('idle', detectRoads);
      setTimeout(detectRoads, 600);
    });
    markers.push(marker);
  });
}



function toast(msg) {
  const t = el('toast');
  if (!msg) { t.hidden = true; return; }
  t.textContent = msg;
  t.hidden = false;
}

/* ----------------------------------------------------------------- boot */

el('zone-select').innerHTML = Object.entries(ZONES)
  .map(([k, v]) => `<option value="${k}">${k} — ${v.en}</option>`).join('');
el('zone-select').value = state.zone;
el('type-select').innerHTML = Object.entries(BUILDING_TYPES)
  .map(([k, v]) => `<option value="${k}">${v.label} — ${v.sub}</option>`).join('');
el('type-select').value = state.type;

if (DEBUG) { window.map = map; window.state = state; window.refreshAll = refreshAll; window.markers = () => markers; }

refreshAll();
setTimeout(() => { detectRoads(); }, 1200);
