import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

/* ------------------------------------------------------------------ *
 * Arrow Pro 3D — tangled 3D arrow escape puzzle
 * Tap an arrow: if its head has a clear straight line out, it slithers
 * off the board along its own body. Clear every arrow to win the level.
 * ------------------------------------------------------------------ */

const $ = id => document.getElementById(id);
const els = {
  canvas: $('game-canvas'), level: $('level-num'), shape: $('shape-name'),
  count: $('cell-count'), lives: $('lives'), status: $('status'), levelInput: $('level-input'),
  hint: $('pu-hint'), blast: $('pu-blast'), undo: $('pu-undo'), shield: $('pu-shield'),
  spin: $('spin-btn'), banner: $('banner')
};
const TEST_MODE = new URLSearchParams(location.search).has('test');
const Puzzle = window.ArrowPuzzleGenerator;
const Shapes = window.ArrowTowerGenerator;

/* ---------------- telemetry + capability profile ---------------- */
const telemetry = [];
function track(event, data = {}) {
  const entry = { event, t: Math.round(performance.now()), ...data };
  telemetry.push(entry);
  if (telemetry.length > 200) telemetry.shift();
  const url = window.ARROW_PRO_TELEMETRY_URL;
  if (url && navigator.sendBeacon) {
    try { navigator.sendBeacon(url, JSON.stringify(entry)); } catch (_) { /* never break the game */ }
  }
}
window.__ARROW_PRO_TELEMETRY__ = telemetry;

function detectCapabilities() {
  const probe = document.createElement('canvas');
  let gl = null, version = 0;
  try { gl = probe.getContext('webgl2'); version = gl ? 2 : 0; } catch (_) {}
  if (!gl) { try { gl = probe.getContext('webgl'); version = gl ? 1 : 0; } catch (_) {} }
  const caps = { webglVersion: version, maxTextureSize: 0, renderer: null, vendor: null };
  if (gl) {
    caps.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    if (dbg) {
      caps.renderer = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '');
      caps.vendor = String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) || '');
    }
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
  caps.cores = navigator.hardwareConcurrency || 0;
  caps.memory = navigator.deviceMemory || 0;
  return caps;
}

function chooseProfile(caps) {
  const dpr = window.devicePixelRatio || 1;
  const strong = caps.webglVersion === 2 && caps.maxTextureSize >= 8192 && (caps.cores === 0 || caps.cores >= 6);
  const weak = caps.webglVersion < 2 || caps.maxTextureSize < 4096 || (caps.memory && caps.memory <= 2);
  if (weak) return { name: 'lite', pixelRatio: Math.min(dpr, 1), antialias: false, shadows: false, segs: 8 };
  if (strong) return { name: 'high', pixelRatio: Math.min(dpr, 2), antialias: true, shadows: true, segs: 14 };
  return { name: 'balanced', pixelRatio: Math.min(dpr, 1.5), antialias: true, shadows: true, segs: 10 };
}

const caps = detectCapabilities();
track('webgl_capabilities', caps);
if (!caps.webglVersion) {
  els.status.textContent = 'This game needs WebGL 3D graphics, and this browser could not start it. Try updating your browser or turning on hardware acceleration.';
  els.status.classList.add('error');
  track('webgl_context_failed');
  throw new Error('WebGL unavailable');
}
const profile = chooseProfile(caps);
track('render_profile', profile);

/* ---------------- renderer / scene ---------------- */
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ antialias: profile.antialias, powerPreference: 'high-performance' });
  track('renderer_init_ok');
} catch (error) {
  els.status.textContent = `3D graphics failed to start: ${error?.message || error}`;
  els.status.classList.add('error');
  track('renderer_init_failed', { message: String(error?.message || error) });
  throw error;
}
renderer.setPixelRatio(profile.pixelRatio);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = profile.shadows;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
els.canvas.replaceWith(renderer.domElement);
renderer.domElement.id = 'game-canvas';
renderer.domElement.setAttribute('aria-label', 'Arrow Pro 3D game board');
renderer.domElement.addEventListener('webglcontextlost', e => {
  e.preventDefault();
  track('webgl_context_lost');
  setStatus('Graphics paused by the device. Reload to continue.', 'error');
});

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0a0d18);
scene.fog = new THREE.Fog(0x0a0d18, 30, 80);

const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 500);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enablePan = false;
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.rotateSpeed = 0.8;
controls.autoRotateSpeed = 1.6;

