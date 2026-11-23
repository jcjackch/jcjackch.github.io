// Dependency-free checks: node assets/glass-light/glass-light.test.cjs
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { toBox } = require('./glass-light.js');

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

// Viewport pixels map to lamp coordinates: x ∈ [-aspect, aspect], y ∈ [-1, 1] (y up).
let p = toBox(0, 0, 1600, 800); close(p.x, -2); close(p.y, 1);
p = toBox(1600, 800, 1600, 800); close(p.x, 2); close(p.y, -1);
p = toBox(800, 400, 1600, 800); close(p.x, 0); close(p.y, 0);
p = toBox(400, 200, 1600, 800); close(p.x, -1); close(p.y, .5);

// Page wiring: one decorative canvas behind the content, deferred script, glass panels kept.
const html = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
assert.equal((html.match(/<canvas id="glass-light"/g) || []).length, 1);
assert.match(html, /<canvas id="glass-light" aria-hidden="true"><\/canvas>/);
assert.match(html, /<script defer src="assets\/glass-light\/glass-light\.js"><\/script>/);
assert.match(html, /class="relative z-\[1\] max-w-7xl/, 'Content sits above the light field');
assert.match(html, /backdrop-filter: blur\(14px\)/, 'Panels diffuse the light like ground glass');
assert.match(html, /var\(--lx, -100vmax\) var\(--ly, -100vmax\)/, 'Panels read the pointer for their scatter highlight');
assert.ok(html.indexOf('id="glass-light"') < html.indexOf('<section id="about"'), 'The light field is outside the Biography');
const css = fs.readFileSync(path.join(__dirname, 'glass-light.css'), 'utf8');
assert.match(css, /#glass-light \{[^}]*position: fixed;[^}]*pointer-events: none;/s, 'The light never blocks clicks');
const js = fs.readFileSync(path.join(__dirname, 'glass-light.js'), 'utf8');
assert.match(js, /prefers-reduced-motion: reduce/, 'Reduced-motion visitors get a still light');
assert.match(js, /\(hover: hover\) and \(pointer: fine\)/, 'Only a mouse steers the light');
assert.match(js, /getContext\('webgl'/, 'The light is one WebGL pass');
assert.ok(!/uRects|shadow/i.test(js.slice(js.indexOf('const FRAGMENT'))), 'No panel shadows are drawn');
assert.match(js, /canvas.hidden = true/, 'Without WebGL the page keeps its plain background');

console.log('Passed: viewport-to-lamp mapping, decorative WebGL light behind content without panel shadows, ground-glass panels, click-through canvas, still lamp for touch and reduced motion.');
