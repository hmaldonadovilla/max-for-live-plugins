#!/usr/bin/env python3
"""Build the two Max 8 device containers and their JavaScript dependencies."""

import argparse
import json
from pathlib import Path
import struct

PLUGIN = Path(__file__).resolve().parents[1]
DEVICES = PLUGIN / "devices"
NOTES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]
KEY_BUS = "vinyl-key-follow-key-v1"
REQUEST_BUS = "vinyl-key-follow-request-v1"
AUDIO_BUFFER = "vinyl-key-follow-audio-v1"


class Patch:
    def __init__(self, kind, width):
        self.kind = kind
        self.width = width
        self.boxes = []
        self.lines = []
        self.parameters = {}

    def box(self, name, maxclass, rect, inlets, outlets, **attributes):
        box = {
            "id": name,
            "maxclass": maxclass,
            "numinlets": inlets,
            "numoutlets": outlets,
            "patching_rect": list(rect),
            **attributes,
        }
        self.boxes.append({"box": box})
        return name

    def obj(self, name, text, rect, inlets, outlets, types=None):
        attributes = {"text": text}
        if outlets:
            attributes["outlettype"] = types or [""] * outlets
        return self.box(name, "newobj", rect, inlets, outlets, **attributes)

    def msg(self, name, text, x, y):
        return self.box(name, "message", (x, y, max(45, len(text) * 7), 22), 2, 1,
                        text=text, outlettype=[""])

    def comment(self, name, text, rect, patch_rect, size=11):
        return self.box(name, "live.comment", patch_rect, 1, 0, text=text,
                        fontsize=size, presentation=1, presentation_rect=list(rect))

    def enum(self, name, label, values, initial, rect, patch_rect):
        parameter = {
            "parameter_longname": label,
            "parameter_shortname": label,
            "parameter_type": 2,
            "parameter_unitstyle": 10,
            "parameter_mmin": 0.0,
            "parameter_mmax": float(len(values) - 1),
            "parameter_enum": values,
            "parameter_initial_enable": 1,
            "parameter_initial": [initial],
        }
        self.parameters[name] = [label, label, 0]
        return self.box(name, "live.menu", patch_rect, 1, 3,
                        presentation=1, presentation_rect=list(rect), varname=name,
                        parameter_enable=1, outlettype=["", "", "float"],
                        saved_attribute_attributes={"valueof": parameter})

    def text_button(self, name, off, on, rect, patch_rect, toggle=False):
        attributes = dict(presentation=1, presentation_rect=list(rect), text=off, texton=on,
                          outlettype=["", ""], mode=int(toggle), parameter_enable=int(toggle))
        if toggle:
            label = "Automatic key following"
            self.parameters[name] = [label, label, 0]
            attributes.update(varname=name, automation=off, automationon=on,
                              saved_attribute_attributes={"valueof": {
                                  "parameter_longname": label, "parameter_shortname": "Auto follow",
                                  "parameter_type": 2, "parameter_unitstyle": 10,
                                  "parameter_mmin": 0.0, "parameter_mmax": 1.0,
                                  "parameter_enum": [off, on], "parameter_initial_enable": 1,
                                  "parameter_initial": [1],
                              }})
        return self.box(name, "live.text", patch_rect, 1, 2, **attributes)

    def connect(self, source, destination, outlet=0, inlet=0):
        self.lines.append({"patchline": {"source": [source, outlet], "destination": [destination, inlet]}})

    def command(self, name, selector, source, destination, x, y, outlet=0):
        self.obj(name, "prepend " + selector, (x, y, 110, 22), 1, 1)
        self.connect(source, name, outlet)
        self.connect(name, destination)

    def data(self, dependency):
        kind_bytes = b"aaaa" if self.kind == "audio" else b"mmmm"
        patcher = {
            "fileversion": 1,
            "appversion": {"major": 8, "minor": 5, "revision": 0, "architecture": "x64", "modernui": 1},
            "classnamespace": "box",
            "rect": [60.0, 60.0, 920.0, 560.0],
            "openrect": [0.0, 0.0, float(self.width), 169.0],
            "openinpresentation": 1,
            "bglocked": 0,
            "devicewidth": float(self.width),
            "default_fontname": "Arial",
            "default_fontsize": 12.0,
            "default_fontface": 0,
            "gridonopen": 1,
            "gridsize": [15.0, 15.0],
            "gridsnaponopen": 1,
            "toolbarvisible": 1,
            "boxes": self.boxes,
            "lines": self.lines,
            "parameters": {**self.parameters, "parameterbanks": {}, "inherited_shortname": 1},
            "dependency_cache": [{"name": dependency, "patcherrelativepath": ".", "type": "TEXT", "implicit": 1}],
            "latency": 0,
            "project": {
                "version": 1, "viewrect": [0.0, 0.0, 300.0, 500.0],
                "autoorganize": 0, "hideprojectwindow": 1, "showdependencies": 1,
                "autolocalize": 0, "contents": {"patchers": {}}, "layout": {},
                "searchpath": {}, "detailsvisible": 0, "amxdtype": int.from_bytes(kind_bytes, "little"),
                "readonly": 0, "devpathtype": 0, "devpath": ".", "sortmode": 0, "viewmode": 0,
            },
            "autosave": 0,
        }
        payload = json.dumps({"patcher": patcher}, ensure_ascii=True, indent=2).encode("utf-8") + b"\n\0"
        # Max devices comprise a device-type header and a length-prefixed patch JSON chunk.
        return b"ampf" + struct.pack("<I", 4) + kind_bytes + b"meta" + struct.pack("<II", 4, 0) + b"ptch" + struct.pack("<I", len(payload)) + payload


