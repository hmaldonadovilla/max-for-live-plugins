/* SPDX-License-Identifier: MIT — Copyright (c) 2026 Hector Maldonado */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const messages = [];
const context = {outlet: (...args) => messages.push(args), console};
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/vinyl-tempo-follow.js'), 'utf8'), context);

function oscillator(frequency, time, phase = 0) {
  return Math.sin(2 * Math.PI * frequency * time + phase);
}

// A streaming electronic-music fixture, with frequency-swept kick, alternating
// bass pitches, offbeat hats, snare/clap, stereo pads, vinyl rumble and crackle.
// A variable BPM curve simulates nudging the pitch fader on a turntable.
function render({duration, rate, tempo, callbacks, style = 'four', gain = 1, missing = false, secondary = null}) {
  const block = 2048;
  let tick = 0, lastBeat = -1, lastHalf = -1, lastQuarter = -1;
  let kickTime = -2, halfTime = -2, hatTime = -2, snareTime = -2;
  let beatNumber = 0, rng = 384719;
  let secondaryBeat = 0, secondaryLast = -1, secondaryKickTime = -2;
  const frames = Math.round(duration * rate);
  for (let begin = 0; begin < frames; begin += block) {
    const count = Math.min(block, frames - begin);
    const left = new Float32Array(count), right = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const sample = begin + i, t = sample / rate;
      tick += (typeof tempo === 'function' ? tempo(t) : tempo) / (60 * rate);
      const beat = Math.floor(tick), half = Math.floor(tick * 2), quarter = Math.floor(tick * 4);
      if (beat !== lastBeat) {
        beatNumber = beat;
        if ((!missing || beat % 9 !== 5) && (style !== 'breaks' || beat % 4 === 0 || beat % 4 === 2)) kickTime = t;
        if (beat % 2 === 1) snareTime = t;
        lastBeat = beat;
      }
      if (half !== lastHalf) { halfTime = t; lastHalf = half; }
      if (quarter !== lastQuarter) { hatTime = t; lastQuarter = quarter; }
      rng = (rng * 1664525 + 1013904223) >>> 0;
      const noise = rng / 4294967296 - 0.5;
      const k = t - kickTime, h = t - hatTime, s = t - snareTime;
      const kPhase = 53 * k + (102 / 36) * (1 - Math.exp(-36 * k));
      const kick = k < 0.35 ? 0.65 * Math.exp(-k * 18) * Math.sin(2 * Math.PI * kPhase) : 0;
      const kickClick = k < 0.017 ? 0.12 * noise * Math.exp(-k * 200) : 0;
      const halfAge = t - halfTime;
      const bassFreq = [65.41, 65.41, 77.78, 58.27][Math.floor(beatNumber / 4) % 4];
      const bass = 0.23 * oscillator(bassFreq, t) * (1 - Math.exp(-halfAge * 70)) * Math.exp(-halfAge * 5.5) * (half % 2 ? 1 : 0.12);
      const hats = h < 0.05 ? (quarter % 2 ? 0.08 : 0.19) * noise * Math.exp(-h * 75) : 0;
      const snare = s < 0.12 ? 0.22 * noise * Math.exp(-s * 45) + 0.08 * oscillator(190, t) * Math.exp(-s * 40) : 0;
      const pad = 0.06 * oscillator(196, t) + 0.045 * oscillator(293.66, t) + 0.03 * oscillator(391.99, t);
      const rumble = 0.018 * oscillator(13, t) + 0.01 * noise;
      const crackle = rng % 2713 === 0 ? 0.10 * Math.sign(noise) : 0;
      let overlay = 0;
      if (secondary) {
        secondaryBeat += secondary.bpm / (60 * rate);
        if (Math.floor(secondaryBeat) !== secondaryLast) { secondaryKickTime = t; secondaryLast = Math.floor(secondaryBeat); }
        const sk = t - secondaryKickTime;
        overlay = sk < 0.35 ? secondary.level * Math.exp(-sk * 18) * Math.sin(2 * Math.PI * (53 * sk + (102 / 36) * (1 - Math.exp(-36 * sk)))) : 0;
      }
      const percussion = k < 0.15 ? (0.25 * oscillator(beat % 2 ? 180 : 380, k) + 0.15 * noise) * Math.exp(-k * 45) : 0;
      const drums = style === 'ambient' ? 0 : style === 'percussion' ? percussion + hats : kick + kickClick + bass + snare + hats;
      const mono = drums + rumble + crackle + overlay;
      left[i] = gain * (mono + pad + 0.02 * oscillator(261.6, t));
      right[i] = gain * (mono + pad * 0.6 - 0.025 * oscillator(261.6, t));
    }
    callbacks(left, right, begin / rate);
  }
}

