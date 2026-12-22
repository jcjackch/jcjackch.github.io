const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, 'ambient-light.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, 'ambient-light.css'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');

function harness({ width = 1280, height = 720, reduced = false, mouse = true, missing = false, open = true } = {}) {
    const listeners = new Map(), options = new Map(), frames = new Map(), nodes = new Map();
    let frameId = 0, time = 0;
    const node = () => ({
        attrs: {}, children: [],
        setAttribute(name, value) { this.attrs[name] = value; },
        querySelectorAll() { return this.children; }
    });
    for (const match of html.matchAll(/id="((?:focus-optics|optics-)[^"]*)"/g)) nodes.set(match[1], node());
    nodes.get('optics-film').children = Array.from({ length: 14 }, node);
    const on = scope => (name, callback, settings) => {
        listeners.set(scope + ':' + name, callback);
        options.set(scope + ':' + name, settings);
    };
    const bounds = { left:0, top:0, width, height };
    const anchor = { left:100, top:100, width:90, height:20 };
    const panel = { ...node(), hidden:true, style:{}, addEventListener:on('panel'),
        closest:()=>null, contains:target=>target===panel || target===closeButton,
        focus:()=>{ document.activeElement=panel; },
        get offsetWidth(){return Math.min(320,window.innerWidth-24);},
        get offsetHeight(){return Math.min(249,window.innerHeight-24);},
        getBoundingClientRect:()=>({ width:panel.offsetWidth,height:panel.offsetHeight }) };
    const trigger = { ...node(),addEventListener:on('trigger'),contains:target=>target===trigger,
        focus:()=>{document.activeElement=trigger;},
        getBoundingClientRect:()=>({...anchor,bottom:anchor.top+anchor.height}) };
    const closeButton = { ...node(),addEventListener:on('close') };
    nodes.set('photography-popover',panel);
    nodes.set('photography-trigger',trigger);
    nodes.set('photography-close',closeButton);
    nodes.set('ambient-light',{getBoundingClientRect:()=>({
        ...bounds,right:bounds.left+bounds.width,bottom:bounds.top+bounds.height
    })});
    for (const id of ['dof-aperture','dof-distance','dof-total','dof-limits','dof-focal-value']) {
        nodes.set(id,{...node(),textContent:''});
    }
    const fill = {};
    nodes.set('dof-focal',{...node(),value:'35',addEventListener:on('focal'),
        style:{setProperty:(name,value)=>{fill[name]=value;}},fill});
    const reducedMotion = { matches: reduced, addEventListener: on('reduced') };
    const mouseAvailable = { matches: mouse, addEventListener: on('mouse') };
    const document = {
        hidden: false, getElementById: id => missing ? null : nodes.get(id),
        documentElement: { addEventListener: on('root') }, addEventListener: on('document')
    };
    const window = {
        innerWidth: width, innerHeight: height,
        PhotographyDOF:require('./depth-of-field.js'),
        matchMedia: query => query.includes('reduced-motion') ? reducedMotion : mouseAvailable,
        addEventListener: on('window')
    };
    vm.runInNewContext(source, {
        document, window,
        requestAnimationFrame: callback => { frames.set(++frameId, callback); return frameId; },
        cancelAnimationFrame: id => frames.delete(id)
    });
    const fire = (name, event = {}) => listeners.get(name)?.(event);
    if(open && !missing) fire('trigger:click');
    const event = (x, y, extra = {}) => ({ clientX:x, clientY:y, pointerType:'touch',
        pointerId:1, isPrimary:true, timeStamp:time, target:{ closest:()=>null }, ...extra });
    const move = (x, y, pointerType = 'mouse') => fire('panel:pointermove', event(x,y,{pointerType}));
    function tap(x,y,extra = {}) {
        fire('panel:pointerdown',event(x,y,extra));
        time += 80;
        fire('panel:pointerup',event(x,y,extra));
    }
    function stepFrame() {
        const callbacks = [...frames.values()];
        frames.clear(); time += 16.7;
        callbacks.forEach(callback => callback(time));
    }
    function settle() {
        let count = 0;
        while (frames.size && count++ < 100) {
            stepFrame();
        }
        assert.equal(frames.size, 0, 'No animation after focus settles');
        for (const element of nodes.values()) {
            for (const value of Object.values(element.attrs || {})) assert.ok(!/NaN|Infinity/.test(value));
        }
    }
    const attr = (id, name) => nodes.get('optics-' + id).attrs[name];
    const position = id => attr(id, 'transform').match(/translate\(([-\d.]+) ([-\d.]+)\)/).slice(1).map(Number);
    const ray = id => [...attr('ray-' + id, 'd').matchAll(/[ML]([-\d.]+) ([-\d.]+)/g)].map(m => m.slice(1).map(Number));
    return {nodes,frames,move,tap,event,fire,stepFrame,settle,attr,position,ray,document,window,
        options,reducedMotion,mouseAvailable,bounds,panel,trigger,closeButton,anchor};
}

