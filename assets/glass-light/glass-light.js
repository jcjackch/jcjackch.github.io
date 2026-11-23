/* Lamp-lit paper behind ground glass.
   The page background is warm paper; the pointer is a small lamp that warms the paper around it,
   seen softly through the glass panels, with a gentle shade toward the far edges. The panel under
   the lamp scatters its light (see .glass-panel in index.html, driven by --lx / --ly).
   One WebGL full-screen pass, redrawn only when the lamp moves. Touch screens and reduced-motion
   visitors get the same light, held still; without WebGL the plain paper colour shows. */
((root) => {
    'use strict';

    const REST = { x: .72, y: .2 };   // lamp position without a pointer, as a fraction of the viewport
    const SCALE = .75;                // canvas pixels per CSS pixel: the light is soft

    /** CSS pixel (from the top-left of the viewport) → coordinates with y up, x ∈ [-aspect, aspect], y ∈ [-1, 1]. */
    function toBox(px, py, width, height) {
        return { x: (px / width * 2 - 1) * (width / height), y: 1 - py / height * 2 };
    }

    const api = Object.freeze({ toBox });
    if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
    root.GlassLight = api;

    const canvas = document.getElementById('glass-light');
    if (!canvas) return;
    const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
    if (!gl) { canvas.hidden = true; return; }

    const VERTEX = 'attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }';
    const FRAGMENT = `
        precision highp float;
        uniform vec2 uRes;
        uniform float uAspect;
        uniform vec2 uLamp;
        const vec3 PAPER = vec3(0.922, 0.914, 0.886);   // #ebe9e2, the page colour
        const vec3 SHADE = vec3(0.180, 0.157, 0.110);   // warm dark used for shading
        const vec3 WARM = vec3(1.000, 0.965, 0.898);    // lamp light

        void main() {
            vec2 uv = gl_FragCoord.xy / uRes;
            vec2 P = vec2((uv.x * 2.0 - 1.0) * uAspect, uv.y * 2.0 - 1.0);
            vec2 off = P - uLamp;
            float r2 = dot(off, off);
            float lit = 0.6 * exp(-r2 / 0.30) + 0.4 * exp(-r2 / 2.6);  // warm spot plus a wide, faint spread
            vec3 col = mix(PAPER, SHADE, 0.075 * (1.0 - lit));        // gentle shade far from the lamp
            col = mix(col, WARM, 0.62 * lit);
            gl_FragColor = vec4(col, 1.0);
        }`;

    function shader(type, source) {
        const s = gl.createShader(type);
        gl.shaderSource(s, source);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        return s;
    }
    let program;
    try {
        program = gl.createProgram();
        gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX));
        gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAGMENT));
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    } catch (error) {
        canvas.hidden = true;
        return;
    }
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); // one covering triangle
    const at = gl.getAttribLocation(program, 'p');
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    const uRes = gl.getUniformLocation(program, 'uRes');
    const uAspect = gl.getUniformLocation(program, 'uAspect');
    const uLamp = gl.getUniformLocation(program, 'uLamp');

    const panels = [...document.querySelectorAll('.glass-panel')];
    const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const follows = () => finePointer.matches && !reducedMotion.matches;
    let width = 0, height = 0, current = null, target = null, frame = 0, queued = false;
    const restPoint = () => ({ x: width * REST.x, y: height * REST.y });

    function updatePanels() {
        for (const panel of panels) {
            const box = panel.getBoundingClientRect();
            panel.style.setProperty('--lx', (current.x - box.left).toFixed(1) + 'px');
            panel.style.setProperty('--ly', (current.y - box.top).toFixed(1) + 'px');
        }
    }

    function render() {
        const lamp = toBox(current.x, current.y, width, height);
        gl.uniform2f(uLamp, lamp.x, lamp.y);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        updatePanels();
    }

    function tick() {
        frame = 0;
        const dx = target.x - current.x, dy = target.y - current.y;
        const settled = Math.abs(dx) < .4 && Math.abs(dy) < .4;
        current = settled ? { ...target } : { x: current.x + dx * .2, y: current.y + dy * .2 };
        render();
        if (!settled) frame = requestAnimationFrame(tick);
    }

    function aim(point) {
        target = point;
        if (!follows()) { current = { ...point }; render(); return; }
        if (!frame) frame = requestAnimationFrame(tick);
    }

    function resize() {
        width = window.innerWidth;
        height = window.innerHeight;
        canvas.width = Math.max(1, Math.round(width * SCALE));
        canvas.height = Math.max(1, Math.round(height * SCALE));
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.uniform2f(uRes, canvas.width, canvas.height);
        gl.uniform1f(uAspect, width / height);
        if (!current || !follows()) current = target = restPoint();
        render();
    }

    window.addEventListener('pointermove', event => {
        if (event.pointerType === 'mouse' && follows()) aim({ x: event.clientX, y: event.clientY });
    }, { passive: true });
    document.documentElement.addEventListener('pointerleave', () => { if (follows()) aim(restPoint()); });
    // Panels move under the lamp as the page scrolls: refresh their glow.
    window.addEventListener('scroll', () => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => { queued = false; updatePanels(); });
    }, { passive: true });
    window.addEventListener('resize', resize, { passive: true });
    const settle = () => { cancelAnimationFrame(frame); frame = 0; current = target = restPoint(); render(); };
    finePointer.addEventListener('change', settle);
    reducedMotion.addEventListener('change', settle);
    canvas.addEventListener('webglcontextlost', event => { event.preventDefault(); canvas.hidden = true; });
    resize();
})(typeof window !== 'undefined' ? window : globalThis);
