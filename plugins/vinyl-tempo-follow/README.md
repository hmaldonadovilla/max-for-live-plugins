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
6. Start Live's transport and switch **Phase Sync on**. The device compares Live's beat clock with the detected beats and temporarily adjusts BPM to bring them into alignment.
7. Once the BPM is correct and the phase status reads **Aligned**, press **Hold** to freeze Live's tempo and stop automatic phase correction. Any temporary nudge is released. Switch back to Follow when you need to synchronize to a new record or correct accumulated drift. For continuous following, leave Follow and Phase Sync enabled. Switch Phase Sync off to follow BPM only.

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
| Follow / Hold | Enable or disable master tempo writes and automatic phase correction. In Hold, an active nudge is released and Live keeps the established base tempo while detection continues. The switch is a Live parameter and can be MIDI or key mapped. |
| Phase Sync | Enable automatic beat alignment while Follow is enabled and Live is playing. Starts off by default and can be MIDI or key mapped. |
| Live beat phase | Estimated signed phase error in milliseconds. Positive means Live is ahead of the target beat. The status shows the temporary BPM nudge, alignment or waiting for reliable beats. |
| Phase trim (ms) | Offset the target beat by up to ±150 ms for fixed signal-path delays or a preferred timing feel. Negative values advance Live and positive values delay it. |
| Calibrate | Measure a reference click returning through the physical mixer path and set the stored Phase trim automatically. Requires Hold, a running transport, a fixed tempo and an isolated reference click. |
| Rescan | Clear the recent audio history and confirm a fresh tempo, while leaving Live's current BPM in place. |
| BPM range | Electronic 105–195 BPM by default, with narrower House/Techno, Breaks/DnB and Downtempo ranges and a wider range. A narrower range can help resolve half/double or subdivision ambiguities. |
| Pulse focus | Kick emphasizes low-frequency rhythmic onsets, with adaptive weighting when kick evidence is weak. Balanced increases the influence of mid-band transients and is useful for breakbeats or records with less prominent kicks. |

## Compensating for latency

A record played directly through a DJ mixer reaches the listener before an audio interface has captured its signal, sent it to Live for analysis and processing, and played Live's instruments back through the interface and mixer. The peak of an analyzed onset can also occur a few milliseconds after its audible beginning. The phase display measures alignment at the plugin's input and transport clock, so a displayed phase error of zero can coexist with an audible delay at the mixer.

The correct Phase trim depends on the whole listening and recording path, including the interface, sample rate, buffer size, mixer routing, monitoring mode and devices on the Live output path. Live's Audio preferences show reported input and output latency and can provide a starting estimate. The common sample clock used by this device keeps its analysis-buffer and message scheduling delays from being counted as a fixed beat offset.

### Manual calibration by ear

1. Play a steady, kick-led record through the mixer and add a short, quarter-note kick or click in Live so you can hear both through the normal performance output.
2. Start with **Phase trim = 0 ms**, enable Follow and Phase Sync, and wait for the displayed phase to stabilize.
3. If Live sounds late, decrease Phase trim in steps of 5–10 ms (for example 0, −10, −20). If Live sounds early, increase the value. Let Phase Sync settle between adjustments.
4. Fine-tune the trim until the two sounds align. A working setting on one mixer/interface setup is **−50 ms**, which advances Live by approximately one tenth of a beat at 128 BPM. The stored trim is saved with the device in the Live Set.
5. Recheck after changes to your buffer size, audio route, interface or latency-inducing effects. When monitoring the record directly, the negative of Live's reported overall input-plus-output latency is a possible starting point, with further adjustment by ear.

### Automatic mixer-return calibration

The plugin can measure the actual timing offset when a known Live beat travels through the same output, external mixer and recording input used during a performance. A mixer Record Out carrying Live's returning audio is suitable. The return needs to be audible on the input track where Vinyl Tempo Follow is installed.

1. Stop the record and other sound sources. Route a short Live click or quarter-note kick through the same interface output and mixer channel used by the instruments. The Live metronome can also work if its Cue Out is routed to that same mixer path. Use a single click per beat with no shuffle or repeats.
2. Keep the Mix input track monitored for analysis, with its audio output routed away from the mixer return to avoid feedback. Confirm the click is present on the Mix input meter.
3. Put Vinyl Tempo Follow in **Hold**, disable Live's native Tempo Follower, set a fixed tempo (120 BPM recommended) and start Live's transport.
4. Press **Calibrate** beside Phase trim. The plugin measures the returned reference clicks against Live's internal beat clock. Allow about 8–16 seconds. On success, the measured compensation is written into the Phase trim parameter. Press Calibrate again to cancel the measurement.
5. Stop the reference click, restart the record, then enable Follow and Phase Sync. Fine-tune by ear if the reference click uses a different output path or transient shape from the instruments.

