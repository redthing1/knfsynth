import { div, span } from '../fabric/elements.js'
import { available, inputRange, sourceRange } from '../model/assignment.js'
import { inputButton } from '../workspace/assignments.js'
import { editor, tint, signal, param } from '../workspace/context.js'
import { number, knob, choice, level } from '../workspace/controls.js'
import { live, activePlot } from '../workspace/live.js'

function meter() {
  const bar = span('combine-fill')
  const text = span()
  const box = div('combine-meter', bar, text)
  let previous
  function show(value) {
    const level = value == null ? null : Math.round(value)
    if (level === previous) return
    previous = level
    bar.style.transform = 'scaleX(' + (level ?? 0) / 100 + ')'
    text.textContent = value == null ? '—' : level + '%'
  }
  return { box, show }
}

function operand(m, key, label) {
  const value = param(m, key)
  const offset = number(m, key, { format: (x) => (x < 0 ? '' : '+') + value.format(x) })
  const reading = meter()
  const { button, source, macro } = inputButton(m, key, offset, label, true)
  const head = div('combine-input', button)
  if (source) tint(reading.box, source)
  if (macro) head.prepend(knob(source, 'value', '', { small: true }))
  return {
    elements: [span('kf-caption', label), head, offset, reading.box],
    show(info, cache) {
      const level = info
        ? signal(m, key, info.controls)
        : fixed(inputRange(editor.session, m, key, cache))
      reading.show(level)
    }
  }
}

function fixed([low, high]) {
  return low === high ? low : null
}

export function combination(m) {
  const a = operand(m, 'left', 'A')
  const b = operand(m, 'right', 'B')
  const out = meter()
  const op = choice(m, 'operation', { arrows: false })
  const balance = level(m, 'mix', 'combine-blend')
  balance.firstChild.after(span('kf-caption', 'B'))
  balance.prepend(span('kf-caption', 'A'))
  const box = div(
    'combine-body',
    ...a.elements,
    ...b.elements,
    op,
    span('combine-equals', '='),
    out.box,
    balance
  )
  const show = (info) => {
    // while stopped, keep definite values (constants, macros) and
    // leave note-dependent results blank until a key arrives.
    const playing = info?.x?.[m.id] != null
    const cache = playing ? null : new Map()
    a.show(playing ? info : null, cache)
    b.show(playing ? info : null, cache)
    const value = playing ? info.x[m.id] : fixed(sourceRange(editor.session, m, cache))
    out.show(value == null ? null : value * 100)
  }
  activePlot(box, m, show)
  return live(box, () => {
    balance.hidden = !available(editor.session, m, 'mix')
    show(editor.audio?.info)
  })
}
