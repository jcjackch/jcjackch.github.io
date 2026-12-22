// Dependency-free checks for the page as a whole: node assets/site.test.cjs
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const src = fs.readFileSync(path.join(__dirname, 'site.src.css'), 'utf8');
const built = fs.readFileSync(path.join(__dirname, 'site.css'), 'utf8');
const head = html.slice(0, html.indexOf('</head>'));

// Faster loading: prebuilt CSS instead of compiling Tailwind in every visitor's browser.
assert.ok(!html.includes('cdn.tailwindcss.com') && !html.includes('tailwind.config ='), 'No in-browser Tailwind');
assert.ok(!/<style[\s>]/.test(head), 'The page styles live in the cached stylesheet');
assert.match(html, /<link rel="stylesheet" href="assets\/site\.css">\s*<\/head>/, 'site.css comes last, so utilities win as before');
assert.ok(built.length < 60000, 'The prebuilt stylesheet stays small');
for (const cls of ['bg-paper', 'text-ink-soft', 'bg-surface\\/95', 'border-t-surface', 'bg-dot', 'bg-well', 'selection\\:bg-selection',
    'hover\\:text-trail', 'group-hover\\/ski\\:bg-slopes-bright', 'lg\\:col-span-4', 'md\\:flex-row', 'line-clamp-2', 'max-h-\\[90vh\\]']) {
    assert.ok(built.includes('.' + cls), 'site.css is missing .' + cls.replace(/\\/g, ''));
}
assert.ok(built.includes('.glass-panel') && built.includes('--c-ink'), 'The page styles are compiled in');
const config = fs.readFileSync(path.join(root, 'tailwind.config.js'), 'utf8');
assert.match(config, /'!\.\/assets\/travel\/vendor\/\*\*'/, 'three.js is not scanned for class names');

// Paper clips download and play only on screen, and stay still for reduced motion.
const videos = html.match(/<video[^>]*>/g);
assert.equal(videos.length, 6);
for (const video of videos) {
    assert.ok(!/\sautoplay[\s>]/.test(video), 'No eager autoplay');
    assert.match(video, /preload="none"/);
    assert.match(video, /data-autoplay/);
    assert.match(video, /poster="images\/web\/[^"]+\.jpg"/);
}
assert.match(html, /new IntersectionObserver\(entries => \{\s*for \(const entry of entries\) \{\s*if \(entry\.isIntersecting\) play\(entry\.target\); else entry\.target\.pause\(\);/);
assert.match(html, /still\.addEventListener\('change', watch\)/);

// Gallery strip and portraits use small copies; the lightbox still opens the full photos.
for (const name of ['st-moritz', 'zermatt', 'cologne', 'deutsche-bahn', 'tre-cime', 'venice', 'xiamen']) {
    assert.ok(html.includes(`<img src="images/web/small/${name}.jpg"`), name + ' thumbnail');
    assert.ok(html.includes(`openModal('images/web/${name}.jpg')`), name + ' full size in the lightbox');
    const small = path.join(root, 'images/web/small', name + '.jpg');
    if (fs.existsSync(small)) assert.ok(fs.statSync(small).size < 160000, name + ' thumbnail is light');
}
for (const i of [1, 2, 3]) assert.ok(html.includes(`images/web/small/profile-${i}.jpg`));

// Dark mode: system setting, one palette, readable text on the glass in both schemes.
assert.match(head, /<meta name="color-scheme" content="light dark">/);
assert.match(src, /@media \(prefers-color-scheme: dark\) \{\s*:root \{/);
const palette = scheme => {
    const block = scheme === 'dark' ? src.slice(src.indexOf('@media (prefers-color-scheme: dark)')) : src;
    const read = name => block.match(new RegExp('--c-' + name + ': (\\d+) (\\d+) (\\d+);')).slice(1).map(Number);
    const glass = block.match(/--glass: rgba\((\d+), (\d+), (\d+), (\.\d+)\);/).slice(1).map(Number);
    return { ink: read('ink'), soft: read('ink-soft'), paper: read('paper'), glass };
};
const lum = rgb => rgb.map(c => c / 255).map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4).reduce((s, c, i) => s + c * [.2126, .7152, .0722][i], 0);
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
for (const scheme of ['light', 'dark']) {
    const p = palette(scheme);
    const [r, g, b, a] = p.glass;
    const panel = p.paper.map((c, i) => c * (1 - a) + [r, g, b][i] * a);
    assert.ok(contrast(p.ink, panel) > 12, scheme + ': headings stay crisp on the glass');
    assert.ok(contrast(p.soft, panel) > 4.5, scheme + ': body text passes WCAG AA on the glass');
}
assert.ok(!/bg-white|border-t-white|\[#d6d4cc\]|\[#f3f2ee\]|\[#4f7d24\]|\[#1869bb\]/.test(html.replace(/<!--[\s\S]*?-->/g, '')),
    'No fixed light-mode colours remain in the markup');

console.log('Passed: prebuilt CSS (no in-browser Tailwind), lazy paper clips, small gallery and portrait images, dark mode palette with readable text in both schemes.');
