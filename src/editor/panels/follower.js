import { math } from '../../host/wasm/module.js'
import { menu } from '../fabric/controls.js'
import { cmd, div, icon, row, span } from '../fabric/elements.js'
import { canvas, plotPoint, fill } from '../fabric/plot.js'
import { clamp } from '../model/patch.js'
import { editor, get, partName, val } from '../workspace/context.js'
import { dragAxis, pair } from '../workspace/controls.js'
import { live, motion } from '../workspace/live.js'
import { openField } from '../workspace/navigation.js'

function input(m) {
  const selected = get(m.listen)
  const name = selected ? partName(selected) : 'Choose part'
  const choices = () =>
    editor.session.p.parts.map((b) => ({
      ...cmd(partName(b), () => {
        if (b !== selected)
          editor.session.edit('Follow ' + partName(b), () => {
            m.listen = b.id
          })
      }),
      current: b === selected
    }))
  const pick = menu('Follow · ' + name, choices, span('', name), 'select', 'down')
  return row(
    'extras follow-input',
    pick,
    selected && icon('Show output · ' + name, 'next', () => openField(selected.amp.id, 'level'))
  )
}

const seconds = 1
const y = (level) => 0.93 - clamp(level) * 0.86

function response(m) {
  const plot = canvas('Part level and response · Release ↔ · Sense ↕', 'follower')
  const source = plot.trace('signal-in')
  const target = plot.trace()
  const recent = []
  let last, preview

  function example() {
    const settings = { a: val(m, 'a'), r: val(m, 'r'), sense: val(m, 'sense') }
    if (Object.keys(settings).every((key) => preview?.[key] === settings[key])) return
    preview = settings
    const samples = math.follow(settings, seconds)
    const path = (data) => {
      let trace = ''
      for (let i = 0; i < data.length; i++) trace += plotPoint(i / (data.length - 1), y(data[i]))
      return trace
    }
    source(fill(path(samples.input)))
    target(path(samples.output))
    plot.classList.add('preview')
  }

  live(plot, () => {
    if (!recent.length) example()
  })
  motion(plot, (info) => {
    // use the audio clock. skipped frames and short host blocks shouldn't
    // change the width of a beat or the apparent release time.
    const now = info.seconds
    const { input = 0, output = 0 } = info.levels?.[m.id] || {}
    if (now < last || now - last > seconds) {
      last = undefined
      recent.length = 0
    }
    if (Math.max(input, output) > 0.001) last = now
    if (last == null && !info.count && !info.playing) {
      recent.length = 0
      if (!preview) example()
      return
    }
    if (preview) {
      preview = null
      plot.classList.remove('preview')
    }
    while (recent.length && (recent[0].time < now - seconds || recent[0].time > now)) recent.shift()
    if (recent.at(-1)?.time !== now) recent.push({ time: now, input, output })
    const start = 1 - (now - recent[0].time) / seconds
    let raw = plotPoint(0, y(0)) + plotPoint(Math.max(0, start - 0.01), y(0), false)
    let smooth = raw
    for (const p of recent) {
      const x = 1 - (now - p.time) / seconds
      raw += plotPoint(x, y(p.input), false)
      smooth += plotPoint(x, y(p.output), false)
    }
    source(fill(raw))
    target(smooth)
  })
  return dragAxis(plot, m, 'Release and sensitivity', 'r', 'sense')
}

export function follower(m) {
  return row(
    'mod-mid',
    div('display', response(m), input(m)),
    div('mini-fields', pair(m, 'sense'), pair(m, 'a'), pair(m, 'r'))
  )
}
