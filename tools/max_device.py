"""Shared deterministic Max 8 audio/MIDI device container builder."""

import json
import struct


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

    def text_button(self, name, off, on, rect, patch_rect, toggle=False,
                    label="Automatic key following", initial=1):
        attributes = dict(presentation=1, presentation_rect=list(rect), text=off, texton=on,
                          outlettype=["", ""], mode=int(toggle), parameter_enable=int(toggle))
        if toggle:
            self.parameters[name] = [label, label, 0]
            attributes.update(varname=name, automation=off, automationon=on,
                              saved_attribute_attributes={"valueof": {
                                  "parameter_longname": label, "parameter_shortname": "Auto follow",
                                  "parameter_type": 2, "parameter_unitstyle": 10,
                                  "parameter_mmin": 0.0, "parameter_mmax": 1.0,
                                  "parameter_enum": [off, on], "parameter_initial_enable": 1,
                                  "parameter_initial": [initial],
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