function verifyRays(scene) {
    verifyReadout(scene);
    const focus = scene.position('focus'), film = scene.position('film'), object = scene.position('object');
    for (const name of ['upper','center','lower']) {
        assert.equal(scene.attr('photon-route-' + name,'d'),scene.attr('ray-' + name,'d'), 'Photons follow the current light path exactly');
        const points = scene.ray(name), rear = points[7], end = points.at(-1);
        assert.equal(points[0][0],object[0], 'Rays begin at the flower left of the lenses');
        assert.ok(points[0][1] < object[1], 'The flower head starts above the axis');
        assert.equal(end[0],film[0], 'Light paths terminate at the vertical film plane');
        const blades = scene.attr('stop','d').match(/ V([-\d.]+)/);
        const opening = -Number(blades[1]);
        assert.equal(points[4][0],scene.position('aperture')[0]);
        assert.ok(Math.abs(points[4][1]-object[1])<opening, 'Every ray passes inside the stop opening');
        const cross = (focus[0]-rear[0])*(end[1]-rear[1])-(focus[1]-rear[1])*(end[0]-rear[0]);
        assert.ok(Math.abs(cross)<20, 'All emerging rays share a focal point');
    }
    assert.ok(focus[1]>object[1], 'The projected flower head is inverted below the axis');
}
function readoutMetres(scene) {
    const [value,unit]=scene.nodes.get('dof-total').textContent.split(' ');
    return Number(value)*({mm:.001,cm:.01,m:1}[unit]);
}
function verifyReadout(scene) {
    const opening=-Number(scene.attr('stop','d').match(/ V([-\d.]+)/)[1]);
    const focalMm=Number(scene.nodes.get('dof-focal-value').textContent);
    const fNumber=2.8*32*Math.sqrt(focalMm/50)/opening;
    const focusM=.05+1.95*408/(scene.position('focus')[0]-744);
    const estimate=require('./depth-of-field.js').calculate({focalMm,fNumber,focusM,cocMm:.03});
    assert.ok(Math.abs(Number(scene.nodes.get('dof-aperture').textContent)-fNumber)<.008,
        'F-number follows the drawn stop, including intermediate animation frames');
    assert.ok(Math.abs(Number(scene.nodes.get('dof-distance').textContent)-focusM)<.006,
        'Distance follows the drawn focus plane');
    if (estimate.farM===Infinity) {
        // Focused beyond the hyperfocal distance (reachable with a wide lens): everything to infinity is sharp.
        assert.equal(scene.nodes.get('dof-total').textContent,'∞');
        const limits=scene.nodes.get('dof-limits').textContent.match(/\[([\d.]+), ∞\] m/);
        assert.ok(limits);
        assert.ok(Math.abs(Number(limits[1])-estimate.nearM)<.001);
        return;
    }
    assert.ok(Math.abs(readoutMetres(scene)/estimate.dofM-1)<.002,
        'Displayed estimate is calculated from the current pose, not the pointer target');
    const limits=scene.nodes.get('dof-limits').textContent.match(/\[([\d.]+), ([\d.]+)\] m/);
    assert.ok(limits);
    assert.ok(Math.abs(Number(limits[1])-estimate.nearM)<.001);
    // Near the hyperfocal distance the far limit grows steeply, so compare it relatively there.
    assert.ok(Math.abs(Number(limits[2])-estimate.farM)<Math.max(.001,estimate.farM*.002));
}
const scene = harness();
assert.equal(scene.frames.size,0);
assert.deepEqual(scene.position('object'),[96,360]);
assert.equal(scene.attr('object-drawing','transform'),'scale(1.80)','The flower is larger within the tighter composition');
// Conservative shape bounds include the flower's control points and pot.
assert.ok(360-115*1.8>144 && 360+96*1.8<560,'The enlarged flower fits vertically');
assert.ok(96-48*1.8>0,'The enlarged flower fits horizontally');
assert.deepEqual(scene.position('film'),[1152,360]);
assert.deepEqual(scene.position('aperture'),[568,360]);
assert.deepEqual(scene.position('lens-1'),[392,360]);
assert.deepEqual(scene.position('lens-6'),[744,360]);
assert.match(scene.attr('lens-1','transform'),/scale\(0.30 1.28\)/, 'Lenses are 256px tall and 18px wide in the desktop design');
assert.ok(scene.position('lens-6')[0]-scene.position('lens-1')[0]<360, 'The lens assembly stays compact');
assert.ok(!scene.attr('lens-1','transform').includes('rotate'));
assert.ok(scene.position('aperture')[0]>scene.position('lens-3')[0]);
assert.ok(scene.position('aperture')[0]<scene.position('lens-4')[0]);
assert.match(scene.attr('stop','d'),/^M-2.52 -115.20 H2.52 V-32.00 H-2.52 Z M-2.52 32.00 H2.52 V115.20/, 'Stop consists of vertical plates parallel to the lenses');
assert.equal(Number(scene.attr('image-blur','stdDeviation')),0);
assert.match(scene.attr('film-image','transform'),/scale\(-[\d.]+\)/);
const originalLens = scene.attr('lens-3','transform');
scene.move(800,200);
scene.move(900,250);
assert.equal(scene.frames.size,1);
scene.settle();
assert.notEqual(scene.attr('lens-3','transform'),originalLens);
assert.ok(Number(scene.attr('image-blur','stdDeviation'))>0);
verifyRays(scene);
scene.move(200,0); scene.settle();
const stoppedDown = Number(scene.attr('film-blur','r'));
scene.move(200,720); scene.settle();
assert.ok(Number(scene.attr('film-blur','r'))>stoppedDown, 'Vertical movement controls aperture');
scene.move(1280,400); scene.settle();
assert.ok(scene.position('focus')[0]>scene.position('film')[0], 'Focus can move beyond the film');
verifyRays(scene);
scene.move((1152-960)/(1241.6-960)*1280,360); scene.settle();
assert.equal(Number(scene.attr('image-blur','stdDeviation')),0, 'Horizontal motion can focus exactly on the film');