function makeEngine(rate, bounds, preferred, focus = 0) {
  let estimates = [], frames = 0;
  let masterWrites = [];
  let tracker = new context.TempoFollower(bpm => { masterWrites.push(bpm); tracker.setMaster(bpm); });
  tracker.setMaster(preferred);
  let history;
  const extractor = new context.EnvelopeExtractor(rate, (low, mid, rms, phase) => {
    history.push(low, mid, rms, phase);
    frames++;
    if (frames % Math.round(extractor.frameRate * 0.65) === 0) {
      const result = context.estimateTempo(history.ordered(), extractor.frameRate, bounds,
        tracker.locked ?? preferred, focus);
      tracker.update(result);
      estimates.push({time: frames / extractor.frameRate, bpm: result?.bpm, confidence: result?.confidence,
        confident: result?.confident, locked: tracker.locked, status: tracker.status});
    }
  });
  history = new context.EnvelopeHistory(extractor.frameRate);
  return {extractor, tracker, estimates, masterWrites};
}

const cases = [
  {bpm: 108, rate: 44100, range: [105,155]},
  {bpm: 117.3, rate: 48000, range: [105,195], gain: 0.18},
  {bpm: 125.17, rate: 44100, range: [105,155], missing: true},
  {bpm: 129.68, rate: 48000, range: [105,155]},
  {bpm: 136.6, rate: 44100, range: [105,155], gain: 0.55},
  {bpm: 148.2, rate: 48000, range: [105,155]},
  {bpm: 174.3, rate: 48000, range: [105,195], style:'breaks', focus: 1},
  {bpm: 95.5, rate: 44100, range: [80,120]},
];
for (const fixture of cases) {
  const e = makeEngine(fixture.rate, fixture.range, 120, fixture.focus);
  e.tracker.setEnabled(true);
  render({duration: 17, rate: fixture.rate, tempo: fixture.bpm, gain: fixture.gain, missing: fixture.missing,
    style: fixture.style, callbacks: (l,r) => e.extractor.process(l,r)});
  const last = e.estimates.at(-1), firstLock = e.estimates.find(x => x.locked !== null);
  console.log(`Synthetic ${fixture.bpm} BPM at ${fixture.rate} Hz -> ${last.bpm?.toFixed(3)} BPM, lock ${firstLock?.time.toFixed(2)} s, confidence ${last.confidence?.toFixed(2)}, status ${last.status}`);
  assert(firstLock, `No lock at ${fixture.bpm} BPM`);
  assert(Math.abs(last.locked - fixture.bpm) < 0.45, `Locked tempo inaccurate at ${fixture.bpm}: ${last.locked}`);
  assert(Math.abs(e.masterWrites.at(-1) - fixture.bpm) < 0.5, `Master did not converge to ${fixture.bpm}`);
}

// A tempo shift inside one continuous audio recording, followed by slow pitch drift.
const drift = makeEngine(44100,[105,155],128);
drift.tracker.setEnabled(true);
const curve = t => t < 18 ? 126.0 : t < 35 ? 140.0 : 140 + Math.min(1.2, (t-35)*0.07);
render({duration: 54, rate: 44100, tempo: curve, callbacks: (l,r) => drift.extractor.process(l,r)});
const first = drift.estimates.filter(e=>e.time<17).at(-1);
const after = drift.estimates.filter(e=>e.time<34).at(-1);
const final = drift.estimates.at(-1);
console.log(`Tempo change/drift: ${first.locked.toFixed(2)} -> ${after.locked.toFixed(2)} -> ${final.locked.toFixed(2)} BPM`);
assert(Math.abs(first.locked - 126) < 0.5);
assert(Math.abs(after.locked - 140) < 0.5);
assert(Math.abs(final.locked - 141.2) < 0.65);
// Allow the 1.8 s recent-pulse window and one evaluation interval to expire.
const beforeSilence = drift.masterWrites.at(-1);
const oldWrites = drift.masterWrites.length;
const silence = new Float32Array(44100);
for(let i=0;i<3;i++) drift.extractor.process(silence,silence);
assert.equal(drift.tracker.fresh,false);
assert(drift.masterWrites.slice(oldWrites).every(bpm=>Math.abs(bpm-beforeSilence)<0.2),
  'Recent evidence may settle but must not invent a new tempo as audio fades');
