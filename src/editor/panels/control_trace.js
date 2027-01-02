import { number } from '../fabric/controls.js'
import { div, label, row, span, short, pressed } from '../fabric/elements.js'
import { canvas, plotPoint } from '../fabric/plot.js'
import { attackMs, traceView } from '../model/control_trace.js'
import { clamp } from '../model/patch.js'
import { editor, param, val } from '../workspace/context.js'
import { field, drag } from '../workspace/controls.js'
import { live, motion } from '../workspace/live.js'
import { signedDepth } from './connection.js'

function display(node, text) {
  if (node.textContent !== text) node.textContent = text
}

function contribution(link, timeline) {
  const plot = timeline && canvas('Inspect played depth before limits', 'input-history')
  const bar = !plot && span('route-fill')
  const reading = span('route-change')
  const element = row('route-contribution', plot || span('route-rail', bar), reading)
  element.title = 'Played depth · before limits'
  const format = signedDepth(link)
  const depth = param(link, 'amount')
  let previous, limit
  function show(value, maximum) {
    if (previous === value && limit === maximum) return
    previous = value
    limit = maximum
    if (bar) {
      const signed = maximum && value ? clamp(value / maximum, -1, 1) : 0
      bar.style.transform = 'scaleX(' + signed + ')'
    }
    display(
      reading,
      value == null ? '—' : format(Number(value.toFixed(Math.abs(value) < 1 ? depth.digits : 1)))
    )
  }
  if (!plot) return { element, show }
  return { element, show, plot, trace: plot.trace(), cursor: plot.trace('trace-cursor') }
}

// Inspect the same packet on every lane. The next note keeps recording
// behind the frozen view, ready when the player returns to Live.
function inspection(view, plot, meters, inspect, draw, docked) {
  const resume = (early) => {
    view.follow(early)
    draw()
  }
  function pin(frame) {
    view.pin(frame)
    inspect(frame)
  }
  function scrub(node) {
    drag(
      node,
      null,
      () => {
        if (!view.frames.length) return false
        if (docked) plot.focus({ preventScroll: true })
        return { previous: view.selected }
      },
      ({ x }) => pin(view.at(x)),
      (cancel, { previous }) => {
        if (cancel && previous) pin(previous)
        else if (cancel || !docked) resume()
      }
    )
  }
  scrub(plot)
  if (!docked) return
  for (const meter of meters) scrub(meter.plot)
  plot.tabIndex = 0
  plot.setAttribute('role', 'slider')
  plot.setAttribute('aria-valuemin', 0)
  plot.onkeydown = (e) => {
    const samples = view.frames
    if (!samples.length) return
    const index = view.selected ? samples.indexOf(view.selected) : samples.length - 1
    const step = e.shiftKey ? 10 : 1
    const next = {
      Home: 0,
      End: samples.length - 1,
      ArrowLeft: index - step,
      ArrowRight: index + step
    }[e.key]
    if (next == null && e.key !== 'Enter') return
    e.preventDefault()
    e.stopPropagation()
    if (e.key === 'Enter') resume()
    else pin(samples[clamp(next, 0, samples.length - 1)])
  }
  const follow = short('Follow the played signal', 'Live', () => resume(false))
  const attack = short('First ' + attackMs + ' ms of each note', 'Attack', () => resume(true))
  const node = row('trace-mode', follow, attack)
  return {
    node,
    show() {
      pressed(follow, !view.selected && !view.early)
      pressed(attack, !view.selected && view.early)
    }
  }
}

export function controlHistory(m, key, links, { focus, owner } = {}) {
  const docked = !!focus
  const view = traceView(editor.session, m, key, links, focus)
  const { history } = view
  const meters = links.map((link) => contribution(link, docked))
  const p = param(m, key)
  const base = field(m, key, number(p), false)
  const original = span('trace-base')
  const result = span('trace-result')
  const caption = label('Played')
  base.title = 'Base · before modulation'
  const plot = canvas('Drag to inspect a moment', 'control-trace')
  const guide = plot.trace('base-line')
  const line = plot.trace()
  const cursor = plot.trace('trace-cursor')
  const mode = inspection(view, plot, meters, inspect, draw, docked)
  const strip = row(
    'trace-strip',
    div('trace-reading', label('Base'), base, original),
    plot,
    mode?.node,
    div('trace-reading', caption, result)
  )

  let maximum, depthLimit

  function inspect(frame) {
    const held = view.selected
    base.hidden = !!held
    original.hidden = !held
    if (held) display(original, p.compact(frame.base))
    const voice = frame?.member == null ? '' : 'Voice ' + (frame.member + 1)
    let when = history.playing || !frame ? 'Played' : 'Last'
    if (held || (view.early && frame))
      when =
        (held ? 'At ' : '') +
        Math.round(frame.age ?? (frame.time - view.frames.at(-1).time) * 1000) +
        ' ms'
    else if (voice) when = history.playing ? voice : 'Last · ' + voice
    display(caption, when)
    display(result, frame ? p.compact(frame.actual) : '—')
    const marker = held ? 'M' + (view.position(frame) * 360).toFixed(2) + ' 0V100' : ''
    cursor(marker)
    if (docked) {
      for (const meter of meters) meter.cursor(marker)
      mode.show()
      const end = Math.max(0, view.frames.length - 1)
      plot.setAttribute('aria-valuemax', end)
      plot.setAttribute('aria-valuenow', held ? view.frames.indexOf(frame) : end)
      plot.setAttribute('aria-valuetext', when + ' · ' + result.textContent)
    }
    meters.forEach((meter, i) => meter.show(frame?.amounts[i], maximum))
  }

  function draw() {
    const { frames } = view
    // A depth edit must not flatten a louder part of the recorded sweep.
    maximum = depthLimit
    for (const frame of frames)
      for (const value of frame.amounts) {
        if (value != null) maximum = Math.max(maximum, Math.abs(value))
      }
    const scale = history.scale(frames)
    const y = (v) => 0.91 - scale(v) * 0.82
    const last = frames.at(-1)
    const traces = docked && meters.map(() => '')
    let actual = ''
    const start = frames[0]?.base ?? p.value
    let resting = plotPoint(0, y(start))
    for (const frame of frames) {
      const at = view.position(frame)
      resting += plotPoint(at, y(frame.base), false)
      actual += plotPoint(at, y(frame.actual), !actual || frame.separated)
      if (docked) {
        for (let i = 0; i < traces.length; i++) {
          const amount = frame.amounts[i] ?? 0
          const h = maximum ? clamp(amount / maximum, -1, 1) : 0
          traces[i] += plotPoint(at, 0.5 - 0.42 * h, !traces[i] || frame.separated)
        }
      }
    }
    guide(resting + 'H360')
    line(actual)
    if (docked) meters.forEach((meter, i) => meter.trace(traces[i]))
    inspect(view.selected ?? last)
  }

  live(strip, () => {
    history.fit()
    depthLimit = Math.max(...links.map((l) => Math.abs(val(l, 'amount'))))
    draw()
  })
  // Details hides the time plots while the same inputs remain playable.
  motion(owner ?? strip, (info) => {
    if (view.add(info)) draw()
  })
  return { strip, meters }
}
