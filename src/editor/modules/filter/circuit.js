import { div, row, short, span } from '../../fabric/elements.js'
import { captureDrag } from '../../fabric/input.js'
import { canvas, plotPoint } from '../../fabric/plot.js'
import { attackMs, circuitReading, circuitTrace } from '../../model/control_trace.js'
import { notes } from '../../model/notes.js'
import { audition, auditionKey, endTappedAudition } from '../../workspace/audition.js'
import { part, signal } from '../../workspace/context.js'
import { pair } from '../../workspace/controls.js'
import { live, motion, triggerAge } from '../../workspace/live.js'
import { listenMatched, levelReference } from '../../workspace/level_match.js'
import { say } from '../../workspace/messages.js'
import { cellCurrent } from './current.js'
import { driveStages } from './stages.js'

function strikes(m) {
  let playing
  function stop() {
    playing?.release(true)
    playing = undefined
  }
  function hit(name, strikeVelocity) {
    return short('Play at velocity ' + strikeVelocity, name, () => {
      endTappedAudition()
      stop()
      const key = auditionKey(m, { strikeVelocity })
      if (!key) return
      playing = key
      setTimeout(() => {
        if (key !== playing) return
        key.release()
        playing = undefined
      }, 450)
    })
  }
  const node = row('circuit-keys', hit('Soft', 44), hit('Hard', 116))
  motion(node, (info) => {
    for (const key of node.children) {
      if (key.disabled !== !!info.playing) key.disabled = !!info.playing
    }
  })
  return { node, stop }
}

function comparison(m, latest, stop) {
  function listen(kind, text, label) {
    const trial = audition(
      () => {
        stop()
        const candidate = listenMatched(m, kind)
        if (!candidate) return
        const note = latest()
        if (note) {
          candidate.key = note.key
          candidate.strikeVelocity = note.velocity
        }
        return candidate
      },
      (error) => say(error.message),
      label,
      { style: 'key', text }
    )
    trial.live = true
    return trial.button
  }
  const before = listen('input', 'Before', 'Hear the filter input')
  const after = listen('match', 'Matched', 'Hear the filter at matched level')
  const tools = row('circuit-keys', before, after)
  const update = () => {
    const disabled = levelReference(m) == null
    if (before.disabled === disabled) return
    before.disabled = after.disabled = disabled
    tools.title = disabled ? 'Play to compare' : ''
  }
  return motion(live(tools, update), update)
}

function history(field, label) {
  const plot = canvas(label + ' · Drag to compare loss over ' + attackMs + ' ms', 'circuit-loss')
  const past = plot.trace('base-line')
  const now = plot.trace()
  const oldPeak = span('past')
  const peak = span('now')
  const values = div('circuit-values', oldPeak, peak, span('unit', 'dB'))
  const node = row('circuit-stage', plot, values)
  values.title = label + ' · Peak loss'

  function draw({ current, previous }) {
    // Both strikes share a scale. The cells can lose much less than the input.
    const range = Math.max(1, current[field], previous?.[field] ?? 0) * 1.1
    function path(hit) {
      if (!hit) return ''
      let line = ''
      let start = 0
      for (const frame of hit.frames) {
        const y = 0.95 - frame[field] / range
        line += plotPoint(start, y, !line)
        start = frame.age / attackMs
        line += plotPoint(start, y, false)
      }
      return line
    }
    past(path(previous))
    now(path(current))
  }

  function read(previous, current) {
    const past = previous ? previous[field].toFixed(1) : '–'
    const now = current ? current[field].toFixed(1) : '–'
    if (oldPeak.textContent !== past) oldPeak.textContent = past
    if (peak.textContent !== now) peak.textContent = now
  }
  read()
  return { node, plot, draw, read }
}

function identify(label, hit, name) {
  label.textContent = hit ? 'v' + hit.velocity : ''
  label.title = hit ? name + ' · ' + notes.formatKey(hit.key) + ' · Velocity ' + hit.velocity : ''
}

function lossDisplay(m, stop, inspectCell) {
  const owner = part(m.id)
  const record = circuitTrace(m.id, ({ controls }) => ({
    cells: signal(m, 'cells', controls),
    bias: signal(m, 'bias', controls)
  }))
  const input = history('loss', 'Input')
  const cells = history('cells', 'Cells')
  const previous = span('past')
  const current = span('now')
  const legend = row('circuit-values', previous, current)
  let hits, age
  const compare = comparison(m, () => hits?.current, stop)
  const timeline = div(
    'circuit-history',
    input.node,
    cells.node,
    row('circuit-footer', compare, legend)
  )

  function read() {
    const a = circuitReading(hits?.previous, age)
    const b = circuitReading(hits?.current, age)
    input.read(a, b)
    cells.read(a, b)
    inspectCell(age == null ? undefined : b)
  }
  function inspect(event) {
    if (!hits) return
    const plot = event.currentTarget
    if (event.type === 'pointerdown') {
      if (event.button !== 0) return
      captureDrag(plot, event)
    } else if (!plot.hasPointerCapture(event.pointerId)) return
    const bounds = plot.getBoundingClientRect()
    const x = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width))
    age = Math.round(x * attackMs)
    timeline.style.setProperty('--cursor', x * 100 + '%')
    timeline.dataset.age = age + ' ms'
    read()
  }
  function release() {
    age = undefined
    delete timeline.dataset.age
    read()
  }
  for (const { plot } of [input, cells]) {
    plot.addEventListener('pointerdown', inspect)
    plot.addEventListener('pointermove', inspect)
    plot.addEventListener('lostpointercapture', release)
  }
  return motion(timeline, (info) => {
    const note = owner ? info.timing?.[owner.id] : info
    const next = record(info, triggerAge(info, owner) < 0 ? null : note)
    if (!next) return
    if (hits?.current !== next.current) {
      identify(previous, next.previous, 'Previous')
      identify(current, next.current, 'Latest')
    }
    hits = next
    input.draw(hits)
    cells.draw(hits)
    read()
  })
}

export function circuit(m) {
  const keys = strikes(m)
  const current = cellCurrent(m)
  const transfer = div('circuit-transfer', current, keys.node)
  const controls = div('parameters', ...driveStages(m), pair(m, 'trim'))
  return row(
    'module-content filter-editor circuit-editor',
    transfer,
    lossDisplay(m, keys.stop, current.inspectCell),
    controls
  )
}
