/* SPDX-License-Identifier: MIT — Copyright (c) 2026 Hector Maldonado */
/* Vinyl Tempo Follow — Max 8 / Live 11. Sample-clock-based tempo estimation. */
inlets = 1;
outlets = 7;
autowatch = 0;

var BUFFER_NAME = "vinyl-tempo-follow-audio-v2";
var RANGES = [[105, 195], [105, 155], [140, 195], [80, 120], [80, 195]];
var MIN_SECONDS = 5;
var WINDOW_SECONDS = 12;
var ESTIMATE_INTERVAL = 0.6;
var MIN_SIGNAL = 0.001;
var CONFIRMATIONS = 3;
var CLOSE_BPM = 1.8;
var MIN_CORRELATION = 0.24;
var MIN_MARGIN = 0.025;
var MAX_NUDGE_BPM = 3.0;
var PHASE_DEADBAND = 0.015;
var PHASE_GAIN = 21;
var NUDGE_SLEW = 0.9;
var MAX_TRIM_MS = 150;

function clamp(value, minimum, maximum) {
    return Math.max(minimum, Math.min(maximum, value));
}

function coefficient(frequency, rate) {
    return 1 - Math.exp(-2 * Math.PI * frequency / rate);
}

// The sample clock, rather than Max's message scheduler, determines the analysis rate.
// A bass-focused band rejects turntable rumble and emphasizes four-on-the-floor kicks.
function EnvelopeExtractor(rate, emit) {
    this.rate = rate;
    this.frameSize = Math.round(rate / 200);
    this.frameRate = rate / this.frameSize;
    this.emit = emit;
    this.alphaRumble = coefficient(32, rate);
    this.alphaBass = coefficient(155, rate);
    this.alphaMidLow = coefficient(180, rate);
    this.alphaMidHigh = coefficient(2200, rate);
    this.rumbleL = this.rumbleR = 0;
    this.bassL = this.bassR = 0;
    this.midLowL = this.midLowR = 0;
    this.midHighL = this.midHighR = 0;
    this.lowEnergy = this.midEnergy = this.fullEnergy = 0;
    this.samples = 0;
    this.lowHistory = [];
    this.midHistory = [];
    this.fluxDelay = Math.max(2, Math.round(0.020 * this.frameRate));
    this.historyIndex = 0;
}

EnvelopeExtractor.prototype.process = function(left, right, phase) {
    var n = Math.min(left.length, right.length);
    var rumbleL = this.rumbleL, rumbleR = this.rumbleR;
    var bassL = this.bassL, bassR = this.bassR;
    var midLowL = this.midLowL, midLowR = this.midLowR;
    var midHighL = this.midHighL, midHighR = this.midHighR;
    var lowEnergy = this.lowEnergy, midEnergy = this.midEnergy, fullEnergy = this.fullEnergy;
    var count = this.samples;
    for (var i = 0; i < n; i++) {
        var l = left[i], r = right[i];
        rumbleL += this.alphaRumble * (l - rumbleL);
        rumbleR += this.alphaRumble * (r - rumbleR);
        bassL += this.alphaBass * (l - rumbleL - bassL);
        bassR += this.alphaBass * (r - rumbleR - bassR);
        midLowL += this.alphaMidLow * (l - midLowL);
        midLowR += this.alphaMidLow * (r - midLowR);
        midHighL += this.alphaMidHigh * (l - midHighL);
        midHighR += this.alphaMidHigh * (r - midHighR);
        var midL = midHighL - midLowL, midR = midHighR - midLowR;
        lowEnergy += bassL * bassL + bassR * bassR;
        midEnergy += midL * midL + midR * midR;
        fullEnergy += l * l + r * r;
        count++;
        if (count === this.frameSize) {
            var lowRms = Math.sqrt(lowEnergy / (2 * count));
            var midRms = Math.sqrt(midEnergy / (2 * count));
            var fullRms = Math.sqrt(fullEnergy / (2 * count));
            this.pushEnvelope(lowRms, midRms, fullRms, phase ? phase[i] : null);
            lowEnergy = midEnergy = fullEnergy = 0;
            count = 0;
        }
    }
    this.rumbleL = rumbleL;
    this.rumbleR = rumbleR;
    this.bassL = bassL;
    this.bassR = bassR;
    this.midLowL = midLowL;
    this.midLowR = midLowR;
    this.midHighL = midHighL;
    this.midHighR = midHighR;
    this.lowEnergy = lowEnergy;
    this.midEnergy = midEnergy;
    this.fullEnergy = fullEnergy;
    this.samples = count;
};