If the click is absent, the return is unstable, or the measured offset lies outside ±150 ms, calibration leaves the existing trim intact and reports the reason. A fixed tempo between 60 and 180 BPM is required so the expected delay stays within half a beat. This measurement requires a known reference signal on the physical return. Use manual calibration when the mixer does not return Live's output to the detection input. Live's own latency compensation and the reference sound's attack can affect the measured value, so confirm the audible alignment after calibration.

See Ableton's [How Latency Works](https://help.ableton.com/hc/en-us/articles/360010545559-How-Latency-Works) and [monitoring latency guide](https://help.ableton.com/hc/en-us/articles/360011924559-How-to-reduce-latency-while-monitoring) for details on interface buffering and monitoring.

## Behavior

The detector uses a rolling twelve-second onset history. It looks for a regular pulse after collecting at least five seconds of audio, then confirms consecutive sufficiently consistent estimates before sending the first tempo. Under clear and regular audio the initial lock takes about six to eight seconds. Large tempo changes require stronger evidence and additional confirmation. Small vinyl pitch changes are smoothed over several successive observations. The detected tempo and Live tempo are displayed to two decimal places, and tempo writes use 0.01 BPM steps. The extra digit gives finer control when holding a tempo. Estimate accuracy depends on the rhythmic evidence and the record’s speed stability.

Silence, sparse arrangements, ambiguous rhythms and weak large tempo changes leave the last master tempo in place. Rhythmic percussion during breakdowns or buildups can sometimes produce a convincing alternative tempo. Kick focus uses the adaptive detector from v0.2.0 to maintain reliable acquisition and tracking of records with varying arrangements. Confidence is a heuristic based on the relative and absolute correlation strengths, expressed as a percentage for readability.

### Manual sync and hold for DJ performance

Enable Follow and Phase Sync during a section with a clear, stable beat. Verify the detected BPM and wait for beat alignment, then switch to Hold before a breakdown or whenever you want to keep the current tempo fixed. Detection continues in Hold, so the detected tempo may change while the actual Live tempo remains fixed. Re-enable Follow during a reliable pulse and let Phase Sync reacquire when necessary. Both switches are MIDI-mappable, so this workflow can be controlled from a hardware controller.

While held, Live runs at its own fixed tempo. Small differences in vinyl speed can accumulate over time, so re-enable Follow and Phase Sync when audible drift requires correction.

Phase Sync estimates the beat position from the latest six seconds of onsets whenever tempo and beat evidence are reliable. It uses a signed phase error to gradually nudge Live by up to ±3 BPM around the detected tempo. The correction returns to zero as the beats align. If the rhythmic evidence disappears, Live stops, or the phase switch is disabled, any applied correction is released and tempo follows the last stable estimate. A large phase difference may take several seconds to correct.

The controller aligns quarter-note beats. Cue Live at the intended first beat of the bar or phrase when you start playback. Live's playback position is preserved throughout correction. Vinyl speed changes, overlapping sources, sync conflicts and complex or irregular rhythms can affect the result. If the phase display reads close to zero and the audible beats have a consistent offset, adjust Phase trim while listening to compensate for the signal path. Switch to Hold before removing the device from the set.

## Implementation

A rolling audio buffer captures both incoming stereo channels and Live's sample-accurate quarter-note phase from `plugphasor~` on a separate analysis channel. The common sample clock keeps message scheduling jitter out of the measured beat timing. Two filtered energy envelopes emphasize kick transients and mid-band onsets. The tempo estimator combines normalized autocorrelation at several beat multiples with a multi-beat onset regression. It selects a candidate in the chosen BPM range, applies confidence and stability requirements, then gradually incorporates nearby tempo changes.

The device writes `Song.tempo` through the Max for Live API and observes its actual value, transport state and native tempo-follower state. The same tempo writer applies the detected base tempo and any bounded phase correction. Loopback calibration compares several consistent measured reference-click arrivals with that same sampled transport clock and stores the opposite signed timing offset as Phase trim. It holds writes when the native follower is active.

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

The tests generate stereo electronic drum/bass fixtures from 95 to 174 BPM, including noise, missing kicks, kick-offbeat conflicts, a change between tempos, continuous pitch drift, and uneven snapshots of a circular audio buffer. They check accurate convergence, uncertainty handling, Hold/Follow and competing tempo sources. Closed-loop simulations also integrate Live’s commanded tempo into a host beat clock, verifying phase correction in both directions, release on state changes, and capture of the stereo and phase channels through the circular buffer. The tests also cover manual Hold across a kickless breakdown and misleading buildup percussion, a true tempo change, and delayed reference-click calibration, including its cancellation, timeout, and transport/tempo-change guards. No recorded music is included in the repository.

Tempo estimation has been evaluated on synthetic audio and locally available music with existing BPM analysis metadata. The phase controller has been evaluated in closed-loop simulations. Manual testing with the intended live mixer/vinyl source is needed for performance qualification.
