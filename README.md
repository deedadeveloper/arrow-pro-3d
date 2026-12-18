# Arrow Pro 3D

A 3D arrow escape puzzle for the browser (Three.js + WebGL).

Every arrow is a bent, tangled body packed into a 3D shape. Tap an arrow: if the straight line out of its head is clear, it slithers off the board along its own path. If something's in the way it bumps, flashes red, and costs a heart. Clear every arrow to beat the level.

## Features
- **Endless levels.** Each level number seeds its own board, so levels never run out (try level 5000).
- **Guaranteed solvable.** Arrows are placed one at a time, and each new arrow must already have a clear exit, so removing them in reverse order always works. Every board is also re-checked before it's shown and rerolled if a check ever failed.
- **Random shapes.** Cube, sphere, pyramid, diamond, torus, cross, blob, twist, carved, arch, spire, crater, with the outside nibbled so no two look alike. Boards grow and arrows get longer and twistier as levels climb.
- **Power-ups.** Hint (lights up a free arrow), Blast (destroys any arrow, even a blocked one), Undo (brings back the last arrow), Shield (next blocked tap is free). Earn more by clearing levels: +1 Hint every clear, +1 Blast for a perfect clear, +1 Undo and +1 Shield every 5 levels.
- **3 hearts per level.** Run out and the level restarts.
- Adaptive WebGL quality profile (lite / balanced / high) chosen from measured capabilities; no 2D fallback. Telemetry events in `window.__ARROW_PRO_TELEMETRY__`, and sent with `sendBeacon` when `window.ARROW_PRO_TELEMETRY_URL` is set.

## Run
Serve the folder with any static server and open it:
```
python3 -m http.server 4173
```

## Test
```
npm install --no-save playwright@1.55.0 && npx playwright install --with-deps chromium
node tests/browser-test.js http://127.0.0.1:4173
```
The test clears several levels with real pointer clicks at desktop and phone sizes, exercises every power-up and button, and checks 123 generated levels (1-120, 500, 1000, 5000) are solvable.
