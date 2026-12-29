import { $, div, span, short, marker } from '../fabric/elements.js'
import { inputRange, sourceRange } from '../model/assignment.js'
import { incoming } from '../model/patch.js'
import { editor, getSource, color, tint, signal, param } from '../workspace/context.js'
import { number, knob, choice } from '../workspace/controls.js'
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
  const links = incoming(editor.session.p, m.id, key)
  const source = links.length && getSource(links[0].from)
  const value = param(m, key)
  const offset = number(m, key, { format: (x) => (x < 0 ? '' : '+') + value.format(x) })
  const reading = meter()
  const name = source ? source.name : '+ Source'
  const button = short(m.name + ' · ' + label + ' inputs', span('source-name', name), () =>
    editor.redraw.routes($('.mod-mark', offset))
  )
  if (links.length > 1) button.append('+' + (links.length - 1))
  const head = div('combine-input', button)
  if (source) {
    tint(reading.box, source)
    if (links.length === 1 && source.kind === 'macro')
      head.prepend(knob(source, 'value', '', { small: true }))
    else button.prepend(marker(color(source)))
  }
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
  const box = div(
    'combine-body',
    ...a.elements,
    ...b.elements,
    op,
    span('combine-equals', '='),
    out.box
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
  return live(box, () => show(editor.audio?.info))
}
