import { math } from '../../host/wasm/module.js'
import { resetGesture } from '../fabric/input.js'
import { canvas } from '../fabric/plot.js'
import { span } from '../fabric/elements.js'
import { signal, val } from '../workspace/context.js'
import { dragAxis, plotField } from '../workspace/controls.js'
import { live, activePlot } from '../workspace/live.js'

export function chorus(m) {
  const plot = canvas('Delay ↔ · Depth ↕', 'chorus')
  const channels = ['L', 'R'].map((name, ch) => {
    const side = ch ? 'right' : 'left'
    plot.append(span('ear ' + side, name))
    return { side, rail: plot.trace('sweep ' + side), taps: plot.trace('taps ' + side) }
  })

  // the ruler stays fixed through drags, modulation and model switches.
  const ruler = math.chorus(m, 0).limit
  const width = 314
  const x = (v) => 36 + (width * v) / ruler
  let first
  const paint = (info) => {
    const { taps: voices } = math.chorus(
      {
        type: val(m, 'type'),
        time: signal(m, 'time', info?.controls),
        depth: signal(m, 'depth', info?.controls),
        spread: signal(m, 'spread', info?.controls)
      },
      info?.cursor?.[m.id] ?? 0
    )
    first = x(voices[0].start) / 360
    const step = Math.min(11, 34 / voices.length)
    const height = Math.min(6, step - 1)
    channels.forEach(({ side, rail, taps }, ch) => {
      let lines = '',
        points = ''
      for (const [i, voice] of voices.entries()) {
        const y = 22 + ch * 41 + (i - (voices.length - 1) / 2) * step
        lines += `M${x(voice.start).toFixed(2)} ${y.toFixed(2)}H${x(voice.end).toFixed(2)}`
        points += `M${x(voice[side]).toFixed(2)} ${(y - height / 2).toFixed(2)}v${height}`
      }
      rail(lines)
      taps(points)
    })
    const min = +voices[0].start.toFixed(2)
    const max = +voices.at(-1).end.toFixed(2)
    plot.text((min === max ? min : min + '–' + max) + ' ms')
  }
  live(plot, () => paint(null))
  activePlot(plot, m, paint)

  plotField(plot, m, (q) => (q.x * q.w < first * q.w + 12 ? 'time' : 'depth'))
  resetGesture(plot, (e) => plot.fieldAt({ x: e.clientX, y: e.clientY }))
  return dragAxis(plot, m, 'Chorus sweep', 'time', 'depth', (key, control) => {
    if (key === 'time')
      return (p) => control.set(control.value + (p.travel('x').stepX * ruler * 360) / width)
  })
}
