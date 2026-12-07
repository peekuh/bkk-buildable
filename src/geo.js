// Planar geometry in a local metric frame centred on the plot.
// Rings are arrays of [x, y] in metres. Longitude/latitude conversion happens
// once, at the frame boundary, so every downstream computation is metric.

export const M_PER_DEG = 111320;

export function makeFrame(lon0, lat0) {
  return {
    lon0,
    lat0,
    kx: M_PER_DEG * Math.cos((lat0 * Math.PI) / 180),
    toXY(lon, lat) {
      return [(lon - lon0) * this.kx, (lat - lat0) * M_PER_DEG];
    },
    toLngLat(x, y) {
      return [lon0 + x / this.kx, lat0 + y / M_PER_DEG];
    },
  };
}

export function ringArea(ring) {
  let s = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

export const absArea = (ring) => Math.abs(ringArea(ring));

export function ensureCCW(ring) {
  return ringArea(ring) < 0 ? ring.slice().reverse() : ring.slice();
}

export function centroid(ring) {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % n];
    const cross = p[0] * q[1] - q[0] * p[1];
    a += cross;
    cx += (p[0] + q[0]) * cross;
    cy += (p[1] + q[1]) * cross;
  }
  if (Math.abs(a) < 1e-9) {
    const n = ring.length;
    return [ring.reduce((s, p) => s + p[0], 0) / n, ring.reduce((s, p) => s + p[1], 0) / n];
  }
  return [cx / (3 * a), cy / (3 * a)];
}

export function bbox(ring) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of ring) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
}

export function pointInRing(pt, ring) {
  const [x, y] = pt;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function distPointSegment(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  let t = l2 === 0 ? 0 : ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

export function distToRing(p, ring) {
  let m = Infinity;
  for (let i = 0, n = ring.length; i < n; i++) {
    const d = distPointSegment(p, ring[i], ring[(i + 1) % n]);
    if (d < m) m = d;
  }
  return m;
}

export function ringPerimeter(ring) {
  let s = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    s += Math.hypot(ring[(i + 1) % n][0] - ring[i][0], ring[(i + 1) % n][1] - ring[i][1]);
  }
  return s;
}

function segmentIntersect(a, b, c, d) {
  const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  const o1 = o(a, b, c);
  const o2 = o(a, b, d);
  const o3 = o(c, d, a);
  const o4 = o(c, d, b);
  return o1 !== o2 && o3 !== o4 && o1 !== 0 && o2 !== 0 && o3 !== 0 && o4 !== 0;
}

export function isSimpleRing(ring) {
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (i === j) continue;
      // skip adjacent edges (they share a vertex) and the closing pair
      if ((j === i + 1) || (i === 0 && j === n - 1)) continue;
      if (segmentIntersect(ring[i], ring[(i + 1) % n], ring[j], ring[(j + 1) % n])) return false;
    }
  }
  return true;
}

function intersectLines(p1, d1, p2, d2) {
  const den = d1[0] * d2[1] - d1[1] * d2[0];
  if (Math.abs(den) < 1e-9) return null;
  const t = ((p2[0] - p1[0]) * d2[1] - (p2[1] - p1[1]) * d2[0]) / den;
  return [p1[0] + d1[0] * t, p1[1] + d1[1] * t];
}

export function edgeDir(ring, i) {
  const a = ring[i];
  const b = ring[(i + 1) % ring.length];
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
}

// Inward (miter) offset of a simple ring. `d` is a number, or one distance per
// edge (edge i runs from ring[i] to ring[i+1]). Returns null when it degenerates.
export function offsetRing(ring, d) {
  const r = ensureCCW(ring);
  const n = r.length;
  const edges = [];
  for (let i = 0; i < n; i++) {
    const a = r[i];
    const b = r[(i + 1) % n];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-9) return null;
    const ux = (b[0] - a[0]) / len;
    const uy = (b[1] - a[1]) / len;
    // For a CCW ring the interior is to the left, so the inward normal is (-uy, ux).
    const di = Array.isArray(d) ? d[i] : d;
    edges.push({ p: [a[0] - uy * di, a[1] + ux * di], dir: [ux, uy] });
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    const prev = edges[(i - 1 + n) % n];
    const cur = edges[i];
    const pt = intersectLines(prev.p, prev.dir, cur.p, cur.dir);
    if (!pt) return null;
    out.push(pt);
  }
  return out;
}

