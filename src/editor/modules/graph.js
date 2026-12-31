import { math } from '../../host/wasm/module.js'
import { canvas, curve } from '../fabric/plot.js'
import { clamp } from '../model/patch.js'
import { editor } from '../workspace/context.js'
import { drag, plotField } from '../workspace/controls.js'
import { live, activePlot as active } from '../workspace/live.js'
import { harmonics } from './harmonics.js'
import { bankOverview } from './partials/overview.js'
import { delayPlot } from './delay.js'
import { trails } from './trails.js'
import { chorus } from './chorus.js'
import { diffuser } from './diffuser.js'
import { convolve } from './convolve.js'
import { shifter } from './shifter.js'
import { comb } from './filter/comb.js'
import { mesh } from './filter/mesh.js'
import { phaser } from './phaser.js'
import { transpose } from './transpose.js'
import { bow } from './bow.js'
import { dust } from './dust.js'
import { hitOutput } from './hit_input.js'
import { snare } from './snare.js'
import { stringBody } from './string.js'
import { resonator } from './resonator/modes.js'
import { room } from './room.js'
import { recording } from './take.js'
import { waveform } from './waveform.js'
import { formant } from './formant.js'

function lfo(m) {
  const g = canvas('Drag to move phase and skew', 'bipolar')
  const line = g.trace(),
    cursor = g.handle('Phase', 'locator')
  cursor(-1, 0)
  live(g, () => line(curve(280, (t) => 0.5 - 0.41 * math.lfo(m, t))))
  active(g, m, (i) => {
    cursor(i?.cursor?.[m.id] ?? -1, 0)
  })
  drag(
    g,
    'Phase and skew',
    () => ({ phase: m.phase, bend: m.bend }),
    (q, v) => {
      const { dx, dy } = q.travel()
      editor.session.update(m, 'phase', v.phase - dx * 100)
      editor.session.update(m, 'bend', v.bend - dy * 140)
    }
  )
  return g
}

function mapping(m) {
  const g = canvas('Shift-drag to move the range', 'mapping')
  const grid = g.trace('gate-line')
  const line = g.trace()
  const start = g.handle('Start'),
    end = g.handle('End')
  const cursor = g.handle('Playing', 'locator')
  cursor(-1, 0)
  const span = 0.92
  const where = (value) => 0.04 + span * clamp(value / 127)
  const domain = (x) => (127 * (x - 0.04)) / span
  live(g, () => {
    let ticks = ''
    for (let i = 0; i <= 127; i += m.input ? 16 : 12) {
      ticks += 'M' + where(i) * 360 + ' 0v100'
    }
    grid(ticks)

    const a = where(m.start),
      b = where(m.end)
    const height = (x) => 0.9 - 0.8 * math.mapValue(m, domain(x))
    const lo = Math.min(a, b),
      hi = Math.max(a, b)
    const left = 'M0 ' + height(0) * 100 + 'H' + lo * 360
    const ramp = a === b ? 'V' + height(1) * 100 : curve(96, height, lo, hi)
    line(left + ramp + 'H360')
    start(a, 0.9)
    end(b, 0.1)
  })
  active(g, m, (i) => {
    const x = i && [i.pitch, i.velocity, i.notePressure * 127, i.x.wheel * 127][m.input]
    cursor(x == null ? -1 : where(x), 0)
  })
  const field = ({ y }) => (y < 0.3 ? 'end' : y > 0.7 ? 'start' : 'curve')
  plotField(g, m, field)
  drag(
    g,
    'Map response',
    (q) => {
      const key = q.ev.shiftKey ? 'move' : field(q)
      return { key, start: m.start, end: m.end, curve: m.curve }
    },
    (q, v) => {
      const set = (key, x) => editor.session.update(m, key, x)
      if (v.key === 'curve') set('curve', v.curve - 180 * q.travel('y').dy)
      else if (v.key === 'move') {
        const dx = clamp(
          Math.round((127 * q.dx) / span),
          -Math.min(v.start, v.end),
          127 - Math.max(v.start, v.end)
        )
        set('start', v.start + dx)
        set('end', v.end + dx)
      } else set(v.key, Math.round(domain(q.x)))
    }
  )
  return g
}

function chart(m) {
  return {
    bank: bankOverview,
    take: recording,
    osc: waveform,
    table: waveform,
    noise: waveform,
    dust: (source) => dust(source, hitOutput(source)),
    pulse: waveform,
    wrap: waveform,
    fmo: waveform,
    formant,
    wave: harmonics,
    body: resonator,
    comb,
    mesh,
    string: stringBody,
    snare,
    bow,
    lfo,
    map: mapping,
    chorus,
    trails,
    diffuser,
    convolve,
    phaser,
    shifter,
    transpose,
    room,
    echo: delayPlot
  }[m.kind](m)
}

export { chart }
