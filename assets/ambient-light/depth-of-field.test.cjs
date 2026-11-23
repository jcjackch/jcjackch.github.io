const assert = require('node:assert/strict');
const { calculate } = require('./depth-of-field.js');
const base = { focalMm:50, fNumber:2.8, focusM:2, cocMm:.03 };
const close = (actual, expected, tolerance=1e-10) => assert.ok(Math.abs(actual-expected)<tolerance, `${actual} != ${expected}`);
const result = calculate(base);
close(result.q,.06552);
close(result.nearM,1.8770177941286883);
close(result.farM,2.1402277202294324);
close(result.dofM,.26320992610074406);
close(result.dofM,result.farM-result.nearM);
close(result.hyperfocalM,29.811904761904763);

assert.ok(calculate({...base,fNumber:8}).dofM>result.dofM,'Stopping down increases DoF');
assert.ok(calculate({...base,focusM:4}).dofM>result.dofM,'Focusing farther increases DoF');
assert.ok(calculate({...base,focalMm:85}).dofM<result.dofM,'Longer focal length reduces DoF at a fixed distance');
assert.ok(calculate({...base,cocMm:.015}).dofM<result.dofM,'Stricter acceptable blur reduces DoF');

const atHyperfocal=calculate({...base,focusM:result.hyperfocalM});
close(atHyperfocal.nearM,result.hyperfocalM/2);
assert.equal(atHyperfocal.farM,Infinity);
assert.equal(atHyperfocal.dofM,Infinity);
assert.ok(Number.isFinite(calculate({...base,focusM:result.hyperfocalM*.999}).farM));
assert.equal(calculate({...base,focusM:result.hyperfocalM*1.001}).farM,Infinity);
const landscape=calculate({focalMm:35,fNumber:8,focusM:10,cocMm:.03});
close(landscape.nearM,3.387159210308024);
assert.equal(landscape.farM,Infinity);

// Cross-check against the hyperfocal form, using H-f (not H) in the numerator.
for(const focalMm of [14,35,50,200]) for(const fNumber of [1.4,2.8,8,22]) {
    const r=calculate({...base,focalMm,fNumber});
    const h=r.hyperfocalM*1000, s=2000;
    close(r.nearM,s*(h-focalMm)/(h+s-2*focalMm)/1000);
    if(s<h) close(r.farM,s*(h-focalMm)/(h-s)/1000);
    else assert.equal(r.farM,Infinity);
}
for(const key of Object.keys(base)) for(const value of [0,-1,NaN,Infinity,undefined,'50']) {
    assert.equal(calculate({...base,[key]:value}),null);
}
assert.equal(calculate({...base,focusM:.05}),null,'Object distance must exceed focal length');
assert.equal(calculate({...base,focusM:.01}),null);
assert.equal(calculate({...base,focalMm:1e200,focusM:1e300}),null,'Reject overflow');
console.log('Passed: thin-lens DoF numeric references, unit conversion, hyperfocal boundary, infinite far limit, aperture/focal-length/distance/CoC trends, invalid inputs and overflow.');
