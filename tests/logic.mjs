// Logic checks for the geometry and rule engine. Run with: bun tests/logic.mjs
import assert from 'node:assert/strict';
import {
  absArea, ensureCCW, offsetRing, validateOffset, setbackEnvelope, clipHalfPlane,
  pointInRing, distToRing, isSimpleRing, maxInscribedCircle, squareAt, offsetToArea,
  haversine, makeFrame, bbox,
} from '../src/geo.js';
import { buildRules, lowRiseSetbacks, evaluatePermission, nearestStation } from '../src/rules.js';
import { generateDesigns, placeSquares } from '../src/design.js';
import { STATIONS } from '../data/stations.js';
import { ZONES } from '../src/data.js';

let n = 0;
const t = (name, fn) => {
  try { fn(); n++; } catch (e) { console.error(`FAIL ${name}\n  ${e.message}`); process.exitCode = 1; }
};

const rect = (w, h, x = 0, y = 0) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];

t('area of a 40x50 rectangle', () => {
  assert.equal(absArea(rect(40, 50)), 2000);
});

t('orientation is normalised', () => {
  assert.ok(absArea(ensureCCW(rect(10, 10))) > 0);
  assert.ok(absArea(ensureCCW(rect(10, 10).slice().reverse())) > 0);
});

t('miter offset of a rectangle is exact', () => {
  const off = offsetRing(rect(100, 80), 6);
  assert.ok(off);
  assert.equal(absArea(off), 88 * 68);
  assert.ok(validateOffset(ensureCCW(rect(100, 80)), off, 6));
});

t('per-edge setback shortens only the front', () => {
  const ring = ensureCCW(rect(100, 80));
  const env = setbackEnvelope(ring, [10, 6, 6, 6]);
  assert.equal(env.method, 'miter');
  assert.equal(absArea(env.ring), 88 * 64);
});

t('offset collapses when setbacks exceed half the width', () => {
  const env = setbackEnvelope(rect(10, 40), [6, 6, 6, 6]);
  assert.equal(env.ring, null);
});

t('L-shaped plot keeps per-edge setbacks', () => {
  const L = [[0, 0], [60, 0], [60, 30], [30, 30], [30, 60], [0, 60]];
  const env = setbackEnvelope(ensureCCW(L), [5, 5, 5, 5, 5, 5]);
  assert.ok(env.ring, 'envelope exists');
  assert.ok(absArea(env.ring) < absArea(L));
  for (const p of env.ring) assert.ok(distToRing(p, L) >= 5 - 0.02, `point ${p} too close`);
});

t('half-plane clip keeps the back of a plate', () => {
  const ring = rect(100, 80);
  const kept = clipHalfPlane(ring, [0, 0], [0, 1], 30);
  assert.ok(Math.abs(absArea(kept) - 100 * 50) < 1e-6, `area ${absArea(kept)}`);
});

t('point in ring', () => {
  assert.equal(pointInRing([5, 5], rect(10, 10)), true);
  assert.equal(pointInRing([15, 5], rect(10, 10)), false);
});

t('self-intersection is detected', () => {
  assert.equal(isSimpleRing([[0, 0], [10, 10], [10, 0], [0, 10]]), false);
  assert.equal(isSimpleRing(rect(10, 10)), true);
});

t('inscribed circle of a 100x80 rectangle', () => {
  const c = maxInscribedCircle(rect(100, 80));
  assert.ok(Math.abs(c.r - 40) < 0.6, `r=${c.r}`);
});

t('offset to an area target lands on the target', () => {
  const r0 = rect(100, 100);
  const res = offsetToArea(r0, 6000);
  assert.ok(res.ring);
  assert.ok(Math.abs(absArea(res.ring) - 6000) < 40, `area ${absArea(res.ring)}`);
});

t('haversine on a known pair', () => {
  const d = haversine([13.72213, 100.55437], [13.73704, 100.56036]);
  assert.ok(Math.abs(d - 1780) < 8, `d=${d}`);
});

/* ---------------- rules ---------------- */

const plot = makeFrame(100.5543, 13.7226);
const site = [
  [100.55536, 13.721934], [100.554165, 13.722415], [100.554228, 13.722556],
  [100.553922, 13.722697], [100.553882, 13.722688], [100.553821, 13.722555],
  [100.553128, 13.722834], [100.553073, 13.722884], [100.553024, 13.723258],
  [100.555266, 13.723175], [100.555356, 13.723176], [100.555387, 13.721950],
];
const ring = site.map(([lon, lat]) => plot.toXY(lon, lat));
// the long north boundary is the frontage for this site
let fi = 0; let fbest = -Infinity;
for (let i = 0; i < ring.length; i++) {
  const a = ring[i]; const b = ring[(i + 1) % ring.length];
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const score = (a[1] + b[1]) / 2 + len * 0.05;
  if (score > fbest) { fbest = score; fi = i; }
}

t('site area matches the OSM landuse tag', () => {
  const a = absArea(ring);
  assert.ok(Math.abs(a - 22092) < 400, `area ${a}`);
});

t('MR55 41(2) front setback for a 16 m road', () => {
  assert.equal(lowRiseSetbacks(16, 15).front, 1.6);
});
t('MR55 41(3) front setback for a 30 m road', () => {
  assert.equal(lowRiseSetbacks(30, 15).front, 2);
});
t('MR55 41(1) front setback for an 8 m road', () => {
  assert.equal(lowRiseSetbacks(8, 15).front, 2);
});
t('MR55 50 side setback by height', () => {
  assert.equal(lowRiseSetbacks(16, 8).side, 2);
  assert.equal(lowRiseSetbacks(16, 20).side, 3);
});

