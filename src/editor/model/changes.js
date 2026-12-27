;(function (M) {
  'use strict'

  const keys = (a, b) => new Set([...Object.keys(a), ...Object.keys(b)])
  const same = (a, b) =>
    a === b ||
    (typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b))

  // history already owns both sides of an edit. derive the smallest player
  // update here, without keeping a shadow copy of the instrument in each host.
  function changes(before, after) {
    const out = []

    function change(id, key, from, to, scope = '') {
      if (!same(from, to)) out.push({ id, key, scope, value: to ?? null })
    }

    function strokes() {
      for (const scope of keys(before.local, after.local)) {
        const a = before.local[scope] || {}
        const b = after.local[scope] || {}
        for (const path of keys(a, b)) {
          const [id, key] = path.split('.')
          change(id, key, a[path], b[path], scope)
        }
      }
    }

    function visit(a, b) {
      if (a === b) return true
      if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
      if (Array.isArray(a))
        return Array.isArray(b) && a.length === b.length && a.every((v, i) => visit(v, b[i]))
      if (a.id !== b.id || a.kind !== b.kind) return false

      const controls = M.fields[a.kind]
      const drawing = M.shapes[a.kind]?.key
      for (const key of keys(a, b)) {
        if (a[key] === b[key]) continue
        // a control wins over a same-named display property, e.g. noise color.
        if (controls?.includes(key) || key === drawing || (a.kind === 'event' && key === 'holds')) {
          change(a.id, key, a[key], b[key])
          continue
        }
        if (key === 'name' || key === 'color' || key === 'variants') continue
        if (a === before && (key === 'views' || key === 'serial' || key === 'automation')) continue
        if (a.kind === 'pad' && (key === 'main' || key === 'alt')) continue

        if (a === before && key === 'local') {
          strokes()
        } else if (!visit(a[key], b[key])) {
          // any unknown structural field must go through full graph preparation.
          return false
        }
      }
      return true
    }

    return visit(before, after) ? out : null
  }

  // A/B can carry a different performance. a different control value,
  // event id or chord ordering alone should never rewind the local loop.
  function samePhrase(a, b) {
    if (a.seq.steps !== b.seq.steps || a.seq.events.length !== b.seq.events.length) return false
    function notes(p) {
      const pads = new Map(p.pads.map((pad) => [pad.id, pad.key]))
      return p.seq.events
        .map(({ step, offset, key, pad, hold }) =>
          [step, offset, pads.get(pad) ?? key, hold].join('/')
        )
        .sort()
    }
    return same(notes(a), notes(b))
  }
  Object.assign(M, { changes, samePhrase })
})(KNF.Instruments)
