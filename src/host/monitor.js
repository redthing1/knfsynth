import { imprintBands, limits } from '../knf/patch/catalog.js'

// both hosts write these tags. the final tag starts the range of control indices.
const ports = [
  'active',
  'release',
  'cursor',
  'loss',
  'cells',
  'value',
  'note_pressure',
  'hold',
  'step',
  'accent',
  'beats',
  'levels',
  'balance',
  'decay',
  'scan',
  'band',
  'group',
  'launch',
  'variation',
  'cutoff',
  'ringing',
  'excursion',
  'compression',
  'grains',
  'lift',
  'imprint',
  'tuning',
  'frozen',
  'outlets',
  'contribution',
  'stack',
  'captured',
  'phases',
  'control'
]
export const report = Object.fromEntries(ports.map((name, i) => [name, i]))
export const strikeWidth = 12

function monitor(nodeIds, announce) {
  const names = new Map(Object.entries(nodeIds).map(([k, id]) => [id, k]))
  const name = (id) => (id ? (names.get(id) ?? 'n' + id) : '')

  function strikes(numbers, at = 0, manual) {
    const end = at + numbers[at]
    for (let i = at + 1; i < end; i += strikeWidth) {
      const kind = numbers[i]
      const id = numbers[i + 1]
      if (kind === 4) {
        const phase = numbers[i + 4]
        announce({
          type: 'cycle',
          rule: name(id),
          frame: numbers[i + 2],
          beat: numbers[i + 3],
          opens: !!(phase & 1),
          seals: !!(phase & 2)
        })
        continue
      }
      if (kind === 3) {
        announce({ type: 'interrupted' })
        continue
      }
      if (kind === 2) {
        announce({
          type: 'ended',
          rule: name(id),
          gate: numbers[i + 2],
          frame: numbers[i + 3],
          beat: numbers[i + 4]
        })
        continue
      }
      const key = numbers[i + 2],
        pad = name(numbers[i + 3]),
        alt = !!numbers[i + 4]
      if (kind === 1) {
        announce({
          type: 'generated',
          rule: name(numbers[i + 5]),
          root: id,
          key,
          pad,
          alt,
          v: numbers[i + 6],
          step: numbers[i + 7],
          frame: numbers[i + 8],
          beat: numbers[i + 9],
          gate: numbers[i + 10],
          accent: numbers[i + 11]
        })
      } else {
        announce({
          type: 'strike',
          id: manual ?? name(id),
          key,
          pad,
          alt,
          rule: name(numbers[i + 5]),
          v: numbers[i + 6],
          channel: numbers[i + 7]
        })
      }
    }
  }

  const header = 16
  function status(numbers, at = 0, revision = 0) {
    const [
      size,
      seconds,
      seq,
      playing,
      step,
      count,
      peak,
      key,
      velocity,
      pad,
      alt,
      age,
      gate,
      phase,
      pitch,
      hostBpm
    ] = at ? numbers.subarray(at, at + header) : numbers
    let beats = 0,
      notePressure
    const parts = [],
      cursor = {},
      otherPhases = {},
      grains = {},
      grainHits = {},
      scan = {},
      passband = {},
      launch = {},
      starts = {},
      tuning = {},
      frozen = {},
      decay = {},
      loss = {},
      cutoff = {},
      cells = {},
      x = {},
      locks = {},
      steps = {},
      heldSteps = {},
      accents = {},
      timing = {},
      levels = {},
      captured = {},
      balance = {},
      compression = {},
      lift = {},
      imprint = {},
      outlets = {},
      excursion = {},
      ringing = {},
      contributions = {},
      controls = {}
    for (let i = at + header; i < at + size; ) {
      const type = numbers[i++],
        key = name(numbers[i++])
      if (type === report.outlets) {
        const count = numbers[i++]
        const end = i + count
        outlets[key] = numbers.slice(i, end)
        i = end
        continue
      }
      if (type === report.ringing) {
        const end = i + 2 * limits.modes
        ringing[key] = numbers.slice(i, end)
        i = end
        continue
      }
      const value = numbers[i++]
      if (type >= report.control) {
        const fields = (controls[key] ??= [])
        fields[type - report.control] = value
        continue
      }
      // a held split can still sound without belonging to the latest attack.
      if (type === report.active || type === report.release) {
        if (type === report.active) parts.push(key)
        const gate = numbers[i++]
        timing[key] = {
          age: value,
          gate: gate < 0 ? null : gate,
          pitch: numbers[i++],
          beats: numbers[i++],
          key: numbers[i++],
          velocity: numbers[i++]
        }
      } else if (type === report.stack) {
        const part = timing[key]
        part.member = numbers[i++]
        part.stack = []
        for (let j = 0; j < value; ++j) part.stack.push({ pitch: numbers[i++], pan: numbers[i++] })
      } else if (type === report.phases) {
        cursor[key] = numbers[i]
        otherPhases[key] = numbers.slice(i + 1, i + value)
        i += value
      } else if (type === report.cursor) cursor[key] = value
      else if (type === report.tuning) tuning[key] = { phase: value, hz: numbers[i++] }
      else if (type === report.frozen) frozen[key] = [value, numbers[i++]]
      else if (type === report.value) x[key] = value
      else if (type === report.contribution) contributions[key] = value
      else if (type === report.note_pressure) notePressure = value
      else if (type === report.hold) locks[key] = value
      else if (type === report.step) steps[key] = value
      else if (type === report.accent) accents[key] = value
      else if (type === report.beats) beats = value
      else if (type === report.loss) loss[key] = value
      else if (type === report.cells) cells[key] = value
      else if (type === report.captured)
        captured[key] = { age: value, back: numbers[i++], length: numbers[i++] }
      else if (type === report.levels) levels[key] = { input: value, output: numbers[i++] }
      else if (type === report.decay) decay[key] = { age: value, selected: numbers[i++] }
      else if (type === report.variation) {
        steps[key] = value
        heldSteps[key] = numbers[i++]
      } else if (type === report.scan)
        scan[key] = { seek: value, row: numbers[i++], home: numbers[i++] }
      else if (type === report.group)
        Object.assign((scan[key] ??= {}), {
          groupSeek: value,
          groupRow: numbers[i++],
          groupHome: numbers[i++]
        })
      else if (type === report.band)
        passband[key] = { hz: value, full: numbers[i++], upper: numbers[i++], gain: numbers[i++] }
      else if (type === report.launch) {
        const phases = []
        let word
        for (let j = 0; j < value; ++j) {
          if (j % 6 === 0) word = numbers[i++]
          phases.push((word & 255) / 256)
          word = Math.floor(word / 256)
        }
        launch[key] = phases
        const clocks = []
        for (let j = 0; j < value; ++j) {
          const raw = numbers[i++]
          clocks.push({
            main: (raw & 65535) / 65536,
            side: (raw >>> 16) / 65536,
            sub: Math.floor(raw / 2 ** 32) / 65536
          })
        }
        starts[key] = clocks
      } else if (type === report.cutoff) {
        const range = { low: value, high: numbers[i++] }
        const damping = numbers[i++]
        if (damping) range.damping = damping
        cutoff[key] = range
      } else if (type === report.excursion) excursion[key] = { low: value, high: numbers[i++] }
      else if (type === report.balance) balance[key] = { dryEnergy: value, wetEnergy: numbers[i++] }
      else if (type === report.compression)
        compression[key] = {
          detector: value,
          reduction: numbers[i++],
          dryEnergy: numbers[i++],
          wetEnergy: numbers[i++]
        }
      else if (type === report.grains) {
        grainHits[key] = numbers[i++]
        grains[key] = numbers.slice(i, i + value * 2)
        i += value * 2
      } else if (type === report.imprint) {
        const middle = i + imprintBands.length
        const end = middle + imprintBands.length
        imprint[key] = {
          level: value,
          source: numbers.slice(i, middle),
          output: numbers.slice(middle, end)
        }
        i = end
      } else if (type === report.lift) {
        lift[key] = {
          gain: [value, numbers[i++], numbers[i++]],
          dryEnergy: numbers[i++],
          wetEnergy: numbers[i++]
        }
      }
    }
    const result = {
      type: 'tick',
      hostBpm,
      beats,
      parts,
      timing,
      controls,
      contributions,
      frozen,
      steps,
      heldSteps,
      accents,
      cursor,
      otherPhases,
      grains,
      grainHits,
      scan,
      passband,
      launch,
      starts,
      tuning,
      cutoff,
      decay,
      loss,
      cells,
      levels,
      captured,
      balance,
      compression,
      lift,
      imprint,
      outlets,
      excursion,
      ringing,
      step,
      count,
      peak,
      seconds,
      seq,
      playing: !!playing,
      revision
    }
    if (key < 0) return { ...result, x, age: -1, gate: null, pitch: null }
    const scope = pad ? name(pad) + (alt ? 'B' : 'A') : ''
    return {
      ...result,
      scope,
      key,
      velocity,
      age,
      gate: gate < 0 ? null : gate,
      phase,
      pitch,
      notePressure: notePressure ?? x.pressure,
      x,
      locks
    }
  }

  function spectrum(range, { input, output, inputHz, outputHz } = range) {
    return { first: name(range.first), last: name(range.last), input, output, inputHz, outputHz }
  }

  return { strikes, status, spectrum, name }
}

export { monitor }