const settledWrites = drift.masterWrites.length;
for(let i=0;i<2;i++) drift.extractor.process(silence,silence);
assert.equal(drift.masterWrites.length,settledWrites,'Silence should stop tempo writes');

// A performer can freeze the aligned BPM before a kickless breakdown, even
// when the detector subsequently locks onto a different percussion pulse.
const breakdown = makeEngine(48000,[105,155],128);
breakdown.tracker.setEnabled(true);
const feedBreakdown = (seconds, tempo, style) => render({duration:seconds,rate:48000,tempo,style,
  callbacks:(l,r)=>breakdown.extractor.process(l,r)});
feedBreakdown(16,128);
const priorTempo=breakdown.tracker.masterBpm;
breakdown.tracker.setEnabled(false);
const breakdownWrites=breakdown.masterWrites.length;
feedBreakdown(6,128,'ambient');
feedBreakdown(16,112,'percussion');
const buildupDetection=breakdown.tracker.locked;
console.log(`Manual Hold: detected ${buildupDetection.toFixed(1)} BPM during the buildup, Live remains ${breakdown.tracker.masterBpm.toFixed(1)} BPM`);
assert(Math.abs(buildupDetection-112)<0.4,'The previous adaptive detector should still detect the percussion pulse');
assert.equal(breakdown.tracker.masterBpm,priorTempo,'Hold must keep the actual Live tempo frozen');
assert.equal(breakdown.masterWrites.length,breakdownWrites,'Hold must prevent all new BPM writes');
feedBreakdown(16,128);
assert(breakdown.tracker.fresh,'Detection must reacquire the original tempo when the kick returns');
assert(Math.abs(breakdown.tracker.locked-128)<0.4);
assert.equal(breakdown.masterWrites.length,breakdownWrites);
breakdown.tracker.setEnabled(true);
assert(Math.abs(breakdown.tracker.masterBpm-128)<0.4);
const percussionBalanced = makeEngine(48000,[105,155],128,1);
percussionBalanced.tracker.setEnabled(true);
render({duration:16,rate:48000,tempo:112,style:'percussion',callbacks:(l,r)=>percussionBalanced.extractor.process(l,r)});
assert(Math.abs(percussionBalanced.tracker.masterBpm-112)<0.4,'Balanced mode should still follow an intelligible non-kick pulse');

// Uncorrelated audio and a quiet input should never lock a tempo.
const noisy = makeEngine(48000,[105,155],126);
let rng=12345;
for(let i=0;i<18*48000;i+=2048){
  const a=new Float32Array(2048),b=new Float32Array(2048);
  for(let j=0;j<a.length;j++){rng=(rng*1664525+1013904223)>>>0;a[j]=(rng/4294967296-0.5)*0.05;b[j]=-a[j];}
  noisy.extractor.process(a,b);
}
assert.equal(noisy.tracker.locked,null,'Uncorrelated noise must not lock');