EnvelopeExtractor.prototype.pushEnvelope = function(low, mid, rms, phase) {
    // Log compression reduces differences between records and recording levels.
    var lo = Math.log(1 + 32 * low), hi = Math.log(1 + 32 * mid);
    var index = this.historyIndex % this.fluxDelay;
    var oldLow = this.lowHistory[index], oldMid = this.midHistory[index];
    this.lowHistory[index] = lo;
    this.midHistory[index] = hi;
    this.historyIndex++;
    if (oldLow === undefined) return;
    var lowFlux = Math.max(0, lo - oldLow), midFlux = Math.max(0, hi - oldMid);
    // Reject the bass-band leakage of bright transients. The ratio uses the
    // original band energies, so changing the input gain has little effect.
    var bassDominance = low / Math.max(0.0001, mid);
    var kick = lowFlux * clamp((bassDominance - 0.85) / 0.65, 0, 1);
    this.emit(lowFlux, midFlux, rms, phase, kick);
};

function EnvelopeHistory(rate) {
    this.capacity = Math.ceil(WINDOW_SECONDS * rate);
    this.low = [];
    this.mid = [];
    this.rms = [];
    this.phase = [];
    this.kick = [];
    this.position = 0;
    this.count = 0;
}

EnvelopeHistory.prototype.push = function(low, mid, rms, phase, kick) {
    this.low[this.position] = low;
    this.mid[this.position] = mid;
    this.rms[this.position] = rms;
    this.phase[this.position] = phase;
    this.kick[this.position] = kick || 0;
    this.position = (this.position + 1) % this.capacity;
    this.count = Math.min(this.capacity, this.count + 1);
};

EnvelopeHistory.prototype.ordered = function() {
    if (this.count < this.capacity) {
        return {low: this.low.slice(), mid: this.mid.slice(), rms: this.rms.slice(), phase: this.phase.slice(), kick: this.kick.slice()};
    }
    return {
        low: this.low.slice(this.position).concat(this.low.slice(0, this.position)),
        mid: this.mid.slice(this.position).concat(this.mid.slice(0, this.position)),
        rms: this.rms.slice(this.position).concat(this.rms.slice(0, this.position)),
        phase: this.phase.slice(this.position).concat(this.phase.slice(0, this.position)),
        kick: this.kick.slice(this.position).concat(this.kick.slice(0, this.position))
    };
};

function moments(values) {
    var total = 0, squares = 0;
    for (var i = 0; i < values.length; i++) {
        total += values[i];
        squares += values[i] * values[i];
    }
    var mean = total / values.length;
    return {mean: mean, deviation: Math.sqrt(Math.max(0, squares / values.length - mean * mean))};
}

// Correlate a centered onset envelope against delayed versions of itself. Prefix
// energies normalize each lag for the amount of overlapping signal.
function autocorrelation(values, maximumLag) {
    var mean = moments(values).mean;
    var centered = [], cumulative = [0];
    var n = values.length;
    for (var i = 0; i < n; i++) {
        var x = values[i] - mean;
        centered.push(x);
        cumulative.push(cumulative[i] + x * x);
    }
    var result = [1];
    for (var lag = 1; lag <= maximumLag; lag++) {
        var dot = 0;
        for (var j = lag; j < n; j++) dot += centered[j] * centered[j - lag];
        var denominator = Math.sqrt((cumulative[n] - cumulative[lag]) * cumulative[n - lag]);
        result[lag] = denominator > 1e-8 ? dot / denominator : 0;
    }
    return result;
}

function peakOffset(left, center, right) {
    var denominator = left - 2 * center + right;
    return Math.abs(denominator) < 1e-10 ? 0 : clamp(0.5 * (left - right) / denominator, -0.5, 0.5);
}

function bestPeakNear(series, expected, radius) {
    var first = Math.max(1, Math.round(expected - radius));
    var last = Math.min(series.length - 2, Math.round(expected + radius));
    var best = first;
    for (var i = first + 1; i <= last; i++) if (series[i] > series[best]) best = i;
    if (best === first || best === last || series[best] < 0.04) return null;
    return best + peakOffset(series[best - 1], series[best], series[best + 1]);
}