// An offset is usable only if it stays a simple ring inside the plot with every
// vertex at least `minD` from the original boundary.
export function validateOffset(orig, off, minD, checkSimple = true) {
  if (!off || off.length < 3) return false;
  if (absArea(off) < 1) return false;
  if (checkSimple && !isSimpleRing(off)) return false;
  const eps = 0.02;
  for (const p of off) {
    if (!pointInRing(p, orig)) return false;
    if (distToRing(p, orig) < minD - eps) return false;
  }
  return true;
}

export function setbackEnvelope(ring, dists, frontIdx = -1) {
  const orig = ensureCCW(ring);
  const minD = Math.min(...dists);
  const direct = offsetRing(orig, dists);
  if (validateOffset(orig, direct, minD)) {
    return { ring: direct, method: 'miter', conservative: false, note: null };
  }
  // The per-edge offset crossed itself. Fall back to a distance-field erosion:
  // conservative (rounded corners, never larger than the legal envelope).
  const eroded = erosionRing(orig, dists, frontIdx);
  if (eroded && absArea(eroded) > 2) {
    return {
      ring: eroded,
      method: 'erosion',
      conservative: true,
      note: `This outline is too concave for a per-edge offset, so the envelope is a distance-field erosion: corners are rounded and the plate is slightly smaller than the legal maximum.`,
    };
  }
  return { ring: null, method: 'none', conservative: true, note: 'The setbacks leave no buildable area on this outline.' };
}

// Keep the part of the ring where dot(p - a, n) >= c.
export function clipHalfPlane(ring, a, n, c) {
  const out = [];
  if (!ring.length) return out;
  const val = (p) => (p[0] - a[0]) * n[0] + (p[1] - a[1]) * n[1] - c;
  for (let i = 0, m = ring.length; i < m; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % m];
    const vp = val(p);
    const vq = val(q);
    if (vp >= 0) out.push(p);
    if (vp >= 0 !== vq >= 0) {
      const t = vp / (vp - vq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  return out.length >= 3 ? out : [];
}

// Largest inscribed circle: coarse grid scan, then local refinement.
export function maxInscribedCircle(ring, opts = {}) {
  const bb = bbox(ring);
  const step = opts.step || Math.max(1.2, Math.min(bb.w, bb.h) / 80);
  let best = { p: null, r: 0 };
  const consider = (x, y) => {
    const p = [x, y];
    if (!pointInRing(p, ring)) return;
    const r = distToRing(p, ring);
    if (r > best.r) best = { p, r };
  };
  for (let y = bb.y0; y <= bb.y1; y += step) {
    for (let x = bb.x0; x <= bb.x1; x += step) consider(x, y);
  }
  if (!best.p) return best;
  let s = step;
  for (let k = 0; k < 7; k++) {
    s /= 2;
    const [cx, cy] = best.p;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) consider(cx + dx * s, cy + dy * s);
    }
  }
  return best;
}

export function squareAt(center, side, angleRad) {
  const h = side / 2;
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  const corner = (u, v) => [center[0] + u * c - v * s, center[1] + u * s + v * c];
  return [corner(-h, -h), corner(h, -h), corner(h, h), corner(-h, h)];
}