// State transitions, confidence, built-in follower conflict, range reset and hold.
const writes=[];
const state=new context.TempoFollower(bpm=>{ writes.push(bpm); state.setMaster(bpm); });
const stable = bpm => ({bpm,confident:true,confidence:0.9,margin:0.2});
state.setMaster(122);
state.update(stable(128)); state.update(stable(128.1)); state.update(stable(128));
assert.equal(writes.length,0,'Hold must keep master unchanged');
state.setEnabled(true); assert.equal(writes.at(-1),128.03);
state.setEnabled(false); state.update(stable(129.4)); assert.equal(writes.length,1);
state.setEnabled(true); assert(writes.length===2);
state.setNativeActive(true); state.update(stable(129.2)); assert.equal(writes.length,2);
state.setNativeActive(false);
state.update({bpm:160,confident:false}); assert.equal(writes.length,2);
state.update(stable(138)); state.update(stable(138.05)); assert.equal(writes.length,2);
state.update(stable(138.1)); state.update(stable(138.05)); state.update(stable(138.05));
assert.equal(writes.at(-1),138.05);
const beforeOctave = writes.length;
for(let i=0;i<10;i++) state.update({bpm:184,confident:true,confidence:0.25,margin:0.03});
assert.equal(writes.length,beforeOctave,'A weak large tempo change must not change Live tempo');
state.reacquire(); assert.equal(state.locked,null); assert.equal(state.fresh,false);
console.log('Hold/follow, competing native follower, uncertain estimates, stable tempo changes and rescan: PASS');

// Allow one-hundredth changes and tolerate the float representation returned by Live.
const fineWrites = [];
const fineTracker = new context.TempoFollower(bpm => fineWrites.push(bpm));
fineTracker.setMaster(Math.fround(128.33));
for(let i=0;i<3;i++) fineTracker.update(stable(128.34));
fineTracker.setEnabled(true);
assert.deepEqual(fineWrites,[128.34],'Follow should write a one-hundredth change on lock');
fineTracker.setMaster(Math.fround(128.33));
assert.equal(fineTracker.previousWrite,128.34,'The previous hundredth must not acknowledge the new target');
fineTracker.update(stable(128.34));
assert.equal(fineWrites.length,1,'An outstanding write should not repeat at the same target');
fineTracker.setMaster(Math.fround(128.34));
assert.equal(fineTracker.previousWrite,null,'Float feedback should acknowledge the target');
fineTracker.update(stable(128.366));
assert.deepEqual(fineWrites,[128.34,128.35],'Following must apply one-hundredth changes after lock');

// Exercise the real Max entry point with a mock of the documented buffer API,
// including ring wraps and uneven snapshot intervals.
const bufferLength = 48000 * 4;
const ringLeft = new Float32Array(bufferLength), ringRight = new Float32Array(bufferLength);
context.Buffer = function(name) {
  assert.equal(name,'vinyl-tempo-follow-audio-v2');
  this.framecount=()=>bufferLength;
  this.channelcount=()=>2;
  this.peek=(channel,start,count)=>Array.from((channel===1?ringLeft:ringRight).subarray(start,start+count));
};
context.samplerate(48000);
context.master(120);
context.follow(1);
let writeHead=0, accumulated=0, nextSnapshot=5371, outputTempo=[];
const previousOutlet=context.outlet;
context.outlet=(...args)=>{previousOutlet(...args);if(args[0]===0){outputTempo.push(args[1]);context.master(args[1]);}};
render({duration:17,rate:48000,tempo:128.35,callbacks:(l,r)=>{
  for(let i=0;i<l.length;i++){
    ringLeft[writeHead]=l[i];ringRight[writeHead]=r[i];
    writeHead=(writeHead+1)%bufferLength;
    if(++accumulated>=nextSnapshot){
      context.msg_float(writeHead/bufferLength);
      accumulated=0;
      nextSnapshot=4181+(nextSnapshot*17)%2600;
    }
  }
}});
assert(outputTempo.length>0,'Audio buffer entry point must emit an actual tempo');
assert(Math.abs(outputTempo.at(-1)-128.35)<0.4,'Ring-buffer timing must preserve tempo through wrap and snapshot jitter');
assert(outputTempo.some(bpm=>Math.round(bpm*100)%10!==0),'The Max entry point must emit hundredths');
const detectedDisplay=messages.findLast(([out])=>out===1);
const masterDisplay=messages.findLast(([out])=>out===2);
assert.match(detectedDisplay[2],/^\d+\.\d{2} BPM$/);
assert.equal(masterDisplay[2],`Live: ${outputTempo.at(-1).toFixed(2)} BPM`);
console.log(`Circular audio buffer and automatic master BPM output: ${outputTempo.at(-1)} BPM — PASS`);

