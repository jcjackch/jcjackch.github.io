/* 3D tokens for the favourite-champions list in the League of Legends popup.
   Each token is a beveled gold hexagon whose face shows the champion's skill icon (data-token-icon),
   loaded from Riot's Data Dragon CDN. If an icon can't be loaded, that face falls back to the
   champion's initial inside a simple frame (data-token-shape: ring, diamond, triangle or square).
   The tokens spin once when the popup opens and keep turning while a champion is hovered or focused. One small WebGL canvas behind the list; three.js is loaded on
   first open and shared with the travel globe. Without WebGL the plain dots stay. Reduced-motion
   visitors get the tokens held still at a slight tilt. */
((root) => {
    'use strict';

    const TAU = Math.PI * 2;
    const SHAPES = ['ring', 'diamond', 'triangle', 'square'];
    const IDLE = { x: -0.26, y: 0.38 };  // resting tilt, radians
    const RADIUS = 14, DEPTH = 3.4;      // token size in CSS pixels
    const SPIN_SPEED = 2.6;              // radians per second while hovered
    const INTRO_MS = 900, INTRO_STAGGER_MS = 90;
    const ICON_TIMEOUT_MS = 5000;
    const BLEED = 14;                    // canvas margin around the list, CSS pixels
    const ICON_HOST = 'https://ddragon.leagueoflegends.com/';

    /** The resting angle closest to `current`, so a token settles without unwinding its turns. */
    function settleAngle(current, rest = IDLE.y) {
        return rest + TAU * Math.round((current - rest) / TAU);
    }
    const easeOutCubic = t => 1 - Math.pow(1 - Math.min(Math.max(t, 0), 1), 3);

    const api = Object.freeze({ SHAPES, IDLE, ICON_HOST, settleAngle, easeOutCubic });
    if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
    root.LeagueTokens = api;

    const popover = document.getElementById('lol-popover');
    const list = popover && popover.querySelector('.lol-list');
    if (!list) return;
    const links = [...list.querySelectorAll('a[data-token-shape]')];
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const threeUrl = new URL('../travel/vendor/three.min.js', document.currentScript.src).href;
    let scene = null, starting = null, frame = 0, last = 0;

    function webglAvailable() {
        try {
            const probe = document.createElement('canvas');
            return !!(window.WebGLRenderingContext && (probe.getContext('webgl2') || probe.getContext('webgl')));
        } catch { return false; }
    }

    // three.js, shared with the globe: reuse it if present or already on its way, else load it once.
    function loadThree() {
        if (window.THREE) return Promise.resolve(window.THREE);
        if (window.loadThree) return window.loadThree();   // shared with the page's other 3D pieces
        const pending = document.querySelector('script[src*="vendor/three.min.js"]');
        return new Promise((resolve, reject) => {
            const script = pending || document.createElement('script');
            script.addEventListener('load', () => (window.THREE ? resolve(window.THREE) : reject(new Error('three.js missing'))), { once: true });
            script.addEventListener('error', () => reject(new Error('three.js failed to load')), { once: true });
            if (!pending) { script.src = threeUrl; document.head.appendChild(script); }
        });
    }

    // A skill icon from Data Dragon, CORS-enabled so WebGL may use it; null if it can't be had in time.
    function loadIcon(url) {
        if (!url || !url.startsWith(ICON_HOST)) return Promise.resolve(null);
        return new Promise(resolve => {
            const img = new Image();
            const done = value => { clearTimeout(timer); img.onload = img.onerror = null; resolve(value); };
            const timer = setTimeout(() => done(null), ICON_TIMEOUT_MS);
            img.crossOrigin = 'anonymous';
            img.decoding = 'async';
            img.onload = () => done(img.naturalWidth ? img : null);
            img.onerror = () => done(null);
            img.src = url;
        });
    }

    function hexPath(g, cx, cy, r) {
        g.beginPath();
        for (let i = 0; i < 6; i++) {
            const a = -Math.PI / 2 + i * TAU / 6;
            if (i) g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); else g.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
        }
        g.closePath();
    }

    // The face is a pointy-top hexagon filling the texture's inscribed circle.
    function iconTexture(THREE, img) {
        const size = 256, c = document.createElement('canvas');
        c.width = c.height = size;
        const g = c.getContext('2d');
        const mid = size / 2;
        g.fillStyle = '#0a1428';
        g.fillRect(0, 0, size, size);
        g.save();
        hexPath(g, mid, mid, mid - 2);
        g.clip();
        g.imageSmoothingQuality = 'high';
        const side = size * .98;
        g.drawImage(img, mid - side / 2, mid - side / 2, side, side);
        const shade = g.createRadialGradient(mid, mid * .8, size * .2, mid, mid, size * .56);
        shade.addColorStop(0, 'rgba(10, 20, 40, 0)');
        shade.addColorStop(1, 'rgba(10, 20, 40, .38)');
        g.fillStyle = shade;
        g.fillRect(0, 0, size, size);
        g.restore();
        hexPath(g, mid, mid, mid - 9);
        g.lineWidth = 7;
        g.strokeStyle = 'rgba(10, 20, 40, .85)';
        g.stroke();
        hexPath(g, mid, mid, mid - 5);
        g.lineWidth = 4;
        g.strokeStyle = '#c89b3c';
        g.stroke();
        return finishTexture(THREE, c);
    }

    function finishTexture(THREE, canvas) {
        const texture = new THREE.CanvasTexture(canvas);
        if ('SRGBColorSpace' in THREE) texture.colorSpace = THREE.SRGBColorSpace;
        texture.anisotropy = 4;
        return texture;
    }

    function faceTexture(THREE, shape, letter) {
        const size = 256, c = document.createElement('canvas');
        c.width = c.height = size;
        const g = c.getContext('2d');
        const fill = g.createRadialGradient(size * .5, size * .36, size * .04, size * .5, size * .5, size * .64);
        fill.addColorStop(0, '#1d3354');
        fill.addColorStop(1, '#0a1428');
        g.fillStyle = fill;
        g.fillRect(0, 0, size, size);
        const cx = size / 2, cy = size / 2, r = size * .36;
        g.strokeStyle = '#c89b3c';
        g.lineWidth = 10;
        g.lineJoin = 'round';
        g.beginPath();
        if (shape === 'ring') {
            g.arc(cx, cy, r, 0, TAU);
        } else if (shape === 'diamond') {
            const d = r * 1.1;
            g.moveTo(cx, cy - d); g.lineTo(cx + d, cy); g.lineTo(cx, cy + d); g.lineTo(cx - d, cy); g.closePath();
        } else if (shape === 'triangle') {
            for (let i = 0; i < 3; i++) {
                const a = -Math.PI / 2 + i * TAU / 3;
                const x = cx + Math.cos(a) * r * 1.1, y = cy + r * .22 + Math.sin(a) * r * 1.1;
                if (i) g.lineTo(x, y); else g.moveTo(x, y);
            }
            g.closePath();
        } else {
            const s = r * .8;
            g.rect(cx - s, cy - s, s * 2, s * 2);
        }
        g.stroke();
        g.fillStyle = '#f0e6d2';
        g.font = `600 ${Math.round(size * (shape === 'triangle' ? .3 : shape === 'square' ? .38 : .42))}px Newsreader, Georgia, serif`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(letter, cx, cy + size * (shape === 'triangle' ? .11 : .025));
        return finishTexture(THREE, c);
    }

    function hexagon(THREE, r) {
        const shape = new THREE.Shape();
        for (let i = 0; i < 6; i++) {
            const a = Math.PI / 6 + i * TAU / 6;
            if (i) shape.lineTo(Math.cos(a) * r, Math.sin(a) * r); else shape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        }
        shape.closePath();
        return shape;
    }

    function build(THREE, icons) {
        const canvas = document.createElement('canvas');
        canvas.className = 'lol-tokens';
        canvas.setAttribute('aria-hidden', 'true');
        let renderer;
        try {
            renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
        } catch (error) {
            canvas.remove();
            throw error;
        }
        list.prepend(canvas);
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        if ('SRGBColorSpace' in THREE) renderer.outputColorSpace = THREE.SRGBColorSpace;
        const camera = new THREE.OrthographicCamera(0, 1, 0, -1, -100, 100);
        const world = new THREE.Scene();
        world.add(new THREE.AmbientLight(0xfff6e6, .95));
        const key = new THREE.DirectionalLight(0xfff2d8, 1.9);
        key.position.set(-30, 45, 60);
        const rim = new THREE.DirectionalLight(0xdbe6ff, .5);
        rim.position.set(45, -25, 30);
        world.add(key, rim);

        const bevel = DEPTH * .35;
        const body = new THREE.ExtrudeGeometry(hexagon(THREE, RADIUS), {
            depth: DEPTH, bevelEnabled: true, bevelThickness: bevel, bevelSize: RADIUS * .09, bevelSegments: 2, curveSegments: 1
        });
        body.center();
        const gold = new THREE.MeshPhongMaterial({ color: 0xc89b3c, emissive: 0x2a1c06, specular: 0xfff0c8, shininess: 60 });
        const faceGeometry = new THREE.CircleGeometry(RADIUS * .86, 6, Math.PI / 6);
        const faceZ = DEPTH / 2 + bevel + .05;

        const tokens = links.map((link, i) => {
            const shape = link.dataset.tokenShape;
            const letter = (link.querySelector('.lol-name') || link).textContent.trim().charAt(0);
            const map = icons[i] ? iconTexture(THREE, icons[i]) : faceTexture(THREE, shape, letter);
            const material = new THREE.MeshBasicMaterial({ map });
            const group = new THREE.Group();
            const front = new THREE.Mesh(faceGeometry, material);
            front.position.z = faceZ;
            const back = new THREE.Mesh(faceGeometry, material);
            back.position.z = -faceZ;
            back.rotation.y = Math.PI;
            group.add(new THREE.Mesh(body, gold), front, back);
            group.rotation.set(IDLE.x, IDLE.y, 0);
            world.add(group);
            return { link, group, spinning: false, intro: null };
        });

        canvas.addEventListener('webglcontextlost', event => {
            event.preventDefault();
            list.classList.remove('has-tokens');
            canvas.remove();
            scene = null;
        });
        return { THREE, canvas, renderer, camera, world, tokens };
    }

    // The canvas reaches BLEED px past the list on every side, so the first and last tokens,
    // taller than a line of text, are never cut off at the list's top or bottom edge.
    function layout() {
        const box = list.getBoundingClientRect();
        const width = Math.max(1, Math.round(box.width) + 2 * BLEED), height = Math.max(1, Math.round(box.height) + 2 * BLEED);
        Object.assign(scene.canvas.style, { left: -BLEED + 'px', top: -BLEED + 'px', width: width + 'px', height: height + 'px' });
        scene.renderer.setSize(width, height, false);
        Object.assign(scene.camera, { left: 0, right: width, top: 0, bottom: -height });
        scene.camera.updateProjectionMatrix();
        for (const token of scene.tokens) {
            const slot = token.link.querySelector('.lol-slot').getBoundingClientRect();
            token.group.position.set(slot.left + slot.width / 2 - box.left + BLEED, -(slot.top + slot.height / 2 - box.top + BLEED), 0);
        }
    }

    function draw() { scene.renderer.render(scene.world, scene.camera); }

    function tick(now) {
        frame = 0;
        if (!scene || popover.classList.contains('hidden')) return;
        const dt = Math.min(.05, (now - (last || now)) / 1000);
        last = now;
        let moving = false;
        for (const token of scene.tokens) {
            const r = token.group.rotation;
            if (token.intro) {
                const t = (now - token.intro.start) / INTRO_MS;
                if (t < 0) { moving = true; continue; }
                r.y = token.intro.from + TAU * easeOutCubic(t);
                if (t >= 1) token.intro = null; else moving = true;
            } else if (token.spinning) {
                r.y += SPIN_SPEED * dt;
                moving = true;
            } else {
                const rest = settleAngle(r.y);
                const d = rest - r.y;
                if (Math.abs(d) > .002) { r.y += d * Math.min(1, dt * 9); moving = true; } else r.y = rest;
            }
        }
        draw();
        if (moving) frame = requestAnimationFrame(tick);
    }

    function animate() {
        if (!frame && scene) { last = 0; frame = requestAnimationFrame(tick); }
    }

    function opened() {
        if (!starting && !webglAvailable()) starting = Promise.resolve();   // keep the plain dots
        if (!starting) {
            starting = Promise.all([
                loadThree(),
                Promise.all(links.map(link => loadIcon(link.dataset.tokenIcon))),
                document.fonts && document.fonts.load ? document.fonts.load('600 40px Newsreader').catch(() => {}) : null
            ]).then(([THREE, icons]) => {
                scene = build(THREE, icons);
                list.classList.add('has-tokens');
            }).catch(() => { starting = null; });
        }
        starting.then(() => {
            if (!scene || popover.classList.contains('hidden')) return;
            layout();
            const now = performance.now();
            scene.tokens.forEach((token, i) => {
                token.group.rotation.y = settleAngle(token.group.rotation.y);
                token.intro = reducedMotion.matches ? null : { start: now + i * INTRO_STAGGER_MS, from: token.group.rotation.y };
            });
            draw();
            animate();
        });
    }

    links.forEach((link, i) => {
        const spin = on => {
            if (!scene || reducedMotion.matches) return;
            scene.tokens[i].spinning = on;
            animate();
        };
        link.addEventListener('pointerenter', () => spin(true));
        link.addEventListener('pointerleave', () => spin(false));
        link.addEventListener('focus', () => spin(true));
        link.addEventListener('blur', () => spin(false));
    });

    new MutationObserver(() => {
        if (!popover.classList.contains('hidden')) opened();
        else if (frame) { cancelAnimationFrame(frame); frame = 0; }
    }).observe(popover, { attributes: true, attributeFilter: ['class', 'data-below'] });
    window.addEventListener('resize', () => { if (scene && !popover.classList.contains('hidden')) { layout(); draw(); } }, { passive: true });
})(typeof window !== 'undefined' ? window : globalThis);
