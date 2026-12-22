/* Light through ground glass, drawn with three.js behind the page.
   A small lamp, up and to the left in front of the page, shines a soft beam through the pointer.
   The beam lights fine dust in the air, crosses the frosted glass panels (they scatter it and catch it
   on their edges), and lands on the paper behind them as a warm pool: crisp between the panels,
   softened where it has passed through glass. Light and dark mode follow the system setting:
   warm lamplight on the light page, cool moonlight on the dark one.

   World units are CSS pixels: x right, y up, origin at the centre of the viewport. The panels lie in
   the plane z = 0, the paper WALL pixels behind them, and the camera looks straight at them, so the
   3D panels line up with the page's own panels while the paper keeps a little depth.

   The script waits until the page has loaded, then fetches three.js (shared with the other 3D pieces).
   It draws only while something moves, lets the dust rest after a few idle seconds, stops in hidden
   tabs, holds a still light for touch screens and reduced motion, and leaves the plain paper with a
   CSS glow when WebGL is unavailable. */
((root) => {
    'use strict';

    const REST = { x: .72, y: .2 };                    // lamp target without a mouse, fraction of the viewport
    const BEAM = normalize([.283, -.371, -.884]);      // direction of the beam, lamp → pointer
    const LAMP_DISTANCE = 1500;                        // lamp to the glass plane, along the beam
    const WALL = 260;                                  // paper behind the glass
    const FOV = 24;                                    // vertical field of view, degrees
    const CONE = { inner: 2.2, outer: 8.5, glow: 20 }; // beam half-angles, degrees

    function normalize(v) {
        const length = Math.hypot(v[0], v[1], v[2]);
        return [v[0] / length, v[1] / length, v[2] / length];
    }

    /** Distance from the camera to the z = 0 plane so that one world unit is one CSS pixel. */
    function cameraDistance(height, fovDegrees = FOV) {
        return height / 2 / Math.tan(fovDegrees * Math.PI / 360);
    }

    /** CSS pixel (from the top-left of the viewport) → world point on the glass plane. */
    function toWorld(px, py, width, height) {
        return [px - width / 2, height / 2 - py, 0];
    }

    /** The lamp and where its beam meets the paper, for a beam aimed at world point `target` (z = 0). */
    function beamFor(target, wall = WALL) {
        const lamp = target.map((v, i) => v - BEAM[i] * LAMP_DISTANCE);
        const t = (lamp[2] + wall) / -BEAM[2];
        return { lamp, wallHit: lamp.map((v, i) => v + BEAM[i] * t) };
    }

    /** Share of the beam reaching point `p` from `lamp`: 1 inside the inner cone, 0 outside the outer. */
    function coneWeight(p, lamp, inner = CONE.inner, outer = CONE.outer) {
        const v = p.map((x, i) => x - lamp[i]);
        const length = Math.hypot(v[0], v[1], v[2]) || 1;
        const cos = (v[0] * BEAM[0] + v[1] * BEAM[1] + v[2] * BEAM[2]) / length;
        const lo = Math.cos(outer * Math.PI / 180), hi = Math.cos(inner * Math.PI / 180);
        const t = Math.min(1, Math.max(0, (cos - lo) / (hi - lo)));
        return t * t * (3 - 2 * t);
    }

    const api = Object.freeze({ REST, BEAM, WALL, FOV, CONE, cameraDistance, toWorld, beamFor, coneWeight });
    if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
    root.GlassLight = api;

    const canvas = document.getElementById('glass-light');
    if (!canvas) return;
    const panels = [...document.querySelectorAll('.glass-panel')];
    const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const darkScheme = window.matchMedia('(prefers-color-scheme: dark)');
    const follows = () => finePointer.matches && !reducedMotion.matches;
    const IDLE_MS = 9000;

    let width = window.innerWidth, height = window.innerHeight;
    let current = { x: width * REST.x, y: height * REST.y }, target = { ...current };
    let view = null, frame = 0, lastFrame = 0, lastActive = performance.now(), clock = 0, queued = false;

    // The glass catches the light where the beam meets it (the CSS highlight in site.src.css).
    function updatePanelGlow() {
        for (const panel of panels) {
            const box = panel.getBoundingClientRect();
            panel.style.setProperty('--lx', (current.x - box.left).toFixed(1) + 'px');
            panel.style.setProperty('--ly', (current.y - box.top).toFixed(1) + 'px');
        }
    }

    const SHARED = `
        uniform vec3 uLamp;
        uniform vec3 uBeam;
        uniform vec3 uCone;      // cos(inner), cos(outer), cos(glow)
        uniform float uDark;
        float beamCone(vec3 p, float spread) {
            vec3 v = p - uLamp;
            float c = dot(normalize(v), uBeam);
            float lo = mix(uCone.y, uCone.z, spread), hi = mix(uCone.x, uCone.y, spread);
            return smoothstep(lo, hi, c);
        }
        float beamGlow(vec3 p) {
            vec3 v = p - uLamp;
            float a = acos(clamp(dot(normalize(v), uBeam), -1.0, 1.0));
            return exp(-a * a / (2.0 * 0.09));
        }
        float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    `;

    function build(THREE) {
        const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'low-power' });
        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(FOV, 1, 10, 6000);
        const cosines = new THREE.Vector3(Math.cos(CONE.inner * Math.PI / 180), Math.cos(CONE.outer * Math.PI / 180), Math.cos(CONE.glow * Math.PI / 180));
        const shared = {
            uLamp: { value: new THREE.Vector3() },
            uBeam: { value: new THREE.Vector3(...BEAM) },
            uCone: { value: cosines },
            uDark: { value: 0 },
            uTime: { value: 0 },
            uThrough: { value: 0 },
            uPaper: { value: new THREE.Color() },
            uWarm: { value: new THREE.Color() }
        };

        // The paper: a warm pool where the beam lands, a wide soft glow, a gentle shade toward the edges.
        const wall = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
            uniforms: { ...shared, uView: { value: new THREE.Vector2(1, 1) } },
            vertexShader: `
                varying vec3 vWorld;
                void main() {
                    vec4 world = modelMatrix * vec4(position, 1.0);
                    vWorld = world.xyz;
                    gl_Position = projectionMatrix * viewMatrix * world;
                }`,
            fragmentShader: SHARED + `
                uniform vec3 uPaper;
                uniform vec3 uWarm;
                uniform float uThrough;
                uniform vec2 uView;
                varying vec3 vWorld;
                void main() {
                    vec3 v = vWorld - uLamp;
                    float dist = length(v);
                    float falloff = 1.0 / (1.0 + pow(dist / 2200.0, 2.0));
                    float facing = clamp(-v.z / dist, 0.0, 1.0);
                    // Through frosted glass the spot is wider and softer; in the gaps it is crisp.
                    float spot = beamCone(vWorld, uThrough) * mix(1.0, 0.55, uThrough);
                    float glow = beamGlow(vWorld);
                    float lit = (0.62 * spot + 0.38 * glow) * falloff * facing;
                    vec2 q = vWorld.xy / uView;
                    float shade = smoothstep(0.35, 1.25, length(q * vec2(0.9, 1.1)));
                    vec3 col = uPaper * (1.0 - mix(0.05, 0.22, uDark) * shade);
                    col = mix(col, uWarm, lit * mix(0.62, 0.0, uDark));
                    col += uWarm * lit * mix(0.0, 0.27, uDark);
                    col += (hash(gl_FragCoord.xy) - 0.5) / 255.0 * 1.5;   // no banding in soft gradients
                    gl_FragColor = vec4(col, 1.0);
                }`,
            depthWrite: false
        }));
        wall.position.z = -WALL;
        scene.add(wall);

        // The beam itself: a soft shaft of lit air from the lamp to the paper, brightest at its core.
        const shaftLength = LAMP_DISTANCE + WALL / -BEAM[2];
        const shaftGeometry = new THREE.CylinderGeometry(3, 170 * shaftLength / LAMP_DISTANCE, shaftLength, 48, 24, true);
        shaftGeometry.translate(0, -shaftLength / 2, 0);   // apex at the lamp, opening along -y
        const shaft = new THREE.Mesh(shaftGeometry, new THREE.ShaderMaterial({
            uniforms: shared,
            vertexShader: `
                varying vec3 vWorld;
                varying vec3 vNormal;
                varying float vAlong;
                void main() {
                    vec4 world = modelMatrix * vec4(position, 1.0);
                    vWorld = world.xyz;
                    vNormal = normalize(mat3(modelMatrix) * normal);
                    vAlong = -position.y / ${shaftLength.toFixed(1)};
                    gl_Position = projectionMatrix * viewMatrix * world;
                }`,
            fragmentShader: SHARED + `
                uniform vec3 uWarm;
                uniform float uTime;
                varying vec3 vWorld;
                varying vec3 vNormal;
                varying float vAlong;
                float noise(vec3 p) {
                    vec3 i = floor(p), f = fract(p);
                    f = f * f * (3.0 - 2.0 * f);
                    float n = i.x + i.y * 57.0 + i.z * 113.0;
                    vec4 a = fract(sin(vec4(n, n + 1.0, n + 57.0, n + 58.0)) * 43758.5453);
                    vec4 b = fract(sin(vec4(n + 113.0, n + 114.0, n + 170.0, n + 171.0)) * 43758.5453);
                    vec4 m = mix(a, b, f.z);
                    vec2 r = mix(m.xy, m.zw, f.y);
                    return mix(r.x, r.y, f.x);
                }
                void main() {
                    vec3 toEye = normalize(cameraPosition - vWorld);
                    float core = pow(abs(dot(normalize(vNormal), toEye)), 1.6);   // more lit air through the middle
                    float ends = smoothstep(0.08, 0.55, vAlong) * (1.0 - smoothstep(0.93, 1.0, vAlong));
                    float drift = 0.72 + 0.28 * noise(vWorld * 0.006 + vec3(0.0, uTime * 0.05, uTime * 0.03));
                    float a = core * ends * drift * mix(0.07, 0.24, uDark);
                    gl_FragColor = vec4(uWarm * a, 1.0);
                }`,
            transparent: true,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            depthTest: false,
            side: THREE.DoubleSide
        }));
        scene.add(shaft);

        // Glass: each page panel as a pane in the plane z = 0. It scatters the beam (a wide soft glow)
        // and catches it on its edges, most on the edges that face the lamp.
        const paneMaterial = new THREE.ShaderMaterial({
            uniforms: { ...shared, uSize: { value: new THREE.Vector2(1, 1) } },
            vertexShader: `
                varying vec3 vWorld;
                varying vec2 vLocal;
                uniform vec2 uSize;
                void main() {
                    vec4 world = modelMatrix * vec4(position, 1.0);
                    vWorld = world.xyz;
                    vLocal = position.xy * uSize;
                    gl_Position = projectionMatrix * viewMatrix * world;
                }`,
            fragmentShader: SHARED + `
                uniform vec3 uWarm;
                uniform vec2 uSize;
                varying vec3 vWorld;
                varying vec2 vLocal;
                void main() {
                    vec2 halfSize = uSize * 0.5;
                    vec2 d = abs(vLocal) - (halfSize - 4.0);
                    float edge = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - 4.0;   // < 0 inside
                    float inside = 1.0 - smoothstep(-0.5, 0.5, edge);
                    float rim = exp(-abs(edge) / 2.5);
                    vec2 n = d.x > d.y ? vec2(sign(vLocal.x), 0.0) : vec2(0.0, sign(vLocal.y));   // nearest edge
                    float facing = 0.35 + 0.65 * max(0.0, dot(n, -normalize(uBeam.xy)));
                    float scatter = beamCone(vWorld, 1.0) * 0.5 + beamGlow(vWorld) * 0.5;
                    float light = (scatter * 0.32 * inside + rim * facing * scatter * 1.1);
                    gl_FragColor = vec4(uWarm * light * mix(0.22, 0.5, uDark), 1.0);
                }`,
            transparent: true,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            depthTest: false
        });
        const panes = panels.map(panel => {
            const material = paneMaterial.clone();
            material.uniforms = { ...shared, uSize: { value: new THREE.Vector2(1, 1) } };
            const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
            mesh.renderOrder = 2;
            scene.add(mesh);
            return { panel, mesh };
        });

        // Dust: fine motes everywhere in the air; only those inside the beam light up.
        const count = finePointer.matches ? 900 : 420;
        const seeds = new Float32Array(count * 4);
        for (let i = 0; i < count * 4; i++) seeds[i] = Math.random();
        const dustGeometry = new THREE.BufferGeometry();
        dustGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
        dustGeometry.setAttribute('seed', new THREE.BufferAttribute(seeds, 4));
        const dust = new THREE.Points(dustGeometry, new THREE.ShaderMaterial({
            uniforms: { ...shared, uBox: { value: new THREE.Vector3(1, 1, 1) }, uScale: { value: 1 } },
            vertexShader: SHARED + `
                attribute vec4 seed;
                uniform vec3 uBox;
                uniform float uTime;
                uniform float uScale;
                varying float vLight;
                varying float vTwinkle;
                void main() {
                    vec3 p = (seed.xyz - 0.5) * uBox;
                    p.z = mix(-${(WALL * .9).toFixed(1)}, 700.0, seed.z);
                    float t = uTime * (0.6 + seed.w * 0.8);
                    p += vec3(sin(t * 0.21 + seed.w * 40.0) * 18.0 + t * 2.0,
                              cos(t * 0.17 + seed.x * 30.0) * 14.0 + t * 3.5,
                              sin(t * 0.13 + seed.y * 20.0) * 22.0);
                    p.xy = mod(p.xy + uBox.xy * 0.5, uBox.xy) - uBox.xy * 0.5;
                    vLight = beamCone(p, 0.35) * (0.4 + 0.6 * beamGlow(p));
                    vTwinkle = 0.55 + 0.45 * sin(uTime * (1.3 + seed.x * 2.0) + seed.y * 60.0);
                    vec4 view = viewMatrix * vec4(p, 1.0);
                    gl_PointSize = (1.1 + seed.w * 1.9) * uScale * ${cameraDistance(1000).toFixed(1)} / -view.z * 0.55;
                    gl_Position = projectionMatrix * view;
                }`,
            fragmentShader: `
                uniform vec3 uWarm;
                uniform float uDark;
                varying float vLight;
                varying float vTwinkle;
                void main() {
                    float r = length(gl_PointCoord - 0.5);
                    float a = smoothstep(0.5, 0.05, r) * vLight * vTwinkle;
                    if (a < 0.003) discard;
                    vec3 mote = mix(vec3(0.62, 0.47, 0.26), uWarm, uDark);   // gold flecks on paper, silver motes in the dark
                    gl_FragColor = vec4(mote, a * mix(0.6, 1.0, uDark));
                }`,
            transparent: true,
            depthWrite: false,
            depthTest: false
        }));
        dust.frustumCulled = false;
        dust.renderOrder = 3;
        scene.add(dust);

        return { THREE, renderer, scene, camera, shared, wall, shaft, panes, dust };
    }

    // Shader colours are written to the screen as they are, so they stay plain sRGB values here.
    const channels = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
    function applyScheme() {
        const style = getComputedStyle(document.documentElement);
        const parsed = style.getPropertyValue('--c-paper').trim().split(/\s+/).map(Number);
        const dark = darkScheme.matches;
        const paper = parsed.length === 3 && parsed.every(Number.isFinite) ? parsed.map(v => v / 255) : channels(dark ? '#131210' : '#ebe9e2');
        view.shared.uPaper.value.setRGB(...paper);
        view.shared.uWarm.value.setRGB(...channels(dark ? '#cfe0ff' : '#fff6e5'));   // moonlight in the dark, lamplight by day
        view.shared.uDark.value = dark ? 1 : 0;
        view.dust.material.blending = dark ? view.THREE.AdditiveBlending : view.THREE.NormalBlending;
        view.dust.material.needsUpdate = true;
        view.renderer.setClearColor(new view.THREE.Color().setRGB(...paper, view.THREE.SRGBColorSpace));
    }

    function resize() {
        width = window.innerWidth;
        height = window.innerHeight;
        if (!follows()) current = target = { x: width * REST.x, y: height * REST.y };
        if (!view) return;
        const { renderer, camera, wall, dust } = view;
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, finePointer.matches ? 1.5 : 1.25));
        renderer.setSize(width, height, false);
        const distance = cameraDistance(height);
        camera.aspect = width / height;
        camera.position.set(0, 0, distance);
        camera.near = 10;
        camera.far = distance + WALL * 4;
        camera.updateProjectionMatrix();
        const grow = (distance + WALL) / distance * 1.08;
        wall.scale.set(width * grow, height * grow, 1);
        wall.material.uniforms.uView.value.set(width / 2, height / 2);
        dust.material.uniforms.uBox.value.set(width * 1.3, height * 1.3, 1);
        dust.material.uniforms.uScale.value = renderer.getPixelRatio();
        render();
    }

    function inGlass(x, y) {
        for (const panel of panels) {
            const box = panel.getBoundingClientRect();
            if (x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) return 1;
        }
        return 0;
    }

    function render() {
        if (!view) { updatePanelGlow(); return; }
        const { shared, shaft, panes, renderer, scene, camera, THREE } = view;
        const aim = toWorld(current.x, current.y, width, height);
        const { lamp } = beamFor(aim);
        shared.uLamp.value.set(...lamp);
        shaft.position.set(...lamp);
        shaft.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), shared.uBeam.value);
        for (const { panel, mesh } of panes) {
            const box = panel.getBoundingClientRect();
            const visible = box.bottom > -40 && box.top < height + 40 && box.width > 0;
            mesh.visible = visible;
            if (!visible) continue;
            mesh.scale.set(box.width, box.height, 1);
            mesh.position.set(box.left + box.width / 2 - width / 2, height / 2 - box.top - box.height / 2, 0);
            mesh.material.uniforms.uSize.value.set(box.width, box.height);
        }
        shared.uTime.value = clock;
        renderer.render(scene, camera);
        updatePanelGlow();
    }

    // One loop for both the easing lamp and the drifting dust, at most ~30 frames a second.
    function tick(now) {
        frame = 0;
        if (document.hidden || !view) return;
        const moving = Math.abs(target.x - current.x) > .4 || Math.abs(target.y - current.y) > .4;
        const drifting = !reducedMotion.matches && now - lastActive < IDLE_MS;
        if (now - lastFrame >= 32) {
            const dt = lastFrame ? Math.min(.1, (now - lastFrame) / 1000) : 1 / 30;
            lastFrame = now;
            if (drifting) clock += dt;
            if (moving) {
                const k = 1 - Math.pow(.8, dt * 60);
                current = { x: current.x + (target.x - current.x) * k, y: current.y + (target.y - current.y) * k };
            } else current = { ...target };
            const through = inGlass(current.x, current.y);
            const u = view.shared.uThrough;
            u.value += (through - u.value) * Math.min(1, dt * 8);
            render();
            if (!moving && !drifting && Math.abs(through - u.value) < .01) { lastFrame = 0; return; }
        }
        frame = requestAnimationFrame(tick);
    }

    function wake() {
        lastActive = performance.now();
        if (!frame && view && !document.hidden) frame = requestAnimationFrame(tick);
    }

    window.addEventListener('pointermove', event => {
        if (event.pointerType !== 'mouse' || !follows()) return;
        target = { x: event.clientX, y: event.clientY };
        wake();
    }, { passive: true });
    document.documentElement.addEventListener('pointerleave', () => {
        if (!follows()) return;
        target = { x: width * REST.x, y: height * REST.y };
        wake();
    });
    window.addEventListener('scroll', () => {
        if (view) { wake(); return; }
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => { queued = false; updatePanelGlow(); });
    }, { passive: true });
    window.addEventListener('resize', resize, { passive: true });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });
    const settle = () => { current = target = { x: width * REST.x, y: height * REST.y }; render(); wake(); };
    finePointer.addEventListener('change', settle);
    reducedMotion.addEventListener('change', settle);
    darkScheme.addEventListener('change', () => { if (view) { applyScheme(); render(); } });
    updatePanelGlow();

    function start() {
        if (!window.loadThree || !window.WebGLRenderingContext) return;
        window.loadThree().then(THREE => {
            try { view = build(THREE); } catch (error) { canvas.hidden = true; return; }
            canvas.addEventListener('webglcontextlost', event => {
                event.preventDefault();
                cancelAnimationFrame(frame);
                frame = 0;
                view = null;
                canvas.classList.remove('is-ready');
            });
            applyScheme();
            resize();
            canvas.classList.add('is-ready');
            wake();
        }).catch(() => {});
    }
    // After the page and its images: the background is a finishing touch, never a reason to wait.
    const later = () => (window.requestIdleCallback ? requestIdleCallback(start, { timeout: 1500 }) : setTimeout(start, 200));
    if (document.readyState === 'complete') later(); else window.addEventListener('load', later, { once: true });
})(typeof window !== 'undefined' ? window : globalThis);
