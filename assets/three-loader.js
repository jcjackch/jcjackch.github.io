/* One shared copy of three.js (assets/travel/vendor/three.min.js, r160) for every 3D piece of the page:
   the background light, the photography optics, the travel globe and the champion tokens.
   window.loadThree() loads it once, on first use, and resolves with window.THREE. */
(() => {
    'use strict';
    const url = new URL('travel/vendor/three.min.js', document.currentScript.src).href;
    let pending = null;
    window.loadThree = function loadThree() {
        if (window.THREE) return Promise.resolve(window.THREE);
        if (pending) return pending;
        pending = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = url;
            script.async = true;
            const timer = setTimeout(() => fail(new Error('three.js timed out')), 20000);
            function fail(error) {
                clearTimeout(timer);
                script.remove();
                pending = null;
                reject(error);
            }
            script.onload = () => {
                clearTimeout(timer);
                if (window.THREE) resolve(window.THREE); else fail(new Error('three.js missing'));
            };
            script.onerror = () => fail(new Error('three.js failed to load'));
            document.head.appendChild(script);
        });
        return pending;
    };
})();
