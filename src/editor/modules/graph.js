import { math } from '../../host/wasm/module.js'
import { limits } from '../../knf/patch/catalog.js'

import { fmt } from '../fabric/parameter.js'
import { svg, canvas, curve } from '../fabric/plot.js'
import { clamp, incoming } from '../model/patch.js'
import { frame as viewFrame, val, signal, editor } from '../workspace/context.js'
import { drag, plotField } from '../workspace/controls.js'
import { live, activePlot as active } from '../workspace/live.js'
import { read as viewRead } from '../workspace/readout.js'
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
import { grainOutput } from './grain_input.js'
import { snare } from './snare.js'
import { stringBody } from './string.js'
import { resonator } from './resonator/modes.js'
import { room } from './room.js'
import { recording } from './take.js'
import { waveform } from './waveform.js'
import { formant } from './formant.js'

function harmonics(m) {
  const count = limits.harmonics
  const g = canvas('Draw tone levels from low to high', 'bars')
  const bars = Array.from({ length: count }, (_, i) => {
    const x = (360 * (i + 0.1)) / count,
      width = (360 * 0.8) / count
    const seg = svg('rect', { x, width, class: 'column' }),
      dot = svg('path', { class: 'bar-end', d: 'M' + x + ' 0h' + width })
    g.svg.append(seg, dot)
    return { seg, dot }
  })
  const marker = g.trace('split-line')
  function draw(controls) {
    const frame = viewFrame(m)
    const split = val(m, 'split') - 1
    const material = val(m, 'frames')
    const settings = { frames: material }
    for (const k of ['morph', 'tilt', 'odd', 'top', 'low']) settings[k] = signal(m, k, controls)
    const levels = math.levels(settings)
    for (let i = 0; i < count; i++) {
      const { seg, dot } = bars[i]
      const level = levels[i] * (i >= split ? settings.top : settings.low) * 0.01
      if (!controls) {
        const v = material[frame === 1 ? 1 : 0][i]
        const h = 2 + Math.sqrt(v) * 91
        seg.setAttribute('height', h)
        seg.setAttribute('y', 97 - h)
        seg.classList.toggle('upper', i >= split)
        seg.classList.toggle('silenced', (i >= split ? settings.top : settings.low) === 0)
      }
      dot.setAttribute('transform', 'translate(0 ' + (96 - 93 * Math.sqrt(clamp(level))) + ')')
    }
    marker('M' + (split * 360) / count + ' 2v96')
  }
  live(g, () => draw())
  if (
    incoming(editor.session.p, m.id).some((r) =>
      ['morph', 'tilt', 'odd', 'top', 'low'].includes(r.key)
    )
  )
    active(g, m, (i) => draw(i?.controls))
  drag(
    g,
    'Draw spectrum',
    () => ({ i: -1, y: 0 }),
    (q, state) => {
      const i = clamp(Math.floor(q.x * count), 0, count - 1)
      if (viewFrame(m) === 2) {
        editor.session.update(m, 'split', i + 1)
        return
      }
      const y = clamp((0.95 - q.y) / 0.91) ** 2
      editor.session.reshape(m, (data) => {
        const a = data[viewFrame(m)]
        for (let j = state.i < 0 ? i : state.i; j !== i; j += Math.sign(i - state.i))
          a[j] = clamp(state.y + ((y - state.y) * (j - state.i)) / (i - state.i))
        a[i] = y
      })
      state.i = i
      state.y = y
      viewRead('Harmonic ' + (i + 1), fmt(y * 100) + '%')
    }
  )
  return g
}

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
    dust: (source) => dust(source, grainOutput(source)),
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
