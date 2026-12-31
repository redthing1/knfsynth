'use strict'
const { engine, math, renderNote } = require('../setup.cjs')
const {
  addMod,
  addPart,
  addSource,
  insert,
  replace,
  route
} = require('../../../src/editor/model/compose.js')
const { chainNodes, copy, uid } = require('../../../src/editor/model/patch.js')
const { build } = require('../../../src/editor/model/create.js')
const { media } = require('../../../src/editor/model/material.js')
const { sharedEffects } = require('../../../src/knf/patch/catalog.js')
const rate = 48000
const rms = (s) => Math.sqrt(s.reduce((sum, x) => sum + x * x, 0) / s.length)
const db = (x) => 20 * Math.log10(Math.max(1e-12, x))
// use a one-shot as a known input. keep the final output below the safety curve.
function filter(m, key, sr, input) {
  const patch = build('Filter test')
  const layer = addPart(
    patch,
    'take',
    'Tone',
    '',
    {
      asset: { id: 'tone' },
      track: 0,
      fade: 0,
      level: 100
    },
    { a: 0.1, d: 0.1, s: 100, level: 0, pan: -100 }
  )
  if (Array.isArray(m)) {
    const stages = copy(m)
    const nodes = chainNodes(stages)
    if (nodes.some((node) => sharedEffects.includes(node.kind))) patch.bus = stages
    else layer.fx = stages
    for (const node of nodes) node.id = uid(patch)
  } else {
    const effect = insert(patch, layer, m.kind)
    Object.assign(effect, m, { id: effect.id })
  }
  patch.main.level = -36

  const player = engine(sr)
  media.frames.set('tone', { rate: sr, samples: input })
  try {
    player.message({ type: 'program', patch, restart: true })
  } finally {
    media.frames.delete('tone')
  }
  player.message({ type: 'on', id: 'trigger', key, v: 127 })
  const out = new Float32Array(input.length)
  player.render(out, new Float32Array(out.length))
  const gain = math.db(patch.main.level)
  return out.map((x) => x / gain)
}
function measure(m, f, level = 0.00001, sr = rate, expected) {
  const n = sr / 2,
    input = new Float32Array(n)
  for (let i = 0; i < n; i++) input[i] = level * Math.cos((2 * Math.PI * i * f) / sr)
  const x = filter(m, 60, sr, input)
  const [u, v] = expected ?? math.transfer(m, f, 60, sr)
  // A turning point need not land on an FFT bin. Fit both components
  // together, since sine and cosine overlap in a partial cycle.
  let cc = 0,
    ss = 0,
    cs = 0,
    xc = 0,
    xs = 0
  for (let i = n / 2; i < n; i++) {
    const rad = (2 * Math.PI * i * f) / sr
    const c = Math.cos(rad),
      s = -Math.sin(rad)
    cc += c * c
    ss += s * s
    cs += c * s
    xc += x[i] * c
    xs += x[i] * s
  }
  const scale = level * (cc * ss - cs * cs)
  const a = (xc * ss - xs * cs) / scale
  const b = (xs * cc - xc * cs) / scale
  return {
    real: a,
    imag: b,
    db: db(Math.hypot(a, b)),
    plot: db(Math.hypot(u, v)),
    error: Math.hypot(a - u, b - v)
  }
}

// Calibrated saw and pulse, with a pressure route that follows the driven model.
// Keep this input fixed so changing a factory sound cannot change the reference.
function sweepPair() {
  const patch = build('Filter reference')
  patch.main.level = -6
  const env = addMod(patch, 'env', 'Sweep', {
    a: 53,
    d: 521,
    s: 13,
    r: 135,
    curve: -18,
    releaseBend: -18
  })
  const open = addMod(patch, 'macro', 'Open', { value: 35 })
  const drift = addMod(patch, 'lfo', 'Drift', { rate: 0.39 })
  const part = addPart(
    patch,
    'osc',
    'Saw',
    '',
    { shape: 2, width: 17, level: 71, skew: 54 },
    { a: 3, d: 440, s: 84, r: 135, level: -4 }
  )
  const pulse = addSource(patch, part, 'osc', {
    shape: 3,
    width: 9,
    level: 46,
    skew: 36,
    pitch: 12,
    cents: 6,
    phase: 11
  })
  const fx = insert(patch, part, 'filter', { cut: 460, q: 34, key: 67 })
  route(patch, env, fx, 'cut', 47, 'velocity', { viaAmount: 75 })
  route(patch, open, fx, 'cut', 19)
  route(patch, drift, pulse, 'skew', 16)
  for (const [kind, trim] of Object.entries({
    cascade: 1.11,
    diode: 2.18,
    sweep: 0.36,
    edge: 2.42,
    junction: 3.03,
    rise: 0.54,
    ladder: 2.55,
    transistor: 2.12
  })) {
    replace(patch, fx, kind)
    fx.trim = trim
  }
  fx.push = 13
  fx.bass = 84
  route(patch, 'pressure', fx, 'push', 18)
  replace(patch, fx, 'filter')
  const other = copy(patch)
  replace(other, other.parts[0].fx[0], 'ladder')
  return { patch, other }
}

function evaluate(opts = {}) {
  const { patch: a, other: b } = sweepPair()
  if (opts.kind) replace(b, b.parts[0].fx[0], opts.kind)
  if (opts.zero) b.parts[0].fx[0].trim = 0
  function set(pairs) {
    let ar = 0,
      br = 0
    const levels = []
    for (const [key, velocity] of pairs) {
      const input = { rate, keys: [key], velocity, frames: 33600, gate: 21600 }
      const x = renderNote(a, input),
        y = renderNote(b, input)
      const l = rms(x),
        r = rms(y),
        diff = db(r / l)
      ar += l * l
      br += r * r
      levels.push({
        key,
        velocity,
        dbA: db(l),
        dbB: db(r),
        diff,
        relativeDelta: db(rms(x.map((v, i) => v - y[i])) / l)
      })
    }
    return { levels, diff: db(Math.sqrt(br / ar)) }
  }
  return {
    tuned: set([
      [42, 66],
      [42, 116],
      [54, 66],
      [54, 116]
    ]),
    fresh: set([
      [31, 42],
      [37, 100],
      [48, 95],
      [57, 114],
      [64, 127],
      [76, 52]
    ])
  }
}
module.exports = { measure, evaluate, filter, sweepPair }
