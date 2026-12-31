import { math } from '../../host/wasm/module.js'
import { defs, limits } from '../../knf/patch/catalog.js'
import { clamp } from './patch.js'
import { limitEnergy } from './wavetable.js'

// compare exact turns of known clocks, so a brighter overtone can never
// pull a capture sharp. keep the shortest convincing common period.
function match(samples, clocks, fallback) {
  const options = clocks.flatMap(({ periods }) => periods)
  options.sort((a, b) => a.period - b.period)
  for (const choice of options) {
    const { period } = choice
    const start = Math.floor(samples.length / 2 - period)
    const section = samples.subarray(start, start + Math.ceil(2 * period))
    const error = math.cycleError(section, period)
    if (error <= 0.03) return choice
  }
  // motion and detune need not repeat. favour the oscillator's own
  // tuning over a long accidental match, allowing for the divided tone.
  return clocks[0].periods.find((p) => p.turns === fallback) ?? clocks[0].periods[0]
}

export function captureWave(frame) {
  const { rate, tone, key, played = key } = frame
  const { samples, hz } = math.captureWave(frame)
  const clocks = []
  function addClock(name, base) {
    const periods = []
    for (let turns = 1; turns <= 8; turns++) {
      const period = (rate * turns) / base
      if (period < 3 || period * 2 > samples.length) continue
      periods.push({ turns, period, hz: base / turns })
    }
    if (periods.length) clocks.push({ name, periods })
  }
  addClock('Osc', hz)
  const note = math.hz(key)
  if (
    !clocks.length ||
    (frame.inputs.some((node) => node.kind === 'wire') && Math.abs(hz / note - 1) > 1e-6)
  )
    addClock('Key', note)
  if (!clocks.length) throw Error('Play a note closer to the middle of the keyboard')
  const choice = match(samples, clocks, tone.sub > 0 ? tone.subTurns : 1)
  return { samples, rate, tone, clocks, choice, root: math.hz(played) }
}

export function cycleFrame(visible, { level, pan }, transpose) {
  const samples = Array.from(visible)
  limitEnergy(samples)
  return { samples, level, pan, transpose }
}

export function extractWave(take, choice, position) {
  const { samples, root, tone } = take
  const { period, hz } = choice
  const middle = clamp(position * samples.length, period, samples.length - period)
  const first = middle - 0.5 * period
  // keep the available harmonics at the capture key without filling
  // every new patch with a maximum-size drawing.
  const length = 2 ** Math.ceil(Math.log2(period))
  const size = clamp(length, limits.cycleSamples, limits.tableSamples)
  const cycle = math.cycleWindow(samples, first, period, size)
  const frame = cycleFrame(cycle, tone, 12 * Math.log2(hz / root))
  // a driver can be silent on the direct path.
  if (!frame.level) frame.level = defs.table.level.initial
  return { first, period, frame }
}
