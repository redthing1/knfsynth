import { stepCells, variationModes } from '../../knf/patch/catalog.js'
import { knob, number } from '../fabric/controls.js'
import { div, panel, pressed, row, short, span } from '../fabric/elements.js'
import { listenPosition } from '../model/choices.js'
import { paths } from '../model/patch.js'
import { stepParameter, stepScale } from '../model/step_scale.js'
import { editor, get, tint } from '../workspace/context.js'
import { activePlot, live, refresh } from '../workspace/live.js'
import { inspectCandidates } from '../workspace/model_comparison.js'
import { read } from '../workspace/readout.js'
import { separateSource } from './connection.js'
import { modHead } from './motion.js'

// The selection belongs to the view. New notes can light other positions
// without taking the voice under the pointer away from the player.
function chooseVoice(source, links, focus, name) {
  const rows = [...new Set(links.map((link) => get(link.from)))]
  const keys = stepCells.slice(0, source.slots)
  const pick = (i) => {
    if (focus.position === i || editor.session.pending) return
    focus.position = i
    refresh()
  }
  const choices = keys.map((key, i) => {
    const fills = rows.map((m) => tint(span('offset-fill'), m))
    const bars = span(
      'voice-bars',
      fills.map((fill) => span('voice-slice', fill))
    )
    const number = span('voice-number', i + 1)
    const label = name + ' ' + (i + 1)
    const button = short(label, [bars, number], () => pick(i), 'flat offset-cell voice-choice')
    button.addEventListener('keydown', (event) => {
      const direction = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
      if (!direction) return
      event.preventDefault()
      event.stopPropagation()
      const next = (i + direction + keys.length) % keys.length
      choices[next].focus()
      pick(next)
    })
    return live(button, (b) => {
      fills.forEach((fill, j) => {
        const amount = rows[j][key]
        fill.style.height = Math.abs(amount) / 2 + '%'
        fill.classList.toggle('below', amount < 0)
      })
      pressed(b, focus.position === i)
    })
  })
  const compare = inspectCandidates(
    keys,
    (key) => listenPosition(editor.session, source, key),
    (key, patch) => {
      if (patch) pick(keys.indexOf(key))
    }
  )
  choices.forEach((button, i) => compare(button, i))
  const lane = div('offset-lane voice-lane', choices)
  activePlot(lane, source, (info) => {
    const held = info?.heldSteps?.[source.id] || 0
    choices.forEach((button, i) => button.classList.toggle('sounding', !!(held & (1 << i))))
  })

  const order = Object.values(variationModes)[source.order]
  const pad = get(editor.session.pad)
  const header = modHead(source, span('voice-order', pad ? pad.name + ' · ' + order : order))
  const pane = panel('motion-panel inset', header, div('step-editor', lane))
  return tint(pane, source)
}

function trim(link, m, position, name) {
  const s = editor.session
  const input = div('voice-input')
  let scale, control, key, dial, value, origin
  return live(input, (n) => {
    scale = stepScale(s, link)
    if (scale.idle) {
      n.textContent = scale.idle
      control = null
      return
    }
    const next = stepCells[position()]
    if (!control || key !== next || origin !== scale.zero) {
      key = next
      origin = scale.zero
      control = stepParameter(
        s,
        link,
        key,
        () => scale,
        (p) => read(p.name, scale.format(p.value, true), scale.beforeVia ? 'Pre-Via' : '')
      )
      control.home = origin
      control.detents = [origin]
      dial = knob(control, { caption: '', origin: control.fraction(origin), accent: 'var(--ink)' })
      value = number(control)
      n.replaceChildren(dial, value)
    }
    control.stops = scale.stops
    const offset = scale.read(m[key])
    if (control.value === control.clamp(offset)) value.paint()
    else control.set(offset, true)
    n.title = name + ' ' + (position() + 1) + ' · ' + scale.format(control.value, true)
    if (scale.beforeVia) n.title += ' · Pre-Via'
  })
}

export function voiceEditor(source, links, focus, name) {
  focus.position = Math.min(focus.position ?? 0, source.slots - 1)
  const selected = () => focus.position
  const picker = chooseVoice(source, links, focus, name)
  const title = live(span('where'), (n) => {
    n.textContent = name + ' ' + (selected() + 1)
  })

  function controls(link, factor) {
    const m = get(link.from)
    const count = paths(editor.session.p, m.id).length
    const label = span('voice-row', m.name, factor && span('voice-factor', ' × ' + factor.name))
    const shared = count > 1 && separateSource(link)
    const separate = shared && short(shared.name, 'Separate', shared.action)
    label.title = label.textContent + (shared ? ' · ' + count + ' assignments' : '')
    return row('voice-trim', trim(link, m, selected, name), div('voice-links', label, separate))
  }
  return { picker, title, controls }
}
