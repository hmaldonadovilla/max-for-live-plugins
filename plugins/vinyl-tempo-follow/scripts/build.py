#!/usr/bin/env python3
"""Build the Vinyl Tempo Follow Max 8 audio device and dependencies."""

import argparse
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "tools"))
from max_device import Patch

PLUGIN = Path(__file__).resolve().parents[1]
DEVICES = PLUGIN / "devices"
BUFFER = "vinyl-tempo-follow-audio-v2"


def audio_device():
    p = Patch("audio", 560)
    p.obj("audio-in", "plugin~", (35, 40, 65, 22), 2, 2, ["signal", "signal"])
    p.obj("audio-out", "plugout~", (35, 480, 65, 22), 2, 2, ["signal", "signal"])
    p.obj("ring-buffer", f"buffer~ {BUFFER} 4000 3", (155, 40, 320, 22), 1, 2, ["float", "bang"])
    p.obj("recorder", f"record~ {BUFFER} 3 @loop 1", (155, 100, 330, 22), 5, 1, ["signal"])
    p.obj("beat-phase", "plugphasor~", (35, 100, 95, 22), 0, 1, ["signal"])
    p.obj("start", "loadmess 1", (510, 40, 80, 22), 1, 1, ["int"])
    p.obj("snapshot", "snapshot~ 125", (155, 150, 100, 22), 2, 1, ["float"])
    p.obj("defer", "deferlow", (155, 190, 65, 22), 1, 1)
    p.obj("dsp", "dspstate~", (510, 100, 105, 22), 1, 4, ["int", "float", "int", "int"])
    p.obj("analyzer", "js vinyl-tempo-follow.js", (155, 250, 190, 22), 1, 7)
    p.obj("loaded", "live.thisdevice", (665, 40, 110, 22), 1, 3)
    p.obj("song-path", "live.path live_set", (665, 100, 150, 22), 1, 3)
    p.obj("song-object", "live.object", (665, 210, 105, 22), 2, 2)
    p.obj("tempo-observer", "live.observer tempo", (510, 155, 150, 22), 2, 2)
    p.obj("native-observer", "live.observer tempo_follower_enabled", (665, 155, 230, 22), 2, 2)
    p.obj("playing-observer", "live.observer is_playing", (790, 210, 170, 22), 2, 2)
    p.obj("device-path", "live.path this_device", (790, 70, 145, 22), 1, 3)
    p.obj("active-observer", "live.observer is_active", (790, 100, 145, 22), 2, 2)
    p.obj("playing-defer", "deferlow", (790, 240, 65, 22), 1, 1)
    p.obj("active-defer", "deferlow", (790, 130, 65, 22), 1, 1)
    p.obj("tempo-command", "prepend set tempo", (665, 250, 150, 22), 1, 1)
    p.msg("restore-controls", "outputvalue", 510, 290)
    p.comment("detected-label", "DETECTED TEMPO", (10, 5, 230, 16), (20, 350, 190, 17), 10)
    p.comment("detected", "Waiting for BPM", (10, 19, 305, 32), (20, 375, 245, 31), 22)
    p.comment("master-display", "Live: -- BPM", (10, 52, 305, 18), (20, 415, 240, 18), 13)
    p.comment("status", "Listening", (10, 73, 305, 18), (20, 440, 290, 18), 11)
    p.text_button("follow", "Hold", "Follow", (10, 97, 150, 23), (400, 340, 125, 22),
                  toggle=True, label="Follow master tempo", initial=0)
    p.text_button("rescan", "Rescan", "Rescan", (165, 97, 150, 23), (530, 340, 105, 22))
    p.comment("range-label", "BPM RANGE", (10, 124, 180, 13), (400, 375, 190, 15), 10)
    p.comment("focus-label", "PULSE FOCUS", (211, 124, 103, 13), (595, 375, 100, 15), 10)
    p.enum("range", "BPM range", ["105–195 Electronic", "105–155 House/Techno", "140–195 Breaks/DnB", "80–120 Downtempo", "80–195 Wide"],
           0, (10, 139, 196, 21), (400, 400, 190, 20))
    p.enum("focus", "Pulse focus", ["Kick", "Balanced"], 0, (211, 139, 104, 21), (595, 400, 100, 20))
    p.comment("phase-label", "LIVE BEAT PHASE", (337, 5, 213, 16), (20, 485, 190, 17), 10)
    p.comment("phase-display", "Start Live transport", (337, 19, 213, 31), (20, 512, 213, 31), 19)
    p.comment("nudge", "Phase Sync off", (337, 52, 213, 33), (250, 490, 213, 22), 11)
    p.text_button("phase-sync", "Phase Sync off", "Phase Sync on", (337, 97, 213, 23), (755, 340, 150, 22),
                  toggle=True, label="Phase synchronization", initial=0)
    p.comment("trim-label", "PHASE TRIM (ms)", (337, 124, 213, 13), (755, 375, 130, 15), 10)
    p.parameters["phase-trim"] = ["Phase trim (ms)", "Phase trim", 0]
    p.box("phase-trim", "live.numbox", (790, 400, 110, 22), 1, 2,
          presentation=1, presentation_rect=[337, 139, 105, 21], varname="phase-trim",
          parameter_enable=1, outlettype=["", "float"],
          saved_attribute_attributes={"valueof": {
              "parameter_longname": "Phase trim (ms)", "parameter_shortname": "Phase trim",
              "parameter_type": 0, "parameter_unitstyle": 0,
              "parameter_mmin": -150.0, "parameter_mmax": 150.0,
              "parameter_initial_enable": 1, "parameter_initial": [0],
          }})
    p.text_button("calibrate", "Calibrate", "Calibrate", (447, 139, 103, 21), (790, 470, 110, 22))
    p.msg("calibrate-command", "calibrate", 790, 500)
    p.connect("calibrate", "calibrate-command")
    p.connect("calibrate-command", "analyzer")
    p.connect("beat-phase", "recorder", inlet=2)
    for channel in range(2):
        p.connect("audio-in", "audio-out", channel, channel)
        p.connect("audio-in", "recorder", channel, channel)
    p.connect("start", "recorder")
    p.connect("recorder", "snapshot")
    p.connect("snapshot", "defer")
    p.connect("defer", "analyzer")
    p.command("sample-rate", "samplerate", "dsp", "analyzer", 510, 125, 1)
    p.connect("loaded", "dsp")
    p.connect("loaded", "song-path")
    p.connect("loaded", "device-path")
    p.connect("loaded", "restore-controls")
    p.connect("song-path", "song-object", inlet=1)
    p.connect("song-path", "tempo-observer", inlet=1)
    p.connect("song-path", "native-observer", inlet=1)
    p.connect("song-path", "playing-observer", inlet=1)
    p.connect("device-path", "active-observer", inlet=1)
    p.connect("playing-observer", "playing-defer")
    p.connect("active-observer", "active-defer")
    p.command("playing-feedback", "playing", "playing-defer", "analyzer", 790, 270)
    p.command("active-feedback", "deviceactive", "active-defer", "analyzer", 900, 155)
    p.command("master-feedback", "master", "tempo-observer", "analyzer", 510, 185)
    p.command("native-feedback", "nativefollower", "native-observer", "analyzer", 790, 185)
    p.connect("analyzer", "tempo-command")
    p.connect("tempo-command", "song-object")
    p.connect("analyzer", "detected", 1)
    p.connect("analyzer", "master-display", 2)
    p.connect("analyzer", "status", 3)
    p.connect("analyzer", "phase-display", 4)
    p.connect("analyzer", "nudge", 5)
    p.connect("analyzer", "phase-trim", 6)
    for control in ("follow", "range", "focus", "phase-sync", "phase-trim"):
        p.connect("restore-controls", control)
    p.command("phase-command", "phasesync", "phase-sync", "analyzer", 755, 365)
    p.command("trim-command", "phasetrim", "phase-trim", "analyzer", 755, 430)
    p.command("follow-command", "follow", "follow", "analyzer", 400, 365)
    p.command("range-command", "range", "range", "analyzer", 400, 430)
    p.command("focus-command", "focus", "focus", "analyzer", 595, 430)
    p.msg("rescan-command", "rescan", 650, 340)
    p.connect("rescan", "rescan-command")
    p.connect("rescan-command", "analyzer")
    return p.data("vinyl-tempo-follow.js")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="compare generated files to the committed devices")
    args = parser.parse_args()
    generated = {
        "Vinyl Tempo Follow.amxd": audio_device(),
        "vinyl-tempo-follow.js": (PLUGIN / "src" / "vinyl-tempo-follow.js").read_bytes(),
    }
    DEVICES.mkdir(exist_ok=True)
    for name, contents in generated.items():
        target = DEVICES / name
        if args.check:
            if not target.is_file() or target.read_bytes() != contents:
                raise SystemExit(f"Generated file is out of date: {target}")
        else:
            target.write_bytes(contents)
        print(f"{'Checked' if args.check else 'Built'} {name}")


if __name__ == "__main__":
    main()