def audio_device():
    p = Patch("audio", 275)
    p.obj("audio-in", "plugin~", (35, 40, 65, 22), 2, 2, ["signal", "signal"])
    p.obj("audio-out", "plugout~", (35, 450, 65, 22), 2, 2, ["signal", "signal"])
    p.obj("ring-buffer", f"buffer~ {AUDIO_BUFFER} 2000 2", (160, 40, 320, 22), 1, 2, ["float", "bang"])
    p.obj("recorder", f"record~ {AUDIO_BUFFER} 2 @loop 1", (160, 100, 330, 22), 4, 1, ["signal"])
    p.obj("start", "loadmess 1", (520, 40, 80, 22), 1, 1, ["int"])
    p.obj("snapshot", "snapshot~ 250", (160, 150, 100, 22), 2, 1, ["float"])
    p.obj("defer", "deferlow", (160, 190, 65, 22), 1, 1)
    p.obj("dsp", "dspstate~", (520, 100, 100, 22), 1, 4, ["int", "float", "int", "int"])
    p.obj("analyzer", "js vinyl-key-analysis.js", (160, 250, 180, 22), 1, 4)
    p.obj("key-broadcast", f"send {KEY_BUS}", (160, 310, 245, 22), 1, 0)
    p.obj("key-request", f"receive {REQUEST_BUS}", (520, 190, 265, 22), 0, 1)
    p.obj("loaded", "live.thisdevice", (520, 250, 100, 22), 1, 3)
    p.msg("restore-controls", "outputvalue", 520, 290)
    p.comment("applied-label", "DETECTED KEY", (10, 5, 245, 16), (20, 350, 190, 17), 10)
    p.comment("applied-key", "Waiting for key", (10, 19, 255, 31), (20, 375, 245, 31), 21)
    p.comment("analysis-status", "Listening", (10, 52, 255, 18), (20, 415, 240, 18), 11)
    p.text_button("auto", "Hold", "Auto follow", (10, 76, 125, 22), (410, 340, 125, 22), True)
    p.text_button("rescan", "Scan again", "Scan again", (137, 76, 128, 22), (550, 340, 125, 22))
    p.comment("manual-label", "MANUAL KEY", (10, 106, 250, 15), (410, 380, 190, 15), 10)
    p.enum("manual-root", "Manual root", NOTES, 0, (10, 125, 65, 20), (410, 400, 65, 20))
    p.enum("manual-mode", "Manual scale", ["Major", "Minor"], 0, (79, 125, 86, 20), (485, 400, 86, 20))
    p.text_button("apply", "Apply & hold", "Apply & hold", (169, 125, 96, 20), (585, 400, 96, 20))
    for ch in range(2):
        p.connect("audio-in", "audio-out", ch, ch)
        p.connect("audio-in", "recorder", ch, ch)
    p.connect("start", "recorder")
    p.connect("recorder", "snapshot")
    p.connect("snapshot", "defer")
    p.connect("defer", "analyzer")
    p.command("sample-rate", "samplerate", "dsp", "analyzer", 520, 140, 1)
    p.connect("analyzer", "key-broadcast")
    p.connect("analyzer", "applied-key", 1)
    p.connect("analyzer", "analysis-status", 2)
    p.connect("analyzer", "auto", 3)
    p.connect("key-request", "analyzer")
    p.connect("loaded", "restore-controls")
    p.connect("loaded", "dsp")
    for control in ("auto", "manual-root", "manual-mode"):
        p.connect("restore-controls", control)
    p.command("auto-command", "automatic", "auto", "analyzer", 410, 365)
    p.command("root-command", "root", "manual-root", "analyzer", 410, 435)
    p.command("mode-command", "mode", "manual-mode", "analyzer", 530, 435)
    p.msg("reset-command", "reset", 690, 340)
    p.msg("force-command", "force", 690, 400)
    p.connect("rescan", "reset-command")
    p.connect("reset-command", "analyzer")
    p.connect("apply", "force-command")
    p.connect("force-command", "analyzer")
    return p.data("vinyl-key-analysis.js")