// Closed-loop beat-phase simulation. The audio fixture delivers a quarter-note
// kick. The host phasor integrates actual commanded Live BPM, including nudges.
function runPhaseSimulation(offset, tempo = 128.35, rate = 48000, trimMs = 0) {
  let hostBeat = offset, hostBpm = tempo, frames = 0;
  const readings = [], commands = [];
  let tracker = new context.TempoFollower(bpm => {
    commands.push({bpm, correction: tracker.phase.correction, time: frames / extractor.frameRate});
    hostBpm = bpm;
    tracker.setMaster(bpm);
  });
  tracker.setMaster(hostBpm);
  tracker.setEnabled(true);
  tracker.setPlaying(true);
  tracker.setPhaseEnabled(true);
  let phaseHistory;
  const extractor = new context.EnvelopeExtractor(rate, (low, mid, rms, phase) => {
    phaseHistory.push(low, mid, rms, phase);
    frames++;
    if (frames % Math.round(extractor.frameRate * 0.6) !== 0) return;
    const window = phaseHistory.ordered();
    const result = context.estimateTempo(window, extractor.frameRate, [105,195], tracker.locked ?? hostBpm, 0);
    const phaseResult = result?.confident ? context.estimatePhase(window, extractor.frameRate, result.bpm, 0, trimMs) : null;
    tracker.update(result, phaseResult);
    readings.push({time: frames / extractor.frameRate, error: phaseResult?.error, estimated: result?.bpm,
      correction: tracker.phase.correction, master: hostBpm, locked: tracker.locked});
  });
  phaseHistory = new context.EnvelopeHistory(extractor.frameRate);
  render({duration: 32, rate, tempo, callbacks: (left,right) => {
    const phase = new Float32Array(left.length);
    for (let i=0;i<phase.length;i++) {
      hostBeat += hostBpm/(60*rate);
      phase[i] = ((hostBeat % 1) + 1) % 1;
    }
    extractor.process(left,right,phase);
  }});
  const firstNudge = commands.find(c=>Math.abs(c.correction)>0.1);
  const last = readings.at(-1);
  console.log(`Phase ${offset>0?'ahead':'behind'} ${offset.toFixed(2)} beats: first nudge ${firstNudge?.correction.toFixed(2)} BPM, residual ${(last.error*60000/tempo).toFixed(1)} ms`);
  assert(firstNudge, 'Phase sync never nudged');
  assert(Math.sign(firstNudge.correction)===-Math.sign(offset), 'Wrong direction for phase nudge');
  assert(Math.abs(last.error)<0.075, 'Phase error did not converge');
  const actualError = context.wrapSigned(hostBeat - 32 * tempo / 60 + trimMs * tempo / 60000);
  assert(Math.abs(actualError)<0.075, 'Actual host beat did not align to the rendered kick');
  assert(Math.abs(last.master-tempo)<1, 'Expected Live master tempo to return near record tempo');
  assert(commands.every(command=>Math.abs(command.correction)<=3.001), 'Nudges must stay within +/-3 BPM');
  return {tracker, commands, last, hostBpm:()=>hostBpm};
}
runPhaseSimulation(0.31);
runPhaseSimulation(-0.27);
runPhaseSimulation(0.20, 148.2, 44100, 50);

// Stopping, holding, bypassing native follower conflicts and disabling phase
// sync must remove a currently applied correction rather than leave a tempo bias.
function checkRelease(action) {
  const writes=[];
  let tracker=new context.TempoFollower(bpm=>{writes.push(bpm);tracker.setMaster(bpm);});
  const base = 128.37;
  tracker.setMaster(base);
  tracker.setEnabled(true);tracker.setPlaying(true);tracker.setPhaseEnabled(true);
  const tempo=stable(base);
  for(let i=0;i<6;i++)tracker.update(tempo,{error:0.2,milliseconds:93.75,quality:0.8});
  assert(tracker.masterBpm<127.5,'Expected downward nudge before release');
  action(tracker);
  assert.equal(tracker.phase.correction,0,'Phase offset must reset');
  assert.equal(writes.at(-1),base,'Last emitted BPM must restore the base tempo to the hundredth');
}
checkRelease(t=>t.setPhaseEnabled(false));
checkRelease(t=>{
  t.setEnabled(false);
  for(let i=0;i<8;i++) t.update(stable(112),{error:-0.2,milliseconds:-107.1,quality:0.8});
  assert.equal(t.locked,112,'Detection continues while Hold disables both tempo and phase writes');
});
checkRelease(t=>t.setPlaying(false));
checkRelease(t=>t.setDeviceActive(false));
checkRelease(t=>t.update(null));
checkRelease(t=>t.reacquire());
console.log('Phase correction release on Hold/Phase Off/transport stop/device bypass/uncertain audio/rescan: PASS');