// Fit the beat grid using positions of actual onset peaks. Both the tempo
// refinement and phase controller use this fit.
function fitBeatGrid(low, mid, lowWeight, period, rate, seconds) {
    var n = Math.min(low.length, Math.round(seconds * rate));
    var lo = low.slice(-n), hi = mid.slice(-n);
    var loStats = moments(lo), hiStats = moments(hi);
    var combined = [], sum = 0, sine = 0, cosine = 0;
    var step = 2 * Math.PI / period;
    for (var i = 0; i < n; i++) {
        var x = lowWeight * lo[i] / Math.max(0.001, loStats.deviation)
            + (1 - lowWeight) * hi[i] / Math.max(0.001, hiStats.deviation);
        combined.push(x);
        sum += x;
        sine += x * Math.sin(i * step);
        cosine += x * Math.cos(i * step);
    }
    var concentration = sum > 0 ? Math.sqrt(sine * sine + cosine * cosine) / sum : 0;
    if (sum < 1 || concentration < 0.20) return null;
    var phase = Math.atan2(sine, cosine) / step;
    if (phase < 0) phase += period;
    var radius = Math.max(2, Math.round(period * 0.12));
    var points = [];
    var stats = moments(combined);
    for (var beat = 0; phase + beat * period < n - radius; beat++) {
        var expected = phase + beat * period;
        if (expected < radius + 1) continue;
        var start = Math.max(1, Math.round(expected - radius));
        var end = Math.min(n - 2, Math.round(expected + radius));
        var peak = start;
        for (var j = start + 1; j <= end; j++) if (combined[j] > combined[peak]) peak = j;
        if (peak === start || peak === end || combined[peak] < stats.mean + 0.7 * stats.deviation) continue;
        var offset = peakOffset(combined[peak - 1], combined[peak], combined[peak + 1]);
        points.push({beat: beat, location: peak + offset});
    }
    if (points.length < 6) return null;
    var xMean = 0, yMean = 0;
    for (var k = 0; k < points.length; k++) {
        xMean += points[k].beat / points.length;
        yMean += points[k].location / points.length;
    }
    var cov = 0, variance = 0;
    for (var p = 0; p < points.length; p++) {
        var difference = points[p].beat - xMean;
        cov += difference * (points[p].location - yMean);
        variance += difference * difference;
    }
    if (variance <= 0) return null;
    var slope = cov / variance;
    var residual = 0;
    for (var q = 0; q < points.length; q++) {
        var error = points[q].location - yMean - slope * (points[q].beat - xMean);
        residual += error * error;
    }
    var deviation = Math.sqrt(residual / points.length);
    if (deviation > 0.065 * period || Math.abs(slope - period) > 0.018 * period) return null;
    return {
        origin: yMean - slope * xMean,
        period: slope,
        concentration: concentration,
        residual: deviation,
        length: n,
        lastOnset: points[points.length - 1].location,
        points: points
    };
}

function refinePeriod(low, mid, lowWeight, period, rate) {
    var grid = fitBeatGrid(low, mid, lowWeight, period, rate, 7.5);
    return grid ? 0.25 * period + 0.75 * grid.period : period;
}

function wrapUnit(value) { return ((value % 1) + 1) % 1; }
function wrapSigned(value) { return wrapUnit(value + 0.5) - 0.5; }

// plugphasor~ is sampled in the very same buffer as the incoming stereo audio.
// A phase error is positive when Live has already advanced past the record's beat.
function estimatePhase(history, rate, bpm, focus, trimMs) {
    if (!history.phase || history.phase.length !== history.low.length || !hasRecentPulse(history, rate)) return null;
    if (!isFinite(bpm) || bpm <= 0) return null;
    var period = 60 * rate / bpm;
    var phaseWindow = history.phase.slice(-Math.round(0.35 * rate));
    if (phaseWindow.length < 4) return null;
    // Reject a stopped or discontinuous host clock (e.g. transport jump or missing signal).
    var advance = 0;
    for (var i = 1; i < phaseWindow.length; i++) {
        if (phaseWindow[i] === null || phaseWindow[i - 1] === null || !isFinite(phaseWindow[i]) || !isFinite(phaseWindow[i - 1])) return null;
        var increment = wrapSigned(phaseWindow[i] - phaseWindow[i - 1]);
        if (increment < -0.015 || increment > 0.08) return null;
        advance += increment;
    }
    if (advance < 0.10) return null;
    var lowStats = moments(history.low), midStats = moments(history.mid);
    var lowWeight = focus === 1 ? 0.65 : 0.90;
    if (lowStats.deviation < 0.012 && midStats.deviation > lowStats.deviation * 2) lowWeight = 0.20;
    var grid = fitBeatGrid(history.low, history.mid, lowWeight, period, rate, 6);
    if (!grid || grid.residual > 0.05 * period) return null;
    var lastFrame = grid.length - 1;
    if (lastFrame - grid.lastOnset > 1.65 * grid.period) return null;
    var externalPhase = wrapUnit((lastFrame - grid.origin) / grid.period);
    var livePhase = phaseWindow[phaseWindow.length - 1];
    // Positive trim requests that the Live beat occur later than the measured input beat.
    var error = wrapSigned(livePhase - externalPhase + trimMs * bpm / 60000);
    return {error: error, milliseconds: error * 60000 / bpm, quality: grid.concentration};
}

