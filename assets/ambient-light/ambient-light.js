(() => {
    'use strict';

    const svg = document.getElementById('focus-optics');
    const panel = document.getElementById('photography-popover');
    const trigger = document.getElementById('photography-trigger');
    const closeButton = document.getElementById('photography-close');
    const sketch = document.getElementById('ambient-light');
    if (!svg || !panel || !trigger || !closeButton || !sketch) return;
    const ids = ['axis', 'cone', 'ray-upper', 'ray-lower', 'ray-center', 'object',
        'object-drawing', 'stop', 'aperture', 'focus', 'focus-plane', 'film', 'film-frame',
        'film-border', 'film-gate-rect', 'film-image', 'film-blur', 'image-blur',
        'photon-route-upper', 'photon-route-lower', 'photon-route-center',
        ...Array.from({ length: 6 }, (_, i) => 'lens-' + (i + 1))];
    const nodes = Object.fromEntries(ids.map(id => [id, document.getElementById('optics-' + id)]));
    if (Object.values(nodes).some(node => !node)) return;

    // Shared with the 3D drawing (optics-3d.js): it renders each pose this script computes.
    const optics = window.PhotographyOptics = { pose: null };
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const mouseAvailable = window.matchMedia('(hover: hover) and (pointer: fine)');
    const canAnimate = () => !reducedMotion.matches && !document.hidden && !panel.hidden;
    const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
    const n = value => value.toFixed(2);
    const point = (x, y) => n(x) + ' ' + n(y);
    const set = (node, attrs) => Object.entries(attrs).forEach(([key, value]) =>
        node.setAttribute(key, typeof value === 'number' ? n(value) : value));

    // Fit a tight crop around the drawing, without stretching it on narrow screens.
    const sceneWidth = 1280, sceneTop = 144, sceneHeight = 416, axisY = 360;
    const objectX = 96, filmX = 1152, stopX = 568;
    const lensXs = [392, 456, 520, 616, 680, 744], rearX = lensXs[5];
    const lensHeight = 128, lensWidth = 9, subjectScale = 1.8, imageScale = .88;
    const minFocusX = 960, maxFocusX = 1241.6;
    const minOpening = lensHeight * .11, maxOpening = lensHeight * .48;
    // Focal length: a zoom from 24 to 200 mm on a logarithmic slider that snaps to the usual
    // prime lengths. The drawing is calibrated at 50 mm. A longer lens shows a larger image of
    // the flower on the film (cropped by the gate), moves the zoom groups, and needs a wider
    // opening for the same f-number, so the same defocus blurs more.
    const calibrationMm = 50, focalMin = 24, focalMax = 200;
    const focalStops = [24, 35, 50, 85, 135, 200];
    const focalInput = document.getElementById('dof-focal');
    const focalTicks = document.getElementById('dof-focal-ticks');
    const focalAt = position => focalMin * (focalMax / focalMin) ** (position / 100);
    const focalPosition = mm => 100 * Math.log(mm / focalMin) / Math.log(focalMax / focalMin);
    const snapFocal = mm => focalStops.find(stop => Math.abs(Math.log(mm / stop)) < .03) ?? Math.round(mm);
    let focalMm = calibrationMm;
    let current, target, pointer = null, gesture = null, frame = 0, lastTime = 0;

    function defaultFocus() {
        return { x: filmX, opening: lensHeight * .25, focal: focalMm };
    }

    function mapPointer() {
        // Horizontal travel changes focus depth; vertical travel opens/closes the stop.
        return {
            x: minFocusX + (maxFocusX - minFocusX) * pointer.x,
            opening: minOpening + (maxOpening - minOpening) * pointer.y,
            focal: focalMm
        };
    }

    function layout() {
        set(svg, { viewBox: '0 ' + sceneTop + ' ' + sceneWidth + ' ' + sceneHeight,
            preserveAspectRatio: 'xMidYMid meet' });
        set(nodes.axis, { d: 'M0 ' + n(axisY) + ' H' + sceneWidth });
        set(nodes.object, { transform: 'translate(' + point(objectX, axisY) + ')' });
        set(nodes['object-drawing'], { transform: 'scale(' + n(subjectScale) + ')' });

        const filmWidth = 104, filmHeight = lensHeight * 2.1, rail = filmWidth * .15;
        const inner = { x: -filmWidth / 2 + rail, y: -filmHeight / 2 + 12,
            width: filmWidth - rail * 2, height: filmHeight - 24 };
        set(nodes.film, { transform: 'translate(' + point(filmX, axisY) + ')' });
        set(nodes['film-frame'], { x: -filmWidth / 2, y: -filmHeight / 2,
            width: filmWidth, height: filmHeight });
        set(nodes['film-border'], inner);
        set(nodes['film-gate-rect'], inner);
        nodes.film.querySelectorAll('.optics-sprocket').forEach((hole, i) => {
            const side = i < 7 ? -1 : 1;
            set(hole, { x: side * (filmWidth / 2 - rail / 2) - rail * .22,
                y: -filmHeight * .42 + (i % 7) * filmHeight * .14 - 5,
                width: rail * .44, height: 10 });
        });
        set(nodes.aperture, { transform: 'translate(' + point(stopX, axisY) + ')' });

        target = pointer ? mapPointer() : defaultFocus();
        current = { ...target };
        render();
    }

    function render() {
        const focusX = current.x;
        const distance = focusX - rearX;
        const filmDistance = filmX - rearX;
        const zoom = Math.log(current.focal / calibrationMm);
        const magnification = imageScale * Math.exp(zoom * .28);
        const imageTip = 73 * magnification;
        const focusY = axisY + imageTip * distance / filmDistance;
        const travel = clamp((focusX - filmX) / sceneWidth * 90, -14, 14);
        // The focus group (elements 3-4) follows focus; the zoom groups (2 and 5) follow focal length.
        const zoomTravel = 16 * zoom / Math.log(focalMax / calibrationMm);
        const xs = lensXs.map((x, i) => x + (i === 2 || i === 3 ? travel : 0) +
            (i === 1 ? zoomTravel : i === 4 ? -zoomTravel : 0));
        const heights = [1, .82, .9, .84, 1.04, .92];
        xs.forEach((x, i) => set(nodes['lens-' + (i + 1)], {
            transform: 'translate(' + point(x, axisY) + ') scale(' +
                point(lensWidth / 30, lensHeight * heights[i] / 100) + ')'
        }));

        // Same f-number, longer lens: a wider opening (compressed, and limited by the glass).
        const opening = Math.min(current.opening * Math.exp(zoom * .5), lensHeight * .76);
        const edge = lensHeight * .9;
        const halfThickness = lensWidth * .28;
        // Edge-on stop: two vertical plates, parallel to the lenses and film.
        // Its central gap is on the optical axis, between lens elements three and four.
        set(nodes.stop, { d: 'M' + point(-halfThickness, -edge) + ' H' + n(halfThickness) +
            ' V' + n(-opening) + ' H' + n(-halfThickness) + ' Z M' + point(-halfThickness, opening) +
            ' H' + n(halfThickness) + ' V' + n(edge) + ' H' + n(-halfThickness) + ' Z' });

        const exitAperture = opening * .85;
        const routes = {};
        for (const [name, sign] of [['upper', -1], ['lower', 1], ['center', 0]]) {
            const exitY = axisY + sign * exitAperture;
            const filmY = focusY + (focusY - exitY) * (filmX - focusX) / distance;
            const points = [[objectX, axisY - 73 * subjectScale],
                [xs[0], axisY + sign * opening * 1.15],
                [xs[1], axisY + sign * opening * 1.05],
                [xs[2], axisY + sign * opening],
                [stopX, axisY + sign * opening * .9],
                [xs[3], axisY + sign * opening * .92],
                [xs[4], axisY + sign * opening * .88],
                [xs[5], exitY]];
            if (focusX <= filmX) points.push([focusX, focusY]);
            points.push([filmX, filmY]);
            routes[name] = points;
            const route = points.map((p, i) => (i ? 'L' : 'M') + point(...p)).join(' ');
            set(nodes['ray-' + name], { d: route });
            // Photons share the exact ray geometry, including a moving focus and stop.
            set(nodes['photon-route-' + name], { d: route });
        }
        set(nodes.cone, { d: 'M' + point(rearX, axisY - exitAperture) +
            ' L' + point(focusX, focusY) + ' L' + point(rearX, axisY + exitAperture) + ' Z' });
        set(nodes.focus, { transform: 'translate(' + point(focusX, focusY) + ')' });
        set(nodes['focus-plane'], { d: 'M0 ' + n(-lensHeight * .65) + ' V' + n(lensHeight * .65) });

        const confusion = exitAperture * Math.abs(filmX - focusX) / distance;
        set(nodes['film-blur'], { cx: 0, cy: imageTip, r: Math.max(1.6, confusion),
            opacity: confusion > 2 ? 1 : 0 });
        set(nodes['film-image'], { transform: 'scale(' + n(-magnification) + ')' });
        set(nodes['image-blur'], { stdDeviation: Math.min(9, confusion * .24) / magnification });
        const camera = updateDepthOfField(opening);
        optics.pose = { focusX, focusY, opening, exitAperture, confusion, magnification, imageTip, xs, heights,
            routes, objectX, stopX, filmX, rearX, axisY, lensHeight, subjectScale, ...camera };
        if (window.PhotographyOptics3D) window.PhotographyOptics3D.draw(optics.pose);
    }

    function stop() {
        cancelAnimationFrame(frame);
        frame = 0;
        lastTime = 0;
    }

    function tick(time) {
        frame = 0;
        if (!canAnimate()) return;
        const dt = lastTime ? Math.min(40, time - lastTime) : 16.7;
        lastTime = time;
        const easing = 1 - Math.exp(-dt / 80);
        current.x += (target.x - current.x) * easing;
        current.opening += (target.opening - current.opening) * easing;
        current.focal += (target.focal - current.focal) * easing;
        if (Math.hypot(target.x - current.x, target.opening - current.opening) < .2 &&
            Math.abs(target.focal - current.focal) < .05) {
            current = { ...target };
            lastTime = 0;
        } else {
            frame = requestAnimationFrame(tick);
        }
        render();
    }

    function aim(x, y) {
        if (document.hidden || panel.hidden) return;
        // Fresh bounds keep input correct after scrolling, resizing, and text wrapping.
        const bounds = sketch.getBoundingClientRect();
        if (!bounds.width || !bounds.height || x < bounds.left || x > bounds.right ||
            y < bounds.top || y > bounds.bottom) return;
        pointer = { x: clamp((x - bounds.left) / bounds.width, 0, 1),
            y: clamp((y - bounds.top) / bounds.height, 0, 1) };
        updateTarget();
    }

    function updateTarget() {
        target = mapPointer();
        if (reducedMotion.matches) {
            // An intentional tap still works, with no animated transition.
            stop();
            current = { ...target };
            render();
        } else if (!frame) {
            frame = requestAnimationFrame(tick);
        }
    }

    function reset() {
        stop();
        set(svg, { 'data-photons-paused': document.hidden || panel.hidden ? 'true' : 'false' });
        gesture = null;
        pointer = null;
        target = defaultFocus();
        current = { ...target };
        render();
    }

    const isInteractive = event => Boolean(event.target?.closest?.(
        'a, button, input, textarea, select, [role="button"], [onclick], #photography-dof'
    ));
    panel.addEventListener('pointerdown', event => {
        if (!['touch', 'pen'].includes(event.pointerType) || event.isPrimary === false ||
            document.hidden || panel.hidden || isInteractive(event)) return;
        gesture = { id: event.pointerId, x: event.clientX, y: event.clientY,
            time: event.timeStamp, moved: false };
    }, { passive: true });
    panel.addEventListener('pointermove', event => {
        if (event.pointerType === 'mouse') {
            if (mouseAvailable.matches && canAnimate() && !isInteractive(event)) aim(event.clientX, event.clientY);
        } else if (gesture?.id === event.pointerId &&
            Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > 12) {
            gesture.moved = true;
        }
    }, { passive: true });
    panel.addEventListener('pointerup', event => {
        if (!gesture || gesture.id !== event.pointerId) return;
        const tap = gesture;
        gesture = null;
        if (!tap.moved && event.timeStamp - tap.time < 600 && !isInteractive(event) &&
            Math.hypot(event.clientX - tap.x, event.clientY - tap.y) <= 12) {
            aim(event.clientX, event.clientY);
        }
    }, { passive: true });
    panel.addEventListener('pointercancel', () => { gesture = null; }, { passive: true });
    window.addEventListener('resize', () => { stop(); gesture = null; layout(); positionPopover(); }, { passive: true });
    window.addEventListener('blur', reset);
    panel.addEventListener('pointerleave', event => {
        gesture = null;
        if (event.pointerType === 'mouse') reset();
    }, { passive: true });
    document.addEventListener('visibilitychange', reset);
    reducedMotion.addEventListener('change', reset);
    mouseAvailable.addEventListener('change', reset);

    const dofFocal = document.getElementById('dof-focal-value');
    const dofAperture = document.getElementById('dof-aperture');
    const dofDistance = document.getElementById('dof-distance');
    const dofTotal = document.getElementById('dof-total');
    const dofLimits = document.getElementById('dof-limits');
    const formatDistance = value => {
        if (value === Infinity) return '∞';
        const factor = value < .01 ? 1000 : value < 1 ? 100 : 1;
        const unit = factor === 1000 ? ' mm' : factor === 100 ? ' cm' : ' m';
        return Number((value * factor).toPrecision(4)) + unit;
    };
    function updateDepthOfField(opening) {
        if (!window.PhotographyDOF || !dofAperture || !dofDistance || !dofTotal || !dofLimits) return {};
        // Equivalent thin-lens readout, calibrated to 50 mm, f/2.8 at 2 m in the
        // initial pose. The drawing is illustrative, not a scaled lens prescription.
        // N varies inversely with the drawn stop opening (relative to √f, as drawn);
        // s = f + f²/(v − f), with (v − f) proportional to the drawn image-space focus
        // distance at the 50 mm calibration, so focal length changes leave s unchanged.
        // Use the eased current pose, so numbers and rays change in the same frame.
        const focal = current.focal, cocMm = .03;
        const fNumber = 2.8 * lensHeight * .25 * Math.sqrt(focal / calibrationMm) / opening;
        const focusM = calibrationMm / 1000 + (2 - calibrationMm / 1000) *
            (filmX - rearX) / (current.x - rearX);
        const estimate = window.PhotographyDOF.calculate({ focalMm: focal, fNumber, focusM, cocMm });
        if (dofFocal) dofFocal.textContent = String(Math.round(focal));
        dofAperture.textContent = fNumber.toFixed(2);
        dofDistance.textContent = focusM.toFixed(2);
        dofTotal.textContent = formatDistance(estimate.dofM);
        dofLimits.textContent = '[' + estimate.nearM.toFixed(3) + ', ' +
            (estimate.farM === Infinity ? '∞' : estimate.farM.toFixed(3)) + '] m';
        return { focalMm: focal, fNumber, focusM, cocMm };
    }

    function positionPopover() {
        if (panel.hidden) return;
        const anchor = trigger.getBoundingClientRect();
        if (anchor.bottom < 0 || anchor.top > window.innerHeight) { closePopover(); return; }
        const bounds = panel.getBoundingClientRect();
        const width = Math.ceil(bounds.width), height = Math.ceil(bounds.height);
        const left = clamp(anchor.left + anchor.width / 2 - width / 2, 12,
            Math.max(12, window.innerWidth - width - 12));
        const above = anchor.top - height - 12;
        const top = above >= 12 ? above : clamp(anchor.bottom + 12, 12,
            Math.max(12, window.innerHeight - height - 12));
        panel.style.left = n(left) + 'px';
        panel.style.top = n(top) + 'px';
    }

    function closePopover(restoreFocus = false) {
        if (panel.hidden) return;
        panel.hidden = true;
        trigger.setAttribute('aria-expanded', 'false');
        reset();
        if (restoreFocus) trigger.focus({ preventScroll: true });
    }

    trigger.addEventListener('click', () => {
        if (!panel.hidden) { closePopover(true); return; }
        panel.hidden = false;
        trigger.setAttribute('aria-expanded', 'true');
        positionPopover();
        reset();
        if (!panel.hidden) panel.focus({ preventScroll: true });
    });
    closeButton.addEventListener('click', () => closePopover(true));
    document.addEventListener('pointerdown', event => {
        if (!panel.contains(event.target) && !trigger.contains(event.target)) closePopover();
    }, { passive: true });
    document.addEventListener('focusin', event => {
        if (!panel.contains(event.target) && event.target !== trigger) closePopover();
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !panel.hidden) { event.preventDefault(); closePopover(true); }
    });
    panel.addEventListener('keydown', event => {
        if (panel.hidden || document.hidden || isInteractive(event)) return;
        const step = { ArrowLeft:[-.04,0], ArrowRight:[.04,0], ArrowUp:[0,-.05], ArrowDown:[0,.05] }[event.key];
        if (!step) return;
        event.preventDefault();
        pointer = { x:clamp((current.x-minFocusX)/(maxFocusX-minFocusX)+step[0],0,1),
            y:clamp((current.opening-minOpening)/(maxOpening-minOpening)+step[1],0,1) };
        updateTarget();
    });
    window.addEventListener('scroll', positionPopover, { passive: true, capture: true });

    function showFocalSetting() {
        if (!focalInput) return;
        set(focalInput, { 'aria-valuetext': focalMm + ' mm' });
        focalInput.style?.setProperty?.('--fill', n(focalPosition(focalMm)) + '%');
        if (focalTicks) for (const tick of focalTicks.children) {
            tick.classList?.toggle?.('is-current', Number(tick.dataset?.focal) === focalMm);
        }
    }
    if (focalInput) {
        focalInput.value = String(Math.round(focalPosition(focalMm)));
        focalInput.addEventListener('input', () => {
            focalMm = snapFocal(focalAt(clamp(Number(focalInput.value) || 0, 0, 100)));
            showFocalSetting();
            target = { ...target, focal: focalMm };
            if (!canAnimate()) {
                stop();
                current = { ...current, focal: focalMm };
                render();
            } else if (!frame) {
                frame = requestAnimationFrame(tick);
            }
        });
        showFocalSetting();
    }
    set(svg, { 'data-photons-paused': document.hidden || panel.hidden ? 'true' : 'false' });
    layout();
})();
