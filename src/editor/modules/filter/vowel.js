import { vowelType, vowelControls } from '../../../knf/patch/catalog.js'
import { div, short, pressed } from '../../fabric/elements.js'
import { freq } from '../../fabric/parameter.js'
import { vowels, vowelAt, moveFormant } from '../../model/vowels.js'
import { editor, param, val } from '../../workspace/context.js'
import { drag, pair } from '../../workspace/controls.js'
import { live } from '../../workspace/live.js'
import { read } from '../../workspace/readout.js'
import { filterHandles } from './handles.js'

function tune(m, { cut, ratio }) {
  editor.session.update(m, 'cut', cut)
  editor.session.update(m, 'ratio', ratio)
}

export function vowelFields(m) {
  const guide = div('kf-group vowel-strip')
  guide.style.setProperty('--kf-cols', vowels.length)
  guide.title = 'Drag between vowels'
  for (const [i, { name, first, second }] of vowels.entries()) {
    const button = short(
      name + ' · ' + freq(first) + ' · ' + freq(second),
      name,
      (e) => {
        if (e.detail) return
        editor.session.begin('Vowel · ' + name, m)
        tune(m, vowelAt(i))
        editor.session.finish()
      },
      'segment'
    )
    guide.append(button)
  }
  drag(
    guide,
    'Shape vowel',
    (p) => ({ owner: m, index: Math.floor(p.x * vowels.length) }),
    (p, start) => {
      const t = p.x * vowels.length
      const pos = Math.abs(p.dx * p.w) < 3 ? start.index : t - 0.5
      tune(m, vowelAt(pos))
    }
  )
  const resume = short('Use Vowel', 'Use Vowel', () => param(m, 'type').set(vowelType))
  const keys = Object.keys(vowelControls)
  const fields = div(
    'vowel-fields',
    guide,
    resume,
    keys.map((k) => pair(m, k))
  )
  return live(fields, (el) => {
    const active = val(m, 'type') === vowelType
    el.hidden = !active && !keys.some((key) => editor.session.targets.has(m.id + '.' + key))
    if (el.hidden) return
    guide.hidden = !active
    resume.hidden = active
    if (!active) return
    const f1 = val(m, 'cut'),
      f2 = f1 * val(m, 'ratio')
    for (const [i, { first, second }] of vowels.entries()) {
      pressed(guide.children[i], Math.abs(f1 - first) < 0.01 && Math.abs(f2 - second) < 0.01)
    }
  })
}

export function vowelHandles(plot, m, cut) {
  const ratio = param(m, 'ratio'),
    balance = param(m, 'balance')
  const peaks = ['cut', 'ratio'].map((key, i) => {
    const name = 'F' + (i + 1)
    const handle = plot.handle(name, 'node filter-point')
    handle.element.textContent = i + 1
    return { key, name, handle, second: !!i }
  })
  const handles = filterHandles(plot, peaks, ({ second }) => ({
    x: cut.fraction(second ? cut.value * ratio.value : cut.value),
    y: 0.09 + 0.82 * (second ? 1 - balance.fraction() : balance.fraction())
  }))

  function hit(p) {
    if (val(m, 'type') !== vowelType) return
    const peak = handles.closest(peaks[0], p)
    const { x, y } = peak.grip
    if (Math.hypot((x - p.x) * p.w, (y - p.y) * p.h) <= 13) return peak
  }

  function move(peak) {
    const pitch = moveFormant(cut, ratio, peak.second)
    const level = balance.fraction()
    return (p) => {
      const { dx, dy, stepX, stepY } = p.travel()
      if (stepX) tune(m, pitch(dx))
      if (stepY) {
        const offset = (peak.second ? -dy : dy) / 0.82
        editor.session.update(m, 'balance', balance.at(level + offset))
      }
      read('Vowel', freq(cut.value) + ' · ' + freq(cut.value * ratio.value))
    }
  }

  const title = plot.title
  let visible
  function draw() {
    const active = val(m, 'type') === vowelType
    if (active !== visible) {
      visible = active
      plot.title = active
        ? 'Drag 1 or 2 to tune ↔ · Balance ↕ · Drag the curve to move both'
        : title
      if (!active) handles.hide()
    }
    if (active) handles.position()
    return active
  }

  const text = ({ name, second }) =>
    name + ' · ' + freq(second ? cut.value * ratio.value : cut.value)
  return { hit, draw, move, text }
}