// Uniform inward offset that lands closest to a target area. An area cap has no
// shape of its own, so the budget is expressed as a centred inset.
export function offsetToArea(ring, targetArea) {
  const orig = ensureCCW(ring);
  const area0 = absArea(orig);
  if (area0 <= targetArea) return { ring: orig, d: 0 };

  // 1. exact per-edge miter bisection, which keeps sharp corners
  const bb = bbox(orig);
  let lo = 0;
  let hi = Math.min(bb.w, bb.h) / 2;
  let best = null;
  for (let k = 0; k < 16; k++) {
    const mid = (lo + hi) / 2;
    const cand = offsetRing(orig, mid);
    if (cand && validateOffset(orig, cand, mid, false) && absArea(cand) >= targetArea) {
      lo = mid;
      best = { ring: cand, d: mid };
    } else {
      hi = mid;
    }
  }
  if (best && validateOffset(orig, best.ring, best.d)) return best;

  // 2. distance-field contour, for outlines the miter offset cannot handle
  const field = makeSignedField(orig, Math.max(1.5, Math.max(bb.w, bb.h) / 100));
  let bestField = null;
  let bl = 0;
  let bh = Math.min(bb.w, bb.h) / 2;
  for (let k = 0; k < 18; k++) {
    const mid = (bl + bh) / 2;
    const cand = contourAt(field, mid);
    if (cand && absArea(cand) >= targetArea) {
      bl = mid;
      bestField = { ring: cand, d: mid };
    } else {
      bh = mid;
    }
  }
  return bestField || { ring: null, d: bl };
}

// Signed distance field: positive inside, negative outside.
export function makeSignedField(ring, cell) {
  const orig = ensureCCW(ring);
  const bb = bbox(orig);
  const h = cell || Math.max(0.35, Math.min(1.2, Math.max(bb.w, bb.h) / 240));
  const pad = h * 2;
  const nx = Math.ceil((bb.w + pad * 2) / h);
  const ny = Math.ceil((bb.h + pad * 2) / h);
  const ox = bb.x0 - pad;
  const oy = bb.y0 - pad;
  const values = new Float64Array((nx + 1) * (ny + 1));
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      const p = [ox + i * h, oy + j * h];
      const d = distToRing(p, orig);
      values[j * (nx + 1) + i] = pointInRing(p, orig) ? d : -d;
    }
  }
  return { values, nx, ny, h, ox, oy };
}

export function contourAt(field, level) {
  const { values, nx, ny, h, ox, oy } = field;
  const segs = contourField(values, nx, ny, h, ox, oy, level);
  const loops = stitch(segs, h * 1.6).map((l) => simplifyRing(l, h * 1.6));
  const scored = loops.map((l) => ({ ring: l, a: absArea(l) })).sort((a, b) => b.a - a.a);
  return scored.length ? scored[0].ring : null;
}

export function haversine(a, b) {
  const R = 6371008.8;
  const la1 = (a[0] * Math.PI) / 180;
  const la2 = (b[0] * Math.PI) / 180;
  const dLa = la2 - la1;
  const dLo = ((b[1] - a[1]) * Math.PI) / 180;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/* ---------------------------------------------------------------------------
   Distance-field erosion, used when the per-edge miter offset self-intersects.
   The result is conservative (a disk erosion), so corners are rounded and the
   plate is never larger than the true setback envelope.
--------------------------------------------------------------------------- */

function contourField(values, nx, ny, h, ox, oy, level = 0) {
  const segs = [];
  const at = (i, j) => values[j * (nx + 1) + i];
  const lerp = (a, b) => (a - level) / (a - b);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const v0 = at(i, j);
      const v1 = at(i + 1, j);
      const v2 = at(i + 1, j + 1);
      const v3 = at(i, j + 1);
      const idx = (v0 > level ? 1 : 0) | (v1 > level ? 2 : 0) | (v2 > level ? 4 : 0) | (v3 > level ? 8 : 0);
      if (idx === 0 || idx === 15) continue;
      const P = (x, y) => [ox + x * h, oy + y * h];
      const E = {
        t: () => P(i + lerp(v0, v1), j),
        r: () => P(i + 1, j + lerp(v1, v2)),
        b: () => P(i + lerp(v3, v2), j + 1),
        l: () => P(i, j + lerp(v0, v3)),
      };
      const push = (a, b) => segs.push([a, b]);
      switch (idx) {
        case 1: case 14: push(E.l(), E.t()); break;
        case 2: case 13: push(E.t(), E.r()); break;
        case 3: case 12: push(E.l(), E.r()); break;
        case 4: case 11: push(E.r(), E.b()); break;
        case 6: case 9: push(E.t(), E.b()); break;
        case 7: case 8: push(E.l(), E.b()); break;
        case 5: {
          const centre = (v0 + v1 + v2 + v3) / 4;
          if (centre > level) { push(E.l(), E.t()); push(E.r(), E.b()); }
          else { push(E.l(), E.b()); push(E.t(), E.r()); }
          break;
        }
        case 10: {
          const centre = (v0 + v1 + v2 + v3) / 4;
          if (centre > level) { push(E.t(), E.r()); push(E.b(), E.l()); }
          else { push(E.t(), E.l()); push(E.b(), E.r()); }
          break;
        }
        default: break;
      }
    }
  }
  return segs;
}

