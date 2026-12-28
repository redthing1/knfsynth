import { math } from '../../../host/wasm/module.js'
import { fields, limits } from '../../../knf/patch/catalog.js'
import { ms } from '../../fabric/parameter.js'
import { bank } from '../../model/bank.js'
import { clamp } from '../../model/patch.js'
import { val, editor, part, signal, soundingPitch } from '../../workspace/context.js'
import { refresh } from '../../workspace/live.js'
import { tuningScale } from '../drawing.js'
import { fieldIndex } from '../field.js'

const data = (m) => val(m, 'partials')
const opening = new WeakMap()
function initial(m) {
  const drawing = data(m)
  if (!opening.has(drawing)) opening.set(drawing, bank.strongest(drawing))
  return opening.get(drawing)
}

const selection = (m) => editor.session.frameKey(m, 'partial')
const state = (m) => {
  const key = selection(m)
  const moving = data(m).points.length > 1
  const v = (editor.view.frames[key] ||= {
    mode: moving ? 'Curves' : 'Group',
    i: initial(m),
    left: 0
  })
  if (!moving && v.mode === 'Curves') v.mode = 'Level'
  return v
}

const frame = (m) => data(m).points[fieldIndex(m)]
// painting an overview must not create a saved editor selection.
const index = (m, editing = false) => {
  const i = editing ? state(m).i : (editor.view.frames[selection(m)]?.i ?? initial(m))
  return Math.min(i, data(m).group.length - 1)
}

const choose = (m, i) => {
  state(m).i = i
  refresh()
}

const level = (x) => (x ? Math.max(-96, 20 * Math.log10(x)) : -96)
const height = (x) => clamp(1 + level(x) / 72)
const number = (i) => i + 1
export function measure(m, info) {
  const model = { partials: data(m) }
  for (const k of fields.bank) model[k] = signal(m, k, info?.controls)
  return { ...math.partials(model, soundingPitch(part(m.id), info)), life: model.life }
}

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
    if (!x.rings && v > max) return
    if (!x.rings) x.rings = Array(x.group.length).fill(0)
    x.rings[i] = v > max ? 0 : v
    if (v > max && !x.rings.some(Boolean)) delete x.rings
  },
  position: (v) => Math.log(v) / Math.log(held),
  value: (h) => held ** h,
  format: (v) => (v > max ? 'Hold' : ms(v)),
  parse: (text) => {
    const raw = text.trim().toLowerCase()
    if (['0', 'hold', '∞'].includes(raw)) return held
    const match = /^([0-9.]+)s*(ms|s)?$/.exec(raw)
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
    ...tuningScale(1200),
    get: (m, i) => data(m).offsets[i],
    set: (x, f, i, v) => (x.offsets[i] = v)
  },
  Ring: ring
}

export { data, state, frame, index, choose, level, height, number, values }
