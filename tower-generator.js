/*
 * Arrow Pro 3D — procedural shape generator
 *
 * Builds the 3D cell mask an arrow puzzle is packed into. Every level gets a
 * deterministic shape from its seed: cubes, spheres, pyramids, tori, crosses,
 * diamonds, and organic blobs. Shapes grow with the level.
 *
 *   tower.cells  -> [{x,y,z}] cells arrows may occupy
 *   tower.mask   -> Set of "x,y,z" keys for fast lookup
 *   tower.bounds -> {width,height,depth} of the grid the arrows escape from
 *
 * No dependencies. Works in the browser and in Node.
 */
(function (root) {
  'use strict';

  const SHAPES = ['cube', 'sphere', 'pyramid', 'diamond', 'torus', 'cross', 'blob', 'twist', 'carved', 'arch', 'spire', 'crater'];

  function hashSeed(value) {
    let h = 2166136261 >>> 0;
    const text = String(value ?? 'arrow-pro');
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h || 1;
  }

  function rng(seed) {
    let state = hashSeed(seed);
    return function () {
      state = (state + 0x6D2B79F5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const key = (x, y, z) => `${x},${y},${z}`;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  function sizeForLevel(level, random) {
    // Level 1-2: 3-4 cells across; grows to 8 by the high levels.
    const base = 3 + Math.floor((level - 1) / 3);
    return clamp(base + (random() < 0.35 ? 1 : 0), 3, 8);
  }

  function inside(type, x, y, z, n, random, extra) {
    const c = (n - 1) / 2;
    const dx = x - c, dy = y - c, dz = z - c;
    const r = n / 2;
    switch (type) {
      case 'cube':
        return true;
      case 'sphere':
        return dx * dx + dy * dy + dz * dz <= (r + 0.35) * (r + 0.35);
      case 'pyramid': {
        // y=0 is the wide base.
        const half = (n - y) / 2 + 0.25;
        return Math.abs(dx) <= half && Math.abs(dz) <= half;
      }
      case 'diamond':
        return Math.abs(dx) + Math.abs(dy) + Math.abs(dz) <= r + 0.75;
      case 'torus': {
        const R = n * 0.32, tube = Math.max(1.05, n * 0.24);
        const q = Math.sqrt(dx * dx + dz * dz) - R;
        return q * q + dy * dy * 1.6 <= tube * tube;
      }
      case 'cross': {
        const t = Math.max(0.6, n * 0.2);
        const ax = Math.abs(dx) <= t, ay = Math.abs(dy) <= t, az = Math.abs(dz) <= t;
        return (ax && ay) || (ay && az) || (ax && az);
      }
      case 'twist': {
        // A square slab that rotates as it climbs.
        const a = (y / Math.max(n - 1, 1)) * Math.PI / 2;
        const u = dx * Math.cos(a) - dz * Math.sin(a);
        const v = dx * Math.sin(a) + dz * Math.cos(a);
        return Math.abs(u) <= r * 0.95 && Math.abs(v) <= r * 0.55;
      }
      case 'carved': {
        // A block with random tunnels bored through it.
        for (const t of extra.tunnels) {
          const a = [dx, dy, dz][t.axis];
          const u = [dy, dz, dx][t.axis] - t.u, v = [dz, dx, dy][t.axis] - t.v;
          if (u * u + v * v <= t.r * t.r && Math.abs(a) <= n) return false;
        }
        return true;
      }
      case 'arch': {
        const legs = Math.abs(dx) >= r * 0.35 && y <= n * 0.7;
        const top = y >= n * 0.55;
        return (legs || top) && Math.abs(dz) <= r * 0.75;
      }
      case 'spire': {
        const h = y / Math.max(n - 1, 1);
        const rad = r * (1 - h * 0.75) + 0.2;
        const wob = Math.sin(y * 1.3 + extra.phase) * 0.6;
        return (dx - wob) * (dx - wob) + dz * dz <= rad * rad;
      }
      case 'crater': {
        const d2 = dx * dx + dz * dz;
        const bowl = (y - (n - 1)) * (y - (n - 1)) + d2 <= (r * 0.85) ** 2;
        return d2 <= (r + 0.3) ** 2 && y <= n * 0.75 && !bowl;
      }
      case 'blob':
      default: {
        for (const s of extra.blobs) {
          const ex = x - s.x, ey = y - s.y, ez = z - s.z;
          if (ex * ex + ey * ey + ez * ez <= s.r * s.r) return true;
        }
        return false;
      }
    }
  }

  function largestComponent(cells, set) {
    const seen = new Set();
    let best = [];
    const dirs = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
    for (const start of cells) {
      const k0 = key(start.x, start.y, start.z);
      if (seen.has(k0)) continue;
      const comp = [];
      const stack = [start];
      seen.add(k0);
      while (stack.length) {
        const c = stack.pop();
        comp.push(c);
        for (const [a, b, d] of dirs) {
          const k = key(c.x + a, c.y + b, c.z + d);
          if (set.has(k) && !seen.has(k)) {
            seen.add(k);
            stack.push({ x: c.x + a, y: c.y + b, z: c.z + d });
          }
        }
      }
      if (comp.length > best.length) best = comp;
    }
    return best;
  }

  function generateTower(options = {}) {
    const level = Math.max(1, Math.floor(Number(options.level) || 1));
    const seed = options.seed ?? `arrow-pro-${level}`;
    const random = rng(`${seed}:shape`);
    const n = clamp(Math.floor(options.size || sizeForLevel(level, random)), 3, 10);
    // Small levels look best as cubes; real variety starts at size 4.
    let type = options.type;
    if (!type) type = level === 1 ? 'cube' : SHAPES[Math.floor(random() * SHAPES.length)];
    if (!SHAPES.includes(type)) type = 'blob';

    const extra = { blobs: [], tunnels: [], phase: random() * Math.PI * 2 };
    const holes = 1 + Math.floor(random() * Math.max(1, n - 2));
    for (let i = 0; i < holes; i++) {
      extra.tunnels.push({ axis: Math.floor(random() * 3), u: (random() - 0.5) * n * 0.8, v: (random() - 0.5) * n * 0.8, r: 0.5 + random() * n * 0.12 });
    }
    if (type === 'blob') {
      const count = 3 + Math.floor(random() * 3);
      for (let i = 0; i < count; i++) {
        extra.blobs.push({
          x: random() * (n - 1), y: random() * (n - 1), z: random() * (n - 1),
          r: n * (0.3 + random() * 0.25)
        });
      }
    }

    let cells = [];
    const set = new Set();
    for (let x = 0; x < n; x++) {
      for (let y = 0; y < n; y++) {
        for (let z = 0; z < n; z++) {
          if (inside(type, x, y, z, n, random, extra)) {
            set.add(key(x, y, z));
            cells.push({ x, y, z });
          }
        }
      }
    }

    // Nibble the outside so no two levels share a silhouette.
    if (level > 1) {
      const nibble = 0.06 + random() * 0.12;
      cells = cells.filter(c => {
        const edge = c.x === 0 || c.y === n - 1 || c.z === 0 || c.x === n - 1 || c.z === n - 1;
        if (edge && random() < nibble) { set.delete(key(c.x, c.y, c.z)); return false; }
        return true;
      });
    }

    // Guarantee a usable, connected shape.
    if (cells.length < 8) {
      return generateTower({ ...options, type: 'cube', size: n });
    }
    const comp = largestComponent(cells, set);
    if (comp.length !== cells.length) {
      cells = comp;
      set.clear();
      for (const c of cells) set.add(key(c.x, c.y, c.z));
    }

    return {
      level,
      seed: String(seed),
      type,
      bounds: { width: n, height: n, depth: n },
      cells,
      mask: set,
      cellCount: cells.length
    };
  }

  root.ArrowTowerGenerator = { SHAPES, generateTower, rng, hashSeed };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.ArrowTowerGenerator;
})(typeof window !== 'undefined' ? window : globalThis);
