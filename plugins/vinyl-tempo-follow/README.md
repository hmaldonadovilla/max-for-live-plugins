# Vinyl Tempo Follow

Vinyl Tempo Follow is a Max for Live audio effect that estimates the tempo of external music and follows it with Ableton Live's global BPM and beat phase. It is designed primarily for steady, kick-led electronic music from a DJ mixer, a vinyl turntable, or another external audio source.

## Install

Copy both files from [`devices`](devices) together into a folder in the Ableton User Library, for example `Presets/Vinyl Tempo Follow`. Keep the `.amxd` and `.js` files together.

On macOS, the included installer copies them to the default location.

```sh
python3 scripts/install.py
```

For another User Library, pass `--user-library /path/to/User\ Library`.

## Setup

1. On the Live audio track carrying the external music, select the stereo interface input and enable monitoring or recording so audio flows through the track's devices.
2. Add **Vinyl Tempo Follow** to that track. Use a single instance per Live Set. The effect passes the stereo signal through unchanged.
3. Switch off Live's built-in Tempo Follower in the transport. If another tempo source or automation controls Live's tempo, resolve that conflict before enabling the custom follower.
4. Play a record. The device starts in **Hold** mode, detects the BPM, and displays the actual Live tempo independently.
5. Press **Follow** when the displayed pulse is stable. Live's master tempo will follow the accepted estimate.
6. Start Live's transport and switch **Phase Sync on**. The device compares Live's beat clock with the detected beats and temporarily adjusts BPM to bring them into alignment. Leave Phase Sync on to correct drift as the record plays.
7. Press **Hold** to stop automatic tempo and phase corrections, or switch **Phase Sync off** to continue following BPM alone.

```mermaid
flowchart LR
    A[Turntable or external source] --> B[Audio input track]
    B --> C[Vinyl Tempo Follow]
    C --> D[Stable BPM and beat position]
    D --> G[Beat phase controller]
    E[Live global tempo] -->|Transport beat clock| G
    G -->|Follow enabled| E
    E --> F[MIDI tracks and warped clips]
```

For DJ mixer routing, prefer a feed of the external music alone. A full record-out that also includes Ableton's own drums may contain two tempos and bias the detection toward the current Ableton tempo. The device's Hold and Rescan controls remain available while mixing. Configure the audio track output appropriately if the mixer is already monitoring the record.

## Controls

| Control | Behavior |
| --- | --- |
| Detected tempo | The estimated or last stable BPM. A question mark indicates a candidate under confirmation, and Hold indicates uncertain audio. |
| Live tempo | The actual current project tempo reported by the Live API. |
| Follow / Hold | Enable or disable master tempo writes. Detection continues in Hold. The switch is a Live parameter and can be MIDI or key mapped. |
| Phase Sync | Enable automatic beat alignment while Follow is enabled and Live is playing. Starts off by default and can be MIDI or key mapped. |
| Live beat phase | Estimated signed phase error in milliseconds. Positive means Live is ahead of the target beat. The status shows the temporary BPM nudge, alignment or waiting for reliable beats. |
| Phase trim (ms) | Offset the target beat by up to ±150 ms for fixed signal-path delays or a preferred timing feel. Positive shifts Live later relative to the measured beat. |
| Rescan | Clear the recent audio history and confirm a fresh tempo, while leaving Live's current BPM in place. |
| BPM range | Electronic 105–195 BPM by default, with narrower House/Techno, Breaks/DnB and Downtempo ranges and a wider range. A narrower range can help resolve half/double or subdivision ambiguities. |
| Pulse focus | Kick emphasizes low-frequency rhythmic onsets. Balanced increases the influence of mid-band transients and is useful for breakbeats or records with less prominent kicks. |

## Behavior

The detector uses a rolling twelve-second onset history. It looks for a regular pulse after collecting at least five seconds of audio, then confirms consecutive sufficiently consistent estimates before sending the first tempo. Under clear and regular audio the initial lock takes about six to eight seconds. Large tempo changes require stronger evidence and additional confirmation. Small vinyl pitch changes are smoothed over several successive observations, and writes are rounded to 0.1 BPM.

Silence, sparse arrangements, ambiguous rhythms and weak large tempo changes leave the last master tempo in place. The status indicates uncertainty while detection continues. Confidence is a heuristic based on the relative and absolute correlation strengths, expressed as a percentage for readability.

Phase Sync estimates the beat position from the latest six seconds of onsets whenever tempo and beat evidence are reliable. It uses a signed phase error to gradually nudge Live by up to ±3 BPM around the detected tempo. The correction returns to zero as the beats align. If the rhythmic evidence disappears, Live stops, or the phase switch is disabled, any applied correction is released and tempo follows the last stable estimate. A large phase difference may take several seconds to correct.

The controller aligns quarter-note beats. Cue Live at the intended first beat of the bar or phrase when you start playback. Live's playback position is preserved throughout correction. Vinyl speed changes, overlapping sources, sync conflicts and complex or irregular rhythms can affect the result. If the phase display reads close to zero and the audible beats have a consistent offset, adjust Phase trim while listening to compensate for the signal path. Switch to Hold before removing the device from the set.

## Implementation

A rolling audio buffer captures both incoming stereo channels and Live's sample-accurate quarter-note phase from `plugphasor~` on a separate analysis channel. The common sample clock keeps message scheduling jitter out of the measured beat timing. Two filtered energy envelopes emphasize kick transients and mid-band onsets. The tempo estimator combines normalized autocorrelation at several beat multiples with a multi-beat onset regression. It selects a candidate in the chosen BPM range, applies confidence and stability requirements, then gradually incorporates nearby tempo changes.

The device writes `Song.tempo` through the Max for Live API and observes its actual value, transport state and native tempo-follower state. The same tempo writer applies the detected base tempo and any bounded phase correction. It holds writes when the native follower is active.

### References

- [Ableton Live 11 synchronization manual](https://www.ableton.com/en/live-manual/11/synchronizing-with-link-tempo-follower-and-midi/)
- [Cycling '74 Live Object Model, including Song.tempo](https://docs.cycling74.com/legacy/max8/vignettes/live_object_model)
- [Cycling '74 plugphasor~ transport phase](https://docs.cycling74.com/legacy/max8/refpages/plugphasor~)
- [Cycling '74 Max buffer JavaScript API](https://docs.cycling74.com/legacy/max8/vignettes/jsbuffer)

## Development and validation

This plugin targets Ableton Live 11 Suite and the Max 8 legacy JavaScript engine. Its packaging and offline tests require Python 3 and Node.js.

```sh
python3 scripts/build.py
python3 scripts/build.py --check
node tests/validate.js
```

The tests generate stereo electronic drum/bass fixtures from 95 to 174 BPM, including noise, missing kicks, kick-offbeat conflicts, a change between tempos, continuous pitch drift, and uneven snapshots of a circular audio buffer. They check accurate convergence, uncertainty handling, Hold/Follow and competing tempo sources. Closed-loop simulations also integrate Live’s commanded tempo into a host beat clock, verifying phase correction in both directions, release on state changes, and capture of the stereo and phase channels through the circular buffer. No recorded music is included in the repository.

Tempo estimation has been evaluated on synthetic audio and locally available music with existing BPM analysis metadata. The phase controller has been evaluated in closed-loop simulations. Manual testing with the intended live mixer/vinyl source is needed for performance qualification.
