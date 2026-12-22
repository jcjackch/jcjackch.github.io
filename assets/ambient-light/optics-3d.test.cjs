// Dependency-free checks: node assets/ambient-light/optics-3d.test.cjs
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { SENSOR_MM, SUBJECT_M, LENS_KINDS, verticalFov, blurCircleMm, toBench, lensProfile } = require('./optics-3d.js');
const dof = require('./depth-of-field.js');
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

// Full-frame field of view: 2·atan(12 mm / f).
close(verticalFov(50), 26.991, 1e-3);
close(verticalFov(24), 53.130, 1e-3);
close(verticalFov(200), 6.867, 1e-3);
assert.ok(verticalFov(24) > verticalFov(50) && verticalFov(50) > verticalFov(200), 'Zooming in narrows the view');
assert.deepEqual(SENSOR_MM, { width: 36, height: 24 });
assert.equal(SUBJECT_M, 2, 'The flower stands where the initial pose focuses (s = 2 m)');

// The viewfinder's per-pixel blur agrees with the readout: at the near and far limits it is exactly c.
for (const [focalMm, fNumber, focusM] of [[50, 2.8, 2], [24, 6.36, 3.73], [200, 1.84, 3.13], [85, 1.4, 1.7]]) {
    const cocMm = .03;
    const estimate = dof.calculate({ focalMm, fNumber, focusM, cocMm });
    close(blurCircleMm({ focalMm, fNumber, focusM, depthM: estimate.nearM }), cocMm, 1e-9);
    if (estimate.farM !== Infinity) close(blurCircleMm({ focalMm, fNumber, focusM, depthM: estimate.farM }), cocMm, 1e-9);
    close(blurCircleMm({ focalMm, fNumber, focusM, depthM: focusM }), 0);
}
assert.ok(blurCircleMm({ focalMm: 200, fNumber: 2.8, focusM: 2, depthM: 10 }) > blurCircleMm({ focalMm: 50, fNumber: 2.8, focusM: 2, depthM: 10 }),
    'A longer lens blurs the background more');
assert.ok(blurCircleMm({ focalMm: 50, fNumber: 1.4, focusM: 2, depthM: 10 }) > blurCircleMm({ focalMm: 50, fNumber: 8, focusM: 2, depthM: 10 }),
    'A wider aperture blurs the background more');
assert.equal(blurCircleMm({ focalMm: 50, fNumber: 2.8, focusM: .04, depthM: 2 }), 0, 'No blur figure inside the focal length');

// Sketch coordinates → bench: centred, y up, optical axis at height 0.
assert.deepEqual(toBench(640, 360), [0, 0]);
assert.deepEqual(toBench(96, 229), [-544, 131]);
assert.deepEqual(toBench(1152, 400), [512, -40]);

// Six elements in the order of the SVG sketch, with plausible cross-sections.
assert.deepEqual(LENS_KINDS, ['biconvex', 'meniscus', 'biconcave', 'biconvex', 'meniscus', 'biconvex']);
const thickness = (kind, at) => {
    const points = lensProfile(kind, 100, 10);
    const front = points.slice(0, 11), back = points.slice(11).reverse();
    return back[at][1] - front[at][1];
};
assert.ok(thickness('biconvex', 0) > thickness('biconvex', 10), 'A converging lens is thickest in the middle');
assert.ok(thickness('biconcave', 0) < thickness('biconcave', 10), 'A diverging lens is thinnest in the middle');
for (const kind of new Set(LENS_KINDS)) {
    const points = lensProfile(kind, 100, 10);
    assert.equal(points[0][0], 0); assert.equal(points.at(-1)[0], 0);
    assert.ok(points.every(([r]) => r >= 0 && r <= 100));
    for (let i = 0; i <= 10; i++) assert.ok(thickness(kind, i) > 0, 'Glass never has negative thickness');
}

// Wiring: lazy three.js, SVG fallback, paused when hidden or closed, still photons for reduced motion.
const js = fs.readFileSync(path.join(__dirname, 'optics-3d.js'), 'utf8');
assert.match(js, /window\.loadThree\(\)/);
assert.match(js, /trigger\.addEventListener\('pointerenter', start/, 'three.js is fetched when the visitor reaches for the popup');
assert.match(js, /panel\.hidden \|\| document\.hidden/, 'Nothing is drawn while the popup is closed or the tab hidden');
assert.match(js, /reducedMotion\.matches/, 'Photons hold still for reduced motion');
assert.match(js, /webglcontextlost/, 'Losing WebGL falls back to the SVG');
assert.match(js, /uFocal \/ uFNumber\) \* uFocal \/ \(uFocus - uFocal\)/, 'The viewfinder shader uses the same thin-lens blur');

console.log('Passed: full-frame field of view, viewfinder blur equal to c at the readout limits, sketch-to-bench mapping, lens cross-sections, lazy loading, pauses and fallbacks.');