scene.add(new THREE.HemisphereLight(0xcfe3ff, 0x1a1428, 1.4));
const keyLight = new THREE.DirectionalLight(0xffffff, 2.6);
keyLight.position.set(10, 18, 12);
keyLight.castShadow = profile.shadows;
keyLight.shadow.mapSize.set(profile.name === 'high' ? 2048 : 1024, profile.name === 'high' ? 2048 : 1024);
scene.add(keyLight);
const fill = new THREE.DirectionalLight(0x88aaff, 0.9);
fill.position.set(-12, 4, -8);
scene.add(fill);

const floor = new THREE.Mesh(
  new THREE.CircleGeometry(30, 64),
  new THREE.MeshStandardMaterial({ color: 0x10131f, roughness: 0.9, metalness: 0.05 })
);
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);

const board = new THREE.Group();
scene.add(board);
const fx = new THREE.Group();
scene.add(fx);

/* ---------------- arrow visuals ---------------- */
const RADIUS = 0.16;
const jointGeo = new THREE.SphereGeometry(RADIUS, profile.segs, Math.max(6, profile.segs - 4));
const segGeo = new THREE.CylinderGeometry(RADIUS, RADIUS, 1, profile.segs, 1, true);
const headGeo = new THREE.ConeGeometry(RADIUS * 2.3, 0.5, profile.segs);
headGeo.translate(0, 0.25, 0);
const dotGeo = new THREE.SphereGeometry(0.05, 6, 4);
const sparkGeo = new THREE.SphereGeometry(0.09, 6, 4);

const PALETTE = [0xff6b35, 0x00c2ff, 0xffd23f, 0x7bff6b, 0xff4fa3, 0xa974ff, 0x2ee6c8, 0xff9f1c, 0x5b8cff, 0xf25f5c];
const materials = PALETTE.map(c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.35, metalness: 0.2, emissive: c, emissiveIntensity: 0.08 }));
const blockedMat = new THREE.MeshStandardMaterial({ color: 0xff2b2b, emissive: 0xff0000, emissiveIntensity: 0.9, roughness: 0.3 });
const hintMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x9ffcff, emissiveIntensity: 1.2, roughness: 0.2 });
const blastMat = new THREE.MeshStandardMaterial({ color: 0xffe066, emissive: 0xff8800, emissiveIntensity: 1.4, roughness: 0.3 });
const dotMat = new THREE.MeshBasicMaterial({ color: 0x2c3550 });
const UP = new THREE.Vector3(0, 1, 0);

/* ---------------- state ---------------- */
const SAVE_KEY = 'arrow3d_save_v2';
const save = loadSave();
let level = save.level;
let puzzle = null, shape = null;
let lives = 3, mistakes = 0, solved = false, busy = 0;
let blastArmed = false, shieldUp = false;
let history = [];
let hintTimer = null;

function loadSave() {
  const fallback = { level: 1, power: { hint: 3, blast: 1, undo: 2, shield: 1 } };
  try {
    const raw = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
    if (raw && raw.level >= 1 && raw.power) return { level: Math.floor(raw.level), power: { ...fallback.power, ...raw.power } };
    const legacy = Number(localStorage.getItem('arrow3d_level'));
    if (legacy >= 1) fallback.level = Math.floor(legacy);
  } catch (_) {}
  return fallback;
}
function persist() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify({ level, power: save.power })); } catch (_) {}
}

const toVec = (c, b) => new THREE.Vector3(c.x - (b.width - 1) / 2, c.y + 0.6, c.z - (b.depth - 1) / 2);

function setStatus(text, kind = '') {
  els.status.textContent = text;
  els.status.className = kind;
}

