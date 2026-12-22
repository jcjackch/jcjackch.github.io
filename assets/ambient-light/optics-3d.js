/* The photography popup in 3D (three.js).
   An optical bench: the potted flower, six glass elements and an iris on posts, the light cone with its
   three rays and travelling photons, and a sensor showing the projected, upside-down picture.
   Beside the controls, a viewfinder renders what this camera would actually photograph: a garden with
   the flower 2 m away, a fence and trees behind it and mountains far off, blurred per pixel by the
   thin-lens circle of confusion for the current focal length, f-number and focus distance.

   ambient-light.js owns the state and calls draw(pose) whenever the sketch changes; this file only
   draws. Bench coordinates are the SVG sketch's (x right, y down, optical axis at y = 360), turned into
   a y-up 3D world centred on the bench. three.js loads when the popup is first wanted; without WebGL
   the SVG sketch and the plain controls stay. */
((root) => {
    'use strict';

    const SENSOR_MM = { width: 36, height: 24 };
    const SUBJECT_M = 2;              // the flower's distance in the viewfinder scene; s = 2 m focuses on it
    const BENCH_CENTER = 640;

    /** Vertical field of view (degrees) of a full-frame camera with this focal length. */
    function verticalFov(focalMm) {
        return 2 * Math.atan(SENSOR_MM.height / 2 / focalMm) * 180 / Math.PI;
    }

    /** Thin-lens blur-circle diameter on the sensor (mm) for a point at depthM, focused at focusM. */
    function blurCircleMm({ focalMm, fNumber, focusM, depthM }) {
        const f = focalMm, s = focusM * 1000, d = depthM * 1000;
        if (!(s > f) || !(d > 0) || !(fNumber > 0)) return 0;
        return (f / fNumber) * f / (s - f) * Math.abs(d - s) / d;
    }

    /** SVG sketch point → bench world point (y up, centred). */
    function toBench(x, y, axisY = 360) {
        return [x - BENCH_CENTER, axisY - y];
    }

    /** Lens cross-section as [radius, axial position] pairs, front surface out to the rim, back surface in.
        Shapes follow the SVG elements: biconvex, meniscus and biconcave, 0.3× as thick as drawn. */
    function lensProfile(kind, radius, steps = 14) {
        const shapes = {
            biconvex: { front: [-9, -1.2], back: [9, 1.2] },
            meniscus: { front: [2.4, -6.6], back: [9.8, -1.2] },
            biconcave: { front: [-3.6, -7.2], back: [3.6, 7.2] }
        };
        const { front, back } = shapes[kind];
        const sag = ([center, edge], t) => center + (edge - center) * t * t;
        const points = [];
        for (let i = 0; i <= steps; i++) points.push([radius * i / steps, sag(front, i / steps)]);
        for (let i = steps; i >= 0; i--) points.push([radius * i / steps, sag(back, i / steps)]);
        return points;
    }

    const LENS_KINDS = ['biconvex', 'meniscus', 'biconcave', 'biconvex', 'meniscus', 'biconvex'];
    const api = { SENSOR_MM, SUBJECT_M, LENS_KINDS, verticalFov, blurCircleMm, toBench, lensProfile };
    if (typeof module !== 'undefined' && module.exports) { module.exports = Object.freeze(api); return; }

    const panel = document.getElementById('photography-popover');
    const sketch = document.getElementById('ambient-light');
    const trigger = document.getElementById('photography-trigger');
    const finder = document.getElementById('dof-viewfinder');
    if (!panel || !sketch || !trigger) return;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const darkScheme = window.matchMedia('(prefers-color-scheme: dark)');
    let bench = null, photo = null, starting = null, pose = null, frame = 0, lastTime = 0, clock = 0;
    let benchDirty = true, photoKey = '';

    const hex = value => [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16) / 255);
    const palette = () => darkScheme.matches ? {
        background: '#1f1e1b', rail: '#4a4741', post: '#2c2b28', ground: .5,
        rays: { upper: '#9fb8c6', lower: '#e1b778', center: '#b5b2a6' }, cone: '#f1cf93', coneOpacity: .1,
        focus: '#a8c48e', axis: '#6d6a62', glass: '#dfece8', iris: '#2b2a27', seam: '#5b5850'
    } : {
        background: '#ffffff', rail: '#d7d3c9', post: '#8d8779', ground: .11,
        rays: { upper: '#6f828d', lower: '#b48a4c', center: '#8e8b7e' }, cone: '#b9a27a', coneOpacity: .13,
        focus: '#6f8a58', axis: '#b0ab9d', glass: '#eef5f3', iris: '#3a3833', seam: '#6a665c'
    };

    // ---------- shared shapes ----------

    /** The potted flower of the SVG sketch in 3D, in sketch units (head centre 73 up, pot base 96 down). */
    function makeFlower(THREE) {
        const group = new THREE.Group();
        const sage = new THREE.MeshStandardMaterial({ color: '#7d9468', roughness: .7 });
        const stem = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CubicBezierCurve3(
            new THREE.Vector3(0, -42, 0), new THREE.Vector3(-7, -8, 2), new THREE.Vector3(10, 20, -2), new THREE.Vector3(0, 61, 0)), 24, 2.3, 8), sage);
        group.add(stem);
        const leafShape = new THREE.Shape();
        leafShape.moveTo(0, 0);
        leafShape.bezierCurveTo(8, 9, 26, 10, 31, 2);
        leafShape.bezierCurveTo(22, -5, 8, -5, 0, 0);
        const leafGeometry = new THREE.ExtrudeGeometry(leafShape, { depth: 1.2, bevelEnabled: true, bevelThickness: .6, bevelSize: .8, bevelSegments: 1, curveSegments: 10 });
        for (const [x, y, flip, tilt] of [[-2, -15, -1, .35], [1, 9, 1, -.3]]) {
            const leaf = new THREE.Mesh(leafGeometry, sage);
            leaf.position.set(x, y, 0);
            leaf.scale.set(flip, 1, 1);
            leaf.rotation.set(0, tilt, flip * .22);
            group.add(leaf);
        }
        const petalMaterial = new THREE.MeshStandardMaterial({ color: '#e9a48c', roughness: .55, side: THREE.DoubleSide });
        const petalGeometry = new THREE.SphereGeometry(1, 20, 12);
        for (let i = 0; i < 6; i++) {
            const a = i / 6 * Math.PI * 2 + .3;
            const petal = new THREE.Mesh(petalGeometry, petalMaterial);
            petal.scale.set(15, 7.5, 3.2);
            petal.position.set(Math.cos(a) * 15, 73 + Math.sin(a) * 15, 2);
            petal.rotation.set(Math.sin(a) * .35, -Math.cos(a) * .35, a);
            group.add(petal);
        }
        const heart = new THREE.Mesh(new THREE.SphereGeometry(9.5, 24, 16), new THREE.MeshStandardMaterial({ color: '#d8a038', roughness: .6 }));
        heart.position.set(0, 73, 4);
        heart.scale.z = .7;
        group.add(heart);
        const pot = new THREE.Mesh(new THREE.LatheGeometry([
            [0, -96], [19, -96], [22, -90], [25, -70], [28, -50], [30, -46], [31, -44], [29, -42], [27, -44], [0, -44]
        ].map(([r, y]) => new THREE.Vector2(r, y)), 40), new THREE.MeshStandardMaterial({ color: '#b8714a', roughness: .8 }));
        group.add(pot);
        const soil = new THREE.Mesh(new THREE.CircleGeometry(27, 32), new THREE.MeshStandardMaterial({ color: '#4a3a2c', roughness: 1 }));
        soil.rotation.x = -Math.PI / 2;
        soil.position.y = -45;
        group.add(soil);
        group.traverse(child => { if (child.isMesh) { child.castShadow = true; child.receiveShadow = true; } });
        return group;
    }

    /** A soft studio environment for reflections on the glass and metal. */
    function studio(THREE, renderer) {
        const scene = new THREE.Scene();
        const sky = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), new THREE.ShaderMaterial({
            side: THREE.BackSide,
            vertexShader: 'varying vec3 vP; void main() { vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
            fragmentShader: 'varying vec3 vP; void main() { float h = normalize(vP).y; gl_FragColor = vec4(mix(vec3(0.32, 0.3, 0.28), vec3(1.0, 0.98, 0.95), smoothstep(-0.4, 0.8, h)), 1.0); }'
        }));
        scene.add(sky);
        for (const [x, y, z, w, h, k] of [[-18, 22, 14, 26, 10, 6], [24, 10, -10, 8, 26, 3], [0, -20, 30, 30, 6, 1.5]]) {
            const box = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(k, k, k * .97), side: THREE.DoubleSide }));
            box.position.set(x, y, z);
            box.lookAt(0, 0, 0);
            scene.add(box);
        }
        const pmrem = new THREE.PMREMGenerator(renderer);
        const target = pmrem.fromScene(scene, .02);
        pmrem.dispose();
        return target.texture;
    }

    // ---------- the bench ----------

    function buildBench(THREE) {
        const canvas = document.createElement('canvas');
        canvas.className = 'optics-3d';
        canvas.setAttribute('aria-hidden', 'true');
        const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'default' });
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.05;
        const scene = new THREE.Scene();
        scene.environment = studio(THREE, renderer);
        const camera = new THREE.PerspectiveCamera(23, 1280 / 500, 40, 5000);
        camera.position.set(-430, 290, 1210);
        camera.lookAt(-10, -18, 0);

        scene.add(new THREE.HemisphereLight('#ffffff', '#b8b0a0', 1.1));
        const key = new THREE.DirectionalLight('#fff4e4', 2.2);
        key.position.set(-500, 700, 600);
        key.castShadow = true;
        key.shadow.mapSize.set(1024, 1024);
        Object.assign(key.shadow.camera, { left: -700, right: 700, top: 400, bottom: -400, near: 100, far: 2200 });
        key.shadow.radius = 6;
        key.shadow.bias = -.0008;
        scene.add(key);
        const fill = new THREE.DirectionalLight('#dfe8f0', .6);
        fill.position.set(600, 200, 400);
        scene.add(fill);

        const colors = palette();
        const metal = new THREE.MeshStandardMaterial({ color: colors.post, metalness: .75, roughness: .38 });
        const railMaterial = new THREE.MeshStandardMaterial({ color: colors.rail, metalness: .55, roughness: .35 });
        const rail = new THREE.Mesh(new THREE.BoxGeometry(1190, 10, 30), railMaterial);
        rail.position.set(-14, -178, 0);
        rail.castShadow = rail.receiveShadow = true;
        scene.add(rail);
        const ground = new THREE.Mesh(new THREE.PlaneGeometry(3000, 1600), new THREE.ShadowMaterial({ opacity: colors.ground }));
        ground.rotation.x = -Math.PI / 2;
        ground.position.y = -183;
        ground.receiveShadow = true;
        scene.add(ground);

        const flower = makeFlower(THREE);
        flower.scale.setScalar(1.8);                    // as in the sketch: the pot stands on the rail
        flower.position.set(96 - BENCH_CENTER, 0, 0);
        scene.add(flower);

        // Glass elements, each in a thin black rim on a post that rides on the rail.
        const glass = new THREE.MeshPhysicalMaterial({
            color: colors.glass, metalness: 0, roughness: .04, transmission: 1, thickness: 14, ior: 1.52,
            attenuationColor: new THREE.Color('#c9e2da'), attenuationDistance: 260, specularIntensity: 1,
            envMapIntensity: 1.25, clearcoat: .6, clearcoatRoughness: .08, transparent: false,
            depthWrite: false                     // the rays and photons stay visible through the glass
        });
        const heights = [1, .82, .9, .84, 1.04, .92];
        const elements = heights.map((h, i) => {
            const radius = 128 * h;
            const profile = lensProfile(LENS_KINDS[i], radius).map(([r, x]) => new THREE.Vector2(r, x));
            const geometry = new THREE.LatheGeometry(profile, 64);
            geometry.rotateZ(-Math.PI / 2);
            const group = new THREE.Group();
            const lens = new THREE.Mesh(geometry, glass);
            const rim = new THREE.Mesh(new THREE.TorusGeometry(radius + 1.6, 2.4, 10, 72), metal);
            rim.rotation.y = Math.PI / 2;
            const post = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.6, 173 - radius, 12), metal);
            post.position.y = -(radius + (173 - radius) / 2);
            post.castShadow = true;
            const carrier = new THREE.Mesh(new THREE.BoxGeometry(22, 8, 36), metal);
            carrier.position.y = -169;
            carrier.castShadow = true;
            group.add(lens, rim, post, carrier);
            scene.add(group);
            return group;
        });

        // The iris: a ring of blades around a seven-sided opening, rebuilt as the stop opens and closes.
        const irisGroup = new THREE.Group();
        irisGroup.position.x = 568 - BENCH_CENTER;
        const irisMaterial = new THREE.MeshStandardMaterial({ color: colors.iris, metalness: .6, roughness: .42, side: THREE.DoubleSide });
        const iris = new THREE.Mesh(new THREE.BufferGeometry(), irisMaterial);
        iris.castShadow = true;
        const seams = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: colors.seam }));
        const irisPost = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.6, 173 - 118, 12), metal);
        irisPost.position.y = -(118 + (173 - 118) / 2);
        const irisCarrier = new THREE.Mesh(new THREE.BoxGeometry(22, 8, 36), metal);
        irisCarrier.position.y = -169;
        irisGroup.add(iris, seams, irisPost, irisCarrier);
        scene.add(irisGroup);
        let irisOpening = -1;
        function shapeIris(opening) {
            if (Math.abs(opening - irisOpening) < .25) return;
            irisOpening = opening;
            const blades = 7, outer = 118;
            const spin = .4 + opening / outer * 1.1;
            const reach = opening / Math.cos(Math.PI / blades);
            const shape = new THREE.Shape();
            shape.absarc(0, 0, outer, 0, Math.PI * 2, false);
            const hole = new THREE.Path();
            for (let i = 0; i <= blades; i++) {
                const a = spin + i / blades * Math.PI * 2;
                if (i) hole.lineTo(Math.cos(a) * reach, Math.sin(a) * reach); else hole.moveTo(Math.cos(a) * reach, Math.sin(a) * reach);
            }
            shape.holes = [hole];
            iris.geometry.dispose();
            iris.geometry = new THREE.ShapeGeometry(shape, 48).rotateY(Math.PI / 2);
            const lines = [];
            for (let i = 0; i < blades; i++) {
                const a0 = spin + i / blades * Math.PI * 2;
                let prev = null;
                for (let k = 0; k <= 12; k++) {
                    const t = k / 12, r = reach + (outer - 4 - reach) * t, a = a0 + t * 1.15;
                    const p = [0.6, Math.sin(a) * r, -Math.cos(a) * r];
                    if (prev) lines.push(...prev, ...p);
                    prev = p;
                }
            }
            seams.geometry.dispose();
            seams.geometry = new THREE.BufferGeometry();
            seams.geometry.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
        }

        // The sensor: a ceramic package whose face shows the projected picture, upside down as on a real sensor.
        const sensorGroup = new THREE.Group();
        sensorGroup.position.x = 1152 - BENCH_CENTER;
        const packageMesh = new THREE.Mesh(new THREE.BoxGeometry(14, 170, 236), new THREE.MeshStandardMaterial({ color: '#2e2c29', roughness: .5, metalness: .2 }));
        packageMesh.position.x = 8;
        packageMesh.castShadow = true;
        const imageTexture = finder ? new THREE.CanvasTexture(finder) : null;
        if (imageTexture) {
            imageTexture.colorSpace = THREE.SRGBColorSpace;
            imageTexture.center.set(.5, .5);
            imageTexture.rotation = Math.PI;
        }
        const face = new THREE.Mesh(new THREE.PlaneGeometry(216, 144), new THREE.MeshBasicMaterial({ color: imageTexture ? '#ffffff' : '#30343a', map: imageTexture, toneMapped: false }));
        face.rotation.y = -Math.PI / 2;
        face.position.x = -.6;
        const sensorPost = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 173 - 85, 12), metal);
        sensorPost.position.y = -(85 + (173 - 85) / 2);
        const sensorCarrier = new THREE.Mesh(new THREE.BoxGeometry(26, 8, 40), metal);
        sensorCarrier.position.y = -169;
        sensorGroup.add(packageMesh, face, sensorPost, sensorCarrier);
        scene.add(sensorGroup);

        // Light: the cone from the last element to the focus and on to the sensor, the rays, and the focus marker.
        const coneMaterial = new THREE.MeshBasicMaterial({ color: colors.cone, transparent: true, opacity: colors.coneOpacity, side: THREE.DoubleSide, depthWrite: false, toneMapped: false });
        const cone = new THREE.Mesh(new THREE.BufferGeometry(), coneMaterial);
        cone.renderOrder = 3;
        scene.add(cone);
        const blurRing = new THREE.Mesh(new THREE.RingGeometry(.86, 1, 48).rotateY(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: colors.cone, transparent: true, opacity: .55, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }));
        blurRing.renderOrder = 4;
        scene.add(blurRing);
        const rayMaterials = {};
        const rays = {};
        for (const name of ['upper', 'lower', 'center']) {
            rayMaterials[name] = new THREE.ShaderMaterial({
                uniforms: { uColor: { value: new THREE.Color().setRGB(...hex(colors.rays[name])) }, uLength: { value: 1 }, uDash: { value: name === 'center' ? 1 : 0 } },
                vertexShader: 'varying float vAlong; void main() { vAlong = uv.x; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
                fragmentShader: `
                    uniform vec3 uColor; uniform float uLength; uniform float uDash; varying float vAlong;
                    void main() {
                        float dash = step(0.5, fract(vAlong * uLength / 16.0));
                        if (uDash > 0.5 && dash < 0.5) discard;
                        gl_FragColor = vec4(uColor, uDash > 0.5 ? 0.7 : 0.92);
                    }`,
                transparent: true,
                depthWrite: false
            });
            rays[name] = new THREE.Mesh(new THREE.BufferGeometry(), rayMaterials[name]);
            rays[name].renderOrder = 5;
            scene.add(rays[name]);
        }
        const focusMarker = new THREE.Group();
        const focusDot = new THREE.Mesh(new THREE.SphereGeometry(3.4, 16, 12), new THREE.MeshBasicMaterial({ color: colors.focus, toneMapped: false }));
        const focusPlane = new THREE.Mesh(new THREE.RingGeometry(80, 83, 72).rotateY(Math.PI / 2), new THREE.MeshBasicMaterial({ color: colors.focus, transparent: true, opacity: .45, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
        focusMarker.add(focusDot, focusPlane);
        scene.add(focusMarker);
        const axisLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-560, 0, 0), new THREE.Vector3(560, 0, 0)]),
            new THREE.LineDashedMaterial({ color: colors.axis, dashSize: 6, gapSize: 12, transparent: true, opacity: .6 }));
        axisLine.computeLineDistances();
        scene.add(axisLine);

        // Photons: two packets with short trails on each ray.
        const PHOTONS = 2, TRAIL = 6;
        const photonCount = 3 * PHOTONS * TRAIL;
        const photonGeometry = new THREE.BufferGeometry();
        photonGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(photonCount * 3), 3));
        photonGeometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(photonCount * 3), 3));
        photonGeometry.setAttribute('size', new THREE.BufferAttribute(new Float32Array(photonCount), 1));
        photonGeometry.setAttribute('alpha', new THREE.BufferAttribute(new Float32Array(photonCount), 1));
        const photons = new THREE.Points(photonGeometry, new THREE.ShaderMaterial({
            uniforms: { uScale: { value: 1 } },
            vertexShader: `
                attribute float size; attribute float alpha; attribute vec3 color;
                uniform float uScale; varying float vAlpha; varying vec3 vColor;
                void main() { vAlpha = alpha; vColor = color; vec4 v = modelViewMatrix * vec4(position, 1.0);
                    gl_PointSize = size * uScale * 1300.0 / -v.z; gl_Position = projectionMatrix * v; }`,
            fragmentShader: `
                varying float vAlpha; varying vec3 vColor;
                void main() { float r = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.0, r) * vAlpha;
                    if (a < 0.01) discard; gl_FragColor = vec4(vColor, a); }`,
            transparent: true,
            depthWrite: false
        }));
        photons.frustumCulled = false;
        photons.renderOrder = 6;
        scene.add(photons);

        return { THREE, canvas, renderer, scene, camera, elements, shapeIris, cone, blurRing, rays, rayMaterials, focusMarker,
            photons, PHOTONS, TRAIL, imageTexture, glass, railMaterial, metal, irisMaterial, seams, coneMaterial, axisLine, focusDot, focusPlane, ground, routes: null };
    }

    /** Lateral surface between two circles in planes x = const (radius 0 makes an apex). */
    function frustum(THREE, a, ra, b, rb, segments = 48) {
        const positions = [], index = [];
        for (let i = 0; i <= segments; i++) {
            const t = i / segments * Math.PI * 2, c = Math.cos(t), s = Math.sin(t);
            positions.push(a[0], a[1] + ra * c, ra * s, b[0], b[1] + rb * c, rb * s);
            if (i < segments) { const k = i * 2; index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
        }
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geometry.setIndex(index);
        return geometry;
    }

    function mergeGeometries(THREE, list) {
        const positions = [], index = [];
        let offset = 0;
        for (const g of list) {
            const p = g.getAttribute('position').array;
            positions.push(...p);
            index.push(...g.getIndex().array.map(i => i + offset));
            offset += p.length / 3;
            g.dispose();
        }
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geometry.setIndex(index);
        return geometry;
    }

    function updateBench(p) {
        const { THREE, elements, shapeIris, cone, blurRing, rays, rayMaterials, focusMarker } = bench;
        p.xs.forEach((x, i) => { elements[i].position.x = x - BENCH_CENTER; });
        shapeIris(p.opening);
        const [rearX] = toBench(p.rearX, p.axisY);
        const [focusX, focusY] = toBench(p.focusX, p.focusY, p.axisY);
        const [filmX] = toBench(p.filmX, p.axisY);
        const distance = focusX - rearX;
        const parts = [];
        if (focusX <= filmX) {
            parts.push(frustum(THREE, [rearX, 0], p.exitAperture, [focusX, focusY], 0));
            const spread = p.exitAperture * (filmX - focusX) / distance;
            const filmY = focusY + focusY * (filmX - focusX) / distance;
            if (spread > .3) parts.push(frustum(THREE, [focusX, focusY], 0, [filmX - 1, filmY], spread));
            blurRing.position.set(filmX - 1.5, filmY, 0);
            blurRing.scale.setScalar(Math.max(.01, spread));
            blurRing.visible = spread > 2;
        } else {
            const t = (filmX - rearX) / distance;
            const r = p.exitAperture * (1 - t);
            const y = focusY * t;
            parts.push(frustum(THREE, [rearX, 0], p.exitAperture, [filmX - 1, y], r));
            blurRing.position.set(filmX - 1.5, y, 0);
            blurRing.scale.setScalar(Math.max(.01, r));
            blurRing.visible = r > 2;
        }
        cone.geometry.dispose();
        cone.geometry = mergeGeometries(THREE, parts);
        bench.routes = {};
        for (const name of ['upper', 'lower', 'center']) {
            const points = p.routes[name].map(([x, y]) => new THREE.Vector3(...toBench(x, y, p.axisY), 0));
            const path = new THREE.CurvePath();
            for (let i = 1; i < points.length; i++) path.add(new THREE.LineCurve3(points[i - 1], points[i]));
            rays[name].geometry.dispose();
            rays[name].geometry = new THREE.TubeGeometry(path, 160, name === 'center' ? 1.1 : 1.5, 6, false);
            const length = path.getLength();
            rayMaterials[name].uniforms.uLength.value = length;
            bench.routes[name] = { path, length };
        }
        focusMarker.position.set(focusX, focusY, 0);
        focusMarker.children[1].position.y = -focusY;
        focusMarker.visible = focusX <= filmX + 40;
    }

    function updatePhotons() {
        const { photons, PHOTONS, TRAIL, routes, THREE } = bench;
        if (!routes) return;
        const position = photons.geometry.getAttribute('position');
        const color = photons.geometry.getAttribute('color');
        const size = photons.geometry.getAttribute('size');
        const alpha = photons.geometry.getAttribute('alpha');
        const colors = palette().rays;
        const still = reducedMotion.matches;
        let k = 0;
        const point = new THREE.Vector3();
        ['upper', 'lower', 'center'].forEach((name, r) => {
            const rgb = hex(colors[name]);
            for (let j = 0; j < PHOTONS; j++) {
                const head = ((clock / 7) + j / PHOTONS + r * .17) % 1;
                for (let t = 0; t < TRAIL; t++) {
                    const u = head - t * .012;
                    if (still || u < 0) { alpha.setX(k, 0); size.setX(k, 0); k++; continue; }
                    routes[name].path.getPointAt(Math.min(1, u), point);
                    position.setXYZ(k, point.x, point.y, point.z);
                    color.setXYZ(k, ...rgb);
                    size.setX(k, t ? 3.4 - t * .45 : 4.6);
                    alpha.setX(k, t ? .5 * (1 - t / TRAIL) : 1);
                    k++;
                }
            }
        });
        position.needsUpdate = color.needsUpdate = size.needsUpdate = alpha.needsUpdate = true;
    }

    function sizeBench() {
        const box = sketch.getBoundingClientRect();
        if (!box.width || !box.height) return false;
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        bench.renderer.setPixelRatio(ratio);
        bench.renderer.setSize(box.width, box.height, false);
        bench.camera.aspect = box.width / box.height;
        bench.camera.updateProjectionMatrix();
        bench.photons.material.uniforms.uScale.value = ratio * box.height / 500;
        return true;
    }

    function applyBenchColors() {
        const c = palette();
        const { THREE } = bench;
        bench.scene.background = new THREE.Color(c.background);
        bench.railMaterial.color.set(c.rail);
        bench.metal.color.set(c.post);
        bench.irisMaterial.color.set(c.iris);
        bench.seams.material.color.set(c.seam);
        bench.glass.color.set(c.glass);
        bench.coneMaterial.color.setRGB(...hex(c.cone));
        bench.coneMaterial.opacity = c.coneOpacity;
        bench.blurRing.material.color.setRGB(...hex(c.cone));
        bench.axisLine.material.color.set(c.axis);
        bench.focusDot.material.color.setRGB(...hex(c.focus));
        bench.focusPlane.material.color.setRGB(...hex(c.focus));
        bench.ground.material.opacity = c.ground;
        for (const name in bench.rayMaterials) bench.rayMaterials[name].uniforms.uColor.value.setRGB(...hex(c.rays[name]));
        benchDirty = true;
    }

    // ---------- the viewfinder ----------

    function buildPhoto(THREE) {
        const renderer = new THREE.WebGLRenderer({ canvas: finder, antialias: false, preserveDrawingBuffer: true, powerPreference: 'default' });
        renderer.setPixelRatio(1);
        renderer.setSize(finder.width, finder.height, false);
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.1;
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        const scene = new THREE.Scene();
        scene.fog = new THREE.Fog('#dfe3e2', 40, 330);        // haze: far hills fade toward the sky
        const camera = new THREE.PerspectiveCamera(27, finder.width / finder.height, .05, 400);
        camera.position.set(0, .62, 0);
        camera.lookAt(0, .62, -SUBJECT_M);

        const sky = new THREE.Mesh(new THREE.SphereGeometry(300, 32, 16), new THREE.ShaderMaterial({
            side: THREE.BackSide, depthWrite: false,
            vertexShader: 'varying vec3 vP; void main() { vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
            fragmentShader: `varying vec3 vP; void main() { float h = normalize(vP).y;
                vec3 c = mix(vec3(0.93, 0.86, 0.74), vec3(0.36, 0.56, 0.78), smoothstep(-0.02, 0.45, h));
                gl_FragColor = vec4(pow(c, vec3(2.2)), 1.0); }`
        }));
        scene.add(sky);
        scene.add(new THREE.HemisphereLight('#cfe2f5', '#6f7a4a', 1.2));
        const sun = new THREE.DirectionalLight('#fff0d6', 2.6);
        sun.position.set(-6, 9, 2);
        sun.target.position.set(0, 0, -4);
        sun.castShadow = true;
        sun.shadow.mapSize.set(1024, 1024);
        Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8, near: 1, far: 30 });
        sun.shadow.radius = 3;
        sun.shadow.bias = -.0005;
        scene.add(sun, sun.target);

        // A meadow with fine variation, so that blur is easy to see.
        const grassCanvas = document.createElement('canvas');
        grassCanvas.width = grassCanvas.height = 128;
        const g = grassCanvas.getContext('2d');
        g.fillStyle = '#7e9a4c';
        g.fillRect(0, 0, 128, 128);
        let seed = 11;
        const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        for (let i = 0; i < 1400; i++) {
            const tone = 80 + rand() * 70;
            g.fillStyle = `rgb(${tone * .75 | 0},${tone + 30 | 0},${tone * .45 | 0})`;
            g.fillRect(rand() * 128, rand() * 128, 1 + rand() * 2, 2 + rand() * 4);
        }
        const grass = new THREE.CanvasTexture(grassCanvas);
        grass.colorSpace = THREE.SRGBColorSpace;
        grass.wrapS = grass.wrapT = THREE.RepeatWrapping;
        grass.repeat.set(140, 140);
        grass.anisotropy = 8;
        const ground = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), new THREE.MeshStandardMaterial({ map: grass, roughness: 1 }));
        ground.rotation.x = -Math.PI / 2;
        ground.receiveShadow = true;
        scene.add(ground);

        // The flower on a tree stump, 2 m away; its head sits just above the middle of the frame.
        const k = .33 / 169;
        const flower = makeFlower(THREE);
        flower.scale.setScalar(k);
        flower.position.set(0, .32 + 96 * k, -SUBJECT_M);
        flower.traverse(child => { if (child.isMesh) child.castShadow = true; });
        scene.add(flower);
        const wood = new THREE.MeshStandardMaterial({ color: '#7a5a3c', roughness: .9 });
        const stump = new THREE.Mesh(new THREE.CylinderGeometry(.2, .24, .32, 20), wood);
        stump.position.set(0, .16, -SUBJECT_M);
        stump.castShadow = stump.receiveShadow = true;
        scene.add(stump);

        // A fence receding from near left to far, trees behind, mountains far off.
        const fenceWood = new THREE.MeshStandardMaterial({ color: '#9b7a55', roughness: .85 });
        for (let i = 0; i < 22; i++) {
            const t = i / 21, z = -1.3 - t * 16, x = -.75 - t * 2.6;
            const postMesh = new THREE.Mesh(new THREE.BoxGeometry(.07, .95, .07), fenceWood);
            postMesh.position.set(x, .475, z);
            postMesh.castShadow = true;
            scene.add(postMesh);
        }
        for (const y of [.42, .78]) {
            const railMesh = new THREE.Mesh(new THREE.BoxGeometry(.04, .06, 16.3), fenceWood);
            railMesh.position.set(-.75 - 1.3, y, -1.3 - 8);
            railMesh.rotation.y = Math.atan2(2.6, 16);
            scene.add(railMesh);
        }
        const leaves = new THREE.MeshStandardMaterial({ color: '#46683a', roughness: .9 });
        const bark = new THREE.MeshStandardMaterial({ color: '#5d4632', roughness: 1 });
        for (const [x, z, h] of [[2.2, -6, 3.2], [3.8, -9, 4.5], [-4.5, -11, 5], [1.2, -14, 4.2], [6, -16, 5.5], [-1.8, -19, 4.8], [-7, -22, 6], [4.6, -24, 5.2], [9, -12, 4.4]]) {
            const trunk = new THREE.Mesh(new THREE.CylinderGeometry(h * .025, h * .035, h * .4, 8), bark);
            trunk.position.set(x, h * .2, z);
            trunk.castShadow = true;
            scene.add(trunk);
            for (let tier = 0; tier < 3; tier++) {      // a spruce: three stacked, slightly turned tiers
                const crown = new THREE.Mesh(new THREE.ConeGeometry(h * (.25 - tier * .055), h * (.42 - tier * .06), 9), leaves);
                crown.position.set(x, h * (.42 + tier * .2), z);
                crown.rotation.y = tier * .7;
                crown.castShadow = true;
                scene.add(crown);
            }
        }
        const rock = new THREE.MeshStandardMaterial({ color: '#7f8ea0', roughness: 1, flatShading: true });
        const snow = new THREE.MeshStandardMaterial({ color: '#f4f6f8', roughness: .8, flatShading: true });
        for (const [x, z, r, h] of [[-70, -170, 60, 48], [-10, -200, 75, 62], [55, -180, 55, 44], [120, -210, 70, 52], [-140, -220, 70, 46]]) {
            const peak = new THREE.Mesh(new THREE.ConeGeometry(r, h, 6), rock);
            peak.position.set(x, h / 2 - 2, z);
            const cap = new THREE.Mesh(new THREE.ConeGeometry(r * .3, h * .3, 6), snow);
            cap.position.set(x, h * .85 - 2, z);
            scene.add(peak, cap);
        }
        // A few tufts and pebbles close to the camera, for foreground blur at short focal lengths.
        const tuft = new THREE.MeshStandardMaterial({ color: '#5f7d36', roughness: .9 });
        for (const [x, z, h] of [[-.42, -.85, .22], [-.32, -.95, .17], [.48, -1.0, .2], [.36, -.8, .16], [.12, -.9, .12]]) {
            for (let j = 0; j < 5; j++) {
                const blade = new THREE.Mesh(new THREE.ConeGeometry(.012, h * (.7 + j * .08), 4), tuft);
                blade.position.set(x + (j - 2) * .018, h * .4, z + (j % 2) * .02);
                blade.rotation.z = (j - 2) * .14;
                scene.add(blade);
            }
        }

        const target = new THREE.WebGLRenderTarget(finder.width, finder.height, { type: THREE.HalfFloatType });
        target.depthTexture = new THREE.DepthTexture(finder.width, finder.height);
        target.depthTexture.type = THREE.UnsignedIntType;
        const lens = new THREE.ShaderMaterial({
            uniforms: {
                tColor: { value: target.texture }, tDepth: { value: target.depthTexture },
                uNear: { value: camera.near }, uFar: { value: camera.far },
                uFocal: { value: 50 }, uFNumber: { value: 2.8 }, uFocus: { value: 2000 },
                uPxPerMm: { value: finder.height / SENSOR_MM.height }, uTexel: { value: new THREE.Vector2(1 / finder.width, 1 / finder.height) }
            },
            vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
            fragmentShader: `
                uniform sampler2D tColor; uniform sampler2D tDepth;
                uniform float uNear, uFar, uFocal, uFNumber, uFocus, uPxPerMm; uniform vec2 uTexel;
                varying vec2 vUv;
                const float MAX_R = 14.0;
                float distanceMm(vec2 uv) {
                    float z = texture2D(tDepth, uv).x;
                    float viewZ = (uNear * uFar) / ((uFar - uNear) * z - uFar);
                    return -viewZ * 1000.0;
                }
                // Thin-lens circle of confusion, as a radius in pixels on this frame.
                float cocRadius(vec2 uv) {
                    float d = distanceMm(uv);
                    float mm = (uFocal / uFNumber) * uFocal / (uFocus - uFocal) * abs(d - uFocus) / d;
                    return clamp(mm * uPxPerMm * 0.5, 0.0, MAX_R);
                }
                void main() {
                    float r0 = cocRadius(vUv);
                    vec3 sum = texture2D(tColor, vUv).rgb;
                    float weight = 1.0;
                    if (r0 > 0.5) {
                        for (int i = 0; i < 56; i++) {
                            float fi = float(i);
                            float rr = sqrt((fi + 0.5) / 56.0) * r0;
                            float a = fi * 2.39996323;
                            vec2 uv = vUv + vec2(cos(a), sin(a)) * rr * uTexel;
                            float ri = cocRadius(uv);
                            float w = smoothstep(rr - 1.0, rr + 0.5, max(ri, r0 * 0.35));   // a sharp neighbour does not smear into the blur
                            sum += texture2D(tColor, uv).rgb * w;
                            weight += w;
                        }
                    }
                    gl_FragColor = vec4(sum / weight, 1.0);
                    #include <tonemapping_fragment>
                    #include <colorspace_fragment>
                }`,
            depthTest: false,
            depthWrite: false
        });
        const post = new THREE.Scene();
        post.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), lens));
        const postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
        return { THREE, renderer, scene, camera, target, lens, post, postCamera };
    }

    function renderPhoto(p) {
        const key = [p.focalMm, p.fNumber, p.focusM].map(v => v.toFixed(3)).join();
        if (key === photoKey) return false;
        photoKey = key;
        const { renderer, scene, camera, target, lens, post, postCamera } = photo;
        camera.fov = verticalFov(p.focalMm);
        camera.updateProjectionMatrix();
        renderer.toneMapping = photo.THREE.NoToneMapping;
        renderer.setRenderTarget(target);
        renderer.render(scene, camera);
        renderer.setRenderTarget(null);
        renderer.toneMapping = photo.THREE.ACESFilmicToneMapping;
        Object.assign(lens.uniforms.uFocal, { value: p.focalMm });
        lens.uniforms.uFNumber.value = p.fNumber;
        lens.uniforms.uFocus.value = p.focusM * 1000;
        renderer.render(post, postCamera);
        if (bench && bench.imageTexture) bench.imageTexture.needsUpdate = true;
        return true;
    }

    // ---------- loop ----------

    function loop(time) {
        frame = 0;
        if (!bench || panel.hidden || document.hidden) { lastTime = 0; return; }
        const dt = lastTime ? Math.min(.05, (time - lastTime) / 1000) : 1 / 60;
        lastTime = time;
        if (!reducedMotion.matches) clock += dt;
        if (pose && benchDirty) { updateBench(pose); benchDirty = false; }
        if (pose && photo) renderPhoto(pose);
        updatePhotons();
        bench.renderer.render(bench.scene, bench.camera);
        if (!reducedMotion.matches || benchDirty) frame = requestAnimationFrame(loop);
    }

    function wake() {
        if (!frame && bench && !panel.hidden && !document.hidden) frame = requestAnimationFrame(loop);
    }

    function draw(next) {
        pose = next;
        benchDirty = true;
        wake();
    }

    function start() {
        if (starting) return starting;
        if (!window.loadThree || !window.WebGLRenderingContext) return (starting = Promise.resolve(false));
        starting = window.loadThree().then(THREE => {
            try {
                if (finder) photo = buildPhoto(THREE);
                bench = buildBench(THREE);
            } catch (error) {
                bench = photo = null;
                return false;
            }
            sketch.appendChild(bench.canvas);
            applyBenchColors();
            bench.canvas.addEventListener('webglcontextlost', event => {
                event.preventDefault();
                sketch.classList.remove('is-3d');
                panel.classList.remove('has-viewfinder');
                bench = null;
            });
            pose = (window.PhotographyOptics && window.PhotographyOptics.pose) || pose;
            if (!panel.hidden) show();
            return true;
        }).catch(() => false);
        return starting;
    }

    function show() {
        if (!bench) return;
        if (!sizeBench()) return;
        sketch.classList.add('is-3d');
        if (photo) panel.classList.add('has-viewfinder');
        benchDirty = true;
        photoKey = '';
        wake();
    }

    root.PhotographyOptics3D = Object.freeze({ ...api, draw });
    // Fetch three.js as soon as the visitor shows interest in the popup, then draw whenever it is open.
    trigger.addEventListener('pointerenter', start, { once: true, passive: true });
    trigger.addEventListener('focus', start, { once: true });
    new MutationObserver(() => {
        if (panel.hidden) { cancelAnimationFrame(frame); frame = 0; return; }
        start().then(ok => { if (ok) show(); });
    }).observe(panel, { attributes: true, attributeFilter: ['hidden'] });
    window.addEventListener('resize', () => { if (bench && !panel.hidden) { sizeBench(); benchDirty = true; wake(); } }, { passive: true });
    document.addEventListener('visibilitychange', wake);
    darkScheme.addEventListener('change', () => { if (bench) { applyBenchColors(); wake(); } });
    reducedMotion.addEventListener('change', wake);
})(typeof window !== 'undefined' ? window : globalThis);