function stitch(segs, tol) {
  const key = (p) => `${Math.round(p[0] / tol)},${Math.round(p[1] / tol)}`;
  const map = new Map();
  for (const s of segs) {
    for (const p of s) {
      const k = key(p);
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(p);
    }
  }
  const loops = [];
  const used = new Set();
  for (let i = 0; i < segs.length; i++) {
    if (used.has(i)) continue;
    used.add(i);
    const loop = [segs[i][0], segs[i][1]];
    let guard = 0;
    while (guard++ < segs.length + 5) {
      const tail = loop[loop.length - 1];
      const k = key(tail);
      let next = -1;
      for (let j = 0; j < segs.length; j++) {
        if (used.has(j)) continue;
        if (key(segs[j][0]) === k || key(segs[j][1]) === k) { next = j; break; }
      }
      if (next < 0) break;
      used.add(next);
      const seg = segs[next];
      const p = key(seg[0]) === k ? seg[1] : seg[0];
      loop.push(p);
      if (key(p) === key(loop[0])) break;
    }
    if (loop.length > 3) loops.push(loop);
  }
  return loops;
}

function simplifyRing(ring, tol) {
  if (ring.length < 5) return ring;
  const out = [ring[0]];
  for (let i = 1; i < ring.length; i++) {
    const p = ring[i];
    const q = out[out.length - 1];
    if (Math.hypot(p[0] - q[0], p[1] - q[1]) >= tol) out.push(p);
  }
  if (out.length >= 3 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < tol) out.pop();
  return out.length >= 3 ? out : ring;
}

// Largest contour ring of min(distFront - sFront, distOther - sOther) >= 0.
export function erosionRing(ring, dists, frontIndex) {
  const orig = ensureCCW(ring);
  const bb = bbox(orig);
  const maxS = Math.max(...dists);
  const pad = maxS + 2;
  const w = bb.w + pad * 2;
  const hgt = bb.h + pad * 2;
  const h = Math.max(0.35, Math.min(1.2, Math.max(w, hgt) / 260));
  const nx = Math.ceil(w / h);
  const ny = Math.ceil(hgt / h);
  const ox = bb.x0 - pad;
  const oy = bb.y0 - pad;
  const front = frontIndex >= 0 ? [frontIndex] : [];
  const sF = frontIndex >= 0 ? dists[frontIndex] : Infinity;
  const sO = Math.max(...dists.filter((_, k) => k !== frontIndex), 0);
  const values = new Float64Array((nx + 1) * (ny + 1));
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      const p = [ox + i * h, oy + j * h];
      if (!pointInRing(p, orig)) {
        values[j * (nx + 1) + i] = -distToRing(p, orig);
        continue;
      }
      let dF = Infinity;
      let dO = Infinity;
      for (let k = 0; k < orig.length; k++) {
        const d = distPointSegment(p, orig[k], orig[(k + 1) % orig.length]);
        if (front.includes(k)) dF = Math.min(dF, d);
        else dO = Math.min(dO, d);
      }
      const gF = dF === Infinity ? Infinity : dF - sF;
      const gO = dO - sO;
      values[j * (nx + 1) + i] = Math.min(gF, gO);
    }
  }
  const segs = contourField(values, nx, ny, h, ox, oy, 0);
  const loops = stitch(segs, h * 1.6).map((l) => simplifyRing(l, h * 1.6));
  const scored = loops.map((l) => ({ ring: l, a: absArea(l) })).sort((a, b) => b.a - a.a);
  return scored.length ? scored[0].ring : null;
}