t('พ.3 condo over 10,000 m² needs a 30 m road and a station', () => {
  const ok = evaluatePermission({ zone: 'พ.3', type: 'condo', gfa: 50000, roadWidth: 30, stationDist: 300 });
  assert.equal(ok.status, 'pass');
  const narrow = evaluatePermission({ zone: 'พ.3', type: 'condo', gfa: 50000, roadWidth: 20, stationDist: 300 });
  assert.equal(narrow.status, 'fail');
  const far = evaluatePermission({ zone: 'พ.3', type: 'condo', gfa: 50000, roadWidth: 30, stationDist: 900 });
  assert.equal(far.status, 'fail');
});

t('พ.3 prohibits a small condo-free use? (office under 10k is permitted)', () => {
  const r = evaluatePermission({ zone: 'พ.3', type: 'office', gfa: 5000, roadWidth: 16, stationDist: 400 });
  assert.equal(r.status, 'pass');
});

t('hotel in ก.1 is prohibited', () => {
  const r = evaluatePermission({ zone: 'ก.1', type: 'hotel', gfa: 4000, roadWidth: 12, stationDist: 400 });
  assert.equal(r.status, 'fail');
});

t('nearest station is Khlong Toei for the demo site', () => {
  const s = nearestStation(STATIONS, [100.55415, 13.72255]);
  assert.match(s.name, /คลองเตย|Khlong Toei/, `got ${s.name}`);
  assert.ok(s.dist < 200, `dist ${s.dist}`);
});

t('rules for the demo site: high-rise, 6 m setbacks, FAR 7', () => {
  const r = buildRules({ plotRing: ring, type: 'condo', zone: 'พ.3', roadWidth: 30,
    stationDist: 100, bonus: false, frontageIndex: fi });
  assert.equal(ZONES['พ.3'].far, 7);
  assert.equal(r.farMax, 7);
  assert.equal(r.isHigh, true);
  assert.equal(r.setbacks.front, 6);
  assert.ok(r.envelope.ring, 'envelope');
  assert.ok(Math.abs(r.footprintBudget - r.plotArea * (1 - 0.045 * 7)) < 1, 'budget from OSR');
  assert.equal(r.permission.status, 'pass');
});

t('rules for a narrow soi: §44 caps height at twice the road width', () => {
  const r = buildRules({ plotRing: ring, type: 'condo', zone: 'พ.3', roadWidth: 8,
    stationDist: 100, bonus: false, frontageIndex: fi });
  const front = r.frontage;
  assert.ok(r.height.hasRule);
  assert.ok(Math.abs(r.height.at(front.a) - 16) < 0.01, `got ${r.height.at(front.a)}`);
});

t('designs fit every rule they claim', () => {
  const rules = buildRules({ plotRing: ring, type: 'condo', zone: 'พ.3', roadWidth: 30,
    stationDist: 100, bonus: false, frontageIndex: fi });
  const designs = generateDesigns(rules);
  assert.ok(designs.length >= 2, `got ${designs.length} designs`);
  for (const d of designs) {
    assert.equal(d.failed, 0, `${d.name} failed: ` +
      d.checks.filter((c) => c.status === 'fail').map((c) => `${c.label} ${c.value} vs ${c.limit} (${c.detail || ''})`).join(' | '));
    assert.ok(d.stats.gfa > 0);
    assert.ok(d.stats.gfa <= rules.maxGfa + 1, `${d.name} gfa ${d.stats.gfa} > ${rules.maxGfa}`);
  }
});

t('designs respect the height line on a narrow road', () => {
  const rules = buildRules({ plotRing: ring, type: 'condo', zone: 'พ.3', roadWidth: 8,
    stationDist: 100, bonus: false, frontageIndex: fi });
  for (const d of generateDesigns(rules)) {
    const geom = d.checks.filter((c) => c.status === 'fail' && c.label !== 'Land use permitted');
    assert.equal(geom.length, 0, `${d.name}: ` + geom.map((c) => `${c.label} ${c.value} vs ${c.limit}`).join(' | '));
  }
});

t('a tiny plot still yields a legal massing or none', () => {
  const small = [[0, 0], [30, 0], [30, 24], [0, 24]];
  const rules = buildRules({ plotRing: small, type: 'office', zone: 'ย.5', roadWidth: 12,
    stationDist: 300, bonus: false, frontageIndex: 0 });
  const designs = generateDesigns(rules);
  assert.ok(designs.length >= 1, 'at least one massing on a small plot');
  for (const d of designs) {
    const geom = d.checks.filter((c) => c.status === 'fail' && c.label !== 'Land use permitted');
    assert.equal(geom.length, 0, `${d.name}: ` + geom.map((c) => `${c.label} ${c.value} vs ${c.limit} (${c.detail || ''})`).join(' | '));
  }
  // a 2,880 m² office in ย.5 is in the plan's 2,000–5,000 band, which is prohibited
  assert.equal(rules.permission.status, 'fail');
});

t('every zone builds without throwing', () => {
  for (const z of Object.keys(ZONES)) {
    const rules = buildRules({ plotRing: ring, type: 'condo', zone: z, roadWidth: 20,
      stationDist: 300, bonus: false, frontageIndex: fi });
    const designs = generateDesigns(rules);
    for (const d of designs) {
      const geom = d.checks.filter((c) => c.status === 'fail' && c.label !== 'Land use permitted');
      if (geom.length) {
        throw new Error(`${z}: ${d.name} -> ${geom.map((c) => `${c.label}: ${c.value} / ${c.limit} ${c.detail || ''}`).join('; ')}`);
      }
      const permCheck = d.checks.find((c) => c.label === 'Land use permitted');
      assert.equal(permCheck.status, rules.permission.status,
        `${z}: design permission (${permCheck.status}) disagrees with the rule (${rules.permission.status})`);
    }
  }
});

console.log(`\n${n} checks passed`);