def midi_device():
    p = Patch("midi", 260)
    p.obj("midi-in", "midiin", (35, 40, 65, 22), 1, 1, ["int"])
    p.obj("follower", "js vinyl-key-transpose.js", (35, 190, 190, 22), 1, 3)
    p.obj("midi-out", "midiout", (35, 250, 75, 22), 1, 0)
    p.obj("key-listener", f"receive {KEY_BUS}", (160, 40, 250, 22), 0, 1)
    p.obj("loaded", "live.thisdevice", (520, 40, 100, 22), 1, 3)
    p.obj("request-delay", "delay 100", (520, 100, 80, 22), 2, 1, ["bang"])
    p.obj("key-request", f"send {REQUEST_BUS}", (520, 140, 260, 22), 1, 0)
    p.msg("restore-controls", "outputvalue", 420, 100)
    p.comment("follow-label", "FOLLOWING", (10, 5, 240, 16), (20, 310, 190, 17), 10)
    p.comment("target-key", "Waiting for key", (10, 19, 240, 31), (20, 335, 245, 31), 21)
    p.comment("transpose-display", "MIDI passes through", (10, 52, 240, 18), (20, 370, 245, 18), 11)
    p.enum("behavior", "Follow mode", ["Transpose + scale", "Transpose only", "Scale only"], 0,
           (10, 77, 240, 21), (350, 280, 190, 22))
    p.comment("source-label", "SOURCE ROOT / SCALE", (10, 107, 240, 15), (350, 320, 190, 17), 10)
    p.enum("source-root", "Source root", NOTES, 0, (10, 126, 62, 20), (350, 350, 66, 20))
    p.enum("source-scale", "Source scale", ["Major", "Minor", "Unspecified"], 2,
           (76, 126, 115, 20), (425, 350, 115, 20))
    p.text_button("panic", "Release", "Release", (195, 126, 55, 20), (560, 350, 65, 20))
    p.connect("midi-in", "follower")
    p.connect("follower", "midi-out")
    p.connect("key-listener", "follower")
    p.connect("follower", "target-key", 1)
    p.connect("follower", "transpose-display", 2)
    p.connect("loaded", "request-delay")
    p.connect("request-delay", "key-request")
    p.connect("loaded", "restore-controls")
    for control in ("behavior", "source-root", "source-scale"):
        p.connect("restore-controls", control)
    p.command("behavior-command", "followmode", "behavior", "follower", 350, 305)
    p.command("root-command", "source", "source-root", "follower", 350, 385)
    p.command("scale-command", "sourcescale", "source-scale", "follower", 475, 385)
    p.msg("panic-message", "panic", 600, 385)
    p.connect("panic", "panic-message")
    p.connect("panic-message", "follower")
    return p.data("vinyl-key-transpose.js")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="compare generated files to the committed devices")
    args = parser.parse_args()
    generated = {
        "Vinyl Key Detector.amxd": audio_device(),
        "Vinyl Key Transpose.amxd": midi_device(),
    }
    for source in (PLUGIN / "src").glob("*.js"):
        generated[source.name] = source.read_bytes()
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
