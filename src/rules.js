import {
  ZONES, FAR_BONUS, FAR_BONUS_CAP, BUILDING_TYPES, PERMISSIONS, CONDITION_TEXT,
} from './data.js';
import {
  absArea, centroid, ensureCCW, setbackEnvelope, edgeDir, haversine,
} from './geo.js';

export const MR33_HEIGHT = 23; // the "อาคารสูง" (high-rise) threshold
export const MR33_GFA = 10000; // the "อาคารขนาดใหญ่พิเศษ" (very large) threshold
export const MR33_FAR_CAP = 10; // MR33 §5

// Setbacks for a building that is neither high-rise nor very large.
// MR 55 §41 fixes the distance from a public road; §50 fixes side and rear.
export function lowRiseSetbacks(roadWidth, height) {
  let front;
  const notes = [];
  if (roadWidth < 6) {
    front = 3 - roadWidth / 2;
    notes.push(`MR55 §41: road under 6 m — 3.00 m from the centreline = ${Math.max(0, front).toFixed(2)} m from the plot edge`);
  } else if (roadWidth < 10) {
    front = 6 - roadWidth / 2;
    notes.push(`MR55 §41(1): road under 10 m — 6.00 m from the centreline = ${front.toFixed(2)} m from the plot edge`);
  } else if (roadWidth <= 20) {
    front = roadWidth / 10;
    notes.push(`MR55 §41(2): road 10–20 m wide — one tenth of the right-of-way = ${front.toFixed(2)} m`);
  } else {
    front = 2;
    notes.push('MR55 §41(3): road over 20 m wide — 2.00 m from the plot edge');
  }
  const side = height <= 9 ? 2 : 3;
  notes.push(`MR55 §50: ${side.toFixed(2)} m from side and rear boundaries (${height <= 9 ? 'building ≤ 9 m' : 'building 9–23 m'})`);
  return { front: Math.max(0, front), side, rear: side, notes, source: 'MR 55' };
}

export function highRiseSetbacks(roadWidth) {
  return {
    front: 6,
    side: 6,
    rear: 6,
    notes: [
      'MR33 §4: the outermost edge of a high-rise or very large building must be at least 6.00 m from neighbouring land and from a public road, on every side',
      `MR55 §41 also applies and is met everywhere — at a ${roadWidth.toFixed(1)} m road it asks for ${lowRiseSetbacks(roadWidth, 15).front.toFixed(2)} m`,
    ],
    source: 'MR 33',
  };
}

export function parseRoadClass(c) {
  if (!c) return 'minor';
  if (['motorway', 'trunk', 'primary', 'secondary', 'tertiary'].includes(c)) return c;
  if (['service', 'track', 'path'].includes(c)) return 'service';
  return 'minor';
}

// `lonlat` is [longitude, latitude].
export function nearestStation(stations, lonlat) {
  let best = null;
  for (const s of stations) {
    const d = haversine([lonlat[1], lonlat[0]], [s.lat, s.lon]);
    if (!best || d < best.dist) best = { name: s.n, kind: s.k, lat: s.lat, lon: s.lon, dist: d };
  }
  return best;
}

export function evaluatePermission({ zone, type, gfa, roadWidth, stationDist }) {
  const bands = PERMISSIONS[BUILDING_TYPES[type].perms];
  let band = bands.find((b) => gfa <= b.max);
  if (!band) band = bands[bands.length - 1];
  const cell = band.cells[zone] ?? '';
  const codes = cell === 'X' ? ['X'] : cell.split(',').map((s) => s.trim()).filter(Boolean);

  const checks = codes.map((code) => {
    const text = CONDITION_TEXT[code] || code;
    let status = 'unknown';
    let detail = '';
    if (code === 'X') {
      status = 'fail';
      detail = 'the plan prohibits this use in this zone';
    } else if (/^1[a-d]$/.test(code)) {
      const need = { '1a': 10, '1b': 12, '1c': 16, '1d': 30 }[code];
      status = roadWidth >= need ? 'pass' : 'fail';
      detail = `road ${roadWidth.toFixed(1)} m, ${need} m required`;
    } else if (code === '2') {
      if (stationDist == null || !Number.isFinite(stationDist)) status = 'unknown';
      else {
        status = stationDist <= 500 ? 'pass' : 'fail';
        detail = `nearest station ${Math.round(stationDist)} m, 500 m allowed`;
      }
    } else if (code === '6b') {
      detail = 'requires BMA / NHA / CODI as the developer';
    } else if (code === '3' || code === '4' || code === '8' || code === '9') {
      detail = 'see the notes to the plan’s summary table';
    }
    return { code, text, status, detail };
  });

  const ok = checks.length === 0 || checks.every((c) => c.status === 'pass');
  const blocked = checks.some((c) => c.status === 'fail');
  return {
    band: band.label,
    cell: cell === '' ? 'permitted' : cell,
    codes,
    checks,
    ok,
    blocked,
    status: ok ? 'pass' : blocked ? 'fail' : 'conditional',
  };
}

