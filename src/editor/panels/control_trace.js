import { number } from '../fabric/controls.js'
import { div, label, row, span } from '../fabric/elements.js'
import { pressLatch } from '../fabric/input.js'
import { canvas, plotPoint } from '../fabric/plot.js'
import { controlTrace } from '../model/control_trace.js'
import { clamp } from '../model/patch.js'
import { editor, param, val } from '../workspace/context.js'
import { field } from '../workspace/controls.js'
import { live, motion } from '../workspace/live.js'
import { signedDepth } from './connection.js'

function display(node, text) {
  if (node.textContent !== text) node.textContent = text
}

function contribution(link) {
  const bar = span('route-fill')
  const reading = span('route-change')
  const element = row('route-contribution', span('route-rail', bar), reading)
  element.title = 'Played depth · before limits'
  const format = signedDepth(link)
  const depth = param(link, 'amount')
  let previous, limit
  function show(value, maximum) {
    if (previous === value && limit === maximum) return
    previous = value
    limit = maximum
    const signed = maximum && value ? clamp(value / maximum, -1, 1) : 0
    bar.style.transform = 'scaleX(' + signed + ')'
    display(
      reading,
      value == null ? '—' : format(Number(value.toFixed(Math.abs(value) < 1 ? depth.digits : 1)))
    )
  }
  return { element, show }
}

export function controlHistory(m, key, links) {
  const history = controlTrace(editor.session, m, key, links)
  const meters = links.map(contribution)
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
  const strip = row(
    'trace-strip',
    div('trace-reading', label('Base'), base, original),
    plot,
    div('trace-reading', caption, result)
  )

  let held, maximum
  const x = (time, last) => 1 - (last - time) / history.seconds

  function inspect(frame, last) {
    base.hidden = !!held
    original.hidden = !held
    if (held) display(original, p.compact(frame.base))
    const voice = frame?.member == null ? '' : 'Voice ' + (frame.member + 1)
    let when = history.playing || !frame ? 'Played' : 'Last'
    if (held) when = Math.round((frame.time - last) * 1000) + ' ms'
    else if (voice) when = history.playing ? voice : 'Last · ' + voice
    display(caption, when)
    display(result, frame ? p.compact(frame.actual) : '—')
    cursor(held ? 'M' + x(frame.time, last) * 360 + ' 0V100' : '')
    meters.forEach((meter, i) => meter.show(frame?.amounts[i], maximum))
  }

  function draw() {
    const { frames } = history
    const scale = history.scale()
    const y = (v) => 0.91 - scale(v) * 0.82
    const last = frames.at(-1)
    let actual = ''
    const start = frames[0]?.base ?? p.value
    let resting = plotPoint(0, y(start))
    for (const frame of frames) {
      const at = x(frame.time, last.time)
      resting += plotPoint(at, y(frame.base), false)
      actual += plotPoint(at, y(frame.actual), !actual || frame.separated)
    }
    guide(resting + 'H360')
    line(actual)
    inspect(last)
  }

  // Freeze only the readout. The next attack keeps recording while the
  // pointer compares the attack and tail of the preceding note.
  plot.onpointerdown = (e) => {
    if (held || !history.frames.length) return
    pressLatch(e, () => {
      held = history.frames.slice()
      const { left, width } = plot.getBoundingClientRect()
      const seek = (event) => {
        if (event.pointerId !== e.pointerId) return
        inspect(history.at((event.clientX - left) / width, held), held.at(-1).time)
      }
      seek(e)
      plot.onpointermove = seek
      return () => {
        held = null
        plot.onpointermove = null
        draw()
      }
    })
  }

  live(strip, () => {
    history.fit()
    maximum = Math.max(...links.map((l) => Math.abs(val(l, 'amount'))))
    if (!held) draw()
  })
  motion(strip, (info) => {
    if (history.add(info) && !held) draw()
  })
  return { strip, meters }
}