// During calibration the user plays a single reference click per beat through
// the same output/mixer return as the Live instruments. Measure its arrival
// against the recorded host phasor, with no phase correction applied.
function measureLoopback(history, rate, bpm) {
    var count = Math.min(history.low.length, Math.round(7 * rate));
    if (count < 6 * rate || !hasRecentPulse(history, rate) || !history.phase) return null;
    var period = 60 * rate / bpm;
    var phase = history.phase.slice(-count);
    if (phase.length !== count) return null;
    for (var i = 0; i < phase.length; i++) {
        if (phase[i] === null || !isFinite(phase[i])) return null;
        if (i > 0 && Math.abs(wrapSigned(phase[i] - phase[i - 1]) - 1 / period) > 0.004) return null;
    }
    var lowStats = moments(history.low.slice(-count)), midStats = moments(history.mid.slice(-count));
    var lowWeight = lowStats.deviation > midStats.deviation * 1.1 ? 0.75 : 0.20;
    var grid = fitBeatGrid(history.low, history.mid, lowWeight, period, rate, 7);
    if (!grid || grid.concentration < 0.45 || grid.residual > 0.025 * period
        || grid.points.length < 0.75 * (count / period - 1)) return null;
    var arrivals = [], sine = 0, cosine = 0;
    for (var p = 0; p < grid.points.length; p++) {
        var location = grid.points[p].location;
        var index = Math.floor(location);
        var arrival = wrapUnit(phase[index] + (location - index) * wrapSigned(phase[index + 1] - phase[index]));
        arrivals.push(arrival);
        sine += Math.sin(2 * Math.PI * arrival);
        cosine += Math.cos(2 * Math.PI * arrival);
    }
    var meanPhase = Math.atan2(sine, cosine) / (2 * Math.PI);
    for (var a = 0; a < arrivals.length; a++) {
        if (Math.abs(wrapSigned(arrivals[a] - meanPhase)) * 60000 / bpm > 12) return null;
    }
    if (count - 1 - grid.lastOnset > 1.65 * period) return null;
    return meanPhase * 60000 / bpm;
}

function LatencyCalibration(bpm) {
    this.bpm = bpm;
    this.elapsed = 0;
    this.readings = [];
}

LatencyCalibration.prototype.update = function(history, rate, elapsed) {
    this.elapsed += elapsed;
    var arrival = measureLoopback(history, rate, this.bpm);
    if (arrival === null) this.readings = [];
    else {
        this.readings.push(arrival);
        if (this.readings.length > 4) this.readings.shift();
        if (this.readings.length === 4 && Math.max.apply(null, this.readings) - Math.min.apply(null, this.readings) <= 8) {
            var mean = moments(this.readings).mean;
            if (Math.abs(mean) > MAX_TRIM_MS) return {message: "Return delay out of range"};
            return {trim: Math.round(-mean)};
        }
    }
    if (this.elapsed >= 16) return {message: "No stable return click"};
    return null;
};

function PhaseController() {
    this.correction = 0;
}

PhaseController.prototype.reset = function() { this.correction = 0; };
PhaseController.prototype.update = function(error) {
    if (!isFinite(error)) { this.reset(); return 0; }
    // At the half-beat boundary either direction is equivalent; retain the
    // existing nudge direction until the error leaves that ambiguous boundary.
    if (Math.abs(error) > 0.44 && Math.abs(this.correction) > 0.1) {
        error = this.correction > 0 ? -Math.abs(error) : Math.abs(error);
    }
    var desired = Math.abs(error) <= PHASE_DEADBAND ? 0 : clamp(-PHASE_GAIN * error, -MAX_NUDGE_BPM, MAX_NUDGE_BPM);
    this.correction += clamp(desired - this.correction, -NUDGE_SLEW, NUDGE_SLEW);
    if (Math.abs(this.correction) < 0.05) this.correction = 0;
    return this.correction;
};

function hasRecentPulse(history, rate) {
    var recent = Math.round(1.8 * rate);
    var rms = history.rms.slice(-recent), low = history.low.slice(-recent), mid = history.mid.slice(-recent);
    if (rms.length < recent || moments(rms).mean < MIN_SIGNAL) return false;
    var lowStats = moments(low), midStats = moments(mid);
    return Math.max(lowStats.deviation, midStats.deviation) >= 0.007;
}

// Only accept a Kick-mode candidate if recent bass-dominant attacks support
// that beat grid. Mid-range percussion can maintain a strong autocorrelation
// in a breakdown even when the record's kick has disappeared.
function hasRecentKick(history, rate) {
    if (!history.kick || history.kick.length < Math.round(1.8 * rate)) return false;
    var count = Math.round(1.8 * rate);
    var kick = moments(history.kick.slice(-count)).deviation;
    var low = moments(history.low.slice(-count)).deviation;
    var mid = moments(history.mid.slice(-count)).deviation;
    return kick >= 0.004 && kick >= 0.35 * Math.max(low, mid);
}

function kickSupportsTempo(history, rate, bpm) {
    var period = 60 * rate / bpm;
    var kick = history.kick.slice(-Math.round(6 * rate));
    var lag = Math.round(period);
    var radius = Math.max(2, Math.round(period * 0.025));
    var correlation = autocorrelation(kick, 2 * lag + radius);
    var first = Math.max.apply(null, correlation.slice(lag - radius, lag + radius + 1));
    var second = Math.max.apply(null, correlation.slice(2 * lag - radius, 2 * lag + radius + 1));
    return first >= 0.20 && second >= 0.20;
}

