import { menu } from '../fabric/controls.js'
import { row, span, cmd, icon } from '../fabric/elements.js'
import { ms } from '../fabric/parameter.js'
import { canvas } from '../fabric/plot.js'
import { symbol } from '../fabric/symbols.js'
import { media } from '../model/material.js'
import { clamp } from '../model/patch.js'
import { val, get, part, editor } from '../workspace/context.js'
import { drag } from '../workspace/controls.js'
import { live, motion, triggerAge } from '../workspace/live.js'
import { say } from '../workspace/messages.js'

const { frames, rows } = media
const current = (m) => val(m, 'asset').id
function change(m, id) {
  if (id === current(m)) return
  const s = editor.session
  try {
    s.edit('Change recording', () => s.reshape(m, (asset) => (asset.id = id)))
  } catch (e) {
    say('Sample · ' + e.message)
  }
}
async function read(m, file) {
  const { session: s } = editor,
    scope = s.local
  try {
    const clip = await editor.host.files.recording(file)
    if (!clip) return
    if (editor.session !== s || s.local !== scope || get(m.id) !== m || m.kind !== 'take') {
      throw Error('Target changed · reselect the sample')
    }
    change(m, media.fromBuffer(clip.data, clip.title))
  } catch (e) {
    say('Sample · ' + e.message)
  }
}

const outlines = new WeakMap()
function outline(frame) {
  if (outlines.has(frame)) return outlines.get(frame)
  const a = frame.samples,
    n = Math.min(720, a.length)
  let hi = '',
    lo = ''
  for (let i = 0; i < n; i++) {
    let min = 0,
      max = 0
    for (let j = Math.floor((i * a.length) / n); j < Math.floor(((i + 1) * a.length) / n); j++) {
      min = Math.min(min, a[j])
      max = Math.max(max, a[j])
    }
    const x = ((i * 360) / (n - 1)).toFixed(2)
    hi += 'L' + x + ' ' + (50 - max * 49).toFixed(2)
    lo = 'L' + x + ' ' + (50 - min * 49).toFixed(2) + lo
  }
  const path = 'M0 50' + hi + lo + 'Z'
  outlines.set(frame, path)
  return path
}

function waveform(m) {
  const plot = canvas(
    'Drag Start or End. Cross to reverse. Drag between them to move the cut. Drop a recording to replace it.',
    'recording'
  )
  const wave = plot.trace('take-wave'),
    mask = plot.trace('take-mask'),
    line = plot.trace('main-line')
  const start = plot.handle('Start'),
    end = plot.handle('End'),
    now = plot.handle('Position', 'locator')
  now(-1, 0)
  let prev
  live(plot, () => {
    const frame = frames.get(current(m))
    if (frame !== prev) {
      wave(outline(frame))
      prev = frame
    }
    const a = val(m, 'start') * 0.01,
      b = val(m, 'end') * 0.01
    start(a, 0.18)
    end(b, 0.82)
    const lo = Math.min(a, b) * 360,
      hi = Math.max(a, b) * 360
    mask('M0 0H' + lo + 'V100H0ZM360 0H' + hi + 'V100H360Z')
    line('M' + 360 * a + ' 0V100M' + 360 * b + ' 0V100')
    plot.text(
      (a > b ? '← ' : '') + ms((Math.abs(a - b) * 1000 * frame.samples.length) / frame.rate)
    )
  })
  motion(plot, (info) => {
    const t = triggerAge(info, part(m.id))
    now(t < 0 ? -1 : (info.cursor?.[m.id] ?? -1), 0)
  })
  drag(
    plot,
    'Sample boundaries',
    (q) => {
      const a = val(m, 'start'),
        b = val(m, 'end')
      const x = q.x * 100,
        da = Math.abs(x - a),
        db = Math.abs(x - b)
      const inner = Math.min(da, db) * q.w > 1100 && (a - x) * (b - x) < 0
      return {
        a,
        b,
        inner,
        key: Math.abs(da - db) < 0.1 ? (q.y > 0.5 ? 'end' : 'start') : da < db ? 'start' : 'end'
      }
    },
    (q, { a, b, inner, key }) => {
      const d = q.dx * 100 * (q.ev.shiftKey ? 0.1 : 1)
      if (!inner) editor.session.update(m, key, (key === 'start' ? a : b) + d)
      else {
        const offset = clamp(d, -Math.min(a, b), 100 - Math.max(a, b))
        editor.session.update(m, 'start', a + offset)
        editor.session.update(m, 'end', b + offset)
      }
    }
  )
  plot.ondragover = (e) => {
    if (e.dataTransfer.types.includes('Files')) {
      e.preventDefault()
      plot.classList.add('drop-file')
    }
  }
  plot.ondragleave = () => plot.classList.remove('drop-file')
  plot.ondrop = (e) => {
    e.preventDefault()
    plot.classList.remove('drop-file')
    read(m, e.dataTransfer.files[0])
  }
  return plot
}

function takeChooser(m) {
  const chooseFile = cmd('Open audio…', () => read(m), 'folder')
  const select = menu(
    'Replace recording',
    () => {
      const recordings = Array.from(rows.values())
      const counts = new Map()
      for (const { name } of recordings) counts.set(name, (counts.get(name) ?? 0) + 1)
      return [
        chooseFile,
        ...recordings.map(({ id, name }) => {
          const label = counts.get(name) > 1 ? name + ' · ' + id : name
          return cmd(label, () => change(m, id), current(m) === id ? 'check' : '')
        })
      ]
    },
    '…',
    'key recording-select'
  )
  live(select, (n) => {
    const { name } = rows.get(current(m))
    n.replaceChildren(span('', name), symbol('down'))
    n.title = name + ' · Replace recording'
    n.classList.toggle('own', editor.session.has(m, 'asset'))
  })
  const flip = icon('Reverse the cut', 'flip', () => {
    const a = val(m, 'start'),
      b = val(m, 'end')
    editor.session.begin('Reverse')
    editor.session.update(m, 'end', a)
    editor.session.update(m, 'start', b)
    editor.session.finish()
  })
  return row('take-picker', select, flip)
}

export { waveform as recording, takeChooser }
