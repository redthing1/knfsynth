import { div, span, mark } from '../../fabric/elements.js'
import { nearestFrame } from '../../../knf/patch/frames.js'
import { val, editor, signal } from '../../workspace/context.js'
import { drag } from '../../workspace/controls.js'
import { live, activePlot } from '../../workspace/live.js'
import { read } from '../../workspace/readout.js'
import { frameData, current, select, grid, currentRow } from './actions.js'
import { spectrum } from './spectrum.js'

const place = (el, t) => (el.style.left = t * 100 + '%')

export function overview(m, compact = false) {
  const map = spectrum()
  const position = span('scan-base')
  const motion = span('scan-live')
  motion.hidden = true
  const selected = compact ? null : span('wave-marker')
  const plot = mark(
    div('wave-strip', map.strip, selected, position, motion),
    compact
      ? 'Scan wavetable'
      : 'Higher harmonics above · drag to play · Shift to select without moving playback'
  )
  live(plot, () => {
    const frames = frameData(m)
    map.paint(frames)
    if (selected) place(selected, frames[current(m)].at)
    place(position, val(m, 'seek') * 0.01)
  })
  activePlot(plot, m, (info) => {
    const at = signal(m, 'seek', info?.controls)
    motion.hidden = Math.abs(at - val(m, 'seek')) < 0.01
    if (!motion.hidden) place(motion, 0.01 * at)
  })
  drag(
    plot,
    'Scan wavetable',
    ({ ev }) => ({ editOnly: !compact && ev.shiftKey }),
    (p, { editOnly }) => {
      const frames = frameData(m)
      const i = nearestFrame(frames, p.x)
      if (!compact && i !== current(m)) select(m, i)
      if (!editOnly) {
        const s = editor.session
        s.update(m, 'seek', 100 * p.x)
        const rows = grid(m).rows
        if (rows.length > 1) s.update(m, 'row', rows[currentRow(m)].at * 100)
      }
      read('Frame ' + (i + 1) + ' / ' + frames.length, editOnly ? '' : (p.x * 100).toFixed(1) + '%')
    }
  )
  return plot
}