function estimateTempo(history, rate, bounds, preferred, focus) {
    var n = history.low.length;
    if (n < MIN_SECONDS * rate || !hasRecentPulse(history, rate)) return null;
    var kickMode = focus !== 1;
    if (kickMode && !hasRecentKick(history, rate)) {
        return {confident: false, reason: "Waiting for kick / holding"};
    }
    var minLag = Math.ceil(60 * rate / bounds[1]);
    var maxLag = Math.floor(60 * rate / bounds[0]);
    var maxHarmonicLag = Math.min(n - 2, 3 * maxLag + 4);
    var lowCorrelation = autocorrelation(history.low, maxHarmonicLag);
    var midCorrelation = autocorrelation(history.mid, maxHarmonicLag);
    var lowStats = moments(history.low), midStats = moments(history.mid);
    // The balanced setting is useful for records led by snares or breakbeats.
    var lowWeight = focus === 1 ? 0.58 : 0.83;
    if (!kickMode && lowStats.deviation < 0.012 && midStats.deviation > lowStats.deviation * 2) lowWeight = 0.18;
    if (midStats.deviation < 0.008 && lowStats.deviation > midStats.deviation * 2) lowWeight = 0.98;
    var correlation = [];
    for (var i = 0; i <= maxHarmonicLag; i++) {
        correlation[i] = lowWeight * lowCorrelation[i] + (1 - lowWeight) * midCorrelation[i];
    }
    var score = [];
    function scoreAt(lag) {
        return 0.68 * correlation[lag] + 0.23 * correlation[2 * lag] + 0.09 * correlation[3 * lag];
    }
    for (var j = minLag - 1; j <= maxLag + 1; j++) score[j] = scoreAt(j);
    var candidates = [];
    for (var lag = minLag; lag <= maxLag; lag++) {
        if (score[lag] < score[lag - 1] || score[lag] < score[lag + 1]) continue;
        var bpm = 60 * rate / lag;
        // A small reference-tempo preference resolves half/double peaks without
        // overpowering stronger new audio evidence.
        var prior = preferred > 0 ? 0.035 * Math.exp(-Math.pow(Math.log(bpm / preferred) / 0.10, 2)) : 0;
        candidates.push({lag: lag, score: score[lag], rank: score[lag] + prior});
    }
    if (!candidates.length) return null;
    candidates.sort(function(a, b) { return b.rank - a.rank; });
    var best = candidates[0];
    var runner = null;
    for (var c = 1; c < candidates.length; c++) {
        if (Math.abs(candidates[c].lag - best.lag) > 0.045 * best.lag) { runner = candidates[c]; break; }
    }
    var margin = runner ? best.rank - runner.rank : best.rank;
    var period = best.lag + peakOffset(score[best.lag - 1], score[best.lag], score[best.lag + 1]);
    // Longer lags provide finer tempo resolution than the first correlation peak.
    var sum = period * 0.55, weight = 0.55;
    for (var h = 2; h <= 3; h++) {
        var peak = bestPeakNear(correlation, period * h, Math.max(3, period * h * 0.018));
        if (peak !== null) {
            var w = h === 2 ? 0.30 : 0.15;
            sum += w * peak / h;
            weight += w;
        }
    }
    period = refinePeriod(history.low, history.mid, lowWeight, sum / weight, rate);
    var finalBpm = clamp(60 * rate / period, bounds[0], bounds[1]);
    var confidence = clamp((best.score - 0.12) / 0.68, 0, 1) * 0.8
        + clamp(margin / 0.20, 0, 1) * 0.2;
    if (kickMode && !kickSupportsTempo(history, rate, finalBpm)) {
        return {bpm: finalBpm, confident: false, reason: "Unconfirmed kick grid / holding", confidence: confidence};
    }
    return {bpm: finalBpm, score: best.score, margin: margin, confidence: confidence,
        confident: (best.score >= MIN_CORRELATION && margin >= MIN_MARGIN)
            || (best.score >= 0.16 && margin >= 0.10)};
}

// State transitions are kept independent of Max and the Live API for repeatable tests.
function TempoFollower(emit) {
    this.emit = emit;
    this.enabled = false;
    this.nativeActive = false;
    this.deviceActive = true;
    this.playing = false;
    this.phaseEnabled = false;
    this.masterBpm = null;
    this.locked = null;
    this.candidate = null;
    this.pending = 0;
    this.fresh = false;
    this.previousWrite = null;
    this.lastCommand = null;
    this.masterBeforeCommand = null;
    this.commandedCorrection = 0;
    this.phase = new PhaseController();
    this.phaseResult = null;
    this.status = "Waiting for audio";
}

TempoFollower.prototype.setEnabled = function(value) {
    if (!value) this.clearPhase(true);
    this.enabled = Boolean(value);
    this.previousWrite = null;
    if (this.enabled && this.fresh && this.locked !== null) this.write();
};

TempoFollower.prototype.setDeviceActive = function(active) {
    if (!active) this.clearPhase(true);
    this.deviceActive = Boolean(active);
    this.fresh = false;
};

TempoFollower.prototype.setPlaying = function(value) {
    this.playing = Boolean(value);
    if (!this.playing) {
        this.clearPhase(true);
        this.phaseResult = null;
    }
};

