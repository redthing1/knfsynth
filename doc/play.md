# Play and edit

Play with the letter keys. **Space** starts the pattern. **Esc** backs out of an edit or stops playback. **?** shows shortcuts. Use the folder menu to save a patch or both A/B sides.

Drag **Wheel** or **Pressure** from the modulation strip onto a control. The sliders beside the keys play those assignments. A MIDI controller can move them with CC1 and channel pressure. Use **Map** for a custom response.

Right-click the patch name for **Init voice** or **Init drum**. It clears the current side to a playable starting sound. Undo restores it. **Reset this side** restores the sound you loaded.

Press **[** or **]** to change sounds. Click the patch name or press **/** to browse. In the list, click a name or use **↑ ↓** to listen. **Space** pauses previews, **Enter** opens the selection and **Esc** returns to your sound. Click a part, pad or gesture in the right pane to start editing there.

**Open** takes the whole instrument, **Try pattern** keeps your notes and **Borrow parts** brings selected layers into the current sound. Press **F** on a factory sound to mark a favorite.

Use the folder beside the search field to add your own files to **Personal**. Borrow between Voice and Drum. Save edits before closing. Personal and Session last for the current window.

When borrowing a source, effect or pad, press **Enter** after searching. Hold **Space** and use **↑ ↓** to listen through the list. **←** returns to the sounds. Press **Ctrl/⌘ + Enter** to add the selection.

In a short window the lower panel folds to make room for one editor. Click a tab to open it and click again to go back. Drag the divider to resize either panel.

In **Pattern**, use the arrows to move between cells. **Home** and **End** jump to the first and last steps. Press **Enter** to click a cell. In Drum, right-click a hit and choose **Edit … sound** to work on its stroke.

## Change the sound

On an envelope, drag attack or release horizontally. The middle handle changes decay horizontally and sustain vertically. Drag the falling segment to bend it. Hold **Shift** for fine movement or right-click a handle to enter a value. Lift a key early and the dot leaves the outline at the played level.

Open [Init voice](../web/index.html#init/desk). Hold a chord. Drag the waveform sideways to blend waves and vertically to warp them. Click a wave below the plot for its exact shape. Try **Pulse** and turn **Warp** to narrow it. **Start** resets the phase on each note, picks a random phase, or lets each voice resume where it stopped (**Flow**).

Click **+ Sub** for an independent sine one octave down. Change **Tune** on the first oscillator. Listen to the lower one with its headphones. The name beside its tuning sets which oscillator it follows. Choose **Played note** there to detach it. On any oscillator, the **Tune** menu can add another sub.

**Divide** mixes a lower sine into each voice, including the signal it sends to another oscillator. Under **Unison**, **Double** blends a slightly sharper copy into each voice.

**Pan** beside a source’s level moves only that source. **Stereo** spreads a stack around its centre. Amp’s **Pan** places the whole part.

On a filter inside a part, choose **+ FM**. Audition an existing source or add a sine. The source drives cutoff before its level and pan. Raise **Level** to hear the driver directly. The shaded band on the plot shows the played cutoff range. Click the **FM →** arrow in Parts to bring both editors back.

Try [Spar](../web/index.html#spar/desk). Pull **Strike** down to hear the brass without its metallic attack. **Reach** moves the upper stack while the bass stays centred. Follow **Tine FM →** and change Ratio, or play the FM depth with pressure. Switch to B to hear a rounder attack.

Open [Pincer](../web/index.html#pincer/desk) and press **Play**. Turn **Snap** down and move **Pinch**. A closes a high-pass and a low-pass around the note. B gives them the same input and adds the results. **Clamp** brings in the clipped sound. Bring Snap back up and play harder for a faster attack. Click **Response** on either filter or the mixer. On A, try **Run in parallel**. It puts each filter on an equal return with the same assignments. Undo restores the series.

Drag a number on the combined curve for cutoff and resonance. **Shift** slows the drag. Hover to read frequency and gain, or right-click to type a cutoff. The dashed line is the selected filter. The solid curve shows the result at low level, including phase cancellation, dry sound and branch levels. It stops at processors such as Drive and at independent source groups. Use the headphones to check what happens under drive. **Esc** returns to the previous view.

Open [Sweep](../web/index.html#sweep/desk). Under the filter graph, choose **Sweep**. Click **Mid**, then **Notch** or **Band**. Turn **Morph** through that middle sound from low-pass to high-pass. **Centre** blends the two midpoints. Drag the plot for cutoff and resonance. Above 90% resonance a short attack can start a ringing tone. Raise **Input** to compress it. The line shows the response at low levels. The meter under Input shows how hard the filter is working.

Switch between **SVF**, **Ladder**, **Sweep**, **Transistor** and **Edge** while the notes repeat. Cutoff, resonance, tracking, mix and their assignments follow you. Each filter remembers its own **Trim**.

**Ladder** and **Transistor** share the 12, 18 and 24 dB slopes, **Bass** compensation and pressure on **Input**. On Transistor, push **Input** to 20 dB and move **Cells**. The bars below these controls show how hard you’re driving the input and the four stages inside the filter. The sound can change even when the line stays still.

**Edge** has a 12 dB/octave low-pass and a 6 dB/octave high-pass. Set resonance around 75%, raise **Input**, then turn **Clip**. At zero you hear the raw filter while the clipped signal feeds back. At full Clip you hear that return directly. **Out** shows attenuation you hear. **Loop** shows how much more happens inside the filter. A ringing note keeps its pitch as the colour changes.

Open [Lilt](../web/index.html#lilt/desk). Start the pattern. Choose **+ Source → FM**. Hold the headphones beside **Wavetable** to try it. Click the name to add it. Click **FM → Wire** on Wavetable to compare modulation modes or choose another receiver. **Mix only** removes the connection and keeps the direct level.

To borrow a complete oscillator chain, choose **+ Source → FM → Borrow source…**. Search for **Opaline**. **Stem** includes Edge and Lip. Select **Edge** to take just that input. Hold **Hear** to check the new connection. Adding a mixed chain as an input starts with its direct levels at zero. Its level assignments are available to switch back on.

For a different engine, click the name on the module. A count beside an alternative tells you how many connections it would put aside. Switch back to restore them.

Hover a source to see its reach. The moving tick shows the current value. Click the source to see all its assignments. **Esc** brings you back. Drag a source to another control, or click the mark under a control and choose **+ New**.

For multiple destinations, choose **Curves** to edit how they respond. To scale a response twice, click its **×** menu and choose **Multiply by…**. Or add **Combine** from **+ Mod**. Click either input to edit the sources feeding it.

Right-click **Sample** and choose **Copy cut as frame**. In **Wavetable**, click **Edit**, right-click a frame and paste. You can also drop a single-cycle WAV on the drawing. The entire cut or file becomes one period.

In **Wavetable → Edit**, use the headphones to hear one frame. **+ Frame** captures the current position on that row. **+ Row** copies the row. The white ring selects a frame to draw, the blue crosshair sets where to play. **Set position** puts playback on the selected frame. Under **Unison**, drag the left plot to place voices in pitch and stereo, the right plot to spread them over the waves.

Try **Harmonics** in [Swivel](../web/index.html#swivel/desk). Drag across numbers 6–9. Hold the headphones by the numbers to hear that group, or click to keep listening. Drag the highlighted bars together. **Δ** sets an exact change. Switch **Frame** to **±3** to taper your edit over three frames on either side, or **Row** for all of them.

Click one number to start over. Drag across bars to draw levels or phases. Shift-drag changes one bar slowly. Green marks octaves. While a note plays, dim bars fall outside the centre voice’s bandwidth. Drag the bottom strip to reach higher harmonics. **Zero phase** keeps the edited phases in the wave and ignores them on playback.

To follow those harmonics through the moving sound, click **+ Group**. The gold numbers mark the playback group. Hold its headphones, then click **+ FX** there to treat just that range. Click **H 6–9** on the oscillator or in the signal path to return. Select a different range and click **Set group** to keep the same effects. Clearing a group keeps its path available.

On [Swivel B](../web/index.html#swivel/desk/b), turn up **Wire**. Harmonics 2–6 excite a string tuned to the third harmonic. Set Wire to zero to hear the original chord. Switch **Gesture** to **Tails** to adjust the scan return, string decay and note release together.

Open [Swivel](../web/index.html#swivel/desk) and choose **Scan** next to Unison. Hold a note. Draw between two places in the grid, or drag either end. Shift snaps to waves. The marks on the line are equally spaced in time. Turn **Bend** to bunch them up. The dashed line shows the path after modulation. Change **Open** and **Reach** to move it.

**Once** stays at the last sound. **Bounce** plays back through the same waves. **Loop** blends directly back to the first sound during the fraction set by **Return**. **Reverse** keeps each end’s modulation. Use the button beside it for beats or milliseconds. Choose **Manual** to play Position and Row directly.

For a whole table, open [Estuary](../web/index.html#estuary/desk), click **Edit** on Wavetable and choose **WAV…**. Choose the cycle length and row count, then click **Replace table**.

Drag on the grid and release to edit the nearest wave. The green strip shows higher harmonics near the top. Drag across it to listen, or Shift-drag to select without moving playback. Use the arrow keys on a thumbnail and press Enter to play that frame. Dropping a WAV on the strip opens the table importer. Dropping it on the pencil drawing replaces one cycle.

Choose 64–2048 samples per cycle in powers of two. The importer reads up to 256 frames at once. **Two rows** keeps stereo channels separate, with left below right. **Add rows** keeps the existing waves and spaces all rows evenly when there is room at the same resolution. Saved patches include the samples.

In **Resonator**, click a bar to select a ring. **Level**, **Tune** and **Ring** change what you draw. Use the headphones beside its number to hear it alone. Alt-click the value to enter a frequency in Hz or a duration in ms. With a key held, the value refers to that note. Otherwise it refers to middle C. A shared bus has no key tracking.

## Vary individual notes

Play [Inlay](../web/index.html#inlay/desk). Two voices hold. The moving note keeps the second place in **Fingers**. Pull the second bar down, switch **Held** to **Cycle**, then turn **Lean** down to hear the chord without those differences.

Click **Fingers**. Under **Amp · Attack**, turn **Base** to soften every key. Turn **Depth** below zero to make positive bars attack faster. Click **Lean** beside the × to set how much it scales each depth. Click **Bloom · Attack** to edit that envelope above the assignments. **Esc** returns to the previous lower panel.

Choose **+ Mod → Variation**. Drag its name onto **Fine**, **Pan** or a filter cutoff. Drag across the bars to draw offsets. Shift-drag to adjust one, Alt-click for a number. Click the arrow count beside the name to change assignment depths.

- **Cycle** takes the next step on each attack. Each drum pad counts its own strikes.
- **Held** uses the first open place in the chord. Release a key to free that place. Earlier notes keep their offsets as they fade.
- **Key** repeats the row across the keyboard. Set **Steps** to 12 for a value per pitch class.

**Shape** fills, reverses or rotates the row. The bright bars show held notes, the white edge marks the most recent voice. For a fresh value at every attack, drag **Random** instead.

## Shape a strike

Open [Palm](../web/index.html#palm/desk). Play **A** and **Shift+A** for Palm and Heel. **S** and **Shift+S** play Slap and Slide. Choose **Edit 4 contacts** and select **Tap**. Click the headphones beside its name to hear it alone. Move Tap left to play earlier or down to soften it. Select **Rub** and drag its end bar for a longer tail.

Drag across the bottom waveform to zoom in. Drag again to pan. Double-click to fit. Right-click a lane to add a tap or a band of noise there. In the pitch graph, drag the left point for the initial bend and the right point for the landing pitch and glide time.

Return to **Desk**. Click **Drum** on Head and try **Plate**. You can borrow Contact as a source in Voice too.

## Follow the signal

Open [Kiln](../web/index.html#kiln/desk). Felt plays through Amp and splits three ways. Choose **Lip** on Rim, then drag **Fire** to the **Join** row. All three branches now go through Fire. Drag it back onto Rim. Hold a branch’s headphones to listen before its fader. The meter shows the input in grey and the return in green.

Use **+ FX** on a branch to work on that branch alone. **Split** puts an effect before the branches, **Join** puts it just after they meet, and **+ FX · End** appends to the chain. Hold the headphones in the picker to compare effects in place.

Click the arrow before a processor to insert there. On a nested split, click the triangle beside its branch count to fold it. Jumping to an effect inside opens its branch.

On a **source**, choose **+ FX** beside its output. The new path starts before Amp. Extra sources go straight to Amp until you assign them. Click the green input name to include more sources, or use the output button to move one to another path. A source can still drive another oscillator through **Modulate**. Effects on its audible output leave that connection alone.

Open [Ferro](../web/index.html#ferro/desk). Its four contacts are the same as Palm’s. **Reed** rings the Transistor filter at the played pitch. **Bar** sends the same strike to a bell resonator. Set **Tine** to zero on Strip to hear Reed on its own, then turn it back up and play harder. Hold a key and raise **Pressure** to sustain the note.

Try the same hand on a string in [Thrum](../web/index.html#thrum/desk). Click **1/2** or **1/3** on the line under String, then play again. The bars show the pickup response. Their bright portions show what remains after 100 ms of free ringing. Drag right across the bars for longer **Ring** or down for more **Damp**. Hover over a bar to read its frequency and decay.

In [Forty two](../web/index.html#fortytwo/desk), choose **Edit 42 partials**. The green bars form a group. Use **+ FX** next to its headphones to process just that group. The remaining partials stay on the original path. **To source** gives the group its own oscillator. On **Harmonics**, open **High** to route the upper band.

Open [Sedge](../web/index.html#sedge/desk). Hold a low key and move **Pressure**. Raise **Wheel** and strike it again. Choose **Edit 24 partials → Ring** and listen to the group alone. The Reed strip keeps its band and tuning controls together.

In **Partials**, turn on **Band** to narrow the group. Move the peak across the harmonics, pull either edge for width and drag vertically for group gain. At **Track** 0% the peak stays at one frequency. At 100% it moves with the note. **Root** sets the key they agree on.

Choose **Ring** and draw how long each harmonic takes to fall 60 dB. Drag to the top for **Hold**. Right-click a bar to copy its time to the group. Here a vertical drag on the peak scales **Length**. The white marks show the new times. The small spectrum below follows the playing note.

Use **+ FX** on the **part** to process the whole note after Amp. A filter before Amp closes with the key. A resonator after Amp can ring past the end of a short hit.

In [Kiln](../web/index.html#kiln/desk), click **+ FX** after Fire. Hold a processor’s headphones while comparing placements.

- **Series** processes Fire’s output on Rim.
- **Split here** sends Fire’s output through two equal paths, dry and processed. They meet before Rim’s level.
- **+ Branch** adds a fourth return to Shell at 25%. It hears the same strike as Rim.

Read down to **Join** for effects on the sum. Drag a processor there, to a branch or onto **+ Branch**. Rest at an edge to scroll. Right-click Lip and choose **Parallel with Fire** to put the two on equal returns. **Split off a dry branch** keeps Lip on its own path with the new return at zero.

To reuse a processor or a split, choose **+ FX → Borrow FX**. Search for **Kiln**. **Shell** brings all three paths with their modulation. **Fire** brings just the drive and its controls. Hold **Hear** to listen in the receiving patch. You can also right-click a processor and copy it, then paste from **+ FX**.

To share an effect, choose **+ FX → Group parts…** under Shared. **Output** moves a part into the group. **Send** adds a copy with its own level. Right-click a part or pad and choose **Send to… → New Room** for a fully wet return. Echo has a separate send on Amp.

In the mixer menu choose **Capture balance as macro**. Move any faders. Point at another control and press **Q** to include it before moving it. Click **Save** and name the macro. Its two ends recall the original and edited settings.

## Sounds to explore

| Sound | Edit |
| --- | --- |
| [Porcelain](../web/index.html#porcelain/desk) | Two rings beat against each other. Stop playback and set **Shell → Tune → #2** to `262 Hz`. Play middle C and undo to compare. Switch to [B](../web/index.html#porcelain/desk/b) and raise **Pressure** to bow the same shell. |
| [Keel](../web/index.html#keel/desk) | The first two Strip controls set the speed and depth of the fall. On Amp, **Pitch** bends the entire part. Hold the headphones beside **Bite** to isolate the filtered upper stack. [B](../web/index.html#keel/desk/b) adds a phase input and a separate **Grain** path. |
| [Sateen](../web/index.html#sateen/desk) | Click **Swell** above the keys, then **2 editors**. Hold a chord and turn Swell. **Bloom** brings in chorus on A. On [B](../web/index.html#sateen/desk/b) it spreads five voices before the filter. Open **Unison**. Drag sideways for stereo, up or down on an outer dot for detune, or on an inner dot for spacing. Raise **Wander** to hear individual voices drift. Gold marks show their pitch. |
| [Estuary](../web/index.html#estuary/desk) | Start the pattern. Turn **Reach** down to shorten the bow stroke. Raise **Light** to hear the brighter row. In **Edit 2 rows**, drag the crosshair and compare **Step**, **Crossfade**, **Spectral** and **Zero phase**. |
| [Oriel](../web/index.html#oriel/desk) | Play a chord. Click **Touch** and turn **Reach** down to soften the attack. Click **Edit 6** and use the headphones beside **Frame** to hear each cycle. Drag to draw, **Shift** for a line or **Alt** to rotate. |
| [Kiln](../web/index.html#kiln/desk) | Start the loop. On A, **Fire** folds only Rim. Switch to [B](../web/index.html#kiln/desk/b) to hear it after the three paths rejoin. Try **Glass** and **Heat**. |
| [Opaline · Tide](../web/index.html#opaline/desk/b) | Hold a chord. Click **Tide** above Travel. Drag the loop marker and release a note early. Switch to **A** for the original scan. |
| [Lilt](../web/index.html#lilt/desk) | Hold a chord. Turn **Pulse** down for a sustained sound. Right-click the triangle above **Skip** and set **Loop length** to `1/8.`. Change tempo and watch **Time**. |
| [Ripple](../web/index.html#ripple/desk) | Turn **Stagger** down until the keys pulse together. Click **1/8.** beside Loop to change the rhythm, then drag **Travel** off the grid. Switch to [B](../web/index.html#ripple/desk/b) for Stutter. |
| [Relay](../web/index.html#relay/desk) | Hold **A + G**. Wire and Contact repeat over a sustained bass. Change an accent. |
| [Latch](../web/index.html#latch/desk) | **Strainer** balances Skin and Wires. On [B](../web/index.html#latch/desk/b), press Space and turn the **Space** macro. Click **Loft** on Rattle to find Room. Click **Snare + Open** to change which parts feed it. |
| [Squeeze](../web/index.html#squeeze/desk) | Play **A** and **S**. In **Heel**, turn the dark **Palm** dial to change that stroke’s bend. On [B](../web/index.html#squeeze/desk/b), click **Weight** to see both bends. Drag the velocity thresholds in **Force**. |
| [Offcut](../web/index.html#offcut/ranges) | Play **62** and **63** to compare Ghost and Centre. Move **MIDI Ghost ≤** to shift the split. On [B](../web/index.html#offcut/desk/b), turn **Walls** and click **Mesh** on the strip to hear its room send. |
| [Ghosts](../web/index.html#ghosts/time) | Set Drag answer’s **Duration** to 200% to stretch the second strike. Move **Start** to change the gap. Hold **J** for a roll. |
| [Heel toe](../web/index.html#heelToe/desk) | Strike Sub, then Cut. Reverse the order. Right-click Cut to try both directions in the Bass choke group. |
| [Init voice](../web/index.html#init/desk) | Choose **+ Part → Borrow parts → Relay**. Select Wire and Contact. Hold **Hear** to try them. **Add** keeps their shared rhythm. |
