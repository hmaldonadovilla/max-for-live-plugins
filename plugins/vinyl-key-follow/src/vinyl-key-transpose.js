/* SPDX-License-Identifier: MIT — Copyright (c) 2026 Hector Maldonado */
/* Vinyl Key Transpose — Max 8 / Live 11. MIDI pitch transposition and scale constraint. */
inlets = 1;
outlets = 3;
autowatch = 0;

var NOTES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
var MAJOR = [0, 2, 4, 5, 7, 9, 11];
var MINOR = [0, 2, 3, 5, 7, 8, 10];
var sourceRoot = 0;
var targetRoot = -1;
var targetMode = 0;
var behavior = 0; // 0: transpose + scale, 1: transpose, 2: scale only
var sourceMode = 2; // 0: major, 1: minor, 2: unspecified
var played = {};
var outputCounts = {};
var statusByte = 0;
var runningStatus = 0;
var data = [];
var sysex = false;
var lastLabel = "";
var lastShift = "";

function mod12(value) { return ((value % 12) + 12) % 12; }
function shiftFor(root, source) {
    var shift = mod12(root - source);
    return shift > 6 ? shift - 12 : shift;
}
function inRange(pitch) {
    while (pitch < 0) pitch += 12;
    while (pitch > 127) pitch -= 12;
    return pitch;
}
function isInScale(pitch) {
    var offsets = targetMode ? MINOR : MAJOR;
    return offsets.indexOf(mod12(pitch - targetRoot)) >= 0;
}
function constrain(pitch) {
    if (isInScale(pitch)) return pitch;
    for (var distance = 1; distance <= 2; distance++) {
        if (pitch - distance >= 0 && isInScale(pitch - distance)) return pitch - distance;
        if (pitch + distance <= 127 && isInScale(pitch + distance)) return pitch + distance;
    }
    return pitch;
}
function mappedPitch(pitch) {
    if (targetRoot < 0) return pitch;
    var shifted = behavior === 2 ? pitch : inRange(pitch + shiftFor(targetRoot, sourceRoot));
    if (behavior === 1) return shifted;
    // Map source scale degrees when known, preserving the intended melodic contour
    // when the music changes between major and minor.
    if (behavior === 0 && sourceMode < 2) {
        var from = sourceMode ? MINOR : MAJOR;
        var to = targetMode ? MINOR : MAJOR;
        var degree = from.indexOf(mod12(pitch - sourceRoot));
        if (degree >= 0) shifted = inRange(shifted + to[degree] - from[degree]);
    }
    return constrain(shifted);
}
function sendBytes(bytes) {
    for (var i = 0; i < bytes.length; i++) outlet(0, bytes[i]);
}
function voiceKey(channel, pitch) { return channel * 128 + pitch; }
function noteOn(channel, pitch, velocity) {
    var mapped = mappedPitch(pitch);
    var inputKey = voiceKey(channel, pitch), outputKey = voiceKey(channel, mapped);
    if (!played[inputKey]) played[inputKey] = [];
    played[inputKey].push(mapped);
    var count = outputCounts[outputKey] || 0;
    outputCounts[outputKey] = count + 1;
    // Two notes can quantize to one output note. Do not send duplicate note-ons.
    if (count === 0) sendBytes([144 + channel, mapped, velocity]);
}
function noteOff(channel, pitch, velocity, originalStatus) {
    var inputKey = voiceKey(channel, pitch), queue = played[inputKey];
    // Release the original mapped pitch, even when the detected key has changed.
    if (!queue || queue.length === 0) {
        if (!outputCounts[voiceKey(channel, pitch)]) sendBytes([originalStatus, pitch, velocity]);
        return;
    }
    var mapped = queue.shift();
    if (queue.length === 0) delete played[inputKey];
    var outputKey = voiceKey(channel, mapped), count = outputCounts[outputKey] || 0;
    if (count <= 1) {
        delete outputCounts[outputKey];
        sendBytes([originalStatus, mapped, velocity]);
    } else outputCounts[outputKey] = count - 1;
}
function releaseChannel(channel) {
    var start = channel * 128, end = start + 127;
    for (var k in outputCounts) {
        var id = Number(k);
        if (id >= start && id <= end) { sendBytes([128 + channel, id - start, 0]); delete outputCounts[k]; }
    }
    for (var p in played) {
        var inputId = Number(p);
        if (inputId >= start && inputId <= end) delete played[p];
    }
}
function panic() {
    for (var channel = 0; channel < 16; channel++) releaseChannel(channel);
}
function messageLength(status) {
    if (status >= 128 && status <= 239) {
        var type = status & 240;
        return type === 192 || type === 208 ? 1 : 2;
    }
    if (status === 241 || status === 243) return 1;
    if (status === 242) return 2;
    return 0;
}
function handleMessage(status, values) {
    if (status < 240) {
        var type = status & 240, channel = status & 15;
        if (type === 144 && values[1] > 0) { noteOn(channel, values[0], values[1]); return; }
        if (type === 128 || (type === 144 && values[1] === 0)) { noteOff(channel, values[0], values[1], status); return; }
        if (type === 160) {
            var queue = played[voiceKey(channel, values[0])];
            if (queue && queue.length) {
                var sent = {};
                for (var i = 0; i < queue.length; i++) {
                    if (!sent[queue[i]]) { sendBytes([status, queue[i], values[1]]); sent[queue[i]] = true; }
                }
            }
            return;
        }
        if (type === 176 && (values[0] === 120 || values[0] === 123)) releaseChannel(channel);
    }
    sendBytes([status].concat(values));
}
// Raw MIDI parser including running status, interleaved realtime bytes and SysEx.
function msg_int(byte) {
    if (byte < 0 || byte > 255) return;
    if (byte >= 248) { outlet(0, byte); return; }
    if (sysex) {
        if (byte < 128 || byte === 247) { outlet(0, byte); if (byte === 247) sysex = false; return; }
        sysex = false;
    }
    if (byte >= 128) {
        data = [];
        if (byte === 240) { sysex = true; runningStatus = 0; statusByte = 0; outlet(0, byte); return; }
        runningStatus = byte < 240 ? byte : 0;
        statusByte = byte;
        if (messageLength(byte) === 0) { outlet(0, byte); statusByte = 0; }
        return;
    }
    if (!statusByte) statusByte = runningStatus;
    if (!statusByte) return;
    data.push(byte);
    if (data.length === messageLength(statusByte)) {
        handleMessage(statusByte, data);
        statusByte = runningStatus;
        data = [];
    }
}
function list() {
    for (var i = 0; i < arguments.length; i++) msg_int(arguments[i]);
}
function display() {
    var label = targetRoot < 0 ? "Waiting for key" : NOTES[targetRoot] + (targetMode ? " minor" : " major");
    var delta = targetRoot < 0 || behavior === 2 ? 0 : shiftFor(targetRoot, sourceRoot);
    var shift = targetRoot < 0 ? "MIDI passes through" : (behavior === 2 ? "Scale only" : (delta >= 0 ? "+" : "") + delta + " semitones");
    if (label !== lastLabel) { outlet(1, "set", label); lastLabel = label; }
    if (shift !== lastShift) { outlet(2, "set", shift); lastShift = shift; }
}
function key(root, mode) {
    if (root < 0 || root > 11 || (mode !== 0 && mode !== 1)) return;
    targetRoot = root;
    targetMode = mode;
    display();
}
function source(root) { sourceRoot = Math.max(0, Math.min(11, Math.round(root))); display(); }
function sourcescale(mode) { sourceMode = Math.max(0, Math.min(2, Math.round(mode))); }
function followmode(mode) { behavior = Math.max(0, Math.min(2, Math.round(mode))); display(); }
function loadbang() { display(); }