TempoFollower.prototype.setPhaseEnabled = function(value) {
    if (!value) this.clearPhase(true);
    this.phaseEnabled = Boolean(value);
};

TempoFollower.prototype.setMaster = function(value) {
    if (!isFinite(value) || value < 20 || value > 999) return;
    this.masterBpm = value;
    if (this.previousWrite !== null && Math.abs(value - this.previousWrite) < 0.075) {
        this.previousWrite = null;
    }
};

TempoFollower.prototype.setNativeActive = function(active) {
    this.nativeActive = Boolean(active);
    this.previousWrite = null;
    if (this.nativeActive) this.clearPhase(false);
};

TempoFollower.prototype.sendTempo = function(bpm, correction) {
    this.lastCommand = bpm;
    this.masterBeforeCommand = this.masterBpm;
    this.commandedCorrection = correction;
    this.previousWrite = bpm;
    this.emit(bpm);
};

TempoFollower.prototype.clearPhase = function(restore) {
    this.phase.reset();
    // Restore the detected base tempo when our temporary nudge is still applied.
    // Avoid overwriting a tempo supplied by another authority or a manual change.
    if (restore && this.enabled && !this.nativeActive && this.locked !== null && this.masterBpm !== null
        && Math.abs(this.commandedCorrection) >= 0.05 && this.lastCommand !== null) {
        var base = Math.round(this.locked * 10) / 10;
        var ownTempo = Math.abs(this.masterBpm - this.lastCommand) < 0.22;
        var pendingTempo = this.previousWrite !== null && this.masterBeforeCommand !== null
            && Math.abs(this.masterBpm - this.masterBeforeCommand) < 0.22;
        if ((ownTempo || pendingTempo) && (Math.abs(this.masterBpm - base) >= 0.075 || this.previousWrite !== null)) {
            this.sendTempo(base, 0);
        }
    }
    this.commandedCorrection = 0;
};

TempoFollower.prototype.reacquire = function() {
    this.clearPhase(true);
    this.phaseResult = null;
    this.locked = null;
    this.candidate = null;
    this.pending = 0;
    this.fresh = false;
    this.previousWrite = null;
    this.status = "Gathering rhythmic evidence";
};

TempoFollower.prototype.write = function() {
    if (!this.enabled || !this.deviceActive || this.nativeActive || !this.fresh || this.locked === null || this.masterBpm === null) return;
    var bpm = Math.round((this.locked + this.phase.correction) * 10) / 10;
    if (Math.abs(bpm - this.masterBpm) < 0.075) return;
    if (this.previousWrite !== null && Math.abs(bpm - this.previousWrite) < 0.075) {
        // An external tempo authority may be overriding the last write. Do not
        // repeatedly fight it at the same target tempo.
        return;
    }
    this.sendTempo(bpm, this.phase.correction);
};

TempoFollower.prototype.update = function(result, phaseResult) {
    this.phaseResult = phaseResult || null;
    if (!result || !result.confident) {
        this.clearPhase(true);
        this.candidate = null;
        this.pending = 0;
        this.fresh = false;
        this.status = result ? (result.reason || "Uncertain pulse / holding") : "Listening / holding last tempo";
        return;
    }
    var bpm = result.bpm;
    var reference = this.locked !== null ? this.locked : this.masterBpm;
    var largeChange = reference !== null && Math.abs(bpm - reference) / reference >= 0.12;
    // Large changes need stronger evidence: an offbeat or triplet can otherwise
    // be mistaken for a different tempo during a quiet or ambiguous passage.
    if (largeChange && (result.confidence < 0.34 || result.margin < 0.055)) {
        this.clearPhase(true);
        this.candidate = null;
        this.pending = 0;
        this.fresh = false;
        this.status = "Uncertain tempo change / holding";
        return;
    }
    if (this.locked !== null && Math.abs(bpm - this.locked) <= CLOSE_BPM) {
        this.locked += clamp((bpm - this.locked) * 0.40, -0.45, 0.45);
        this.candidate = null;
        this.pending = 0;
        this.fresh = true;
        this.status = "Stable pulse";
    } else {
        // A new record or an apparent octave jump must remain consistent before
        // changing Live's tempo. The previous master tempo holds during acquisition.
        this.clearPhase(true);
        if (this.candidate !== null && Math.abs(bpm - this.candidate) <= 0.9) {
            this.candidate = (this.candidate * this.pending + bpm) / (this.pending + 1);
            this.pending++;
        } else {
            this.candidate = bpm;
            this.pending = 1;
        }
        this.fresh = false;
        this.status = "Confirming " + bpm.toFixed(1) + " BPM";
        var required = this.locked !== null && Math.abs(bpm - this.locked) > 6 ? CONFIRMATIONS + 2 : CONFIRMATIONS;
        if (this.pending >= required) {
            this.locked = this.candidate;
            this.candidate = null;
            this.pending = 0;
            this.fresh = true;
            this.status = "Stable pulse";
            this.previousWrite = null;
        }
    }
    if (this.fresh && this.enabled && this.deviceActive && this.phaseEnabled && this.playing && !this.nativeActive && phaseResult
        && this.masterBpm !== null && Math.abs(this.masterBpm - this.locked) <= MAX_NUDGE_BPM + 0.5) {
        this.phase.update(phaseResult.error);
    } else {
        this.clearPhase(true);
    }
    this.write();
};

