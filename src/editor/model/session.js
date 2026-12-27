;(function (K, M) {
  'use strict'
  const { copy, address, spec, lookup, partOf, read } = M

  const control = (patch, id) =>
    patch.main.id === id ? patch.main : patch.mods.find((m) => m.id === id && m.kind === 'macro')

  const phrase = ({ serial, seq }) => ({ serial, steps: seq.steps, events: seq.events })

  // An undo should only rewind automation targets that this edit actually moved.
  // Decide that once, while both sides of the edit still have their original values.
  function step(name, p, after) {
    const follow = M.fields.main
      .filter((key) => p.main[key] === after.main[key])
      .map((key) => [p.main.id, key])
    p.automation?.forEach((id, slot) => {
      if (
        id &&
        id === after.automation?.[slot] &&
        control(p, id).value === control(after, id).value
      )
        follow.push([id, 'value'])
    })
    return { name, p, follow }
  }

  // A/B stores two independent, undoable instruments. UI selection, solo,
  // listening position and which editors are open belong to the session.
  class Session {
    constructor(patch, notify = () => {}, other = patch, second = false) {
      if (patch.device !== other.device) throw Error('Choose the same instrument on both sides')
      const first = copy(M.validate(patch))
      this.initial = [first, other === patch ? first : copy(M.validate(other))]
      this.bank = this.initial.map((p) => this.side(p))
      this.active = second ? 1 : 0
      this.notify = notify
      this.scope = ''
      this.pad = this.p.pads[0]?.id || ''
      this.solo = ''
      this.linkRanges = true
      this.params = new Map()
      this.index()
      this.resetControl()
    }
    side(p) {
      return {
        p: copy(p),
        past: [],
        future: [],
        editors: new Map(),
        lastPart: new Map(),
        passes: new Map(),
        takes: new Map()
      }
    }
    get state() {
      return this.bank[this.active]
    }
    get p() {
      return this.state.p
    }
    get kit() {
      return this.p.device === 'Drum'
    }
    get padData() {
      return this.p.pads.find((d) => d.id === this.pad)
    }
    get group() {
      return this.p.parts.filter((b) => b.pad === this.pad)
    }
    get local() {
      return this.scope ? this.pad + this.scope : ''
    }
    // Only remember identities. An undo or engine swap replaces the objects.
    rememberEditor(id) {
      const b = this.owners.get(id)
      if (b) this.state.lastPart.set(b.pad, b.id)
      this.state.editors.set(b?.id || 'bus', id)
    }
    get recentPart() {
      const b = this.byId.get(this.state.lastPart.get(this.pad))
      return b?.kind === 'part' && b.pad === this.pad ? b : this.group[0]
    }
    editorFor(b = this.recentPart) {
      const id = this.state.editors.get(b?.id || 'bus')
      if (b) return this.owners.get(id) === b ? id : b.sources[0].id
      const { bus, echo, main } = this.p
      return id === main.id || bus.some((m) => m.id === id) ? id : echo.id
    }
    index() {
      this.byId = new Map(M.all(this.p).map((m) => [m.id, m]))
      for (const records of [this.state.passes, this.state.takes]) {
        for (const id of records.keys()) {
          if (this.byId.get(id)?.kind !== 'repeat') records.delete(id)
        }
      }
      this.owners = new Map()
      for (const b of this.p.parts)
        for (const m of [b, ...M.constituents(b)]) this.owners.set(m.id, b)
      this.targets = new Map()
      for (const l of this.p.links) {
        const id = l.to + '.' + l.key
        if (!this.targets.has(id)) this.targets.set(id, [])
        this.targets.get(id).push(l)
      }
    }
    resetControl() {
      this.pending = null
      this.multi = false
    }
    touch(name, owner) {
      if (this.pending) return
      this.pending =
        owner?.kind === 'event'
          ? { name, pattern: copy(phrase(this.p)) }
          : { name, p: copy(this.p) }
    }
    finish(cancel = false) {
      const old = this.pending
      this.resetControl()
      if (!old) return
      if (cancel) {
        if (old.pattern) return this.setPattern(old.pattern)
        const before = this.p
        this.state.p = old.p
        this.refresh({ edits: old.atomic ? [] : M.changes(before, this.p) })
        return
      }
      const previous = old.pattern || old.p
      const current = old.pattern ? phrase(this.p) : this.p
      if (JSON.stringify(previous) === JSON.stringify(current)) return

      // One cell can show one strike. Resolve a chord collision on release,
      // so sweeping over other notes never permutes the entire chord.
      if (old.tuned) {
        const event = this.byId.get(old.tuned)
        const other =
          event &&
          this.p.seq.events.find((e) => e !== event && e.step === event.step && e.key === event.key)
        if (other) {
          const prior = old.pattern || old.p.seq
          other.key = prior.events.find((e) => e.id === event.id).key
          const pitch = this.param(other, 'key')
          pitch.set(other.key, true)
          this.notify('value', pitch)
        }
      }
      const snapshot = old.pattern
        ? { name: old.name, pattern: old.pattern }
        : step(old.name, old.p, this.p)
      this.record(snapshot, old.tuned)
    }
    record(snapshot, tuned) {
      this.state.past.push(snapshot)
      if (this.state.past.length > 64) this.state.past.shift()
      this.state.future = []
      this.notify('history', { tuned })
    }
    // Batch forms a single undo step for a drawing stroke, a linked pair
    // of handles or a drag across several parameters.
    begin(name, owner) {
      this.touch(name, owner)
      this.multi = true
    }
    update(m, k, v) {
      this.param(m, k).set(v)
    }
    refresh(options = {}) {
      this.index()
      if (options.swapped) {
        // an engine owns its parameter ranges and each route's depth units.
        // all other controls still point to the same objects in this patch.
        for (const [path, { node }] of this.params) {
          const target = node.kind === 'route' ? node.to : node.id
          if (target === options.swapped) this.params.delete(path)
        }
      } else this.params.clear()
      this.resetControl()
      if (!this.padData) this.pad = this.p.pads[0]?.id || ''
      if (!this.p.parts.some((b) => b.id === this.solo || b.pad === this.solo)) this.solo = ''
      this.notify('structure', options)
    }
    swapModule(m, kind) {
      if (kind !== m.kind)
        this.edit('Swap ' + m.name, (p) => M.replace(p, m, kind), { swapped: m.id })
    }
    edit(name, fn, { phases, swapped } = {}) {
      this.begin(name)
      this.pending.atomic = true
      const before = this.pending.p
      let result, edits
      try {
        result = fn(this.p)
        edits = phases || swapped ? null : M.changes(before, this.p)
        // reject an invalid graph before it reaches undo or the audio host.
        if (!edits) M.validate(this.p)
      } catch (e) {
        this.finish(true)
        throw e
      }
      this.finish()
      this.refresh({ edits, phases, swapped })
      return result
    }
    // a phrase edit owns the event list and the ids it allocates. leave the
    // clock, synth, live bindings and recorded automation in place.
    arrange(name, change) {
      if (this.pending) return
      const draft = copy({ serial: this.p.serial, seq: this.p.seq })
      change(draft)
      const { steps, events } = draft.seq
      const next = { serial: draft.serial, steps, events }
      if (
        steps === this.p.seq.steps &&
        JSON.stringify(events) === JSON.stringify(this.p.seq.events)
      )
        return
      M.validate({ ...this.p, serial: next.serial, seq: { ...this.p.seq, steps, events } })
      this.record({ name, pattern: phrase(this.p) })
      this.setPattern(next)
    }
    setPattern(next) {
      const { seq } = this.p
      const edits = M.changes(seq, { ...seq, steps: next.steps, events: next.events })
      this.p.serial = next.serial
      seq.steps = next.steps
      seq.events = next.events

      this.index()
      for (const [key, p] of this.params) if (p.node.kind === 'event') this.params.delete(key)
      this.notify('structure', { edits, pattern: true })
    }
    // unrelated sounds can have the same module IDs. keep their selections,
    // finished MIDI takes and bindings with their own side through undo.
    exchange({ selection, ...sound }) {
      const { past, future, ...previous } = this.state
      previous.selection = { pad: this.pad, scope: this.scope, solo: this.solo }
      for (const take of previous.takes.values()) take.cancel()
      this.bank[this.active] = { ...sound, past, future }
      this.select(selection?.pad || sound.p.pads[0]?.id || '', selection?.scope)
      this.solo = selection?.solo || ''
      this.monitor = this.band = ''
      return previous
    }
    useSound(patch) {
      if (this.pending || patch.device !== this.p.device) throw Error('Cannot replace this sound')
      const next = this.side(M.validate(patch))
      const sound = this.exchange(next)
      this.record({ name: 'Use ' + patch.name, sound })
      this.refresh({ replace: { from: sound.selection } })
    }
    undo(redo = false) {
      const { past, future } = this.state
      const src = redo ? future : past,
        dst = redo ? past : future
      if (this.pending || !src.length) return
      const snap = src.pop()
      if (snap.pattern) {
        dst.push({ name: snap.name, pattern: phrase(this.p) })
        this.setPattern(snap.pattern)
        return
      }
      if (snap.sound) {
        const sound = this.exchange(snap.sound)
        dst.push({ name: snap.name, sound })
        this.refresh({ replace: { from: sound.selection, to: snap.sound.selection } })
        return
      }
      const before = this.p
      for (const [id, key] of snap.follow) control(snap.p, id)[key] = control(before, id)[key]
      dst.push({ ...snap, p: before })
      this.state.p = snap.p
      this.refresh({ edits: M.changes(before, this.p) })
    }
    reset() {
      this.edit('Reset patch', () => {
        this.state.p = copy(this.initial[this.active])
      })
    }
    compare(n) {
      if (this.active === n) return
      const before = this.p
      for (const take of this.state.takes.values()) take.cancel()
      this.active = n
      this.refresh({ edits: M.changes(before, this.p), rewind: !M.samePhrase(before, this.p) })
    }
    duplicate() {
      const i = 1 - this.active
      const other = this.bank[i]
      this.bank[i] = this.side(this.p)
      this.bank[i].past = [...other.past.slice(-63), step('Copy comparison', other.p, this.p)]
      this.compare(i)
    }
    select(pad, scope = '') {
      this.pad = pad
      this.scope = scope
      this.params.clear()
    }
    applies(m) {
      if (!this.kit) return false
      const id = m.kind === 'route' ? m.to : m.id
      return this.owners.get(id)?.pad === this.pad
    }
    scopeFor(m) {
      return this.local && this.applies(m) ? this.local : ''
    }
    frameKey(m, lane) {
      return address(m, lane + this.active + this.scopeFor(m))
    }
    val(m, k) {
      return read(this.p, m, k, this.scopeFor(m))
    }
    has(m, k, scope = this.local) {
      return this.p.local[scope]?.[address(m, k)] != null
    }
    clearLocal(m, k, scope = this.local) {
      this.edit('Restore shared ' + (spec(this.p, m, k) || M.shapes[m.kind]).name, (p) => {
        if (m.kind === 'part' && M.ranges.edges[k]) M.ranges.restore(p, m, k, scope)
        else if (p.local[scope]) delete p.local[scope][address(m, k)]
      })
    }
    reshape(m, fn) {
      const { key, name } = M.shapes[m.kind]
      const scope = this.scopeFor(m),
        id = address(m, key)
      const old = this.pending
      this.touch(name)
      const field = scope ? (this.p.local[scope] ||= {}) : m
      const k = scope ? id : key
      if (!field[k]) field[k] = copy(m[key])
      fn(field[k])
      if (!this.pending.atomic) this.notify('shape', { node: m, key, value: field[k], scope })
      if (!old) this.finish()
    }
    placeParts(p, bundle, share = false) {
      const start = p.parts.length
      const first = M.paste(p, bundle, this.pad, share)
      for (let i = start; i < p.parts.length; ++i) this.localize(p.parts[i], this.pad, p)
      return first
    }
    pasteParts(bundle, share = false) {
      const count = bundle.parts.length
      const title = count === 1 ? 'Add ' + bundle.parts[0].name : 'Add ' + count + ' parts'
      return this.edit(title, (p) => this.placeParts(p, bundle, share))
    }

    audition(bundle) {
      const patch = copy(this.p)
      const pad = bundle.pad ? M.pastePad(patch, bundle) : patch.pads.find((d) => d.id === this.pad)
      if (!bundle.pad) this.placeParts(patch, bundle)
      return { patch: M.validate(patch), pad }
    }

    // Adding a path to one stroke uses the same power switch the player
    // can edit later. The other stroke stays silent on this new path.
    localize(m, pad, patch = this.p) {
      if (!this.local || pad !== this.pad) return m
      const id = address(m, 'on')
      m.on = 0
      const other = pad + (this.scope === 'B' ? 'A' : 'B')
      if (patch.local[other]) delete patch.local[other][id]
      ;(patch.local[this.local] ||= {})[id] = 1
      return m
    }
    reflect(id, key, value) {
      const m = control(this.p, id)
      if (!m || m[key] === value || !Number.isFinite(value) || !M.fields[m.kind].includes(key))
        return false
      const p = this.params.get(address(m, key))
      const before = this.pending?.p && control(this.pending.p, id)
      if (p?.editing || (before && before[key] !== m[key])) return false

      m[key] = value
      if (before) before[key] = value
      p?.set(value, true)
      return true
    }
    param(m, k) {
      const id = address(m, k)
      if (this.params.has(id)) return this.params.get(id)
      const def = spec(this.p, m, k)
      if (!def) throw new Error('No control ' + id)
      const scope = this.scopeFor(m)
      const p = new K.Parameter({
        ...def,
        initial: read(this.p, m, k, scope),
        home: def.initial,
        change: () => {
          if (!this.multi) this.finish()
        }
      })
      p.node = m
      p.key = k
      if (m.kind === 'part') M.ranges.bind(this, m, k, p)
      let ready = false
      p.watch((_, external) => {
        if (external || !ready || this.params.get(id) !== p) return
        this.touch(M.title(this.p, m, k), m)
        if (m.kind === 'event' && k === 'key' && !m.pad) this.pending.tuned = m.id
        const patch = this.p
        if (scope) {
          const locals = (patch.local[scope] ||= {})
          if (p.value === m[k]) delete locals[id]
          else locals[id] = p.value
        } else m[k] = p.value
        if (!this.pending.atomic) this.notify('value', p)
      })
      p.settle = () => {
        const old = this.pending
        if (this.multi || !old || this.params.get(id) !== p) return

        // returning to the original position should not create an override.
        if (scope) {
          const was = old.p.local[scope]?.[id]
          if (was == null) delete this.p.local[scope]?.[id]
          else (this.p.local[scope] ||= {})[id] = was
          if (!old.p.local[scope] && !Object.keys(this.p.local[scope] || {}).length)
            delete this.p.local[scope]
        }
        this.resetControl()
        this.notify('settle', p)
      }
      this.params.set(id, p)
      ready = true
      return p
    }
  }
  M.Session = Session
})(KNF, KNF.Instruments)
