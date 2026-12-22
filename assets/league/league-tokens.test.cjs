// Run with: node assets/league/league-tokens.test.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { SHAPES, IDLE, settleAngle, easeOutCubic } = require('./league-tokens.js');
const close = (actual, expected, tolerance = 1e-9) => assert.ok(Math.abs(actual - expected) < tolerance, `${actual} ≈ ${expected}`);
const TAU = Math.PI * 2;

// A token settles on the resting angle nearest to where it stopped, never unwinding whole turns.
close(settleAngle(IDLE.y), IDLE.y);
close(settleAngle(IDLE.y + TAU * 3 + 0.4), IDLE.y + TAU * 3);
close(settleAngle(IDLE.y + TAU * 3 + Math.PI - 0.01), IDLE.y + TAU * 3);
close(settleAngle(IDLE.y + TAU * 3 + Math.PI + 0.01), IDLE.y + TAU * 4);
close(settleAngle(IDLE.y - TAU - 0.2), IDLE.y - TAU);
for (let a = -20; a <= 20; a += 0.37) {
    const rest = settleAngle(a);
    assert.ok(Math.abs(rest - a) <= Math.PI + 1e-9);
    close(((rest - IDLE.y) / TAU) % 1, 0, 1e-9);
}
close(easeOutCubic(0), 0);
close(easeOutCubic(1), 1);
close(easeOutCubic(-1), 0);
close(easeOutCubic(2), 1);
for (let t = 0; t < 1; t += 0.05) assert.ok(easeOutCubic(t + 0.05) > easeOutCubic(t));

// The page: four champions, each with a distinct original frame and a slot for its token.
const html = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
const popover = html.slice(html.indexOf('id="lol-popover"'), html.indexOf('</ul>', html.indexOf('id="lol-popover"')));
const links = [...popover.matchAll(/<a href="([^"]+)"[^>]*data-token-shape="([^"]+)"/g)];
assert.equal(links.length, 4);
assert.deepEqual(links.map(m => m[2]).sort(), [...SHAPES].sort());
for (const [, href] of links) assert.match(href, /^https:\/\/www\.leagueoflegends\.com\/en-us\/champions\/[a-z]+\/$/);
// Skill icons from Riot's Data Dragon CDN: Viego passive, Irelia Q, Camille R, Zed W.
const icons = [...popover.matchAll(/data-token-icon="([^"]+)"/g)].map(m => m[1]);
assert.equal(icons.length, 4);
const DD = /^https:\/\/ddragon\.leagueoflegends\.com\/cdn\/\d+\.\d+\.\d+\/img\/(passive|spell)\/[A-Za-z_]+\.png$/;
for (const icon of icons) assert.match(icon, DD);
assert.deepEqual(icons.map(u => u.split('/img/')[1]), ['passive/Viego_Passive.png', 'spell/IreliaQ.png', 'spell/CamilleR.png', 'spell/ZedW.png']);
assert.equal((popover.match(/class="lol-slot"/g) || []).length, 4);
assert.ok(popover.includes('class="lol-list'));
assert.ok(html.includes('<script defer src="assets/league/league-tokens.js"></script>'));
assert.ok(fs.existsSync(path.join(__dirname, '../travel/vendor/three.min.js')));
console.log('league tokens: ok');
