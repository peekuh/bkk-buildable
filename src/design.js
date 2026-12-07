import {
  absArea, bbox, clipHalfPlane, distToRing, ensureCCW, offsetToArea,
  pointInRing, squareAt,
} from './geo.js';

const MIN_PLATE_FRACTION = 0.4; // a floor may not shrink below 40% of its base
const MAX_FLOORS = 120;
const MAX_TOWER_SIDE = 46;

// Grow floors under the legal height profile: every storey's top must satisfy
// MR 55 §44, so each plate is cut by that half-plane before it is accepted.
function grow({ plate, floorHeight, height, targetGfa, baseHeight = 0 }) {
  const parts = [];
  let gfa = 0;
  let z = baseHeight;
  let cur = ensureCCW(plate);
  const firstArea = absArea(cur);
  for (let i = 0; i < MAX_FLOORS; i++) {
    const top = z + floorHeight;
    if (top > (height.cap ?? Infinity) + 0.001) break;
    let allowed = cur;
    if (height.hasRule) {
      // Always clip: a negative threshold still excludes points that sit on the
      // road side of the frontage plane, which happens in concave outlines.
      const need = top / 2 - (height.base || 0);
      allowed = clipHalfPlane(cur, height.origin, [-height.outN[0], -height.outN[1]], need);
      if (!allowed.length) break;
    }
    const area = absArea(allowed);
    if (area < firstArea * MIN_PLATE_FRACTION) break;
    if (gfa + area > targetGfa + 0.5) break;
    parts.push({ ring: allowed, base: z, top });
    gfa += area;
    z = top;
    if (area < firstArea * 0.999) cur = allowed;
  }
  return { parts, gfa, floors: parts.length, top: z };
}

function clipToHeight(ring, height, z) {
  if (!height.hasRule) return ring;
  const need = z / 2 - (height.base || 0);
  const out = clipHalfPlane(ring, height.origin, [-height.outN[0], -height.outN[1]], need);
  return out.length ? out : null;
}

// Greedy placement of the largest legal square footprints, deepest first.
export function placeSquares(envRing, frontage, count = 1, height = null) {
  const bb = bbox(envRing);
  const step = Math.max(2.5, Math.min(bb.w, bb.h) / 46);
  const chosen = [];
  const angle = frontage ? Math.atan2(frontage.dir[1], frontage.dir[0]) : 0;

  for (let k = 0; k < count; k++) {
    let best = null;
    const consider = (x, y) => {
      const p = [x, y];
      if (!pointInRing(p, envRing)) return;
      const r = distToRing(p, envRing);
      if (r <= 0) return;
      for (const c of chosen) {
        if (Math.hypot(p[0] - c.center[0], p[1] - c.center[1]) < c.side * 1.45) return;
      }
      const depth = frontage
        ? -((p[0] - frontage.a[0]) * frontage.outN[0] + (p[1] - frontage.a[1]) * frontage.outN[1])
        : 0;
      // Yield is plate area times the floors the height rule permits here.
      const h = height && height.hasRule ? Math.min(height.at(p), 400) : 200;
      const side = Math.min(r * 1.34, MAX_TOWER_SIDE);
      if (side < 16) return; // a tower narrower than this is not a concept, it is a needle
      const score = side * side * Math.min(h, 280);
      if (!best || score > best.score) best = { score, center: p, r, side, depth, h };
    };
    for (let y = bb.y0; y <= bb.y1; y += step) {
      for (let x = bb.x0; x <= bb.x1; x += step) consider(x, y);
    }
    if (!best) break;
    let s = step;
    for (let it = 0; it < 3; it++) {
      s /= 2;
      const [cx, cy] = best.center;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) consider(cx + dx * s, cy + dy * s);
      }
    }
    if (best.r < 6) break;
    chosen.push({ ...best, ring: squareAt(best.center, best.side, angle) });
  }
  return chosen;
}

