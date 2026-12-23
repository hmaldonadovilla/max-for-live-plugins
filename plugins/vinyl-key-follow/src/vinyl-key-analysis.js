/* SPDX-License-Identifier: MIT — Copyright (c) 2026 Hector Maldonado */
/* Vinyl Key Follow — Max 8 / Live 11. Stereo rolling key analysis. */
inlets = 1;
outlets = 4;
autowatch = 0;

var NOTES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
var MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
var MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
var BUFFER_NAME = "vinyl-key-follow-audio-v1";
var HISTORY = 36;       // Approximately nine seconds at four frames per second.
var MIN_FRAMES = 16;    // Four seconds of tonal evidence before the first change.
var CONFIRM_FRAMES = 8; // Two seconds of repeated confident results.
var MIN_RMS = 0.0015;
var autoMode = true;
var manualRoot = 0;
var manualMode = 0;
var applied = -1;
var candidate = -1;
var confirmations = 0;
var silentFrames = 0;
var frames = [];
var audioBuffer = null;
var sampleRate = 44100;
var previousPosition = -1;
var writtenFrames = 0;
var previousFrameCount = -1;
var fftCache = {};
var lastStatus = "";
var lastApplied = "";

function zeros(n) {
    var result = [];
    for (var i = 0; i < n; i++) result.push(0);
    return result;
}

function mod12(value) {
    return ((value % 12) + 12) % 12;
}

function fftPlan(n) {
    if (fftCache[n]) return fftCache[n];
    var window = [], reverse = [], cosine = [], sine = [];
    var bits = Math.round(Math.log(n) / Math.LN2);
    for (var i = 0; i < n; i++) {
        window[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1));
        var v = i, r = 0;
        for (var b = 0; b < bits; b++) { r = (r << 1) | (v & 1); v >>= 1; }
        reverse[i] = r;
        if (i < n / 2) {
            cosine[i] = Math.cos(-2 * Math.PI * i / n);
            sine[i] = Math.sin(-2 * Math.PI * i / n);
        }
    }
    fftCache[n] = { window: window, reverse: reverse, cosine: cosine, sine: sine };
    return fftCache[n];
}

function spectrum(input, n, stride) {
    var plan = fftPlan(n);
    var real = zeros(n), imag = zeros(n), rmsSum = 0;
    for (var i = 0; i < n; i++) {
        // Box-filter the input while downsampling. Analysis frequencies are below 3.5 kHz.
        var sample = 0;
        for (var j = 0; j < stride; j++) sample += input[i * stride + j];
        sample /= stride;
        rmsSum += sample * sample;
        real[plan.reverse[i]] = sample * plan.window[i];
    }
    for (var size = 2; size <= n; size *= 2) {
        var half = size / 2, step = n / size;
        for (var start = 0; start < n; start += size) {
            for (var k = 0; k < half; k++) {
                var index = k * step, upper = start + k, lower = upper + half;
                var tr = real[lower] * plan.cosine[index] - imag[lower] * plan.sine[index];
                var ti = real[lower] * plan.sine[index] + imag[lower] * plan.cosine[index];
                real[lower] = real[upper] - tr;
                imag[lower] = imag[upper] - ti;
                real[upper] += tr;
                imag[upper] += ti;
            }
        }
    }
    var power = [];
    for (var q = 0; q <= n / 2; q++) power[q] = real[q] * real[q] + imag[q] * imag[q];
    return { power: power, rms: Math.sqrt(rmsSum / n) };
}

function normalize(values) {
    var sum = 0;
    for (var i = 0; i < values.length; i++) sum += values[i];
    if (sum <= 0) return false;
    for (var j = 0; j < values.length; j++) values[j] /= sum;
    return true;
}

