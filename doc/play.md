# Play and edit

Play the onscreen keys or pads, use the letter keys or connect a MIDI keyboard to the app or plug-in. **Space** toggles the pattern. **?** shows shortcuts.

On a phone, tap a lower tab to fill the editor and tap it again to return. The keyboard or pads button beside the tabs makes more room without stopping playback. In Drum, swipe across the pad names to browse silently, tap a name to edit or hold it for the menu.

## Choose a sound

Tap the patch name or press **/** to search. Use **↑ ↓** to preview sounds, **Enter** to open one or **Esc** to go back. **[** and **]** step through presets.

**Try pattern** plays your notes with another sound. **Borrow parts** copies selected layers into your patch.

Drop a `.knf.json` or `.knf` file onto the editor. The standalone app switches between Drum and Voice automatically. In a DAW, drop a kit onto KNF Drum and a keyboard patch onto KNF Voice. If a drop fails, the current patch stays open.

## Automate a macro

A new macro takes the first free host slot on the current side. When a patch opens, KNF keeps its saved slots and adds any unlisted macros after them. If all eight slots are occupied, the new macro stays local.

In **Motion**, click the **Host** number beneath a macro to change its slot or choose **Unassigned** to keep it local. KNF remembers that choice. Click **+ Host** to assign it again.

In REAPER, open the instrument and choose **Param → FX parameter list → Show in track controls** to pin a knob, or **Show track envelope** to draw automation. Automation follows the slot, so check its assignment on both A and B before switching sides.

## Shape a sound

Follow the sound down the left side. Select a name to open its controls on **Desk**. Pin an editor to keep it in place while you visit other modules or parts.

Drag an editor title onto another to swap their positions. With the title focused, **Alt + arrows** does the same. **Esc** returns from a visit. Use **Time** to align attacks and **Ranges** to set key and velocity zones above the same editors.

- On touchscreens, hold a dial to type a value or reset it. Slide sideways, then drag up or down for finer control.
- Hold the headphones beside a module to hear it alone. Slide across names to listen along the path.
- Hold **M** over a beat division and use the arrow keys to try other timings. **Shift** recalls the original. **Enter** keeps the choice.
- Move a dial, then click its modulation mark or right-click the dial. Hold **M** over **Keep as Contour** to hear the movement. Click to keep it. Right-click a plot after a diagonal drag to keep both axes.
- Drag a modulation source onto a control. Select its mark to adjust depth. The assignment menu offers **Draw response**, **Smooth** and **Sample & Hold**.
- Right-click a part and choose **Add Follower**. Follow its **Level** or just the **Transient**, then drag the Follower onto a control.
- Drag envelope handles sideways to change timing. Drag the middle handle vertically for sustain.
- In **Repeat**, drag across the step numbers to paint hits or rests. Swipe along **Played** to scroll without changing a step.
- Open the folder in **Repeat** to borrow timing, accents or both. Drag between the two drawings to compare. Your rate, notes and per-step controls stay in place.
- In Voice, open **Ranges → Key** and use **Chord** to follow the lowest, inner or highest notes you hold.
- In Drum, select a pad and edit its two strokes together or separately.

## Play one part through another

Press **/** to find a sound and **Space** to hear its pattern.

- **Afterimage** strikes 24 strings once. Hold D3 and watch the gold marker travel across them. On B, drag across **Soundboard** to play the ringing strings yourself. Hold Shift to slide between them.
- **Ridgeline** plays wood on the way out and steel on the way back. Set **Auto** to zero, hold a chord and move **Hand**. The **Rake** mode in **Contact** strikes each point as you cross it.
- **Shutter** records a short scrape. Play D2, then C4. Try a chord or switch to B for reverse playback. **Keep** opens the first cut as a mono take in **Catch**.

To build your own, add **Receive** or **Soundboard** to a second part. Choose a part or pad under **From**. The connection takes stereo audio after the source part’s inserts, before the group level. Turn down its group to hear the new part alone.

**Live** follows the input. **Hold** and **Reverse** loop the audio just before your first key. Other keys share that recording until you release them. In **Pattern**, use **Tie** on a pitched note to carry it across loops. The note needs a full loop of gate time, up to 32 steps.

## Pitch a drum hit

In **Pattern**, select a pad row and choose **Pitch** from the menu below the grid. Drag a dot up or down by semitones, or select a hit and enter an interval or a note name such as `Bb3`. **Root** puts that hit back on the line.

The line follows the pad's note in **Kit**. If you change C4 to D4, a hit set to −2 moves from A#3 to C4. The MIDI trigger and stroke stay the same. **Repeat** adds its own interval to each hit.

Drag a **Motion** source onto the note in **Kit** to bend the whole pad. For a pitch sweep on just one layer, route it to that part's **Amp → Pitch** instead.

## Connect oscillators

Open **Links**. **+ Input** adds a driver. **+ Target** sends this oscillator to another. Choose a mode and try a source with the headphones. **Direct** controls how much of the driver you hear in the mix.

Drag the waveform to set depth. The dashed line shows the receiver without that connection. Add more targets to control each depth separately. Use the row menu to change either end and keep its modulation.

On a filter, use **+ FM** to try an oscillator and set its depth. Drag the gold diamond across the cutoff to reverse the bend. Shading shows the range played by the last note.

On **Pulse**, drag the shaded pulse sideways to shift it or vertically to add or subtract it. Drag the square for width. Hold **M** on the wave to hear the pulse alone, even at zero.

## Tune a stack

Use **+ Pair** or the **Tune** menu to add a sub, a detuned voice or an inverted copy. Drag the combined wave sideways for phase or vertically for level. The angle buttons set the phase relative to the first oscillator.

In **Unison → Tune**, drag a voice by semitones. Hold Shift for fine tuning or right-click a value to enter a ratio such as `3:2`. Click the headphones and use ← → to hear one voice at a time.

## Route effects

Click **+** beside a source to process it alone. With two sources, choose **Both** to process their sum. For separate harmonic bands, choose the outlet to process.

Choose **Series** to add the next effect or **Parallel** to split the signal. Right-click an effect and choose **Parallel…** to put a branch beside it. Use **+ Branch** to add more. The split name opens the mixer. Effects after **Join** hear the sum.

Drag an effect or **Amp** in the path to change signal order. Hold **M** to hear the new position and **Shift** to compare the original. Drop to keep the move or press **Esc** to cancel.

**Shared** processes all playing notes together. Use **+ Send** to feed a return. Follow its gold name to see every input. **Esc** takes you back.

In **SVF → Vowel**, slide from **oo** to **ee** or drag either peak sideways to tune it and vertically to change the balance. **Cutoff** moves both together.

For ducking, add a **Compressor** to a group and choose the kick under **Listen to**. Drag **Gain reduction** onto another control to move it with the compression. **Match** sets Trim from recent audio.

In **Lift**, hold a band to hear it alone. Drag its edges sideways to set the splits or drag inside it vertically to adjust its level.

Add FX to **Delay → Repeats** or **Room → Tail** to change the sound on each trip back. The first echo or reflection stays clear.
**Shimmer** starts with a Pitch Shifter in the tail. Open it to change the interval or mix.

## Keep a version

Switch between **A** and **B** to compare. The arrow copies the current side over the other.

The browser autosaves the last eight sounds you edit on this device. Open **Recent edits** in the folder menu to return to one.

Choose **Save patch** or **Save A + B** to keep a `.knf.json` file.