function buildArrow(arrow, bounds) {
  const group = new THREE.Group();
  const mat = materials[arrow.id % materials.length];
  arrow.material = mat;
  const n = arrow.cells.length;
  arrow.joints = [];
  arrow.segs = [];
  for (let i = 0; i < n; i++) {
    const j = new THREE.Mesh(jointGeo, mat);
    j.castShadow = profile.shadows;
    j.userData.arrowId = arrow.id;
    group.add(j); arrow.joints.push(j);
  }
  for (let i = 0; i < n - 1; i++) {
    const s = new THREE.Mesh(segGeo, mat);
    s.castShadow = profile.shadows;
    s.userData.arrowId = arrow.id;
    group.add(s); arrow.segs.push(s);
  }
  const head = new THREE.Mesh(headGeo, mat);
  head.castShadow = profile.shadows;
  head.userData.arrowId = arrow.id;
  group.add(head); arrow.head = head;

  // Movement path: the body, then straight out past the edge.
  const path = arrow.cells.map(c => toVec(c, bounds));
  const dir = new THREE.Vector3(arrow.dx, arrow.dy, arrow.dz);
  const out = Math.max(bounds.width, bounds.height, bounds.depth) + n + 6;
  const last = path[path.length - 1];
  for (let k = 1; k <= out; k++) path.push(last.clone().addScaledVector(dir, k));
  arrow.path = path;
  arrow.exitAt = out;
  arrow.offset = 0;
  arrow.group = group;
  poseArrow(arrow);
  return group;
}

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _t = new THREE.Vector3();
function pointAt(path, t, target) {
  const i = Math.max(0, Math.min(path.length - 2, Math.floor(t)));
  const f = Math.min(1, Math.max(0, t - i));
  return target.lerpVectors(path[i], path[i + 1], f);
}

function poseArrow(arrow) {
  const n = arrow.cells.length, s = arrow.offset;
  const pts = [];
  for (let i = 0; i < n; i++) pts.push(pointAt(arrow.path, i + s, new THREE.Vector3()));
  for (let i = 0; i < n; i++) arrow.joints[i].position.copy(pts[i]);
  for (let i = 0; i < n - 1; i++) {
    const seg = arrow.segs[i];
    _a.copy(pts[i]); _b.copy(pts[i + 1]);
    const len = _a.distanceTo(_b);
    seg.visible = len > 0.001;
    if (!seg.visible) continue;
    seg.position.addVectors(_a, _b).multiplyScalar(0.5);
    seg.scale.set(1, len, 1);
    seg.quaternion.setFromUnitVectors(UP, _t.subVectors(_b, _a).normalize());
  }
  // Head sits just ahead of the last body point, facing the way it travels.
  const hT = n - 1 + s;
  pointAt(arrow.path, hT + 0.02, _b);
  pointAt(arrow.path, Math.max(0, hT - 0.02), _a);
  if (_b.distanceToSquared(_a) < 1e-8) _t.set(arrow.dx, arrow.dy, arrow.dz); else _t.subVectors(_b, _a).normalize();
  arrow.head.position.copy(pts[n - 1]);
  arrow.head.quaternion.setFromUnitVectors(UP, _t);
}

function setArrowMat(arrow, mat) {
  for (const m of [...arrow.joints, ...arrow.segs, arrow.head]) m.material = mat;
}

function clearBoard() {
  while (board.children.length) board.remove(board.children[0]);
  while (fx.children.length) fx.remove(fx.children[0]);
}

/* ---------------- level flow ---------------- */
function loadLevel(next, options = {}) {
  level = Math.max(1, Math.floor(Number(next) || 1));
  persist();
  els.levelInput.value = String(level);
  solved = false; lives = 3; mistakes = 0; busy = 0; history = [];
  blastArmed = false; shieldUp = false;
  hideBanner();
  clearTimeout(hintTimer);

  const seed = options.seed || `arrow-pro-3d-${level}`;
  shape = Shapes.generateTower({ level, seed, type: options.type });
  puzzle = Puzzle.generate({ tower: shape, level, seed });
  if (!puzzle.solvable) {
    // Never ship an unsolvable board: reroll the seed until it checks out.
    track('puzzle_reroll', { level, seed });
    return loadLevel(level, { ...options, seed: `${seed}+` });
  }

  clearBoard();
  const b = shape.bounds;
  const occupied = new Set(puzzle.arrows.flatMap(a => a.cells.map(c => `${c.x},${c.y},${c.z}`)));
  for (const c of shape.cells) {
    if (occupied.has(`${c.x},${c.y},${c.z}`)) continue;
    const d = new THREE.Mesh(dotGeo, dotMat);
    d.position.copy(toVec(c, b));
    board.add(d);
  }
  for (const arrow of puzzle.arrows) board.add(buildArrow(arrow, b));

  const size = Math.max(b.width, b.height, b.depth);
  controls.target.set(0, (b.height - 1) / 2 + 0.6, 0);
  controls.minDistance = size * 1.1;
  controls.maxDistance = size * 4;
  resetView();
  keyLight.shadow.camera.left = keyLight.shadow.camera.bottom = -size * 1.5;
  keyLight.shadow.camera.right = keyLight.shadow.camera.top = size * 1.5;
  keyLight.shadow.camera.updateProjectionMatrix();

  els.level.textContent = level;
  els.shape.textContent = shape.type;
  updateHud();
  setStatus(`${puzzle.total} arrows. Tap one with a clear path out.`);
  track('level_start', { level, shape: shape.type, arrows: puzzle.total, fill: Number(puzzle.fill.toFixed(2)) });
}