var selectedRange = 0;
var selectedFocus = 0;
var sampleRate = 44100;
var audioBuffer = null;
var extractor = null;
var history = null;
var framesSinceEstimate = 0;
var previousRead = -1;
var previousFrameCount = -1;
var previousTime = 0;
var latestResult = null;
var lastDetected = "";
var lastMaster = "";
var lastStatus = "";
var lastPhase = "";
var lastNudge = "";
var phaseTrimMs = 0;
var calibration = null;
var calibrationMessage = "";
var follower = new TempoFollower(function(bpm) { outlet(0, bpm); });

function showDetected() {
    var text = follower.locked !== null && follower.fresh ? follower.locked.toFixed(1) + " BPM"
        : latestResult && latestResult.confident ? latestResult.bpm.toFixed(1) + " BPM ?"
        : follower.locked !== null ? follower.locked.toFixed(1) + " BPM (hold)" : "Waiting for BPM";
    if (text !== lastDetected) { outlet(1, "set", text); lastDetected = text; }
}

function showMaster() {
    var text = follower.masterBpm === null ? "Live: -- BPM" : "Live: " + follower.masterBpm.toFixed(1) + " BPM";
    if (text !== lastMaster) { outlet(2, "set", text); lastMaster = text; }
}

function showStatus() {
    var text = !follower.deviceActive ? "Device off" : follower.nativeActive && follower.enabled ? "Disable Live's built-in Follow"
        : follower.status;
    if (follower.fresh && follower.deviceActive && !follower.nativeActive) {
        text = (follower.enabled ? "Following" : "Hold / detected") + " | "
            + Math.round((latestResult ? latestResult.confidence : 0) * 100) + "% confidence";
        if (follower.enabled && follower.previousWrite !== null && follower.masterBpm !== null
            && Math.abs(follower.previousWrite - follower.masterBpm) > 0.3) {
            text = "Waiting for Live tempo confirmation";
        }
    }
    if (text !== lastStatus) { outlet(3, "set", text); lastStatus = text; }
}

function showPhase() {
    var reading = follower.phaseResult;
    var text = !follower.playing ? "Start Live transport" : !reading || !follower.fresh ? "Finding beat phase" :
        (reading.milliseconds >= 0 ? "+" : "") + Math.round(reading.milliseconds) + " ms";
    var nudge = !follower.deviceActive ? "Device off" : !follower.phaseEnabled ? "Phase Sync off" : !follower.enabled ? "Enable Follow to sync" :
        follower.nativeActive ? "Disable Live's Follow" : !follower.playing ? "Transport stopped" :
        !reading || !follower.fresh ? "Waiting for stable beats" :
        Math.abs(follower.phase.correction) >= 0.05 ? "Nudge " + (follower.phase.correction > 0 ? "+" : "") + follower.phase.correction.toFixed(1) + " BPM" :
        Math.abs(reading.error) <= PHASE_DEADBAND ? "Aligned" : "Waiting to nudge";
    if (calibration || calibrationMessage) {
        text = calibration ? "Measuring return..." : "Calibration";
        nudge = calibration ? "Play Live click only" : calibrationMessage;
    }
    if (text !== lastPhase) { outlet(4, "set", text); lastPhase = text; }
    if (nudge !== lastNudge) { outlet(5, "set", nudge); lastNudge = nudge; }
}

function onEnvelope(low, mid, rms, phase, kick) {
    history.push(low, mid, rms, phase, kick);
    framesSinceEstimate++;
    if (framesSinceEstimate < ESTIMATE_INTERVAL * extractor.frameRate) return;
    framesSinceEstimate = 0;
    var window = history.ordered();
    if (calibration) {
        var outcome = calibration.update(window, extractor.frameRate, ESTIMATE_INTERVAL);
        if (outcome) finishCalibration(outcome);
        return;
    }
    var reference = follower.locked !== null ? follower.locked : follower.masterBpm;
    latestResult = estimateTempo(window, extractor.frameRate, RANGES[selectedRange], reference, selectedFocus);
    var result = follower.playing && latestResult && latestResult.confident ?
        estimatePhase(window, extractor.frameRate, latestResult.bpm, selectedFocus, phaseTrimMs) : null;
    follower.update(latestResult, result);
    showDetected();
    showStatus();
    showPhase();
}

function finishCalibration(outcome) {
    calibration = null;
    history = new EnvelopeHistory(extractor.frameRate);
    framesSinceEstimate = 0;
    latestResult = null;
    follower.reacquire();
    if (typeof outcome.trim === "number") {
        phaseTrimMs = outcome.trim;
        outlet(6, phaseTrimMs);
        calibrationMessage = "Trim " + phaseTrimMs + " ms calibrated";
    } else calibrationMessage = outcome.message;
    showDetected();
    showStatus();
    showPhase();
}