// A bass-aware chromagram from spectral peaks. Separate spectra preserve stereo information.
function extractChroma(left, right, rate, stride, n) {
    var l = spectrum(left, n, stride), r = spectrum(right, n, stride);
    var rms = Math.max(l.rms, r.rms);
    if (rms < MIN_RMS) return null;
    var hzPerBin = rate / stride / n;
    var first = Math.max(2, Math.ceil(55 / hzPerBin));
    var last = Math.min(n / 2 - 2, Math.floor(3500 / hzPerBin));
    var magnitude = [], bandEnergy = 0, strongest = 0;
    for (var i = first - 1; i <= last + 1; i++) {
        magnitude[i] = Math.sqrt((l.power[i] + r.power[i]) * 0.5);
        if (i >= first && i <= last) {
            bandEnergy += magnitude[i] * magnitude[i];
            strongest = Math.max(strongest, magnitude[i]);
        }
    }
    if (strongest === 0 || bandEnergy === 0) return null;
    var peaks = [];
    for (var bin = first; bin <= last; bin++) {
        var y = magnitude[bin];
        if (y < strongest * 0.018 || y <= magnitude[bin - 1] || y <= magnitude[bin + 1]) continue;
        // Interpolate the peak in log magnitude to estimate frequencies between FFT bins.
        var a = Math.log(magnitude[bin - 1] + 1e-12);
        var b = Math.log(y + 1e-12);
        var c = Math.log(magnitude[bin + 1] + 1e-12);
        var denominator = a - 2 * b + c;
        var fraction = Math.abs(denominator) < 1e-9 ? 0 : 0.5 * (a - c) / denominator;
        fraction = Math.max(-0.5, Math.min(0.5, fraction));
        peaks.push({ hz: (bin + fraction) * hzPerBin, amplitude: y, bin: bin });
    }
    peaks.sort(function(a, b) { return b.amplitude - a.amplitude; });
    peaks = peaks.slice(0, 40);
    var peakEnergy = 0;
    for (var p = 0; p < peaks.length; p++) peakEnergy += peaks[p].amplitude * peaks[p].amplitude;
    // Reject diffuse spectra (noise, most unpitched percussion, vinyl crackle).
    if (peakEnergy / bandEnergy < 0.23) return null;
    peaks.sort(function(a, b) { return a.hz - b.hz; });
    var chroma = zeros(12), bass = zeros(12);
    for (var x = 0; x < peaks.length; x++) {
        var peak = peaks[x];
        var midi = 69 + 12 * Math.log(peak.hz / 440) / Math.LN2;
        var note = Math.round(midi);
        var error = Math.abs(midi - note);
        // A broad pitch kernel accommodates small tuning offsets on records.
        var weight = Math.pow(peak.amplitude / strongest, 0.72) * Math.exp(-2.2 * error * error);
        // Reduce overtones which coincide with multiples of strong lower fundamentals.
        for (var h = 0; h < x; h++) {
            var lower = peaks[h];
            var multiple = Math.round(peak.hz / lower.hz);
            if (multiple < 2 || multiple > 8) continue;
            if (lower.amplitude < peak.amplitude * 0.5) continue;
            if (Math.abs(peak.hz - lower.hz * multiple) < Math.max(2.5 * hzPerBin, peak.hz * 0.008)) {
                weight *= 0.40;
                break;
            }
        }
        if (peak.hz > 1300) weight *= 0.60;
        chroma[mod12(note)] += weight;
        if (peak.hz <= 260) bass[mod12(note)] += weight * (peak.hz < 150 ? 1 : 0.6);
    }
    if (!normalize(chroma)) return null;
    normalize(bass);
    return { chroma: chroma, bass: bass };
}

function correlation(chroma, profile, root) {
    var meanC = 1 / 12, meanP = 0;
    for (var i = 0; i < 12; i++) meanP += profile[i] / 12;
    var sum = 0, varC = 0, varP = 0;
    for (var j = 0; j < 12; j++) {
        var c = chroma[mod12(root + j)] - meanC;
        var p = profile[j] - meanP;
        sum += c * p;
        varC += c * c;
        varP += p * p;
    }
    return varC && varP ? sum / Math.sqrt(varC * varP) : 0;
}

function estimate(history) {
    var chroma = zeros(12), bass = zeros(12), count = 0;
    for (var i = 0; i < history.length; i++) {
        var entry = history[i];
        if (!entry) continue;
        count++;
        var weight = 0.4 + 0.6 * (i + 1) / history.length;
        for (var j = 0; j < 12; j++) {
            chroma[j] += entry.chroma[j] * weight;
            bass[j] += entry.bass[j] * weight;
        }
    }
    if (count < MIN_FRAMES || !normalize(chroma)) return null;
    normalize(bass);
    var prominent = 0;
    for (var p = 0; p < 12; p++) if (chroma[p] > 0.055) prominent++;
    if (prominent < 3) return null;
    var ranked = [];
    for (var mode = 0; mode <= 1; mode++) {
        var profile = mode === 0 ? MAJOR : MINOR;
        for (var root = 0; root < 12; root++) {
            var corr = correlation(chroma, profile, root);
            var bassSupport = 0.34 * (bass[root] - 1 / 12) + 0.08 * (bass[mod12(root + 7)] - 1 / 12);
            ranked.push({ key: root + mode * 12, score: corr + bassSupport, correlation: corr });
        }
    }
    ranked.sort(function(a, b) { return b.score - a.score; });
    var best = ranked[0], margin = best.score - ranked[1].score;
    return { key: best.key, correlation: best.correlation, margin: margin,
        confident: best.correlation >= 0.48 && margin >= 0.045 };
}

