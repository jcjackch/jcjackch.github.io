(() => {
    'use strict';

    // Approximate solar position, using NOAA's fractional-year equations.
    // Use the actual instant in UTC, independently of the viewer's time zone.
    function sunPosition(date) {
        const year = date.getUTCFullYear();
        const start = Date.UTC(year, 0, 1);
        const days = (Date.UTC(year + 1, 0, 1) - start) / 86400000;
        const elapsedDays = (date.getTime() - start) / 86400000;
        const gamma = 2 * Math.PI / days * (elapsedDays - 0.5);
        const equation = 229.18 * (0.000075 + 0.001868 * Math.cos(gamma)
            - 0.032077 * Math.sin(gamma) - 0.014615 * Math.cos(2 * gamma)
            - 0.040849 * Math.sin(2 * gamma));
        const declination = 0.006918 - 0.399912 * Math.cos(gamma) + 0.070257 * Math.sin(gamma)
            - 0.006758 * Math.cos(2 * gamma) + 0.000907 * Math.sin(2 * gamma)
            - 0.002697 * Math.cos(3 * gamma) + 0.00148 * Math.sin(3 * gamma);
        const minutes = date.getUTCHours() * 60 + date.getUTCMinutes() + date.getUTCSeconds() / 60;
        const longitude = (720 - minutes - equation) / 4;
        return { lat: declination * 180 / Math.PI, lng: ((longitude + 540) % 360) - 180 };
    }

    function geoVector(lat, lng) {
        const phi = lat * Math.PI / 180;
        const theta = lng * Math.PI / 180;
        return [Math.cos(phi) * Math.sin(theta), Math.sin(phi), Math.cos(phi) * Math.cos(theta)];
    }

    // A flight arc: points along the great circle from a to b (unit vectors), lifted above the
    // surface in proportion to the distance flown, so long trips arc higher.
    function flightArc(a, b, steps) {
        const cos = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
        const angle = Math.acos(cos);
        const lift = 0.025 + 0.22 * angle / Math.PI;
        const points = [];
        for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            let p;
            if (angle < 1e-6) p = a.slice();
            else {
                const wa = Math.sin((1 - t) * angle) / Math.sin(angle), wb = Math.sin(t * angle) / Math.sin(angle);
                p = [0, 1, 2].map(k => a[k] * wa + b[k] * wb);
            }
            const r = 1.004 + lift * Math.sin(Math.PI * t);
            points.push(p.map(v => v * r));
        }
        return points;
    }

    // CanvasTexture stores these CSS color channels without a color-space conversion.
    function colorChannels(hex) {
        return [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16) / 255);
    }

    const lived = [
        { code: 'CHN', name: 'China', lat: 35.9, lng: 104.2 },
        { code: 'USA', name: 'United States', lat: 38, lng: -97 },
        { code: 'CHE', name: 'Switzerland', lat: 46.8, lng: 8.2 },
        { code: 'DEU', name: 'Germany', lat: 51.2, lng: 10.5 },
        { code: 'TWN', name: 'Taiwan', lat: 23.7, lng: 121 }
    ];
    // Where the arcs start: Saarbrücken, home of the Max Planck Institute for Informatics.
    const home = { name: 'Saarbrücken', lat: 49.24, lng: 6.99 };
    const visited = [
        { code: 'JPN', name: 'Japan', lat: 36.2, lng: 138.3 },
        { code: 'THA', name: 'Thailand', lat: 15.9, lng: 100.9 },
        { code: 'AUS', name: 'Australia', lat: -25.3, lng: 133.8 },
        { code: 'FRA', name: 'France', lat: 46.6, lng: 2.2 },
        { code: 'ESP', name: 'Spain', lat: 40.5, lng: -3.7 },
        { code: 'AUT', name: 'Austria', lat: 47.5, lng: 14.6 },
        { code: 'ITA', name: 'Italy', lat: 42.5, lng: 12.6 },
        { code: 'HUN', name: 'Hungary', lat: 47.2, lng: 19.5 },
        { code: 'CZE', name: 'Czechia', lat: 49.8, lng: 15.5 },
        { code: 'NLD', name: 'Netherlands', lat: 52.1, lng: 5.3 },
        { code: 'PRT', name: 'Portugal', lat: 39.4, lng: -8.2 },
        { code: 'LUX', name: 'Luxembourg', lat: 49.8, lng: 6.1 }
    ];
    const livedCodes = new Set(lived.map(country => country.code));
    const visitedCodes = new Set(visited.map(country => country.code));
    const palette = {
        lived: { label: 'Warm sand', fill: '#c6ad91', stroke: '#ddd0bf', marker: '#d1bda5' },
        visited: { label: 'Dusty lavender', fill: '#baa3bd', stroke: '#d7cbd8', marker: '#c8b7ca' },
        other: { fill: '#8b927f', stroke: '#4b5448' }
    };
    function countryCategory(code) {
        return livedCodes.has(code) ? 'lived' : visitedCodes.has(code) ? 'visited' : 'other';
    }
    const popover = document.getElementById('travel-popover');
    const trigger = document.getElementById('travel-trigger');
    const container = document.getElementById('travel-globe');
    const loading = document.getElementById('travel-loading');
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const assetBase = new URL('.', document.currentScript.src);
    let globe;
    let initializing;
    let timer;
    const scripts = new Map();

    function loadScript(path) {
        if (scripts.has(path)) return scripts.get(path);
        // Every 3D piece of the page shares one copy of three.js (assets/three-loader.js).
        if (path === 'vendor/three.min.js' && window.loadThree) return window.loadThree();
        if (path === 'vendor/three.min.js' && window.THREE) return Promise.resolve();
        const promise = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = new URL(path, assetBase).href;
            const timeout = setTimeout(() => fail(), 20000);
            function fail() {
                clearTimeout(timeout);
                script.remove();
                scripts.delete(path);
                reject(new Error('Could not load ' + path));
            }
            script.onload = () => { clearTimeout(timeout); resolve(); };
            script.onerror = fail;
            document.head.appendChild(script);
        });
        scripts.set(path, promise);
        return promise;
    }

    function mapTexture(THREE, renderer) {
        const map = document.createElement('canvas');
        map.width = Math.min(4096, renderer.capabilities.maxTextureSize);
        map.height = map.width / 2;
        const ctx = map.getContext('2d');
        ctx.fillStyle = '#2d3f48';
        ctx.fillRect(0, 0, map.width, map.height);
        ctx.strokeStyle = '#3a4c55';
        ctx.lineWidth = 0.7;
        for (let lng = -180; lng <= 180; lng += 15) {
            const x = (lng + 180) / 360 * map.width;
            ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, map.height); ctx.stroke();
        }
        for (let lat = -75; lat <= 75; lat += 15) {
            const y = (90 - lat) / 180 * map.height;
            ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(map.width, y); ctx.stroke();
        }
        // Highlighted places go on top; lived places retain their warm borders.
        const paintOrder = { other: 0, visited: 1, lived: 2 };
        const features = [...window.TRAVEL_COUNTRIES].sort((a, b) =>
            paintOrder[countryCategory(a.properties.code)] - paintOrder[countryCategory(b.properties.code)]);
        for (const feature of features) {
            const category = countryCategory(feature.properties.code);
            const colors = palette[category];
            const polygons = feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
            ctx.fillStyle = colors.fill;
            ctx.strokeStyle = colors.stroke;
            ctx.lineWidth = category === 'other' ? 1 : 1.8;
            for (const polygon of polygons) {
                ctx.beginPath();
                for (const ring of polygon) {
                    ring.forEach(([lng, lat], index) => {
                        const x = (lng + 180) / 360 * map.width;
                        const y = (90 - lat) / 180 * map.height;
                        if (index === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
                    });
                    ctx.closePath();
                }
                ctx.fill('evenodd');
                ctx.stroke();
            }
        }
        const texture = new THREE.CanvasTexture(map);
        texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
        return texture;
    }

    function createGlobe() {
        const THREE = window.THREE;
        const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 30);
        const group = new THREE.Group();
        scene.add(group);
        const sun = new THREE.Vector3();
        const geometry = new THREE.SphereGeometry(1, 96, 64);
        // Align equirectangular texture longitude 0 with +Z, north with +Y.
        geometry.rotateY(-Math.PI / 2);
        const material = new THREE.ShaderMaterial({
            uniforms: {
                earthMap: { value: mapTexture(THREE, renderer) },
                sunDirection: { value: sun },
                highlightColors: {
                    value: [palette.lived.fill, palette.lived.stroke, palette.visited.fill, palette.visited.stroke]
                        .map(hex => new THREE.Vector3(...colorChannels(hex)))
                }
            },
            vertexShader: `
                varying vec2 mapUv;
                varying vec3 earthNormal;
                varying vec3 viewNormal;
                varying vec3 viewDirection;
                varying vec3 localView;
                void main() {
                    mapUv = uv;
                    earthNormal = normalize(position);
                    viewNormal = normalize(normalMatrix * normal);
                    vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
                    viewDirection = normalize(-viewPosition.xyz);
                    vec3 eye = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
                    localView = normalize(eye - position);
                    gl_Position = projectionMatrix * viewPosition;
                }`,
            fragmentShader: `
                uniform sampler2D earthMap;
                uniform vec3 sunDirection;
                uniform vec3 highlightColors[4];
                varying vec2 mapUv;
                varying vec3 earthNormal;
                varying vec3 viewNormal;
                varying vec3 viewDirection;
                varying vec3 localView;
                void main() {
                    vec3 color = texture2D(earthMap, mapUv).rgb;
                    float solar = dot(normalize(earthNormal), sunDirection);
                    float daylight = smoothstep(-0.10, 0.10, solar);
                    // Match the configured palette, not assumptions about its hues.
                    float highlightDistance = 2.0;
                    for (int i = 0; i < 4; i++) {
                        highlightDistance = min(highlightDistance, distance(color, highlightColors[i]));
                    }
                    float highlighted = 1.0 - smoothstep(0.03, 0.16, highlightDistance);
                    vec3 night = color * vec3(0.17, 0.19, 0.22);
                    night = mix(night, color * 0.60, highlighted);
                    vec3 day = color * (0.78 + 0.22 * max(solar, 0.0));
                    float rim = pow(1.0 - max(dot(normalize(viewNormal), normalize(viewDirection)), 0.0), 3.0);
                    vec3 atmosphere = vec3(0.30, 0.36, 0.40) * rim * (0.35 + 0.65 * daylight);
                    // Sunlight glints on the oceans (the map's ocean and graticule colours).
                    float ocean = 1.0 - smoothstep(0.03, 0.09, min(distance(color, vec3(0.176, 0.247, 0.282)), distance(color, vec3(0.227, 0.298, 0.333))));
                    vec3 halfway = normalize(sunDirection + normalize(localView));
                    float glint = pow(max(dot(normalize(earthNormal), halfway), 0.0), 70.0) * ocean * daylight;
                    gl_FragColor = vec4(mix(night, day, daylight) + atmosphere + vec3(1.0, 0.95, 0.86) * glint * 0.42, 1.0);
                }`
        });
        group.add(new THREE.Mesh(geometry, material));
        // Light that adds to whatever is behind it, without making the transparent canvas opaque,
        // so glows blend into the popover's own backdrop.
        const glow = {
            blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
            blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
            blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
            transparent: true, depthWrite: false
        };

        // A thin atmosphere: a soft blue halo around the limb, brighter on the sunlit side.
        const halo = new THREE.Mesh(new THREE.SphereGeometry(1.09, 72, 48), new THREE.ShaderMaterial({
            uniforms: { sunDirection: { value: sun } },
            vertexShader: `
                varying vec3 viewNormal; varying vec3 viewDirection; varying vec3 localNormal;
                void main() {
                    localNormal = normalize(position);
                    viewNormal = normalize(normalMatrix * normal);
                    vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
                    viewDirection = normalize(-viewPosition.xyz);
                    gl_Position = projectionMatrix * viewPosition;
                }`,
            fragmentShader: `
                uniform vec3 sunDirection;
                varying vec3 viewNormal; varying vec3 viewDirection; varying vec3 localNormal;
                void main() {
                    // Strongest just outside the limb, fading to nothing at the halo's own edge.
                    float d = -dot(normalize(viewNormal), normalize(viewDirection));
                    float edge = pow(smoothstep(0.0, 0.4, d), 1.6);
                    float lit = 0.25 + 0.75 * smoothstep(-0.35, 0.45, dot(localNormal, sunDirection));
                    gl_FragColor = vec4(vec3(0.5, 0.68, 0.88) * edge * lit * 0.55, 0.0);
                }`,
            side: THREE.BackSide,
            ...glow
        }));
        group.add(halo);

        // Stars on a distant sphere, turning with the globe as it is dragged.
        let seed = 9;
        const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        const starCount = 700;
        const starPositions = new Float32Array(starCount * 3), starSeeds = new Float32Array(starCount);
        for (let i = 0; i < starCount; i++) {
            const z = random() * 2 - 1, a = random() * Math.PI * 2, r = 11 + random() * 4;
            starPositions.set([Math.sqrt(1 - z * z) * Math.cos(a) * r, z * r, Math.sqrt(1 - z * z) * Math.sin(a) * r], i * 3);
            starSeeds[i] = random();
        }
        const starGeometry = new THREE.BufferGeometry();
        starGeometry.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
        starGeometry.setAttribute('seed', new THREE.BufferAttribute(starSeeds, 1));
        const time = { value: 0 }, pixelRatio = { value: renderer.getPixelRatio() };
        const stars = new THREE.Points(starGeometry, new THREE.ShaderMaterial({
            uniforms: { time, pixelRatio },
            vertexShader: `
                attribute float seed; uniform float time; uniform float pixelRatio; varying float glow;
                void main() {
                    glow = (0.35 + 0.65 * seed) * (0.75 + 0.25 * sin(time * (0.6 + seed * 1.7) + seed * 40.0));
                    gl_PointSize = (0.6 + seed * 1.3) * pixelRatio;
                    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
                }`,
            fragmentShader: `
                varying float glow;
                void main() { float r = length(gl_PointCoord - 0.5); gl_FragColor = vec4(vec3(0.93, 0.92, 0.88) * glow * smoothstep(0.5, 0.0, r), 0.0); }`,
            ...glow
        }));
        group.add(stars);

        // Flight arcs from home to every place lived in or visited, each with a pulse of light travelling along it.
        const homeVector = geoVector(home.lat, home.lng);
        const arcMaterials = [];
        [...lived, ...visited].filter(country => country.code !== 'DEU').forEach((country, index) => {
            const points = flightArc(homeVector, geoVector(country.lat, country.lng), 64).map(p => new THREE.Vector3(...p));
            const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 96, 0.0032, 5, false);
            const color = new THREE.Vector3(...colorChannels(palette[countryCategory(country.code)].marker));
            const arcMaterial = new THREE.ShaderMaterial({
                uniforms: { time, color: { value: color }, offset: { value: index * 0.137 % 1 }, speed: { value: 0.16 + (index % 5) * 0.025 } },
                vertexShader: 'varying float along; void main() { along = uv.x; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
                fragmentShader: `
                    uniform float time; uniform vec3 color; uniform float offset; uniform float speed; varying float along;
                    void main() {
                        float head = fract(time * speed + offset);
                        float behind = head - along;
                        float pulse = behind >= 0.0 ? exp(-behind * 14.0) : 0.0;
                        float ends = smoothstep(0.0, 0.06, along) * smoothstep(1.0, 0.94, along);
                        gl_FragColor = vec4(color * (0.22 + 1.1 * pulse) * ends, 0.0);
                    }`,
                ...glow
            });
            arcMaterials.push(arcMaterial);
            group.add(new THREE.Mesh(tube, arcMaterial));
        });

        // Beacons: a pulsing ring around each marker, lying flat on the surface.
        const beaconMaterial = category => new THREE.ShaderMaterial({
            uniforms: { time, color: { value: new THREE.Vector3(...colorChannels(category === 'home' ? '#f0efec' : palette[category].marker)) } },
            vertexShader: `
                attribute float phase; uniform float time; varying vec2 local; varying float wave;
                void main() {
                    local = position.xy;
                    wave = fract(time * 0.45 + phase);
                    gl_Position = projectionMatrix * modelViewMatrix * vec4(position * (0.6 + wave * 1.6), 1.0);
                }`,
            fragmentShader: `
                uniform vec3 color; varying vec2 local; varying float wave;
                void main() {
                    float r = length(local) / 0.016;
                    float ring = smoothstep(0.7, 0.86, r) * (1.0 - smoothstep(0.86, 1.0, r));
                    gl_FragColor = vec4(color * ring * (1.0 - wave) * 0.85, 0.0);
                }`,
            ...glow,
            side: THREE.DoubleSide
        });
        const beaconMaterials = { lived: beaconMaterial('lived'), visited: beaconMaterial('visited'), home: beaconMaterial('home') };
        const beaconGeometry = new THREE.PlaneGeometry(0.032, 0.032);
        for (const place of [home, ...lived.filter(country => country.code !== 'DEU'), ...visited]) {
            const geometryWithPhase = beaconGeometry.clone();
            const phase = (place.lat * 0.37 + place.lng * 0.11) % 1;
            geometryWithPhase.setAttribute('phase', new THREE.BufferAttribute(new Float32Array(4).fill(Math.abs(phase)), 1));
            const beacon = new THREE.Mesh(geometryWithPhase, beaconMaterials[place === home ? 'home' : countryCategory(place.code)]);
            const normal = new THREE.Vector3(...geoVector(place.lat, place.lng));
            beacon.position.copy(normal).multiplyScalar(1.004);
            beacon.lookAt(normal.clone().multiplyScalar(2));
            group.add(beacon);
        }
        const homeMarker = new THREE.Mesh(new THREE.SphereGeometry(0.011, 12, 8), new THREE.MeshBasicMaterial({ color: '#f0efec' }));
        homeMarker.position.fromArray(homeVector).multiplyScalar(1.008);
        group.add(homeMarker);

        const markerGeometry = new THREE.SphereGeometry(0.009, 12, 8);
        const markerMaterials = {
            lived: new THREE.MeshBasicMaterial({ color: palette.lived.marker }),
            visited: new THREE.MeshBasicMaterial({ color: palette.visited.marker })
        };
        for (const country of [...lived, ...visited]) {
            const marker = new THREE.Mesh(markerGeometry, markerMaterials[countryCategory(country.code)]);
            marker.position.fromArray(geoVector(country.lat, country.lng)).multiplyScalar(1.008);
            group.add(marker);
        }
        const canvas = renderer.domElement;
        canvas.tabIndex = 0;
        canvas.setAttribute('aria-label', `World globe. ${palette.lived.label}, lived in: ${lived.map(country => country.name).join(', ')}. ${palette.visited.label}, visited: ${visited.map(country => country.name).join(', ')}. Flight arcs lead from ${home.name} to each place. Drag or use arrow keys to rotate, scroll or use plus and minus to zoom. Escape to close.`);
        container.appendChild(canvas);
        let pitch = 28 * Math.PI / 180;
        let yaw = -25 * Math.PI / 180;
        let distance = 3.5;
        let target = { pitch, yaw, distance };
        let frame;
        let drawn = false;
        let active = false;
        let lastFrame = 0;
        let pinchDistance = 0;
        let lastTouch = -Infinity;
        const pointers = new Map();
        const IDLE_SPIN = 0.05;    // radians per second once left alone for a few seconds

        function resize() {
            const width = container.clientWidth;
            const height = container.clientHeight;
            if (!width || !height) return;
            renderer.setSize(width, height, false);
            pixelRatio.value = renderer.getPixelRatio();
            drawn = false;
            camera.aspect = width / height;
            camera.updateProjectionMatrix();
        }
        new ResizeObserver(resize).observe(container);
        resize();

        function render(now) {
            if (!active) return;
            const blend = reducedMotion.matches ? 1 : 1 - Math.exp(-Math.min(now - lastFrame, 100) / 100);
            const dt = Math.min(now - lastFrame, 100) / 1000;
            lastFrame = now;
            if (!reducedMotion.matches) {
                time.value += dt;
                // A slow turn while nobody is touching the globe.
                if (!pointers.size && now - lastTouch > 3500) target.yaw += IDLE_SPIN * dt;
            }
            pitch += (target.pitch - pitch) * blend;
            yaw += (target.yaw - yaw) * blend;
            distance += (target.distance - distance) * blend;
            group.rotation.set(pitch, yaw, 0);
            // In reduced motion nothing moves by itself, so draw only when something changed.
            if (reducedMotion.matches && drawn && !pointers.size) { frame = requestAnimationFrame(render); return; }
            drawn = true;
            // Center the globe in the compact popover.
            camera.position.set(0, 0, distance * Math.max(1, 0.96 / camera.aspect));
            renderer.render(scene, camera);
            frame = requestAnimationFrame(render);
        }
        function setActive(value) {
            active = value;
            cancelAnimationFrame(frame);
            pointers.clear();
            pinchDistance = 0;
            if (active) { drawn = false; resize(); lastFrame = performance.now(); frame = requestAnimationFrame(render); }
        }
        function zoom(delta) { target.distance = Math.max(2.15, Math.min(5, target.distance + delta)); drawn = false; lastTouch = performance.now(); }
        function action(name) {
            drawn = false;
            lastTouch = performance.now();
            if (name === 'left') target.yaw -= 0.3;
            if (name === 'right') target.yaw += 0.3;
            if (name === 'in') zoom(-0.35);
            if (name === 'out') zoom(0.35);
            if (name === 'reset') {
                target = { pitch: 28 * Math.PI / 180, yaw: -25 * Math.PI / 180, distance: 3.5 };
            }
        }
        canvas.addEventListener('pointerdown', event => {
            if (event.pointerType === 'mouse' && event.button !== 0) return;
            canvas.focus({ preventScroll: true });
            canvas.setPointerCapture(event.pointerId);
            pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
            pinchDistance = 0;
            lastTouch = performance.now();
        });
        canvas.addEventListener('pointermove', event => {
            const previous = pointers.get(event.pointerId);
            if (!previous) return;
            pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
            lastTouch = performance.now();
            drawn = false;
            if (pointers.size === 1) {
                target.yaw += (event.clientX - previous.x) * 0.006;
                target.pitch = Math.max(-1.45, Math.min(1.45, target.pitch + (event.clientY - previous.y) * 0.006));
            } else {
                const [a, b] = [...pointers.values()];
                const separation = Math.hypot(a.x - b.x, a.y - b.y);
                if (pinchDistance) zoom((pinchDistance - separation) * 0.008);
                pinchDistance = separation;
            }
        });
        function release(event) { pointers.delete(event.pointerId); pinchDistance = 0; lastTouch = performance.now(); drawn = false; }
        canvas.addEventListener('pointerup', release);
        canvas.addEventListener('pointercancel', release);
        canvas.addEventListener('lostpointercapture', release);
        canvas.addEventListener('wheel', event => {
            event.preventDefault();
            zoom(Math.sign(event.deltaY) * 0.16);
        }, { passive: false });
        canvas.addEventListener('keydown', event => {
            const actions = { ArrowLeft: 'left', ArrowRight: 'right', '+': 'in', '=': 'in', '-': 'out', Home: 'reset' };
            if (actions[event.key]) { event.preventDefault(); action(actions[event.key]); }
            if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                event.preventDefault();
                drawn = false;
                lastTouch = performance.now();
                target.pitch = Math.max(-1.45, Math.min(1.45, target.pitch + (event.key === 'ArrowUp' ? -0.2 : 0.2)));
            }
        });
        canvas.addEventListener('webglcontextlost', event => {
            event.preventDefault();
            setActive(false);
            showRetry('Reload to restore the globe', () => window.location.reload());
        });
        canvas.addEventListener('webglcontextrestored', () => {
            loading.hidden = true;
            updateTime();
            setActive(!popover.hidden && !document.hidden);
        });
        return {
            setActive,
            updateSun(position) { sun.fromArray(geoVector(position.lat, position.lng)); drawn = false; }
        };
    }

    function updateTime() {
        globe?.updateSun(sunPosition(new Date()));
    }

    function showRetry(label, retryAction) {
        loading.hidden = false;
        loading.dataset.error = '';
        loading.setAttribute('aria-label', label);
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.textContent = '↻';
        retry.setAttribute('aria-label', label);
        retry.addEventListener('click', retryAction);
        loading.replaceChildren(retry);
    }

    async function initialize() {
        if (globe) return;
        if (initializing) return initializing;
        loading.hidden = false;
        loading.replaceChildren();
        delete loading.dataset.error;
        loading.setAttribute('aria-label', 'Loading globe');
        initializing = (async () => {
            try {
                await Promise.all([loadScript('vendor/three.min.js'), loadScript('countries.js')]);
                globe = createGlobe();
                updateTime();
                loading.hidden = true;
                globe.setActive(!popover.hidden && !document.hidden);
                if (!popover.hidden && document.activeElement === trigger) container.querySelector('canvas').focus({ preventScroll: true });
            } catch (error) {
                console.warn('Travel globe could not start:', error);
                showRetry('Globe unavailable. Retry loading the globe.', initialize);
            } finally {
                initializing = null;
            }
        })();
        return initializing;
    }

    function positionPopover() {
        if (popover.hidden) return;
        const anchor = trigger.getBoundingClientRect();
        if (anchor.bottom < 0 || anchor.top > window.innerHeight) { closePopover(); return; }
        const width = popover.offsetWidth;
        const height = popover.offsetHeight;
        const left = Math.max(12, Math.min(window.innerWidth - width - 12, anchor.left + anchor.width / 2 - width / 2));
        const above = anchor.top - height - 12;
        const top = above >= 12 ? above : Math.max(12, Math.min(window.innerHeight - height - 12, anchor.bottom + 12));
        popover.style.left = `${left}px`;
        popover.style.top = `${top}px`;
    }

    function closePopover(restoreFocus = false) {
        if (popover.hidden) return;
        popover.hidden = true;
        trigger.setAttribute('aria-expanded', 'false');
        clearInterval(timer);
        globe?.setActive(false);
        if (restoreFocus) trigger.focus({ preventScroll: true });
    }

    trigger.addEventListener('click', () => {
        if (!popover.hidden) { closePopover(true); return; }
        popover.hidden = false;
        trigger.setAttribute('aria-expanded', 'true');
        positionPopover();
        updateTime();
        clearInterval(timer);
        timer = setInterval(updateTime, 30000);
        if (globe) {
            globe.setActive(!document.hidden);
            container.querySelector('canvas').focus({ preventScroll: true });
        } else initialize();
    });
    document.addEventListener('click', event => {
        if (!popover.contains(event.target) && !trigger.contains(event.target)) closePopover();
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !popover.hidden) { event.preventDefault(); closePopover(true); }
    });
    document.addEventListener('focusin', event => {
        if (!popover.contains(event.target) && event.target !== trigger) closePopover();
    });
    window.addEventListener('resize', positionPopover);
    window.addEventListener('scroll', positionPopover, { passive: true, capture: true });
    document.addEventListener('visibilitychange', () => {
        globe?.setActive(!popover.hidden && !document.hidden);
        clearInterval(timer);
        if (!popover.hidden && !document.hidden) {
            updateTime();
            timer = setInterval(updateTime, 30000);
        }
    });
})();
