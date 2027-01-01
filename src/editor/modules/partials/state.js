import { limits } from '../../../knf/patch/catalog.js'
import { $ } from '../../fabric/elements.js'
import { ms } from '../../fabric/parameter.js'
import { bank } from '../../model/bank.js'
import { clamp } from '../../model/patch.js'
import { editor, val, partialSelection } from '../../workspace/context.js'
import { listenAcross } from '../../workspace/listen_path.js'
import { into } from '../../workspace/scroll.js'
import { followSelection } from '../../workspace/listening.js'
import { refresh } from '../../workspace/live.js'
import { tuningScale } from '../drawing.js'
import { fieldIndex } from '../field.js'

const data = (m) => val(m, 'partials')
const state = (m) => partialSelection(m, true)
const frame = (m) => data(m).points[fieldIndex(m)]
const index = (m, editing) => partialSelection(m, editing).i

const choose = (m, i, anchor = i) => {
  const v = state(m)
  if (v.i === i && (v.anchor ?? v.i) === anchor) return
  v.anchor = anchor
  v.i = i
  followSelection(m, 'partial')
  refresh()
}

export function reveal(m, i) {
  if (editor.view.drawingId !== m.id) return
  const target = $('.bank-axis')?.children[i]
  if (target) into(target, $('.bank-scroll'), $('.bank-scale').offsetWidth)
}

export function listenPartials(node, m, at = () => index(m), order = () => data(m).group.keys()) {
  listenAcross(node, m, 'partial', {
    at,
    order,
    current: () => index(m),
    select: (i) => choose(m, i),
    reveal: (i) => reveal(m, i),
    keepGroup() {
      const { i, anchor } = state(m)
      if (anchor !== i) return () => choose(m, i, anchor)
    }
  })
}

const level = (x) => (x ? Math.max(-96, 20 * Math.log10(x)) : -96)
const height = (x) => clamp(1 + level(x) / 72)
const number = (i) => i + 1

// leave space above the log scale for a held harmonic. the document
// stores hold as zero and omits the array in an untouched bank.
const max = limits.partialRing,
  held = max * 1.5
const ring = {
  min: 1,
  max: held,
  log: true,
  home: held,
  get: (m, i) => data(m).rings?.[i] || held,
  set(x, _, i, v) {
    bank.setRing(x, i, v > max ? 0 : v)
  },
  limit: max,
  position: (v) => Math.log(v) / Math.log(held),
  value: (h) => held ** h,
  format: (v) => (v > max ? 'Hold' : ms(v)),
  parse: (text) => {
    const raw = text.trim().toLowerCase()
    if (['0', 'hold', '∞'].includes(raw)) return held
    const match = /^([0-9.]+)\s*(ms|s)?$/.exec(raw)
    if (!match) return NaN
    const value = Number(match[1]) * (match[2] === 's' ? 1000 : 1)
    return value <= max ? value : NaN
  }
}

const values = {
  Level: {
    min: -96,
    max: 0,
    unit: 'dB',
    home: -24,
    digits: 2,
    get: (m, i) => level(frame(m).levels[i]),
    set: (x, f, i, v) => (f.levels[i] = v <= -96 ? 0 : 10 ** (v / 20)),
    position: (v) => clamp(1 + v / 72),
    value: (h) => (h === 0 ? -96 : 72 * (h - 1))
  },
  Phase: {
    min: -180,
    max: 180,
    unit: '°',
    home: 0,
    digits: 2,
    get: (m, i) => 360 * frame(m).phases[i],
    set: (x, f, i, v) => (f.phases[i] = v / 360),
    position: (v) => 0.5 + v / 360,
    value: (h) => 360 * (h - 0.5)
  },
  Tune: {
    ...tuningScale(limits.modeCents),
    get: (m, i) => data(m).offsets[i],
    set: (x, f, i, v) => (x.offsets[i] = v)
  },
  Ring: ring
}

export { data, state, frame, index, choose, height, number, values }