function keyName(key) {
    if (key < 0) return "Waiting for key";
    return NOTES[key % 12] + (key < 12 ? " major" : " minor");
}

function publish() {
    if (applied >= 0) outlet(0, "key", applied % 12, Math.floor(applied / 12));
}

function displayApplied() {
    var text = keyName(applied);
    if (text !== lastApplied) { outlet(1, "set", text); lastApplied = text; }
}

function status(text) {
    if (text !== lastStatus) { outlet(2, "set", text); lastStatus = text; }
}

function applyKey(key) {
    applied = key;
    displayApplied();
    publish();
}

function acceptFrame(entry) {
    frames.push(entry);
    if (frames.length > HISTORY) frames.shift();
    if (!entry) {
        silentFrames++;
        if (silentFrames >= 4) {
            candidate = -1;
            confirmations = 0;
        }
        status(autoMode ? "Listening / holding last key" : "Locked");
        return;
    }
    silentFrames = 0;
    var result = estimate(frames);
    if (!autoMode) { status("Locked"); return; }
    if (!result) { candidate = -1; confirmations = 0; status("Gathering tonal evidence"); return; }
    if (!result.confident) {
        candidate = -1; confirmations = 0;
        status("Uncertain: " + keyName(result.key));
        return;
    }
    if (candidate === result.key) confirmations++;
    else { candidate = result.key; confirmations = 1; }
    if (candidate === applied) { status("Following " + keyName(applied)); return; }
    if (confirmations >= CONFIRM_FRAMES) {
        applyKey(candidate);
        status("Following " + keyName(applied));
    } else status("Checking " + keyName(candidate));
}

function readRing(channel, end, size, total) {
    var start = ((end - size) % total + total) % total;
    var length = Math.min(size, total - start);
    var values = audioBuffer.peek(channel, start, length);
    if (length === 1) values = [values];
    if (length < size) {
        var tail = audioBuffer.peek(channel, 0, size - length);
        if (size - length === 1) tail = [tail];
        values = values.concat(tail);
    }
    return values;
}

function samplerate(rate) {
    if (rate >= 8000 && rate !== sampleRate) {
        sampleRate = rate;
        previousPosition = -1;
        writtenFrames = 0;
        frames = [];
        candidate = -1;
        confirmations = 0;
    }
}

function msg_float(phase) {
    if (!audioBuffer) audioBuffer = new Buffer(BUFFER_NAME);
    var total = audioBuffer.framecount();
    if (total <= 0 || audioBuffer.channelcount() < 2) { status("Waiting for audio input"); return; }
    // The sample-rate dependent FFT size keeps resolution close to 2.7 Hz.
    var stride = Math.max(1, Math.round(sampleRate / 24000));
    var fftSize = 8192;
    var size = fftSize * stride;
    if (total < size + 4096) { status("Waiting for audio buffer"); return; }
    var position = Math.min(total - 1, Math.floor(phase * total));
    if (previousFrameCount !== total) {
        previousFrameCount = total;
        previousPosition = -1;
        writtenFrames = 0;
    }
    if (previousPosition < 0) { previousPosition = position; return; }
    var distance = (position - previousPosition + total) % total;
    previousPosition = position;
    if (distance === 0) return;
    writtenFrames += distance;
    // Read behind the current write head to avoid accessing samples under active recording.
    var guard = 4096;
    if (writtenFrames < size + guard) return;
    var finish = (position - guard + total) % total;
    var left = readRing(1, finish, size, total);
    var right = readRing(2, finish, size, total);
    if (left.length !== size || right.length !== size) return;
    acceptFrame(extractChroma(left, right, sampleRate, stride, fftSize));
    publish(); // Heartbeat for followers added after key detection.
}

function automatic(value) {
    autoMode = Boolean(value);
    candidate = -1;
    confirmations = 0;
    status(autoMode ? "Listening" : "Locked");
    publish();
}

function root(value) { manualRoot = Math.max(0, Math.min(11, Math.round(value))); }
function mode(value) { manualMode = value ? 1 : 0; }
function force() {
    autoMode = false;
    outlet(3, "set", 0);
    applyKey(manualRoot + manualMode * 12);
    status("Locked manually");
}

function reset() {
    frames = [];
    silentFrames = 0;
    candidate = -1;
    confirmations = 0;
    status(autoMode ? "Gathering tonal evidence" : "Locked");
}

function bang() { publish(); }
function loadbang() { displayApplied(); status("Listening"); }
