import { fixed } from '../../knf/patch/catalog.js'
import { meterName, stepLabel } from '../model/meter.js'
import { div, marker, short, span, textButton } from '../fabric/elements.js'
import { midi } from '../fabric/parameter.js'
import { symbol } from '../fabric/symbols.js'
import { modules, motionSource, paths, signals, spec } from '../model/patch.js'
import { color, editor, get } from '../workspace/context.js'
import { follow, open, openPart, selectPad } from '../workspace/navigation.js'
import { phrase } from './phrase.js'
import { transport } from './transport.js'

function jump(label, row, visit) {
  const name = 'Open at ' + label
  const b = short(name, [row, symbol('next')], visit, 'flat library-jump')
  if (row.title) b.title = name + ' · ' + row.title
  return b
}

function kit(patch, visit) {
  return patch.pads.map((pad) => {
    const line = div(
      'library-pad',
      span('library-name', pad.name),
      span('library-detail', midi(pad.key)),
      phrase.strikes(patch.seq, pad),
      span('library-detail', pad.main + ' / ' + pad.alt)
    )
    return jump(pad.name, line, () => visit(() => selectPad(pad.id)))
  })
}

// show the gesture once even if it scales several assignments from the same source.
function movements(patch, visit) {
  const nodes = new Map([...modules(patch), ...fixed].map((m) => [m.id, m]))
  const buttons = []
  for (const m of signals(patch, true)) {
    const destinations = new Set()
    const links = paths(patch, m.id)
    for (const link of links) {
      if (link.from !== m.id) destinations.add('× ' + motionSource(nodes.get(link.from)).name)
      else {
        const target = nodes.get(link.to)
        destinations.add(target.name + ' · ' + spec(patch, target, link.key).name)
      }
    }
    const repeat = m.kind === 'repeat'
    if (repeat) {
      for (const part of patch.parts) if (part.rule === m.id) destinations.add(part.name)
    }
    if (!destinations.size) continue

    const label = [...destinations].join('   /   ')
    const line = div(
      'try-layer',
      span('library-name', marker(color(m)), m.name),
      span('try-path', label),
      span('library-detail', links.length > 1 && String(links.length))
    )
    line.title = label
    buttons.push(
      jump(m.name, line, () => visit(() => (repeat ? open(m.id) : follow({ from: m.id }))))
    )
  }
  return buttons.length ? [div('library-movements', buttons)] : []
}

export function openSound(close) {
  const { session, documents } = editor
  const status = span('library-map')
  const details = div('try-content')
  const accept = textButton('Open', apply)
  const preview = transport(close, accept)
  let choice

  function select(next) {
    choice = next
    if (!choice) {
      details.replaceChildren()
      status.textContent = ''
      preview.select(null, false)
      return
    }

    const { patch, entry } = choice
    const { steps, bpm } = patch.seq
    status.textContent = [
      entry.bank,
      entry.category,
      meterName(patch.seq),
      stepLabel(steps),
      bpm + ' bpm'
    ].join(' · ')
    const parts = session.kit
      ? kit(patch, visit)
      : phrase.layers(patch, (b, line) =>
          jump(b.name, line, () => visit(() => openPart(get(b.id))))
        )
    details.replaceChildren(...parts, ...movements(patch, visit))
    preview.select(patch === session.p ? null : patch, true)
  }

  function apply() {
    if (!choice || accept.disabled) return false
    try {
      preview.commit(() => documents.activate(choice.entry, choice.side))
      return true
    } catch (error) {
      status.textContent = error.message
      return false
    }
  }

  function visit(show) {
    if (apply()) show()
  }

  return {
    body: [details],
    status,
    secondary: [preview.play, preview.original],
    accept,
    select,
    audition: preview.start,
    toggle: preview.toggle,
    dispose: preview.finish,
    enter: apply,
    inspect: () => details.querySelector('.library-jump')?.focus()
  }
}
