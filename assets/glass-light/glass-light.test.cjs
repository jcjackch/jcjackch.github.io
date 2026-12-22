// Dependency-free checks: node assets/glass-light/glass-light.test.cjs
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { REST, BEAM, WALL, FOV, CONE, cameraDistance, toWorld, beamFor, coneWeight } = require('./glass-light.js');

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

// One world unit is one CSS pixel on the glass plane: the camera distance fits the viewport height.
close(cameraDistance(900) * Math.tan(FOV * Math.PI / 360) * 2, 900);
assert.deepEqual(toWorld(0, 0, 1600, 800), [-800, 400, 0]);
assert.deepEqual(toWorld(800, 400, 1600, 800), [0, 0, 0]);
assert.deepEqual(toWorld(1600, 800, 1600, 800), [800, -400, 0]);

// The beam comes from up and to the left, in front of the page, passes through the pointer and lands on the paper.
close(Math.hypot(...BEAM), 1);
assert.ok(BEAM[0] > 0 && BEAM[1] < 0 && BEAM[2] < 0);
const aim = [120, -40, 0];
const { lamp, wallHit } = beamFor(aim);
assert.ok(lamp[0] < aim[0] && lamp[1] > aim[1] && lamp[2] > 0, 'The lamp is up-left, in front of the glass');
close(wallHit[2], -WALL);
const along = [0, 1, 2].map(i => (wallHit[i] - lamp[i]) / BEAM[i]);
close(along[0], along[1], 1e-6); close(along[1], along[2], 1e-6);
assert.ok(wallHit[0] > aim[0] && wallHit[1] < aim[1], 'The pool of light lands below and right of the pointer');

// The cone: full light on its axis, none beyond the outer edge, a smooth fall-off between.
close(coneWeight(aim, lamp), 1);
close(coneWeight(wallHit, lamp), 1);
const sideways = (deg) => {
    const r = Math.tan(deg * Math.PI / 180) * 1500;
    const n = [-BEAM[1], BEAM[0], 0].map(v => v / Math.hypot(BEAM[0], BEAM[1]));
    return aim.map((v, i) => v + n[i] * r);
};
close(coneWeight(sideways(CONE.inner * .5), lamp), 1);
assert.equal(coneWeight(sideways(CONE.outer + 1), lamp), 0);
const mid = coneWeight(sideways((CONE.inner + CONE.outer) / 2), lamp);
assert.ok(mid > 0 && mid < 1);
assert.ok(REST.x > .5 && REST.y < .5, 'Without a mouse the light rests up and to the right');

// Page wiring: one decorative canvas behind the content, deferred scripts, shared three.js loader first.
const html = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
assert.equal((html.match(/<canvas id="glass-light"/g) || []).length, 1);
assert.match(html, /<canvas id="glass-light" aria-hidden="true"><\/canvas>/);
assert.match(html, /<script defer src="assets\/glass-light\/glass-light\.js"><\/script>/);
assert.ok(html.indexOf('assets/three-loader.js') < html.indexOf('assets/glass-light/glass-light.js'), 'The shared loader is defined first');
assert.match(html, /class="relative z-\[1\] max-w-7xl/, 'Content sits above the light');
assert.ok(html.indexOf('id="glass-light"') < html.indexOf('<section id="about"'), 'The light is outside the Biography');
const siteCss = fs.readFileSync(path.join(__dirname, '../site.src.css'), 'utf8');
assert.match(siteCss, /backdrop-filter: blur\(14px\)/, 'Panels diffuse the light like ground glass');
assert.match(siteCss, /var\(--lx, -100vmax\) var\(--ly, -100vmax\)/, 'Panels read the beam for their scatter highlight');
const css = fs.readFileSync(path.join(__dirname, 'glass-light.css'), 'utf8');
assert.match(css, /#glass-light \{[^}]*position: fixed;[^}]*pointer-events: none;/s, 'The light never blocks clicks');
assert.match(css, /#glass-light\.is-ready \{ opacity: 1; \}/, 'The canvas fades in once it has drawn');
assert.match(css, /body \{\s*background-image: radial-gradient/, 'A CSS glow stands in before and without WebGL');
assert.match(css, /prefers-color-scheme: dark/);
const js = fs.readFileSync(path.join(__dirname, 'glass-light.js'), 'utf8');
assert.match(js, /prefers-reduced-motion: reduce/, 'Reduced-motion visitors get a still light and still dust');
assert.match(js, /\(hover: hover\) and \(pointer: fine\)/, 'Only a mouse steers the light');
assert.match(js, /prefers-color-scheme: dark/, 'The light follows dark mode');
assert.match(js, /window\.loadThree\(\)/, 'three.js is shared, not loaded twice');
assert.match(js, /addEventListener\('load', later, \{ once: true \}\)/, 'It starts only after the page has loaded');
assert.match(js, /IDLE_MS/, 'The dust rests when nothing has moved for a while');
assert.match(js, /document\.hidden/, 'Nothing is drawn in hidden tabs');
assert.ok(!/shadowMap|castShadow/.test(js), 'No panel shadows are drawn');
const loader = fs.readFileSync(path.join(__dirname, '../three-loader.js'), 'utf8');
assert.match(loader, /travel\/vendor\/three\.min\.js/);
assert.match(loader, /if \(pending\) return pending;/, 'Concurrent callers share one download');

console.log('Passed: pixel-true camera, beam through the pointer onto the paper, soft cone, page wiring after load with one shared three.js, fallback glow, click-through canvas, still light for touch and reduced motion, dark mode, idle and hidden-tab pauses, no shadows.');
