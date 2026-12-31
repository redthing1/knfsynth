import { gridOf } from '../../knf/patch/cycles.js'

// local strokes and parked engines can own independent grids, including
// legacy linear rows. only the periods themselves leave the JSON tree.
function pack(message, sample) {
  const frames = new Set()
  const strokes = new Set()
  const skipped = new Set()
  return JSON.stringify(message, function (key, value) {
    if (key === 'view' || key === 'recordings' || skipped.has(this)) {
      if (value && typeof value === 'object') skipped.add(value)
      return value
    }
    if (key === 'samples' && frames.has(this)) return sample(value)
    if (key === 'local' || key === 'locals') {
      for (const scope of Object.values(value || {})) strokes.add(scope)
    }
    const table = (key === 'cycles' || key === 'drawing') && this.kind === 'table'
    if (value && (table || (key.endsWith('.cycles') && strokes.has(this)))) {
      for (const row of gridOf(value).rows) {
        for (const frame of row.frames) frames.add(frame)
      }
    }
    return value
  })
}

function same(a, b) {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; ++i) if (a[i] !== b[i]) return false
  return true
}

function waves() {
  let serial = 0
  let saved = []
  let draft = []

  function create(samples) {
    return { id: ++serial, samples: Object.isFrozen(samples) ? samples : samples.slice() }
  }

  function open(file, count) {
    serial = 0
    saved = []
    draft = []
    if (!count) return
    // the host numbers the original periods in file order.
    pack({ ...file, recordings: undefined }, (row) => saved.push(create(row)))
    if (serial !== count) throw new Error('Incomplete wavetable from host')
  }

  function encode(message) {
    const table = (edit) => edit.kind === 'table' && edit.drawing
    const drawing = message.changes?.some(table) || message.restore?.some(table)
    if (!drawing && !message.file) return JSON.stringify(message)

    const known = new Map()
    const rows = []
    const added = []
    for (const entry of saved) known.set(entry.samples, entry)
    for (const entry of draft) known.set(entry.samples, entry)

    const body = pack(message, (samples) => {
      // history preserves frozen rows. imported files and mutable drawings
      // need an exact comparison against the last immutable samples.
      let entry = known.get(samples)
      if (!entry) {
        const match = (row) => row && same(row.samples, samples)
        const slot = rows.length
        entry = [draft[slot], saved[slot]].find(match) || draft.find(match) || saved.find(match)
        if (!entry) {
          entry = create(samples)
          added.push([entry.id, samples])
        } else if (Object.isFrozen(samples)) entry = { id: entry.id, samples }
        known.set(samples, entry)
      }
      rows.push(entry)
      return entry.id
    })

    // a preview borrows the current material without replacing either base.
    if (message.type === 'panel') {
      if (rows.length) draft = rows
    } else if (message.type !== 'audition') {
      saved = rows
      draft = []
    }
    return rows.length ? body.slice(0, -1) + ',"waves":' + JSON.stringify(added) + '}' : body
  }

  return { open, encode }
}

export { waves }