// Touch and pen can deliberately refocus without stealing scroll gestures or clicks.
const touch = harness({width:390,height:844,mouse:false});
touch.move(200,250);
assert.equal(touch.frames.size,0,'A coarse-pointer device does not respond to mouse hover');
touch.tap(200,250);
assert.equal(touch.frames.size,1,'A phone tap starts refocusing');
touch.settle();
assert.ok(Number(touch.attr('image-blur','stdDeviation'))>0);
verifyRays(touch);
const heldFocus = touch.attr('focus','transform');
touch.fire('panel:pointerleave',{pointerType:'touch'});
assert.equal(touch.attr('focus','transform'),heldFocus,'A touch leaving the screen does not undo the tap');
touch.fire('panel:pointerdown',touch.event(50,60));
touch.fire('panel:pointermove',touch.event(50,120));
touch.fire('panel:pointerup',touch.event(50,60));
assert.equal(touch.frames.size,0,'A scrolling gesture is ignored even if it returns to its starting point');
touch.fire('panel:pointerdown',touch.event(40,40));
touch.fire('panel:pointercancel');
touch.fire('panel:pointerup',touch.event(40,40));
assert.equal(touch.frames.size,0);
touch.tap(50,60,{target:{closest:()=>({})}});
assert.equal(touch.frames.size,0,'Links, buttons, galleries and dialogs keep their own interaction');
touch.tap(50,60,{isPrimary:false});
assert.equal(touch.frames.size,0,'Secondary touches do not start gestures');
touch.fire('panel:pointerdown',touch.event(50,60,{timeStamp:0}));
touch.fire('panel:pointerup',touch.event(50,60,{timeStamp:700}));
assert.equal(touch.frames.size,0,'Long press does not refocus');
touch.tap(300,500,{pointerType:'pen'});
touch.settle();
assert.notEqual(touch.attr('focus','transform'),heldFocus,'Pen taps also work');
for (const type of ['pointerdown','pointermove','pointerup','pointercancel']) {
    assert.equal(touch.options.get('panel:'+type).passive,true);
}
assert.ok(!source.includes('setPointerCapture'));
assert.ok(!css.includes('touch-action: none'));

