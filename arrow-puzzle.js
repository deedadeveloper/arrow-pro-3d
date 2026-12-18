/*
 * Arrow Pro 3D — tangled arrow puzzle generator and rules
 *
 * An arrow is a bent "snake" of 2+ grid cells: cells[0] is the tail,
 * cells[last] is the head. It points the way its last segment points.
 * Tapping it sends it slithering forward: the head flies straight out of the
 * board and the body follows the path the arrow already occupies. It can only
 * go if every cell on the head's straight line to the edge is empty.
 *
 * Generation packs irregular, wrapping arrows into a shape. Each new arrow
 * must have a clear exit through everything already placed, so the puzzle
 * is always solvable (remove in reverse order of placement) and greedy
 * checking proves it again.
 */
(function (root) {
  'use strict';

  const DIRS = [
    { x: 1, y: 0, z: 0, name: '+X' }, { x: -1, y: 0, z: 0, name: '-X' },
    { x: 0, y: 1, z: 0, name: '+Y' }, { x: 0, y: -1, z: 0, name: '-Y' },
    { x: 0, y: 0, z: 1, name: '+Z' }, { x: 0, y: 0, z: -1, name: '-Z' }
  ];

  const key = (x, y, z) => `${x},${y},${z}`;
  const ckey = c => key(c.x, c.y, c.z);

  const T = root.ArrowTowerGenerator || (typeof require === 'function' ? require('./tower-generator.js') : null);
  const rng = T.rng;

  function shuffle(items, random) {
    for (let i = items.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
  }

  function headDirection(cells) {
    const h = cells[cells.length - 1], p = cells[cells.length - 2];
    return { x: h.x - p.x, y: h.y - p.y, z: h.z - p.z };
  }

  function inBounds(x, y, z, b) {
    return x >= 0 && x < b.width && y >= 0 && y < b.height && z >= 0 && z < b.depth;
  }

  /** Cells on the head's straight line from just past the head to the edge. */
  function rayCells(arrow, bounds) {
    const h = arrow.cells[arrow.cells.length - 1];
    const out = [];
    let x = h.x + arrow.dx, y = h.y + arrow.dy, z = h.z + arrow.dz;
    while (inBounds(x, y, z, bounds)) {
      out.push({ x, y, z });
      x += arrow.dx; y += arrow.dy; z += arrow.dz;
    }
    return out;
  }

  /** First thing in the way: {arrowId, distance} or null when clear. */
  function firstBlocker(arrow, occupied, bounds) {
    const ray = rayCells(arrow, bounds);
    for (let i = 0; i < ray.length; i++) {
      const id = occupied.get(ckey(ray[i]));
      if (id !== undefined && id !== arrow.id) return { arrowId: id, distance: i + 1 };
    }
    return null;
  }

  function occupancy(arrows) {
    const map = new Map();
    for (const a of arrows) {
      if (a.removed) continue;
      for (const c of a.cells) map.set(ckey(c), a.id);
    }
    return map;
  }

  function canSlide(arrow, occupiedOrArrows, bounds) {
    const occ = occupiedOrArrows instanceof Map ? occupiedOrArrows : occupancy(occupiedOrArrows);
    return !firstBlocker(arrow, occ, bounds);
  }

  /** Greedy check. Removing an arrow never blocks another, so greedy is exact. */
  function isSolvable(arrows, bounds) {
    const remaining = arrows.filter(a => !a.removed).map(a => ({ ...a }));
    const occ = occupancy(remaining);
    while (remaining.length) {
      const i = remaining.findIndex(a => !firstBlocker(a, occ, bounds));
      if (i < 0) return false;
      const [gone] = remaining.splice(i, 1);
      for (const c of gone.cells) occ.delete(ckey(c));
    }
    return true;
  }

  function solutionOrder(arrows, bounds) {
    const remaining = arrows.filter(a => !a.removed).map(a => ({ ...a }));
    const occ = occupancy(remaining);
    const order = [];
    while (remaining.length) {
      const i = remaining.findIndex(a => !firstBlocker(a, occ, bounds));
      if (i < 0) return null;
      const [gone] = remaining.splice(i, 1);
      order.push(gone.id);
      for (const c of gone.cells) occ.delete(ckey(c));
    }
    return order;
  }

  function params(level, cellCount) {
    return {
      minLen: 2,
      maxLen: Math.min(14, 3 + Math.floor(level / 2)),
      turnBias: Math.min(0.75, 0.35 + level * 0.02),
      // How hard we try to fill every empty cell.
      attempts: Math.max(400, cellCount * 10)
    };
  }

  /** Grow one wrapping arrow from a free start cell. */
  function growWalk(start, mask, occ, p, random) {
    const walk = [start];
    const inWalk = new Set([ckey(start)]);
    const target = p.minLen + Math.floor(Math.pow(random(), 0.7) * (p.maxLen - p.minLen + 1));
    let last = null;
    while (walk.length < target) {
      const cur = walk[walk.length - 1];
      const options = [];
      for (const d of DIRS) {
        const n = { x: cur.x + d.x, y: cur.y + d.y, z: cur.z + d.z };
        const k = ckey(n);
        if (!mask.has(k) || occ.has(k) || inWalk.has(k)) continue;
        // Hug: prefer cells touching other arrows so bodies wrap around each other.
        let touching = 0;
        for (const e of DIRS) {
          const m = key(n.x + e.x, n.y + e.y, n.z + e.z);
          if (occ.has(m)) touching++;
          else if (!mask.has(m)) touching += 0.35;
        }
        const straight = last && d.x === last.x && d.y === last.y && d.z === last.z;
        let w = 1 + touching * 0.9;
        w *= straight ? (1 - p.turnBias) * 2 : 1 + p.turnBias;
        options.push({ n, d, w });
      }
      if (!options.length) break;
      let r = random() * options.reduce((s, o) => s + o.w, 0);
      let pick = options[0];
      for (const o of options) { r -= o.w; if (r <= 0) { pick = o; break; } }
      walk.push(pick.n);
      inWalk.add(ckey(pick.n));
      last = pick.d;
    }
    return walk;
  }

  /** Longest prefix of the walk (>=2 cells) whose head can escape. */
  function bestEscapingPrefix(walk, occ, bounds, minLen) {
    for (let len = walk.length; len >= minLen; len--) {
      const cells = walk.slice(0, len);
      const d = headDirection(cells);
      const own = new Set(cells.map(ckey));
      const h = cells[len - 1];
      let x = h.x + d.x, y = h.y + d.y, z = h.z + d.z, ok = true;
      while (inBounds(x, y, z, bounds)) {
        const k = key(x, y, z);
        if (occ.has(k) || own.has(k)) { ok = false; break; }
        x += d.x; y += d.y; z += d.z;
      }
      if (ok) return cells;
    }
    // Also try the walk reversed: the old tail may make a fine head.
    return null;
  }

  function dirName(d) {
    const found = DIRS.find(o => o.x === d.x && o.y === d.y && o.z === d.z);
    return found ? found.name : '?';
  }

  function generate({ tower, level = 1, seed = 'arrow-puzzle' }) {
    const random = rng(`${seed}:arrows`);
    const bounds = tower.bounds;
    const mask = tower.mask || new Set(tower.cells.map(ckey));
    const p = params(level, tower.cells.length);
    const occ = new Map();
    const arrows = [];

    const tryPlace = (start) => {
      if (occ.has(ckey(start))) return false;
      let walk = growWalk(start, mask, occ, p, random);
      if (walk.length < 2) return false;
      let cells = bestEscapingPrefix(walk, occ, bounds, 2);
      if (!cells) cells = bestEscapingPrefix(walk.slice().reverse(), occ, bounds, 2);
      if (!cells) return false;
      const d = headDirection(cells);
      const arrow = {
        id: arrows.length,
        cells,
        dx: d.x, dy: d.y, dz: d.z,
        direction: dirName(d),
        removed: false,
        animating: false
      };
      // Back-compat fields: head position.
      const h = cells[cells.length - 1];
      arrow.x = h.x; arrow.y = h.y; arrow.z = h.z;
      arrows.push(arrow);
      for (const c of cells) occ.set(ckey(c), arrow.id);
      return true;
    };

    // Seed from the inside out so the core is tangled and the shell escapes.
    const cx = (bounds.width - 1) / 2, cy = (bounds.height - 1) / 2, cz = (bounds.depth - 1) / 2;
    const order = shuffle(tower.cells.slice(), random).sort((a, b) => {
      const da = (a.x - cx) ** 2 + (a.y - cy) ** 2 + (a.z - cz) ** 2;
      const db = (b.x - cx) ** 2 + (b.y - cy) ** 2 + (b.z - cz) ** 2;
      return da - db + (random() - 0.5) * 3;
    });

    let attempts = 0;
    for (let pass = 0; pass < 4 && attempts < p.attempts; pass++) {
      let placed = 0;
      for (const c of order) {
        if (attempts++ > p.attempts) break;
        if (tryPlace(c)) placed++;
      }
      if (!placed) break;
    }

    return {
      seed,
      arrows,
      total: arrows.length,
      bounds,
      fill: occ.size / tower.cells.length,
      solvable: isSolvable(arrows, bounds)
    };
  }

  const api = {
    DIRECTIONS: DIRS, generate, canSlide, isSolvable, solutionOrder,
    firstBlocker, occupancy, rayCells, headDirection
  };
  root.ArrowPuzzleGenerator = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