function resetView() {
  if (!shape) return;
  const size = Math.max(shape.bounds.width, shape.bounds.height, shape.bounds.depth);
  const dist = size * 1.85 + 2.5;
  camera.position.set(dist * 0.62, controls.target.y + dist * 0.5, dist * 0.78);
  controls.update();
}

function remaining() { return puzzle ? puzzle.arrows.filter(a => !a.removed).length : 0; }

function updateHud() {
  els.count.textContent = `${remaining()}/${puzzle?.total || 0}`;
  els.lives.textContent = '❤'.repeat(lives) + '♡'.repeat(Math.max(0, 3 - lives)) + (shieldUp ? ' 🛡' : '');
  const p = save.power;
  els.hint.querySelector('b').textContent = p.hint;
  els.blast.querySelector('b').textContent = p.blast;
  els.undo.querySelector('b').textContent = p.undo;
  els.shield.querySelector('b').textContent = p.shield;
  els.hint.disabled = !p.hint || solved;
  els.blast.disabled = (!p.blast && !blastArmed) || solved;
  els.undo.disabled = !p.undo || !history.length || solved;
  els.shield.disabled = !p.shield || shieldUp || solved;
  els.blast.classList.toggle('armed', blastArmed);
}

function occupancy() { return Puzzle.occupancy(puzzle.arrows.filter(a => !a.animating)); }

function tapArrow(arrow) {
  if (!arrow || arrow.removed || arrow.animating || solved) return false;
  if (blastArmed) { blast(arrow); return true; }
  const blocker = Puzzle.firstBlocker(arrow, occupancy(), puzzle.bounds);
  if (blocker) { bump(arrow, blocker); return false; }
  launch(arrow);
  return true;
}

function animate(duration, step, done) {
  const start = performance.now();
  busy++;
  const tick = now => {
    const t = Math.min(1, (now - start) / duration);
    step(t);
    if (t < 1) requestAnimationFrame(tick); else { busy--; done && done(); }
  };
  requestAnimationFrame(tick);
}

function launch(arrow) {
  arrow.animating = true;
  history.push(arrow.id);
  const total = arrow.exitAt;
  const duration = 260 + total * 28;
  animate(duration, t => {
    const e = t * t * (3 - 2 * t) * 0.35 + t * t * 0.65; // quick wind-up, then it rips
    arrow.offset = e * total;
    poseArrow(arrow);
  }, () => {
    arrow.removed = true;
    arrow.animating = false;
    arrow.group.visible = false;
    afterRemoval();
  });
  // Let the next tap register right away; occupancy already ignores this arrow.
  updateHud();
}

function bump(arrow, blocker) {
  const other = puzzle.arrows[blocker.arrowId];
  const reach = Math.max(0, blocker.distance - 1) + 0.3;
  arrow.animating = true;
  setArrowMat(arrow, blockedMat);
  if (other) setArrowMat(other, blockedMat);
  setStatus('Blocked — another arrow is in the way.', 'bad');
  animate(260, t => {
    arrow.offset = Math.sin(t * Math.PI) * reach;
    poseArrow(arrow);
  }, () => {
    arrow.offset = 0; poseArrow(arrow);
    arrow.animating = false;
    setArrowMat(arrow, arrow.material);
    if (other && !other.removed) setArrowMat(other, other.material);
    loseLife();
  });
}

function loseLife() {
  if (shieldUp) {
    shieldUp = false;
    setStatus('Shield absorbed that one.', 'good');
  } else {
    lives--; mistakes++;
    if (lives <= 0) {
      setStatus('Out of hearts. Restarting this level…', 'bad');
      track('level_failed', { level });
      updateHud();
      setTimeout(() => loadLevel(level), 900);
      return;
    }
    if (!solved) setStatus(`${remaining()} arrows left. Pick one with a clear path.`);
  }
  updateHud();
}