export function generateDesigns(rules) {
  const { envelope, plotArea, footprintBudget, maxGfa, height, t, frontage } = rules;
  if (!envelope?.ring) return [];
  const fh = t.floorHeight;
  const budgetPlate = offsetToArea(envelope.ring, footprintBudget);
  const basePlate = budgetPlate.ring || envelope.ring;
  const baseArea = absArea(basePlate);

  const designs = [];
  const squarish = placeSquares(envelope.ring, frontage, 2, height);

  // ---- A: one tower on a two-storey podium
  if (squarish.length) {
    const sq = squarish[0];
    const podiumFloors = Math.max(0, Math.min(2, Math.floor((maxGfa - 1) / Math.max(baseArea, 1))));
    const podiumH = 4.5 * podiumFloors;
    const podium = podiumFloors ? clipToHeight(basePlate, height, podiumH) : null;
    const podiumArea = podium ? absArea(podium) : 0;
    const podiumGfa = podiumFloors ? podiumArea * podiumFloors : 0;
    const tower = grow({
      plate: sq.ring,
      floorHeight: fh,
      height,
      targetGfa: maxGfa - podiumGfa,
      baseHeight: podiumH,
    });
    const parts = [];
    if (podium && podiumArea > 30) parts.push({ ring: podium, base: 0, top: podiumH });
    parts.push(...tower.parts);
    designs.push(make('tower', 'Tower on a podium',
      `${podiumFloors} podium levels at the legal footprint, then a ${sq.side.toFixed(0)} m tower pushed away from the road where §44 allows the height.`,
      parts, { gfa: podiumGfa + tower.gfa, footprint: podiumArea || sq.side ** 2, floors: podiumFloors + tower.floors, height: tower.top || podiumH, towerSide: sq.side, towers: 1 },
      rules));
  }

  // ---- B: the full plate the rules allow, kept low by §44
  const wide = grow({ plate: basePlate, floorHeight: fh, height, targetGfa: maxGfa });
  if (wide.floors > 0) {
    designs.push(make('plate', 'Full-plate block',
      'Every square metre of footprint the open-space floor allows, kept low enough to stay under the §44 height line along the road.',
      wide.parts,
      { gfa: wide.gfa, footprint: absArea(wide.parts[0].ring), floors: wide.floors, height: wide.top, towerSide: null, towers: 0 },
      rules));
  }

  // ---- C: two towers on the same podium, when the envelope holds two
  if (squarish.length > 1) {
    const podiumFloors = Math.max(0, Math.min(2, Math.floor((maxGfa - 1) / Math.max(baseArea, 1))));
    const podiumH = 4.5 * podiumFloors;
    const podium = podiumFloors ? clipToHeight(basePlate, height, podiumH) : null;
    const podiumArea = podium ? absArea(podium) : 0;
    const podiumGfa = podiumFloors ? podiumArea * podiumFloors : 0;
    const perTower = (maxGfa - podiumGfa) / 2;
    const parts = [];
    if (podium && podiumArea > 30) parts.push({ ring: podium, base: 0, top: podiumH });
    let gfa = podiumGfa;
    let top = podiumH;
    for (const sq of squarish.slice(0, 2)) {
      const g = grow({ plate: sq.ring, floorHeight: fh, height, targetGfa: perTower, baseHeight: podiumH });
      parts.push(...g.parts);
      gfa += g.gfa;
      top = Math.max(top, g.top);
    }
    const tall = Math.max(0, ...parts.filter((p) => p.base >= podiumH - 0.01).map((p) => p.top));
    designs.push(make('twins', 'Two towers, one podium',
      'The same floor area split across two towers of half the height each — more corner units, more lift cores, a longer podium.',
      parts, { gfa, footprint: podiumArea, floors: podiumFloors + Math.round((tall - podiumH) / fh), height: top, towerSide: squarish[1].side, towers: 2 },
      rules));
  }

  return designs.filter((d) => d.stats.gfa > 1 && d.stats.gfa <= maxGfa + 1);
}

// Merge consecutive floors that share a plate into one prism, so a 58-storey
// tower is two boxes rather than 58 coplanar ones.
function mergeParts(parts) {
  const out = [];
  for (const p of parts) {
    const prev = out[out.length - 1];
    if (prev && Math.abs(absArea(prev.ring) - absArea(p.ring)) < 0.5
        && Math.abs(prev.top - p.base) < 1e-6) {
      prev.top = p.top;
      prev.floors = (prev.floors || 1) + 1;
    } else {
      out.push({ ring: p.ring, base: p.base, top: p.top, floors: 1 });
    }
  }
  return out;
}

function make(id, name, blurb, parts, stats, rules) {
  const clean = mergeParts(parts.filter((p) => p.ring && p.ring.length >= 3 && p.top > p.base + 0.01));
  const s = { ...stats, height: Math.max(0, ...clean.map((p) => p.top)) };
  s.footprint = absArea(clean[0]?.ring || []);
  const r = checkDesign({ parts: clean, stats: s }, rules);
  return { id, name, blurb, parts: clean, stats: s, checks: r.checks, failed: r.failed, passes: r.passes };
}

