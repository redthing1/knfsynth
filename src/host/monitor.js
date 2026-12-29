import { limits } from '../knf/patch/catalog.js'

const scanPort = 16 + limits.ports

function monitor(nodeIds, announce) {
  const names = new Map(Object.entries(nodeIds).map(([k, id]) => [id, k]))
  const name = (id) => (id ? (names.get(id) ?? 'n' + id) : '')

  function strikes(numbers, at = 0, manual) {
    const end = at + numbers[at]
    for (let i = at + 1; i < end; i += 11) {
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
          gate: numbers[i + 10]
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
    let beats = 0
    const parts = [],
      cursor = {},
      grains = {},
      scan = {},
      passband = {},
      launch = {},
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
      compression = {},
      lift = {},
      excursion = {},
      ringing = {},
      controls = {}
    const groups = [null, cursor, loss, x, locks, steps, accents]
    for (let i = at + header; i < at + size; ) {
      const type = numbers[i++],
        key = name(numbers[i++])
      if (type === scanPort + 10) {
        const end = i + 2 * limits.modes
        ringing[key] = numbers.slice(i, end)
        i = end
        continue
      }
      const value = numbers[i++]
      // a held split can still sound without belonging to the latest attack.
      if (type === 0 || type === 9) {
        if (type === 0) parts.push(key)
        const gate = numbers[i++]
        timing[key] = {
          age: value,
          gate: gate < 0 ? null : gate,
          pitch: numbers[i++],
          beats: numbers[i++],
          key: numbers[i++],
          velocity: numbers[i++]
        }
      } else if (type === 10) levels[key] = { input: value }
      else if (type === 11) levels[key].output = value
      else if (type === 12) beats = value
      else if (type === 13) decay[key] = { age: value }
      else if (type === 14) decay[key].selected = value
      else if (type === 15) cells[key] = value
      else if (type === scanPort) scan[key] = { seek: value }
      else if (type === scanPort + 1) scan[key].row = value
      else if (type === scanPort + 2) scan[key].home = value
      else if (type === scanPort + 3)
        passband[key] = { hz: value, full: numbers[i++], upper: numbers[i++], gain: numbers[i++] }
      else if (type === scanPort + 4) {
        const phases = []
        let word
        for (let j = 0; j < value; ++j) {
          if (j % 6 === 0) word = numbers[i++]
          phases.push((word & 255) / 256)
          word = Math.floor(word / 256)
        }
        launch[key] = phases
      } else if (type === scanPort + 7) heldSteps[key] = value
      else if (type === scanPort + 8) cutoff[key] = { low: value }
      else if (type === scanPort + 9) cutoff[key].high = value
      else if (type === scanPort + 11) (scan[key] ??= {}).groupSeek = value
      else if (type === scanPort + 12) scan[key].groupRow = value
      else if (type === scanPort + 13) scan[key].groupHome = value
      else if (type === scanPort + 14) excursion[key] = { low: value }
      else if (type === scanPort + 15) excursion[key].high = value
      else if (type === scanPort + 16) cutoff[key].damping = value
      else if (type === scanPort + 17)
        compression[key] = {
          detector: value,
          reduction: numbers[i++],
          dryEnergy: numbers[i++],
          wetEnergy: numbers[i++]
        }
      else if (type === scanPort + 18) {
        grains[key] = numbers.slice(i, i + value * 2)
        i += value * 2
      } else if (type === scanPort + 19) {
        lift[key] = {
          gain: [value, numbers[i++], numbers[i++]],
          dryEnergy: numbers[i++],
          wetEnergy: numbers[i++]
        }
      } else if (type >= 16) (controls[key] ??= [])[type - 16] = value
      else groups[type][key] = value
    }
    const result = {
      type: 'tick',
      hostBpm,
      beats,
      parts,
      timing,
      controls,
      steps,
      heldSteps,
      accents,
      cursor,
      grains,
      scan,
      passband,
      launch,
      cutoff,
      decay,
      loss,
      cells,
      levels,
      compression,
      lift,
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
      x,
      locks
    }
  }

  return { strikes, status, name }
}

export { monitor }
