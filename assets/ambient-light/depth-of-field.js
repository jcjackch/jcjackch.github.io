/* Thin-lens depth of field. All internal lengths are millimetres.
   q = N c (s - f) / f²; near = s/(1+q), far = s/(1-q).
   Algebraically equivalent to the hyperfocal-distance form with H = f²/(Nc)+f.
   Background: Jeff Conrad, An Introduction to Depth of Field (2006), pp. 3–4.
   https://www.mr-alvandi.com/downloads/large-format/an-Introduction-to-depth-of-field.pdf
   Ignores diffraction, aberrations and pupil magnification; not a macro-lens model. */
((root) => {
    'use strict';
    function calculate({ focalMm, fNumber, focusM, cocMm }) {
        if (![focalMm, fNumber, focusM, cocMm].every(value => Number.isFinite(value) && value > 0)) return null;
        const s = focusM * 1000;
        if (!Number.isFinite(s) || s <= focalMm) return null;
        const fSquared = focalMm * focalMm;
        const q = fNumber * cocMm * (s - focalMm) / fSquared;
        const hyperfocalMm = fSquared / (fNumber * cocMm) + focalMm;
        if (![fSquared, q, hyperfocalMm].every(Number.isFinite) || fSquared === 0) return null;
        const nearM = focusM / (1 + q);
        // A tiny tolerance avoids a spurious finite far limit at the hyperfocal distance.
        const unbounded = q >= 1 - 8 * Number.EPSILON;
        return {
            q,
            nearM,
            farM: unbounded ? Infinity : focusM / (1 - q),
            dofM: unbounded ? Infinity : 2 * focusM * q / ((1 - q) * (1 + q)),
            hyperfocalM: hyperfocalMm / 1000
        };
    }
    const api = Object.freeze({ calculate });
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.PhotographyDOF = api;
})(typeof window !== 'undefined' ? window : globalThis);