scene.fire('panel:pointerleave',{pointerType:'mouse'});
assert.equal(Number(scene.attr('image-blur','stdDeviation')),0);
scene.move(900,200);
scene.document.hidden=true;
scene.fire('document:visibilitychange');
assert.equal(scene.frames.size,0);
assert.equal(scene.nodes.get('focus-optics').attrs['data-photons-paused'],'true','Photon CSS animations pause in hidden tabs');
scene.document.hidden=false;
scene.fire('document:visibilitychange');
assert.equal(scene.nodes.get('focus-optics').attrs['data-photons-paused'],'false','Photons resume when the page is visible');
scene.move(800,300);
scene.fire('window:blur');
assert.equal(scene.frames.size,0);
scene.move(800,300);
scene.reducedMotion.matches=true;
scene.fire('reduced:change');
assert.equal(scene.frames.size,0);
scene.move(800,300);
assert.equal(scene.frames.size,0,'Reduced motion disables automatic pointer-following');
scene.tap(800,300);
assert.equal(scene.frames.size,0,'An intentional reduced-motion tap updates without animation');
assert.ok(Number(scene.attr('image-blur','stdDeviation'))>0);
const absent = harness({missing:true});
absent.move(100,100); absent.tap(100,100);
assert.equal(absent.frames.size,0);