function blast(arrow) {
  blastArmed = false;
  save.power.blast--;
  persist();
  arrow.animating = true;
  history = history.filter(id => id !== arrow.id); // blasts can't be undone
  setArrowMat(arrow, blastMat);
  const origin = arrow.joints.map(j => j.position.clone());
  const sparks = [];
  for (const p of origin) {
    for (let k = 0; k < 4; k++) {
      const s = new THREE.Mesh(sparkGeo, blastMat);
      s.position.copy(p);
      s.userData.v = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.8, Math.random() - 0.5).normalize().multiplyScalar(3 + Math.random() * 3);
      fx.add(s); sparks.push(s);
    }
  }
  animate(520, t => {
    arrow.group.scale.setScalar(1 + t * 0.4);
    arrow.group.visible = t < 0.35;
    for (const s of sparks) {
      s.position.addScaledVector(s.userData.v, 0.016);
      s.scale.setScalar(1 - t);
    }
  }, () => {
    for (const s of sparks) fx.remove(s);
    arrow.group.scale.setScalar(1);
    arrow.removed = true; arrow.animating = false; arrow.group.visible = false;
    afterRemoval();
  });
  setStatus('Boom.', 'good');
  updateHud();
}

function afterRemoval() {
  updateHud();
  const left = remaining();
  if (left === 0 && !puzzle.arrows.some(a => a.animating)) return win();
  if (!solved && left) setStatus(`${left} arrows left.`);
}

function win() {
  if (solved) return;
  solved = true;
  const perfect = mistakes === 0;
  const rewards = ['+1 Hint'];
  save.power.hint++;
  if (perfect) { save.power.blast++; rewards.push('+1 Blast for a perfect clear'); }
  if (level % 5 === 0) { save.power.undo++; save.power.shield++; rewards.push('+1 Undo, +1 Shield'); }
  persist();
  track('level_cleared', { level, mistakes });
  setStatus(`🎉 Level ${level} cleared!`, 'good');
  showBanner(`Level ${level} cleared`, rewards.join(' · '));
  updateHud();
  if (!TEST_MODE) setTimeout(() => { if (solved) loadLevel(level + 1); }, 1800);
}

function showBanner(title, sub) {
  els.banner.innerHTML = `<strong>${title}</strong><span>${sub}</span>`;
  els.banner.hidden = false;
}
function hideBanner() { els.banner.hidden = true; }

/* ---------------- power-ups ---------------- */
function useHint() {
  if (!save.power.hint || solved) return;
  const occ = occupancy();
  const free = puzzle.arrows.filter(a => !a.removed && !a.animating && !Puzzle.firstBlocker(a, occ, puzzle.bounds));
  if (!free.length) return;
  save.power.hint--; persist();
  // Prefer the one nearest the camera so it is easy to find.
  free.sort((a, b) => a.head.getWorldPosition(_a).distanceTo(camera.position) - b.head.getWorldPosition(_b).distanceTo(camera.position));
  const pick = free[0];
  setArrowMat(pick, hintMat);
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => { if (!pick.removed) setArrowMat(pick, pick.material); }, 1600);
  setStatus('That glowing arrow is free to go.', 'good');
  updateHud();
}

function useUndo() {
  if (!save.power.undo || !history.length || solved) return;
  const id = history.pop();
  const arrow = puzzle.arrows[id];
  if (!arrow || !arrow.removed) return;
  save.power.undo--; persist();
  arrow.removed = false;
  arrow.group.visible = true;
  arrow.animating = true;
  const total = arrow.exitAt;
  animate(380, t => { arrow.offset = (1 - t) * (1 - t) * total; poseArrow(arrow); }, () => {
    arrow.offset = 0; poseArrow(arrow); arrow.animating = false; updateHud();
  });
  setStatus('Arrow brought back.', 'good');
  updateHud();
}

function toggleBlast() {
  if (solved) return;
  if (blastArmed) { blastArmed = false; setStatus('Blast cancelled.'); }
  else if (save.power.blast) { blastArmed = true; setStatus('Blast armed: tap any arrow to destroy it.', 'good'); }
  updateHud();
}

function useShield() {
  if (!save.power.shield || shieldUp || solved) return;
  save.power.shield--; persist();
  shieldUp = true;
  setStatus('Shield up: your next blocked tap is free.', 'good');
  updateHud();
}

/* ---------------- input ---------------- */
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let pointerDown = null;

function pickAt(clientX, clientY) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  const live = puzzle.arrows.filter(a => !a.removed).map(a => a.group);
  const hit = raycaster.intersectObjects(live, true).find(h => h.object.userData.arrowId !== undefined);
  return hit ? puzzle.arrows[hit.object.userData.arrowId] : null;
}