// The observer may still report the preceding tempo when phase sync is switched off.
const asyncWrites = [];
const asyncBase = 128.37;
const asyncTracker = new context.TempoFollower(bpm=>asyncWrites.push(bpm));
asyncTracker.setMaster(asyncBase);
asyncTracker.setEnabled(true); asyncTracker.setPlaying(true); asyncTracker.setPhaseEnabled(true);
for(let i=0;i<4;i++){
  asyncTracker.update(stable(asyncBase),{error:0.2,milliseconds:93.75,quality:0.8});
  if(i<3 && asyncWrites.length) asyncTracker.setMaster(asyncWrites.at(-1));
}
assert(asyncWrites.at(-1)<asyncTracker.masterBpm-0.7,'Expected an unacknowledged second nudge');
asyncTracker.setPhaseEnabled(false);
assert.equal(asyncWrites.at(-1),asyncBase,'Releasing must restore base before an outstanding nudge is acknowledged');


// A manual hundredth change during an applied nudge belongs to the performer.
const manualWrites = [];
const manualTracker = new context.TempoFollower(bpm=>manualWrites.push(bpm));
manualTracker.setMaster(asyncBase);
manualTracker.setEnabled(true); manualTracker.setPlaying(true); manualTracker.setPhaseEnabled(true);
for(let i=0;i<4;i++){
  manualTracker.update(stable(asyncBase),{error:0.2,milliseconds:93.5,quality:0.8});
  if(manualWrites.length) manualTracker.setMaster(Math.fround(manualWrites.at(-1)));
}
assert(manualWrites.at(-1)<asyncBase);
manualTracker.setMaster(Math.fround(manualWrites.at(-1)+0.01));
const beforeManualHold=manualWrites.length;
manualTracker.setEnabled(false);
assert.equal(manualWrites.length,beforeManualHold,'Hold should preserve an externally adjusted hundredth');

// A stopped or missing plugphasor~ clock must never produce a phase estimate.
const flatHistory = new context.EnvelopeHistory(200);
for(let i=0;i<1400;i++){const hit = i%94<2?0.5:0.001;flatHistory.push(hit,hit,0.1,0);}
assert.equal(context.estimatePhase(flatHistory.ordered(),200,128,0,0),null);

// Validate phase measurement through the same circular buffer API as deployed.
const ringPhase = new Float32Array(bufferLength);
context.Buffer=function(name){
  assert.equal(name,'vinyl-tempo-follow-audio-v2');
  this.framecount=()=>bufferLength;
  this.channelcount=()=>3;
  this.peek=(channel,start,count)=>Array.from((channel===1?ringLeft:channel===2?ringRight:ringPhase).subarray(start,start+count));
};
context.audioBuffer=null;context.previousRead=-1;context.previousFrameCount=-1;
context.rescan();context.master(125);context.follow(1);context.playing(1);context.phasesync(1);
context.outlet=previousOutlet;
let ringHostBeat=0.23,ringHostTempo=125,ringNudges=[];
context.outlet=(...args)=>{previousOutlet(...args);if(args[0]===0){ringHostTempo=args[1];ringNudges.push(args[1]);context.master(args[1]);}};
writeHead=0;accumulated=0;nextSnapshot=5371;
render({duration:30,rate:48000,tempo:125,callbacks:(l,r)=>{
  for(let i=0;i<l.length;i++){
    ringLeft[writeHead]=l[i];ringRight[writeHead]=r[i];
    ringHostBeat+=ringHostTempo/(60*48000);ringPhase[writeHead]=((ringHostBeat%1)+1)%1;
    writeHead=(writeHead+1)%bufferLength;
    if(++accumulated>=nextSnapshot){context.msg_float(writeHead/bufferLength);accumulated=0;nextSnapshot=4181+(nextSnapshot*17)%2600;}
  }
}});
assert(ringNudges.some(b=>b<124.4),'Three-channel circular buffer must produce a negative phase nudge');
assert(Math.abs(context.follower.phaseResult.error)<0.075,'Three-channel circular buffer beat phase must converge');
console.log(`Circular audio + Live phase buffer: ${Math.round(context.follower.phaseResult.milliseconds)} ms residual — PASS`);