function calibrate() {
    if (calibration) {
        finishCalibration({message: "Calibration cancelled"});
        return;
    }
    if (follower.enabled || follower.nativeActive) calibrationMessage = "Set Hold / disable Live Follow";
    else if (!follower.deviceActive || !follower.playing) calibrationMessage = "Start Live transport";
    else if (follower.masterBpm === null || follower.masterBpm < 60 || follower.masterBpm > 180) {
        calibrationMessage = "Set fixed 60-180 BPM";
    } else {
        calibrationMessage = "";
        resetAnalysis();
        calibration = new LatencyCalibration(follower.masterBpm);
    }
    showPhase();
}

function resetAnalysis() {
    if (calibration) {
        calibration = null;
        calibrationMessage = "Calibration interrupted";
    }
    extractor = new EnvelopeExtractor(sampleRate, onEnvelope);
    history = new EnvelopeHistory(extractor.frameRate);
    framesSinceEstimate = 0;
    latestResult = null;
    follower.reacquire();
    showDetected();
    showStatus();
    showPhase();
}

function samplerate(value) {
    if (value >= 8000 && value <= 192000 && value !== sampleRate) {
        sampleRate = value;
        previousRead = -1;
        previousTime = 0;
        resetAnalysis();
    }
}

function readPart(channel, start, count, total) {
    var first = Math.min(count, total - start);
    var values = audioBuffer.peek(channel, start, first);
    if (first === 1) values = [values];
    if (first < count) {
        var tail = audioBuffer.peek(channel, 0, count - first);
        if (count - first === 1) tail = [tail];
        values = values.concat(tail);
    }
    return values;
}

function msg_float(phase) {
    if (!audioBuffer) audioBuffer = new Buffer(BUFFER_NAME);
    if (!extractor) resetAnalysis();
    var total = audioBuffer.framecount();
    if (total < 8192 || audioBuffer.channelcount() < 2) return;
    var now = new Date().getTime();
    var position = Math.min(total - 1, Math.floor(clamp(phase, 0, 1) * total));
    var guard = 4096;
    var end = (position - guard + total) % total;
    if (previousFrameCount !== total || previousRead < 0 || (previousTime && now - previousTime > 1000 * (total - guard) / sampleRate)) {
        previousFrameCount = total;
        previousRead = end;
        previousTime = now;
        resetAnalysis();
        return;
    }
    var count = (end - previousRead + total) % total;
    previousTime = now;
    if (count === 0) return;
    if (count > sampleRate * 1.5) {
        previousRead = end;
        resetAnalysis();
        return;
    }
    var left = readPart(1, previousRead, count, total);
    var right = readPart(2, previousRead, count, total);
    var livePhase = audioBuffer.channelcount() >= 3 ? readPart(3, previousRead, count, total) : null;
    previousRead = end;
    if (left.length !== count || right.length !== count || (livePhase && livePhase.length !== count)) { resetAnalysis(); return; }
    extractor.process(left, right, livePhase);
}

function follow(value) {
    if (value) {
        if (calibration) finishCalibration({message: "Calibration cancelled"});
        calibrationMessage = "";
    }
    follower.setEnabled(value);
    showStatus(); showPhase();
}
function master(value) {
    follower.setMaster(value);
    if (calibration && Math.abs(follower.masterBpm - calibration.bpm) > 0.15) finishCalibration({message: "Tempo changed; retry"});
    showMaster(); showStatus();
}
function nativefollower(value) {
    follower.setNativeActive(value);
    if (value && calibration) finishCalibration({message: "Disable Live Follow"});
    showStatus(); showPhase();
}
function playing(value) {
    follower.setPlaying(value);
    if (!value && calibration) finishCalibration({message: "Transport stopped; retry"});
    showPhase();
}
function deviceactive(value) {
    var active = Boolean(value);
    if (active === follower.deviceActive) return;
    follower.setDeviceActive(active);
    resetAnalysis();
}
function phasesync(value) { follower.setPhaseEnabled(value); showPhase(); }
function phasetrim(value) {
    var next = clamp(value, -MAX_TRIM_MS, MAX_TRIM_MS);
    if (!calibration && next === phaseTrimMs) return;
    phaseTrimMs = next;
    if (calibration) finishCalibration({message: "Calibration cancelled"});
    calibrationMessage = "";
    follower.clearPhase(true);
    follower.phaseResult = null;
    showPhase();
}
function range(value) { selectedRange = clamp(Math.round(value), 0, RANGES.length - 1); resetAnalysis(); }
function focus(value) { selectedFocus = value ? 1 : 0; resetAnalysis(); }
function rescan() { calibrationMessage = ""; resetAnalysis(); }
function loadbang() { resetAnalysis(); showMaster(); }