export function frontageGeometry(ring, i) {
  const a = ring[i];
  const b = ring[(i + 1) % ring.length];
  const dir = edgeDir(ring, i);
  const outN = [dir[1], -dir[0]];
  const c = centroid(ring);
  const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  if ((mid[0] - c[0]) * outN[0] + (mid[1] - c[1]) * outN[1] < 0) {
    outN[0] = -outN[0];
    outN[1] = -outN[1];
  }
  return { a, b, dir, outN, length: Math.hypot(b[0] - a[0], b[1] - a[1]) };
}

// MR 55 §44 — height at any point is capped at twice the horizontal distance
// from that point, measured square to the opposite boundary of the nearest
// public road. The plot is assumed to abut the road, which is the conservative
// reading: a plot set back from the road gains headroom.
export function heightProfile({ frontage, roadWidth, zone }) {
  const zcap = ZONES[zone].hcap ?? Infinity;
  if (!frontage || !roadWidth || !(roadWidth > 0)) {
    return { hasRule: false, cap: zcap, at: () => zcap, base: 0 };
  }
  const { a, outN } = frontage;
  const at = (p) => {
    const inward = -((p[0] - a[0]) * outN[0] + (p[1] - a[1]) * outN[1]);
    return Math.min(2 * Math.max(0, roadWidth + inward), zcap);
  };
  return { hasRule: true, cap: zcap, base: roadWidth, origin: a, outN, at };
}

export function edgeDistances(ring, frontageIndex, sets) {
  const n = ring.length;
  const d = new Array(n).fill(sets.side);
  if (frontageIndex >= 0) d[frontageIndex] = sets.front;
  return d;
}

export function buildRules(ctx) {
  const { plotRing, type, zone, roadWidth, stationDist, bonus, frontageIndex } = ctx;
  const z = ZONES[zone];
  const t = BUILDING_TYPES[type];
  const plotArea = absArea(plotRing);
  const ring = ensureCCW(plotRing);

  const bonusSchemes = FAR_BONUS[zone] || [];
  const bonusApplied = bonus && bonusSchemes.length ? FAR_BONUS_CAP : 0;
  const farMax = z.far * (1 + bonusApplied / 100);
  const gfaAtFar = farMax * plotArea;

  // Height class is a fixed point: class decides setbacks, setbacks decide the
  // plate, the plate decides the height. Two passes settle it.
  const frontage = frontageIndex >= 0 ? frontageGeometry(ring, frontageIndex) : null;
  let isHigh = gfaAtFar >= MR33_GFA;
  let sets = isHigh ? highRiseSetbacks(roadWidth) : lowRiseSetbacks(roadWidth, 15);
  let env = setbackEnvelope(ring, edgeDistances(ring, frontageIndex, sets), frontageIndex);
  let builtFor = isHigh;
  for (let pass = 0; pass < 2; pass++) {
    const plate = env.ring ? absArea(env.ring) : 0;
    if (!plate) break;
    const impliedHeight = (gfaAtFar / plate) * t.floorHeight;
    const next = impliedHeight >= MR33_HEIGHT || gfaAtFar >= MR33_GFA;
    if (next === builtFor) break;
    isHigh = next;
    sets = isHigh ? highRiseSetbacks(roadWidth) : lowRiseSetbacks(roadWidth, 15);
    env = setbackEnvelope(ring, edgeDistances(ring, frontageIndex, sets), frontageIndex);
    builtFor = isHigh;
  }
  if (builtFor !== isHigh) {
    sets = isHigh ? highRiseSetbacks(roadWidth) : lowRiseSetbacks(roadWidth, 15);
    env = setbackEnvelope(ring, edgeDistances(ring, frontageIndex, sets), frontageIndex);
  }

  // Open space. The plan's OSR is a ratio to total floor area; the building
  // regulation puts a floor under the ground. Whichever binds, binds.
  const openFromOsr = (z.osr / 100) * gfaAtFar;
  const openAbsolute = isHigh
    ? (t.residential ? 0.3 : 0.1) * plotArea
    : (plotArea / 1.3) * 0.3;
  const requiredOpen = Math.max(openFromOsr, openAbsolute);
  const footprintBudget = Math.max(0, plotArea - requiredOpen);
  const maxGfa = Math.min(gfaAtFar, MR33_FAR_CAP * plotArea);

  const height = heightProfile({ frontage, roadWidth, zone });
  const permission = evaluatePermission({ zone, type, gfa: gfaAtFar, roadWidth, stationDist });

  return {
    zone, type, plotArea, ring,
    farBase: z.far, farMax, bonusApplied, bonusSchemes,
    osr: z.osr, gfaAtFar, maxGfa,
    requiredOpen, footprintBudget, openFromOsr, openAbsolute,
    isHigh, setbacks: sets, envelope: env, frontage, height, permission,
    t, z,
    stationDist,
  };
}
