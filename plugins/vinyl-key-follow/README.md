# Vinyl Key Follow

Vinyl Key Follow is a pair of Max for Live devices that let MIDI instruments follow the estimated key of music entering an Ableton Live audio track, for example from a turntable, DJ mixer or another audio source.

This is an initial implementation targeting Live 11 Suite and Max 8. The analysis and MIDI engines have automated tests, and key-message communication and transposition have passed a standalone Max 8.5.8 smoke test. Integration testing with a running Live Set and real records is still required.

## Installation

Copy the entire contents of the [`devices`](devices) directory together into a folder in your Ableton User Library, such as `Presets/Vinyl Key Follow`. Keep the `.amxd` files and the two `.js` files in the same folder.

On macOS, the included installer can copy the generated files into the default User Library. Run it from this directory.

```sh
python3 scripts/install.py
```

For a different User Library location, pass `--user-library /path/to/User\ Library`.

## Setup

1. On the audio track that receives the external music, set the appropriate stereo input and enable monitoring or recording so audio flows through the track's devices.
2. Add **Vinyl Key Detector** to the audio track. It passes stereo audio through unchanged and analyzes the incoming signal. Use one detector per Live Set.
3. Add **Vinyl Key Transpose** to each melodic MIDI track, immediately before the instrument and after any arpeggiator, sequencer, pitch or note-generating effect. If a generator is nested in an Instrument Rack, put the transposer inside the relevant chain before its instrument.
4. Choose the source root and scale of each pattern, or use Scale only for live improvisation.
5. Play the external music. The detector displays the currently applied key and its analysis status. Each transposer displays the received target and its root shift.

```mermaid
flowchart LR
    A[Turntable or external source] --> B[Audio input track]
    B --> C[Vinyl Key Detector]
    C --> D[Key message]
    D --> E[Vinyl Key Transpose - Bass]
    D --> F[Vinyl Key Transpose - Lead]
    D --> G[Vinyl Key Transpose - Keys]
    E --> H[Bass instrument]
    F --> I[Lead instrument]
    G --> J[Keys instrument]
```

If the original music is already monitored through an external mixer, configure the analysis track's output to avoid sending it back into the mixer. A record-out feed containing Ableton's own instruments can bias detection toward the previous key. An external-music-only feed provides the strongest basis for following a new song. When only a mixed feed is available, the detector can be held or rescanned during a transition.

## Controls

### Vinyl Key Detector

| Control | Behavior |
| --- | --- |
| Auto follow / Hold | Automatically publish a stable root and major/minor result, or hold the last applied key. |
| Scan again | Discard the recent analysis history and begin collecting fresh evidence. The applied key is retained during analysis. |
| Manual root / scale | Choose a key to use manually. |
| Apply & hold | Publish the selected manual key and lock it. |

The device analyzes a rolling window of approximately nine seconds, using a minimum of four seconds of tonal evidence and two seconds of consistent, sufficiently confident estimates before changing keys. Actual acquisition time depends on the audio and can exceed this window. Ambiguous audio and silence retain the last stable key.

### Vinyl Key Transpose

| Mode | Behavior |
| --- | --- |
| Transpose + scale | Transpose from the source root to the target root, optionally map major/minor scale degrees, and constrain remaining chromatic pitches to the target scale. |
| Transpose only | Apply a uniform shortest root interval, preserving all MIDI pitch intervals. |
| Scale only | Keep notes at their current register and move notes outside the target scale to the nearest allowed pitch. |

Source root describes the tonic of the notes arriving at the device, after upstream MIDI effects. Source scale may be Major, Minor, or Unspecified. With Unspecified, the device performs root transposition and nearest-scale correction without explicit scale-degree mapping.

For example, a C-major pattern played using Transpose + scale follows D minor with C, E and G mapped to D, F and A. In Scale only mode, a live C# note in C major maps to C.

Held notes finish at their original output pitch when the detected key changes. New notes use the new key. The Release button sends note-offs for notes tracked by the device. The device preserves MIDI channels and passes non-note MIDI messages through. It does not modify MIDI clips on disk.

## Detection

Stereo audio is analyzed locally using windowed FFTs, interpolated spectral peaks, harmonic weighting, chroma and bass energy, and correlation against the 24 rotated Krumhansl–Kessler major/minor profiles. The detector uses no network service or commercial analysis plugin. The two devices exchange key messages through Max `send` and `receive` objects.

Harmonic keys are estimates. Modal tracks, pitch-shifted vinyl, sparse tonal content, dissonant music and mixed-source crossfades can yield uncertain or incorrect results. The MIDI device works in twelve-tone equal temperament and does not apply fractional-cent pitch correction or track-by-track sample tuning. The detector estimates song-level tonality and does not follow individual chord voicings.

For independent verification, a visual key detection plugin can be placed on the same input track alongside Vinyl Key Detector.

### References

- Carol L. Krumhansl, [A Key-Finding Algorithm Based on Tonal Hierarchies](https://academic.oup.com/book/40395/chapter-abstract/347203084?itm_content=Oxford_Academic_Books_0), in *Cognitive Foundations of Musical Pitch*.
- Nicholas Hart, [Key-finding algorithm](https://rnhart.net/articles/key-finding/), including the numerical major/minor key profiles.
- Cycling '74, [Using Symbols in Max for Live](https://docs.cycling74.com/legacy/max8/vignettes/live_symbols) and [Max buffer JavaScript API](https://docs.cycling74.com/legacy/max8/vignettes/jsbuffer).

## Development

Requires Python 3 and Node.js for packaging and offline tests. Max for Live is needed to use the generated devices. The build process uses no proprietary template files.

```sh
python3 scripts/build.py
python3 scripts/build.py --check
node tests/validate.js
```

The build script generates `.amxd` device containers and copies their JavaScript dependencies to `devices/`. The source engines are in `src/`. Tests use synthetic audio to cover all 24 major/minor keys, rolling detection and key switching, silence, manual hold, note-offs during key changes, mapped-note collisions, running status and MIDI pitch bounds.
