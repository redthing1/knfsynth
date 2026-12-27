;(function (K, U) {
  'use strict'
  const { el, head, panel, icon, dialog } = U

  function help() {
    const detail = el('dl', '')
    const d = dialog(
      'Playing and editing',
      panel(
        'help-window',
        head(
          '',
          'KNF   /   Playing and editing',
          K.gap(),
          icon('Close', 'close', () => d.close())
        ),
        detail
      )
    )
    for (const [title, text] of [
      [
        'Listen',
        'Space loops the pattern. Play A W S E D F T G Y H U J K, Z / X shift octaves. Shift plays softly. In Drum, A S D F G H J K play the pads and Shift plays their alternate stroke. Esc silences everything.'
      ],
      [
        'Solo',
        'S isolates one part or pad. Hold the headphones to hear a signal, even on another part. Release to go back. Click to keep listening. Clear either at the top.'
      ],
      [
        'Rack · 1',
        'Read each part left to right. Add a source to the same part, add an insert with + FX or start a new path with + Part. Click a module name to try another engine. ↗ shows more controls.'
      ],
      [
        'Desk · 2',
        'Click a part to return to its last editor. Click a module to go there directly. Pin editors to keep them in place while you move around.'
      ],
      [
        'Time · 3',
        'Drag a start or an envelope handle. Values share one time scale. Gate previews a key length. In Drum choose Shared or an individual stroke. A chain returns a value to Shared.'
      ],
      [
        'Ranges · 4',
        'Tap a ruler to play. Drag a boundary to change the split or turn off Join to overlap parts. The buttons below play the two sides. In Voice use Key to split the keyboard. Alt ≤ switches incoming MIDI to a pad’s alternate stroke, 0 keeps the main stroke.'
      ],
      [
        'Samples',
        'Drag a file onto a Sample waveform, or choose it below. Drag the ends to trim, cross to reverse. Saved patches include recordings. Input folds to mono, up to 12 seconds.'
      ],
      [
        'Partials',
        'Open the bars. In Group, paint the harmonics to shift together. In Level, Phase or Tune, click a bar to inspect it or drag across several to draw. Shift drags one precisely. Add a frame with +.'
      ],
      [
        'Modulation',
        'Drag a coloured name to a control. Click the small mark by a dial for its inputs. The dark dial sets a connection’s depth. Via scales that one connection. Right-click a macro name to assign its host automation slot.'
      ],
      [
        'Strip',
        'Point at a control and press Q to keep it. Gather or trim its peers from the menu. Open their full editors together with the editor count. Start macro remembers the current positions. Move the controls and Save to make a playable gesture.'
      ],
      [
        'Size',
        'Drag the right edge of Parts or the top edge of the modulation panel. Double-click an edge to return to automatic sizing. Browser zoom sets the size of the controls.'
      ],
      [
        'Editing',
        'Drag vertically. Hold Shift for precision. Right-click or press Enter for a number. Double-click resets. Use Cmd/Ctrl Z and Shift Z for undo and redo.'
      ],
      [
        'Compare',
        'A and B keep independent edits. The arrow copies the current patch across and opens the copy. Undo there to get the previous side back.'
      ],
      [
        'Save',
        'In the folder, Save patch keeps this side. Save A + B keeps both sounds, pins, strips and the current view. Open patch reads either file. Unsaved edits last until you reload or close the page.'
      ],
      [
        'Borrow',
        'In + Part or + Pad, choose Borrow. Pick several parts together to keep their shared motion. Hold Hear to try them, Add to keep them or Esc to cancel. A pad brings both strokes. For a part, choose the destination stroke first.'
      ],
      [
        'Copy',
        'Copy and paste a part across instruments with + Part. Use the envelope or LFO menu to take just that shape.'
      ],
      [
        'Play as',
        'In the folder menu open a pad in Voice. A and B hold the two strokes, with a root and octave to try. Open a Voice key in Drum to start an independent pad. Each copy remains under Draft in the patch menu.'
      ]
    ])
      detail.append(el('dt', '', title), el('dd', '', text))
    detail.append(
      el('dt', '', 'Audio'),
      el(
        'dd',
        '',
        U.audio.mode ? U.audio.mode + ' · ' + U.audio.sampleRate + ' Hz' : 'Press Play to start.'
      )
    )
  }

  U.help = help
})(KNF, KNF.Instruments.UI)
