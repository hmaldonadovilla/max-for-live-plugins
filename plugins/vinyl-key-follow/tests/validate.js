const fs = require('fs');
const vm = require('vm');
const assert = require('assert/strict');
const path = require('path');
const lib = path.join(__dirname, '..', 'src');
function load(file) {
  const messages = [];
  const context = { outlet: (...a) => messages.push(a), console };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(lib, file), 'utf8'), context);
  return {context, messages};
}
function syntheticFrame(root, mode, chordIndex, rate, detune = 0, drumGain = 0.06) {
  const stride = Math.max(1, Math.round(rate / 24000));
  const n = 8192, samples = n * stride;
  const l = new Array(samples), r = new Array(samples);
  const scale = mode ? [0,2,3,5,7,8,10] : [0,2,4,5,7,9,11];
  const degrees = mode ? [0,5,2,6,0,3,4,0] : [0,5,3,4,0,3,4,0];
  const degree = degrees[chordIndex % degrees.length];
  const midiFromDegree = d => 60 + root + scale[d % 7] + 12 * Math.floor(d / 7);
  const notes = [midiFromDegree(degree), midiFromDegree(degree+2), midiFromDegree(degree+4), midiFromDegree(degree)-24];
  const freqs = notes.map(m => 440 * 2 ** ((m - 69 + detune) / 12));
  let rng = 9707 + chordIndex;
  for (let i=0; i<samples; i++) {
    const t = i/rate;
    rng = (rng * 1664525 + 1013904223) >>> 0;
    const noise = ((rng/4294967296)-0.5)*drumGain;
    const kick = drumGain*Math.sin(2*Math.PI*54*t)*Math.exp(-t*18);
    let x = kick + noise, y = kick - noise;
    for (let v=0; v<freqs.length; v++) {
      const amp = v===3 ? 0.17 : 0.105;
      const angle = 2*Math.PI*freqs[v]*t;
      const tone = amp*(Math.sin(angle + v) + 0.35*Math.sin(2*angle+v) + 0.16*Math.sin(3*angle+v));
      x += tone * (v===2?0.65:1); y += tone * (v===0?0.65:1);
    }
    l[i] = x; r[i] = y;
  }
  return {l,r,rate,stride,n};
}
const {context: a, messages: emitted} = load('vinyl-key-analysis.js');
function history(root, mode, rate, detune=0) {
  const list=[];
  for (let i=0; i<8; i++) {
    const f = syntheticFrame(root,mode,i,rate,detune);
    const c = a.extractChroma(f.l,f.r,f.rate,f.stride,f.n);
    assert(c, `no chroma for ${root} ${mode} ${i}`);
    for (let repeat=0;repeat<4;repeat++) list.push(c);
  }
  return list;
}
let matched=0, confident=0;
for(let mode=0;mode<2;mode++) {
  for(let root=0;root<12;root++) {
    let h=history(root,mode,48000);
    const result=a.estimate(h);
    if(result.key===root+mode*12) matched++;
    if(result.confident) confident++;
    console.log('synthetic',a.keyName(root+mode*12),'->',a.keyName(result.key),'conf',result.confident,'margin',result.margin.toFixed(3));
  }
}
console.log('RESULT matched',matched,'of 24, confident',confident);
assert.equal(matched,24,'all synthetic keys must match');
assert.equal(confident,24,'all synthetic progressions must be confident');
const silence=new Array(16384).fill(0); assert.equal(a.extractChroma(silence,silence,48000,2,8192),null);
// Stable changes and lock behavior, tested using complete rolling-frame progression.
const first=history(2,1,44100), next=history(9,0,44100);
for (let frame of first) a.acceptFrame(frame);
for (let frame of first) a.acceptFrame(frame);
console.log('first key',a.keyName(a.applied));
assert.equal(a.applied,14);
for (let i=0;i<32;i++) a.acceptFrame(null);
assert.equal(a.applied,14,'silence must hold key');
for (let frame of next) a.acceptFrame(frame);
for (let frame of next) a.acceptFrame(frame);
console.log('following key',a.keyName(a.applied)); assert.equal(a.applied,9);
a.automatic(0); for (let frame of first) a.acceptFrame(frame);
assert.equal(a.applied,9); a.root(7); a.mode(1); a.force(); assert.equal(a.applied,19);
const {context: m, messages: midi} = load('vinyl-key-transpose.js');
const stream = (...bytes) => bytes.forEach(b=>m.msg_int(b));
const out = () => { const result=midi.filter(a=>a[0]===0).map(a=>a[1]); midi.length=0; return result; };
stream(144,60,90,128,60,0); assert.deepEqual(out(),[144,60,90,128,60,0]);
m.source(0); m.key(2,1); m.sourcescale(0);
stream(144,60,100,64,100,67,100); assert.deepEqual(out(),[144,62,100,144,65,100,144,69,100]);
m.key(9,0); stream(128,60,1,64,2,67,3); assert.deepEqual(out(),[128,62,1,128,65,2,128,69,3]);
m.followmode(2); m.key(0,0);
stream(144,60,80,61,90,128,61,0,60,0); assert.deepEqual(out(),[144,60,80,128,60,0]);
m.followmode(1); m.source(0); m.key(2,0);
stream(145,60,100,177,1,77,225,0,64,129,60,0); assert.deepEqual(out(),[145,62,100,177,1,77,225,0,64,129,62,0]);
// All pitches, both modes, all target keys and root shifts must remain within MIDI bounds.
for(let root=0;root<12;root++){ for(let mode=0;mode<2;mode++){ m.key(root,mode);m.followmode(0);for(let src=0;src<12;src++){m.source(src);for(let pitch=0;pitch<=127;pitch++){let p=m.mappedPitch(pitch);assert(p>=0 && p<=127 && m.isInScale(p));}}}}
console.log('MIDI mapping, key-change note-off, note collision, running status, controls, bounds: PASS');
