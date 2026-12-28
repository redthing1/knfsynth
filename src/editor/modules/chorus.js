import { math } from '../../host/wasm/module.js'
import { defs } from '../../knf/patch/catalog.js'
import { canvas } from '../fabric/plot.js'
import { span } from '../fabric/elements.js'
import { editor, signal, val } from '../workspace/context.js'
import { drag } from '../workspace/controls.js'
import { live, activePlot } from '../workspace/live.js'

export function chorus(m) {
  const plot = canvas('Drag across for delay, up for depth · Left and right taps', 'chorus')
  const channels = ['L', 'R'].map((name, ch) => {
    const side = ch ? 'right' : 'left'
    plot.append(span('ear ' + side, name))
    return { side, rail: plot.trace('sweep ' + side), taps: plot.trace('taps ' + side) }
  })

  // the ruler stays fixed through drags, modulation and model switches.
  const ruler = math.chorus(m, 0).limit
  const width = 314
  const x = (v) => (36 + (width * v) / ruler).toFixed(2)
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
    channels.forEach(({ side, rail, taps }, ch) => {
      let lines = '',
        points = ''
      for (const [i, voice] of voices.entries()) {
        const y = 22 + ch * 41 + (i - (voices.length - 1) / 2) * 11
        lines += 'M' + x(voice.start) + ' ' + y + 'H' + x(voice.end)
        points += 'M' + x(voice[side]) + ' ' + (y - 3) + 'v6'
      }
      rail(lines)
      taps(points)
    })
    plot.text(+voices[0].start.toFixed(1) + '–' + +voices.at(-1).end.toFixed(1) + ' ms')
  }
  live(plot, () => paint(null))
  activePlot(plot, m, paint)

  drag(
    plot,
    'Chorus sweep',
    () => ({ start: val(m, 'time'), depth: val(m, 'depth'), scale: (ruler * 360) / width }),
    (p, from) => {
      editor.session.update(m, 'time', from.start + p.dx * from.scale)
      editor.session.update(m, 'depth', from.depth - p.dy * defs.chorus.depth.max)
    }
  )
  return plot
}