export function checkDesign(d, rules) {
  const { plotArea, maxGfa, farMax, requiredOpen, footprintBudget, setbacks, height, permission } = rules;
  const checks = [];
  const farAchieved = d.stats.gfa / plotArea;

  checks.push({
    label: 'Floor area ratio',
    value: `${farAchieved.toFixed(2)} : 1`,
    limit: `max ${farMax.toFixed(2)} : 1`,
    status: d.stats.gfa <= maxGfa + 1 ? 'pass' : 'fail',
    source: `Plan 2556 · ${rules.zone}`,
  });

  checks.push({
    label: 'Floor area',
    value: `${Math.round(d.stats.gfa).toLocaleString()} m²`,
    limit: `${Math.round(maxGfa).toLocaleString()} m² allowed`,
    status: d.stats.gfa <= maxGfa + 1 ? 'pass' : 'fail',
    source: 'FAR × plot',
  });

  const open = plotArea - d.stats.footprint;
  const osrAchieved = d.stats.gfa > 0 ? open / d.stats.gfa : 1;
  checks.push({
    label: 'Open space',
    value: `${Math.round(open).toLocaleString()} m², ${(osrAchieved * 100).toFixed(1)}% of floor area`,
    limit: `${Math.round(requiredOpen).toLocaleString()} m² required`,
    status: open >= requiredOpen - 1 ? 'pass' : 'fail',
    source: `OSR ${rules.osr}% · MR33 §6`,
  });

  checks.push({
    label: 'Footprint on the ground',
    value: `${Math.round(d.stats.footprint).toLocaleString()} m²`,
    limit: `${Math.round(footprintBudget).toLocaleString()} m² allowed`,
    status: d.stats.footprint <= footprintBudget + 1 ? 'pass' : 'fail',
    source: 'open-space floor',
  });

  let maxHeight = 0;
  let minSetback = Infinity;
  let heightViolation = null;
  let setbackViolation = null;
  const needSetback = Math.min(setbacks.front, setbacks.side, setbacks.rear) - 0.05;
  for (const part of d.parts) {
    maxHeight = Math.max(maxHeight, part.top);
    for (const p of part.ring) {
      if (height.hasRule) {
        const allowed = height.at(p);
        if (part.top > allowed + 0.05 && !heightViolation) {
          heightViolation = `${part.top.toFixed(1)} m of building where ${allowed.toFixed(1)} m is allowed`;
        }
      }
      const s = distToRing(p, rules.ring);
      if (s < minSetback) minSetback = s;
      if (s < needSetback && !setbackViolation) setbackViolation = `${s.toFixed(2)} m from the boundary`;
    }
  }

  checks.push({
    label: 'Building height',
    value: `${Math.round(maxHeight)} m`,
    limit: height.hasRule ? '§44 height line' : (height.cap === Infinity ? 'no cap' : `${height.cap} m`),
    status: heightViolation ? 'fail' : 'pass',
    detail: heightViolation || `${d.stats.floors} floors at ${rules.t.floorHeight} m`,
    source: 'MR55 §44',
  });

  checks.push({
    label: 'Setbacks',
    value: minSetback === Infinity ? '—' : `${minSetback.toFixed(2)} m minimum`,
    limit: `front ${setbacks.front.toFixed(2)} · side/rear ${setbacks.side.toFixed(2)} m`,
    status: setbackViolation ? 'fail' : 'pass',
    detail: setbackViolation || 'measured to the furthest-out edge, all sides',
    source: setbacks.source === 'MR 33' ? 'MR33 §4' : 'MR55 §41 · §50',
  });

  const fireLane = Math.max(0, minSetback);
  checks.push({
    label: 'Fire appliance access',
    value: `${fireLane.toFixed(2)} m clear around the building`,
    limit: '6.00 m for a high-rise',
    status: rules.isHigh ? (fireLane >= 5.95 ? 'pass' : 'fail') : 'note',
    source: 'MR33 §3',
  });

  checks.push({
    label: 'Soft landscape (BAF)',
    value: `${Math.round(open * 0.5).toLocaleString()} m² to plant`,
    limit: `≥ 50% of ${Math.round(open).toLocaleString()} m² open space`,
    status: 'note',
    source: 'Plan 2556 · BAF 50%',
  });

  checks.push({
    label: 'Land use permitted',
    value: permission.cell === 'permitted' ? 'permitted' : permission.cell,
    limit: permission.status === 'pass' ? 'conditions met' : 'see conditions',
    status: permission.status === 'pass' ? 'pass' : permission.status,
    source: `Plan 2556 · ${permission.band}`,
  });

  const failed = checks.filter((c) => c.status === 'fail').length;
  return { checks, failed, passes: checks.length - failed };
}