const responsive = harness();
for (const [width,height] of [[240,240],[320,568],[390,844],[844,390],[768,1024],[1024,768],[1920,1080]]) {
    responsive.window.innerWidth=width;
    responsive.window.innerHeight=height;
    responsive.bounds.width=width;
    responsive.bounds.height=height;
    responsive.fire('window:resize');
    assert.equal(responsive.nodes.get('focus-optics').attrs.viewBox,'0 144 1280 416');
    assert.equal(responsive.nodes.get('focus-optics').attrs.preserveAspectRatio,'xMidYMid meet');
    assert.deepEqual(responsive.position('object'),[96,360]);
    assert.deepEqual(responsive.position('film'),[1152,360]);
    assert.equal(responsive.attr('lens-1','transform'),scene.attr('lens-1','transform'), 'Viewport changes never distort lens proportions');
    for (const [x,y] of [[0,0],[width/2,height/2],[width,height]]) {
        responsive.move(x,y); responsive.settle();
        const focus=responsive.position('focus');
        assert.ok(focus[0]>=960 && focus[0]<=1241.6);
        assert.ok(focus[1]>360 && focus[1]+128*.65<560,'The focus plane stays inside the crop');
        const scale=Math.min(width/1280,height/416);
        const screenX=(width-1280*scale)/2+focus[0]*scale;
        const screenY=(height-416*scale)/2+(focus[1]-144)*scale;
        assert.ok(screenX>0 && screenX<width && screenY>0 && screenY<height);
        verifyRays(responsive);
    }
}
assert.match(css,/pointer-events: none/);
assert.match(css,/#ambient-light\s*\{\s*position: relative;/);
assert.match(css,/aspect-ratio: 1280 \/ 500;/,'The viewport leaves room for the 3D bench; the SVG fallback is centred in it');
assert.match(css,/\.dof-equation \{ display: flex; justify-content: center; align-items: center; gap: 24px;/,
    'Both equations stay side by side as one centered group');
assert.match(html,/id="focus-optics"[^>]*viewBox="0 144 1280 416"/,'The initial viewBox matches the runtime crop');
assert.match(css,/\.photography-popover\s*\{\s*position: fixed;/);
assert.match(css,/width: min\(440px, calc\(100vw - 24px\)\)/);
assert.match(css,/\.photography-popover\[hidden\] \{ display: none; \}/);
assert.ok(!css.includes('#about'), 'Biography no longer has optics-related styling');
const aboutMarkup=html.slice(html.indexOf('<section id="about"'),html.indexOf('</section>',html.indexOf('<section id="about"')));
assert.ok(!aboutMarkup.includes('id="ambient-light"') && !aboutMarkup.includes('id="focus-optics"'), 'Biography is clear');
assert.match(html,/id="photography-trigger"[^>]*aria-controls="photography-popover"[^>]*>photography<\/button>/);
assert.match(html,/id="photography-popover"[^>]*role="dialog"[^>]*hidden>/);
assert.ok(html.indexOf('id="ambient-light"')>html.indexOf('id="photography-popover"'));
assert.equal((html.match(/id="ambient-light"/g)||[]).length,1);
const scoped=harness({width:900,height:366});
scoped.bounds.left=348; scoped.bounds.top=48;
scoped.fire('window:pointermove',scoped.event(700,200,{pointerType:'mouse'}));
assert.equal(scoped.frames.size,0,'No page-wide pointer listener remains');
scoped.move(100,100);
assert.equal(scoped.frames.size,0,'Out-of-panel positions cannot change focus');
scoped.move(348+900*(1152-960)/(1241.6-960),48+183);
scoped.settle();
assert.equal(Number(scoped.attr('image-blur','stdDeviation')),0,'Mouse positions are normalized to the popup');
scoped.bounds.top=-120;
scoped.move(348+450,-120+183);
scoped.settle();
assert.equal(scoped.position('focus')[0],1100.8,'The interaction remains correct after scrolling');
scoped.fire('panel:pointerleave',{pointerType:'mouse'});
assert.equal(Number(scoped.attr('image-blur','stdDeviation')),0,'Leaving the popup restores the initial focus');
const popup=harness({width:390,height:844,open:false});
assert.equal(popup.panel.hidden,true);
assert.equal(popup.nodes.get('focus-optics').attrs['data-photons-paused'],'true');
popup.move(100,100); popup.tap(100,100);
assert.equal(popup.frames.size,0,'A closed popup is idle');
popup.fire('trigger:click');
assert.equal(popup.panel.hidden,false);
assert.equal(popup.trigger.attrs['aria-expanded'],'true');
assert.equal(popup.document.activeElement,popup.panel);
assert.equal(popup.nodes.get('focus-optics').attrs['data-photons-paused'],'false');
assert.ok(parseFloat(popup.panel.style.left)>=12);
assert.ok(parseFloat(popup.panel.style.left)+popup.panel.offsetWidth<=378);
assert.ok(parseFloat(popup.panel.style.top)>=12);
popup.fire('panel:keydown',{key:'ArrowLeft',target:popup.panel,preventDefault(){}});
popup.settle();
assert.ok(popup.position('focus')[0]<1152,'Keyboard controls focus');
const keyboardStop=popup.attr('stop','d');
popup.fire('panel:keydown',{key:'ArrowDown',target:popup.panel,preventDefault(){}});
popup.settle();
assert.notEqual(popup.attr('stop','d'),keyboardStop,'Keyboard controls aperture');
popup.fire('document:pointerdown',{target:popup.panel});
assert.equal(popup.panel.hidden,false,'Clicking the drawing keeps the popup open');
popup.fire('document:keydown',{key:'Escape',preventDefault(){}});
assert.equal(popup.panel.hidden,true);
assert.equal(popup.trigger.attrs['aria-expanded'],'false');
assert.equal(popup.document.activeElement,popup.trigger,'Escape restores trigger focus');
assert.equal(popup.nodes.get('focus-optics').attrs['data-photons-paused'],'true');
popup.fire('trigger:click'); popup.fire('close:click');
assert.equal(popup.panel.hidden,true,'Close button works');
popup.fire('trigger:click'); popup.fire('trigger:click');
assert.equal(popup.panel.hidden,true,'Trigger toggles the popup');
popup.fire('trigger:click'); popup.fire('document:pointerdown',{target:{}});
assert.equal(popup.panel.hidden,true,'Outside clicks close it');
popup.fire('trigger:click'); popup.fire('document:focusin',{target:{}});
assert.equal(popup.panel.hidden,true,'Tabbing outside closes it');
popup.fire('trigger:click'); popup.anchor.top=-50; popup.fire('window:scroll');
assert.equal(popup.panel.hidden,true,'Scrolling the trigger away closes it');
popup.anchor.top=700; popup.fire('trigger:click');
assert.equal(parseFloat(popup.panel.style.top),popup.anchor.top-popup.panel.offsetHeight-12,'Popup prefers space above the trigger');
popup.window.innerWidth=240; popup.fire('window:resize');
assert.equal(parseFloat(popup.panel.style.left),12,'Small-screen positioning stays within viewport');
assert.equal(popup.nodes.get('dof-total').textContent,'26.32 cm');
assert.equal(popup.nodes.get('dof-limits').textContent,'[1.877, 2.140] m');
assert.equal(popup.nodes.get('dof-aperture').textContent,'2.80');
assert.equal(popup.nodes.get('dof-distance').textContent,'2.00');
const readout=harness();
readout.move(100,0);
readout.stepFrame();
assert.ok(readout.position('focus')[0]<1152 && readout.position('focus')[0]>982,
    'First frame is between the initial focus and pointer target');
verifyReadout(readout);
readout.settle(); verifyReadout(readout);
const narrowEstimate=readoutMetres(readout);
const narrowFNumber=Number(readout.nodes.get('dof-aperture').textContent);
readout.move(100,720);
readout.stepFrame(); verifyReadout(readout);
readout.settle(); verifyReadout(readout);
assert.ok(Number(readout.nodes.get('dof-aperture').textContent)<narrowFNumber);
assert.ok(readoutMetres(readout)<narrowEstimate,'Opening the aperture reduces the sharp range');
const distantFocus=Number(readout.nodes.get('dof-distance').textContent);
readout.move(1280,720); readout.settle(); verifyReadout(readout);
assert.ok(Number(readout.nodes.get('dof-distance').textContent)<distantFocus,
    'Moving image-space focus away from the lens corresponds to closer object focus');
readout.fire('panel:pointerleave',{pointerType:'mouse'});
assert.equal(readout.nodes.get('dof-total').textContent,'26.32 cm','Leaving resets numbers and drawing together');
verifyReadout(readout);
const beforeReadoutHover=popup.attr('focus','transform');
popup.fire('panel:pointermove',popup.event(200,200,{pointerType:'mouse',target:{closest:()=>({})}}));
assert.equal(popup.frames.size,0,'Reading values or the credit does not refocus the sketch');
assert.equal(popup.attr('focus','transform'),beforeReadoutHover);
// Focal length slider: logarithmic 24–200 mm, snapping to the usual primes.
const zoomScene=harness();
const slider=zoomScene.nodes.get('dof-focal');
const setFocal=value=>{ slider.value=String(value); zoomScene.fire('focal:input'); };
assert.equal(slider.value,'35','The slider starts at 50 mm');
assert.equal(slider.attrs['aria-valuetext'],'50 mm');
assert.equal(zoomScene.nodes.get('dof-focal-value').textContent,'50');
for (const [value,mm] of [[0,24],[17,35],[35,50],[60,85],[81,135],[100,200],[45,62]]) {
    setFocal(value); zoomScene.settle();
    assert.equal(zoomScene.nodes.get('dof-focal-value').textContent,String(mm),`Slider position ${value} reads ${mm} mm`);
    assert.equal(slider.attrs['aria-valuetext'],mm+' mm');
    verifyRays(zoomScene);
}
const poseAt=value=>{ setFocal(value); zoomScene.settle(); return {
    dof:readoutMetres(zoomScene), stop:zoomScene.attr('stop','d'), image:Number(zoomScene.attr('film-image','transform').match(/scale\(-([\d.]+)\)/)[1]),
    lens2:zoomScene.position('lens-2')[0], lens5:zoomScene.position('lens-5')[0], blur:Number(zoomScene.attr('image-blur','stdDeviation')),
    aperture:zoomScene.nodes.get('dof-aperture').textContent, distance:zoomScene.nodes.get('dof-distance').textContent }; };
zoomScene.move(900,300); zoomScene.settle();
const wide=poseAt(0), normal=poseAt(35), tele=poseAt(100);
assert.ok(wide.dof>normal.dof && normal.dof>tele.dof,'A longer lens gives a shallower sharp range at the same f-number and distance');
assert.equal(wide.aperture,normal.aperture,'Zooming keeps the f-number');
assert.equal(wide.distance,tele.distance,'Zooming keeps the focus distance');
assert.ok(wide.image<normal.image && normal.image<tele.image,'A longer lens projects a larger, more cropped image');
assert.ok(tele.lens2>normal.lens2 && tele.lens5<normal.lens5 && wide.lens2<normal.lens2,'The zoom groups move');
assert.notEqual(tele.stop,normal.stop,'The drawn opening widens with focal length');
assert.ok(tele.blur>normal.blur,'The same defocus blurs more with a longer lens');
setFocal(35); zoomScene.settle();
zoomScene.fire('panel:pointerleave',{pointerType:'mouse'});
setFocal(100); zoomScene.stepFrame();
assert.ok(Number(zoomScene.nodes.get('dof-focal-value').textContent)>50 && Number(zoomScene.nodes.get('dof-focal-value').textContent)<200,
    'Focal length eases with the drawing');
zoomScene.settle(); verifyRays(zoomScene);
zoomScene.fire('panel:pointerleave',{pointerType:'mouse'});
assert.equal(zoomScene.nodes.get('dof-focal-value').textContent,'200','Leaving the sketch keeps the chosen focal length');
zoomScene.fire('close:click'); zoomScene.fire('trigger:click');
assert.equal(zoomScene.nodes.get('dof-focal-value').textContent,'200','Reopening keeps the chosen focal length');
let reachedInfinity=false;
for (const value of [0,100]) {
    setFocal(value);
    for (const [x,y] of [[0,0],[0,720],[1280,0],[1280,720],[640,360]]) {
        zoomScene.move(x,y); zoomScene.settle(); verifyRays(zoomScene);
        const focus=zoomScene.position('focus');
        assert.ok(focus[1]>360 && focus[1]+128*.65<560,'The focus plane stays inside the crop at every focal length');
        const opening=-Number(zoomScene.attr('stop','d').match(/ V([-\d.]+)/)[1]);
        assert.ok(opening*1.15<=128 && opening*1.05<=128*.82,'Rays stay within the drawn lens elements');
        reachedInfinity ||= zoomScene.nodes.get('dof-total').textContent==='∞';
    }
}
assert.ok(reachedInfinity,'At 24 mm, stopped down and focused far, the sharp range reaches infinity');
const stillZoom=harness({reduced:true});
stillZoom.nodes.get('dof-focal').value='100'; stillZoom.fire('focal:input');
assert.equal(stillZoom.frames.size,0,'Reduced motion zooms without animation');
assert.equal(stillZoom.nodes.get('dof-focal-value').textContent,'200');
verifyRays(stillZoom);

const readoutMarkup=html.slice(html.indexOf('<div id="photography-dof"'),html.indexOf('<!-- Travel globe:'));
assert.ok(!/<h3|class="dof-note"|Depth of field|Formula reference/.test(readoutMarkup),
    'No heading or explanatory paragraphs remain');
assert.equal((readoutMarkup.match(/<input/g)||[]).length,1,'The focal length slider is the only control');
assert.match(readoutMarkup,/<label class="dof-zoom-label" for="dof-focal">Focal length<\/label>/);
assert.match(readoutMarkup,/<input type="range" id="dof-focal"[^>]*min="0" max="100" step="1" value="35" aria-valuetext="50 mm">/);
assert.deepEqual([...readoutMarkup.matchAll(/data-focal="(\d+)"/g)].map(m=>Number(m[1])),[24,35,50,85,135,200]);
for (const m of readoutMarkup.matchAll(/data-focal="(\d+)" style="--at: ([\d.]+)"/g)) {
    assert.ok(Math.abs(Number(m[2])-Math.log(m[1]/24)/Math.log(200/24))<1e-4,'Tick marks sit at their logarithmic slider positions');
}
assert.match(readoutMarkup,/<output id="dof-focal-value" for="dof-focal"[^>]*>50<\/output> mm/);
assert.match(readoutMarkup,/<mi mathvariant="normal">𝒟<\/mi>/,'Explicit mathematical script D renders across MathML implementations');
assert.match(readoutMarkup,/<mfrac>/,'Fractions are typeset rather than plain slash text');
assert.match(readoutMarkup,/href="https:\/\/www.youtube.com\/@marclevoy"[^>]*>Marc Levoy’s Digital Photography course<\/a>/);
assert.ok(!fs.existsSync(path.join(__dirname,'README.md')),'The optics README was removed');
assert.match(html,/id="ambient-light" aria-hidden="true"/);
assert.match(html,/id="focus-optics"[^>]*focusable="false"/);
assert.match(html,/id="focus-optics"[^>]*preserveAspectRatio="xMidYMid meet"/);
assert.ok(!html.slice(html.indexOf('<svg id="focus-optics"'),html.indexOf('</svg>',html.indexOf('<svg id="focus-optics"'))).includes('<text'), 'No diagram words or labels remain');
assert.equal((html.match(/class="optics-lens"/g)||[]).length,6);
assert.equal((html.match(/class="optics-sprocket"/g)||[]).length,14);
assert.equal((html.match(/id="optics-photon-route-[^"]+" pathLength="1000"/g)||[]).length,3);
assert.equal((html.match(/class="optics-photon optics-photon-head"/g)||[]).length,3);
assert.equal((html.match(/class="optics-photon optics-photon-tail-/g)||[]).length,9);
assert.match(css,/stroke-dasharray: var\(--tail-length\) calc\(500px - var\(--tail-length\)\)/,'Two well-spaced photons per normalized route');
assert.match(css,/to \{ stroke-dashoffset: calc\(var\(--tail-length\) - 1000px\); \}/,'Negative dash offsets move photons from flower toward film');
assert.match(css,/@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.optics-photons \{ display: none; \}/);
assert.ok(!html.includes('optics-iris-leader') && !html.includes('optics-iris-blades'), 'No detached front-facing iris');
assert.match(html,/id="optics-object-drawing" href="#optics-subject-shape"/);
assert.match(html,/id="optics-film-image"[^>]*href="#optics-subject-shape"/);
const siteCss = fs.readFileSync(path.join(__dirname, '../site.src.css'), 'utf8');
assert.match(siteCss,/\.glass-panel\s*\{\s*background-color: var\(--glass\);/);
assert.match(siteCss,/--glass: rgba\(255, 255, 255, \.5\);/,'Light mode keeps the translucent white glass');
// The 3D bench and viewfinder: drawn by optics-3d.js after the controller, SVG kept as the fallback.
assert.ok(html.indexOf('assets/ambient-light/optics-3d.js') > html.indexOf('assets/ambient-light/ambient-light.js'));
assert.match(html,/<canvas id="dof-viewfinder" width="360" height="240" role="img" aria-label="[^"]+"><\/canvas>/);
assert.match(css,/#ambient-light\.is-3d > svg \{ visibility: hidden; \}/);
assert.match(css,/\.dof-viewfinder \{ display: none;/,'Without 3D there is no empty viewfinder');
assert.match(css,/prefers-color-scheme: dark/,'The popup follows dark mode');
assert.match(source,/window\.PhotographyOptics3D\.draw\(optics\.pose\)/,'Every pose reaches the 3D drawing');
for (const id of ['about','publications','experience','service','gallery']) {
    assert.match(html,new RegExp('<section id="'+id+'" class="glass-panel'));
}
const composite=(back,front,a)=>back.map((v,i)=>v*(1-a)+front[i]*a);
const lum=rgb=>rgb.map(c=>c/255).map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4)
    .reduce((s,c,i)=>s+c*[.2126,.7152,.0722][i],0);
let bg=[255,255,255];
for (const [rgb,a] of [[[139,134,120],.76],[[122,139,149],.7],[[184,146,90],.66]]) bg=composite(bg,rgb,a);
// Include a bright photon head under the translucent reading panel.
bg=composite(bg,[95,116,128],.9);
bg=composite(bg,[255,255,255],.7);
assert.ok((lum(bg)+.05)/(lum([85,85,78])+.05)>4.5);
console.log('Passed: Gallery photography popup with 3D bench hook and viewfinder, focal length slider (24–200 mm, snapping, zoom drawing, f-number and distance kept), synchronized numbers and intermediate frames, MathML and course credit, clean Biography, popup controls, mobile bounds, idle behavior, proportional optics, photon paths, mouse/keyboard/touch/pen controls, reduced motion and contrast.');