renderer.domElement.addEventListener('pointerdown', e => {
  pointerDown = { x: e.clientX, y: e.clientY, time: performance.now() };
});
renderer.domElement.addEventListener('pointerup', e => {
  if (!pointerDown) return;
  const moved = Math.hypot(e.clientX - pointerDown.x, e.clientY - pointerDown.y);
  const quick = performance.now() - pointerDown.time < 600;
  pointerDown = null;
  if (moved < 8 && quick && puzzle) tapArrow(pickAt(e.clientX, e.clientY));
});

els.spin.addEventListener('click', () => {
  controls.autoRotate = !controls.autoRotate;
  els.spin.textContent = controls.autoRotate ? '⏸ Stop Spin' : '⟳ Auto Spin';
});
$('reset-view-btn').addEventListener('click', resetView);
$('random-btn').addEventListener('click', () => {
  const types = Shapes.SHAPES;
  loadLevel(level, { seed: `random-${Date.now()}`, type: types[Math.floor(Math.random() * types.length)] });
});
$('prev-btn').addEventListener('click', () => loadLevel(level - 1));
$('next-btn').addEventListener('click', () => loadLevel(level + 1));
$('load-level-btn').addEventListener('click', () => loadLevel(els.levelInput.value));
els.levelInput.addEventListener('keydown', e => { if (e.key === 'Enter') loadLevel(els.levelInput.value); });
els.hint.addEventListener('click', useHint);
els.blast.addEventListener('click', toggleBlast);
els.undo.addEventListener('click', useUndo);
els.shield.addEventListener('click', useShield);

/* ---------------- loop ---------------- */
function resize() {
  const host = renderer.domElement.parentElement;
  const w = Math.max(1, host.clientWidth);
  const h = Math.max(320, Math.min(window.innerHeight * 0.62, w * 0.9));
  renderer.setSize(w, h, false);
  renderer.domElement.style.height = `${h}px`;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);

function frame() {
  requestAnimationFrame(frame);
  controls.update();
  renderer.render(scene, camera);
}

resize();
loadLevel(level);
frame();
track('game_started', { level, profile: profile.name });

/* ---------------- test hooks (only with ?test=1) ---------------- */
if (TEST_MODE) {
  const screenPoint = arrow => {
    const rect = renderer.domElement.getBoundingClientRect();
    const targets = [arrow.head, ...arrow.joints.slice().reverse(), ...arrow.segs];
    const live = puzzle.arrows.filter(a => !a.removed).map(a => a.group);
    for (const m of targets) {
      const p = m.getWorldPosition(new THREE.Vector3()).project(camera);
      if (Math.abs(p.x) > 0.98 || Math.abs(p.y) > 0.98) continue;
      raycaster.setFromCamera(new THREE.Vector2(p.x, p.y), camera);
      const hit = raycaster.intersectObjects(live, true).find(h => h.object.userData.arrowId !== undefined);
      if (hit && hit.object.userData.arrowId === arrow.id) {
        return { x: rect.left + (p.x + 1) / 2 * rect.width, y: rect.top + (1 - p.y) / 2 * rect.height, visible: true };
      }
    }
    return { x: -1, y: -1, visible: false };
  };
  let forced = null;
  window.__ARROW_PRO_TEST__ = {
    getState() {
      controls.update();
      scene.updateMatrixWorld(true);
      const occ = occupancy();
      return {
        level, solved, lives, status: els.status.textContent, power: { ...save.power },
        arrows: puzzle.arrows.map(a => ({
          id: a.id, length: a.cells.length, removed: a.removed, animating: a.animating,
          canSlide: !a.removed && !Puzzle.firstBlocker(a, occ, puzzle.bounds),
          ...(a.removed ? { x: -1, y: -1, visible: false } : screenPoint(a))
        }))
      };
    },
    reloadLevel(n) { loadLevel(n); return true; },
    rotateView(angle = Math.PI / 3) {
      const off = camera.position.clone().sub(controls.target).applyAxisAngle(UP, angle);
      camera.position.copy(controls.target).add(off);
      controls.update();
      return true;
    },
    forceBlockedScenario() {
      const occ = occupancy();
      forced = puzzle.arrows.find(a => !a.removed && Puzzle.firstBlocker(a, occ, puzzle.bounds)) || null;
      return !!forced;
    },
    triggerBlockedFeedback() {
      if (!forced) return false;
      lives = 3; // keep the test from restarting the level
      tapArrow(forced);
      return els.status.textContent.includes('Blocked');
    },
    tap(id) { return tapArrow(puzzle.arrows[id]); },
    telemetry: () => telemetry.slice()
  };
}