// A clean click played once per host beat and captured through a delayed
// mixer return. Accent the downbeat and use differing click frequencies.
function renderLoopback({rate=48000,bpm=120,delay=50,duration=17,silent=false,callbacks}) {
  const period=60/bpm;
  for(let start=0;start<duration*rate;start+=2048){
    const count=Math.min(2048,duration*rate-start);
    const audio=new Float32Array(count),phase=new Float32Array(count);
    for(let i=0;i<count;i++){
      const t=(start+i)/rate, adjusted=t-delay/1000;
      const beat=Math.floor(adjusted/period), age=adjusted-beat*period;
      phase[i]=context.wrapUnit(t/period);
      if(!silent && adjusted>=0 && age<0.035){
        audio[i]=(beat%4===0?0.65:0.4)*oscillator(beat%4===0?1600:1000,age)*Math.exp(-age*160);
      }
    }
    callbacks(audio,audio,phase);
  }
}
function simulateCalibration(delay,silent=false) {
  const cal=new context.LatencyCalibration(120);
  let outcome=null, frames=0;
  let window;
  const ex=new context.EnvelopeExtractor(48000,(l,m,r,p)=>{
    window.push(l,m,r,p);
    if(++frames % Math.round(ex.frameRate*0.6)===0 && !outcome) outcome=cal.update(window.ordered(),ex.frameRate,0.6);
  });
  window=new context.EnvelopeHistory(ex.frameRate);
  renderLoopback({delay,silent,callbacks:(l,r,p)=>ex.process(l,r,p)});
  return outcome;
}
for(const delay of [0,50,95]){
  const result=simulateCalibration(delay);
  console.log(`Loopback delay ${delay} ms: calibrated trim ${result?.trim} ms`);
  assert.equal(typeof result?.trim,'number','A stable delayed reference click must calibrate');
  assert(Math.abs(result.trim+delay)<12,'Calibrated trim must compensate for the measured path');
}
const noReturn=simulateCalibration(0,true);
assert.equal(noReturn?.message,'No stable return click');
const outOfRange=simulateCalibration(170);
assert.equal(outOfRange?.message,'Return delay out of range');

// The Max message entry points must reject calibration in Follow and preserve
// the existing trim if the measurement is cancelled or transport stops.
context.follow(1);context.calibrate();assert.equal(context.calibration,null);
context.follow(0);context.master(120);context.playing(1);context.phasetrim(-42);
context.calibrate();assert(context.calibration);context.calibrate();assert.equal(context.calibration,null);assert.equal(context.phaseTrimMs,-42);
context.calibrate();context.playing(0);assert.equal(context.calibration,null);assert.equal(context.phaseTrimMs,-42);
context.playing(1);context.calibrate();context.master(125);assert.equal(context.calibration,null);assert.equal(context.phaseTrimMs,-42);
context.master(120);context.calibrate();
const calOutputs=[], calTempoWrites=[];
context.outlet=(...args)=>{if(args[0]===6)calOutputs.push(args[1]);if(args[0]===0)calTempoWrites.push(args[1]);};
// Exercise calibration on the same captured stereo and clock signals used by
// the deployed device. The result is sent to its stored trim parameter.
renderLoopback({delay:50,callbacks:(l,r,p)=>context.extractor.process(l,r,p)});
assert.equal(context.calibration,null);
assert.equal(calOutputs.length,1);
assert(Math.abs(calOutputs[0]+50)<12);
assert.equal(context.phaseTrimMs,calOutputs[0]);
assert.equal(calTempoWrites.length,0,'Calibration must never write the master tempo');
console.log('Loopback parameter update, cancellation, timeout, transport and tempo-change guards: PASS');
