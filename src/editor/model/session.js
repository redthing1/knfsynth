import {
  defs,
  fields,
  limits,
  shapes,
  oscillator,
  delayTaps,
  splitInputs
} from '../../knf/patch/catalog.js'
import { math } from '../../host/wasm/module.js'
import { Parameter, scaledUnit } from '../fabric/parameter.js'
import { HandMove } from './hand.js'
import { notes } from './notes.js'
import { repeat } from './repeat.js'
import { beatSettings, tapGrid } from './timing.js'
import { changes, same, samePhrase } from './changes.js'
import { exchangeChoice, modulationChoice } from './choices.js'
import { addMod, route, responseValues, pasteResponse } from './compose.js'
import { hostField, hostPath } from './automation.js'
import { media, sampleExtent, validate } from './material.js'
import { chain } from './chain.js'
import {
  copy,
  snapshot,
  address,
  lookup,
  motionSource,
  spec,
  read,
  write,
  all,
  chainNodes,
  constituents,
  title as patchTitle
} from './patch.js'
import { inputUnits } from './oscillators.js'
import { intervalEntry, ratioEntry, fractionEntry } from './intervals.js'
import { blendEntry } from './blend.js'
import { ranges } from './ranges.js'
import { paste, pastePad } from './transfer.js'

function control(p, id) {
  if (id === p.main.id) return p.main
  return p.mods.find((m) => m.id === id) ?? lookup(p, id)
}

const phrase = ({ serial, seq: { steps, meter, events } }) => ({ serial, steps, meter, events })

function writePhrase(seq, { steps, meter, events }) {
  seq.steps = steps
  seq.events = events
  if (meter) seq.meter = meter
  else delete seq.meter
  return seq
}

const withPhrase = (p, next) => ({
  ...p,
  serial: next.serial,
  seq: writePhrase({ ...p.seq }, next)
})

// An undo should only rewind automation targets that this edit actually moved.
// Decide that once, while both sides of the edit still have their original values.
function step(name, p, after) {
  const follow = fields.main
    .filter((key) => p.main[key] === after.main[key])
    .map((key) => [p.main.id, key])
  p.automation?.forEach((path, slot) => {
    if (!path || path !== after.automation?.[slot]) return
    const { id, key } = hostField(path)
    if (control(p, id)[key] === control(after, id)[key]) follow.push([id, key])
  })
  return { name, p, follow }
}

// A/B stores two independent, undoable instruments. UI selection, solo,
// listening position and which editors are open belong to the session.
class Session {
  constructor(patch, notify = () => {}, other = patch, second = false) {
    if (patch.device !== other.device) throw Error('Choose the same instrument on both sides')
    const first = copy(validate(patch, other))
    this.initial = [first, other === patch ? first : copy(other)]
    this.bank = this.initial.map((p) => this.side(p))
    this.active = second ? 1 : 0
    this.notify = notify
    this.scope = ''
    this.pad = this.p.pads[0]?.id || ''
    this.solo = ''
    this.setMonitor()
    this.linkRanges = true
    this.params = new Map()
    this.index()
    this.resetControl()
  }
  side(p) {
    return {
      p: snapshot(p),
      past: [],
      future: [],
      editors: new Map(),
      lastPart: new Map(),
      starts: new Map(),
      passes: new Map(),
      takes: new Map()
    }
  }
  get state() {
    return this.bank[this.active]
  }
  get hasHistory() {
    return this.bank.some((side) => side.past.length || side.future.length)
  }
  get p() {
    return this.state.p
  }
  get other() {
    return this.bank[1 - this.active].p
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
  eventFor(id) {
    const hit = this.byId.get(id)
    if (hit?.kind === 'event' && hit.pad === this.pad) return hit
    return this.p.seq.events.find((e) => e.pad === this.pad)
  }
  laneFor(id) {
    const node = this.byId.get(id)
    if (node?.kind === 'feed') return this.byId.get(node.to)
    return node?.kind === 'lane' ? node : null
  }
  panelId(id) {
    const node = this.byId.get(id)
    if (node?.kind === 'wire') return node.from
    const lane = this.laneFor(id)
    return lane ? chain.locate(this.p, lane).stage.id : id
  }
  editorFor(b = this.recentPart) {
    const id = this.state.editors.get(b?.id || 'bus')
    if (b) {
      if (this.owners.get(id) === b) return this.panelId(id)
      return b.sources[0].id
    }
    const { bus, main } = this.p
    if (id === main.id || chainNodes(bus).some((m) => m.id === id)) return this.panelId(id)
    return bus[0]?.id || main.id
  }
  index() {
    this.byId = new Map(all(this.p).map((m) => [m.id, m]))
    for (const [id, played] of this.state.starts) {
      if (this.byId.get(id)?.kind !== played.kind) this.state.starts.delete(id)
    }
    for (const records of [this.state.passes, this.state.takes]) {
      for (const id of records.keys()) {
        if (this.byId.get(id)?.kind !== 'repeat') records.delete(id)
      }
    }
    this.owners = new Map()
    for (const b of this.p.parts) for (const m of [b, ...constituents(b)]) this.owners.set(m.id, b)
    this.targets = new Map()
    for (const l of this.p.links) {
      const id = l.to + '.' + l.key
      if (!this.targets.has(id)) this.targets.set(id, [])
      this.targets.get(id).push(l)
    }
  }
  resetControl(cancel = false) {
    const hand = this.pending?.hand
    this.lastMove = hand && !cancel ? hand.end(performance.now()) : undefined
    this.pending = null
    this.multi = false
  }
  touch(name, owner) {
    if (this.pending) return
    this.pending =
      owner?.kind === 'event'
        ? { name, pattern: copy(phrase(this.p)) }
        : { name, p: snapshot(this.p) }
  }
  finish(cancel = false, firstTap) {
    const old = this.pending
    this.resetControl(cancel)
    if (!old) return
    if (cancel) {
      if (old.pattern) return this.setPattern(old.pattern)
      const before = this.p
      this.state.p = old.p
      this.refresh({ edits: old.atomic ? [] : changes(before, this.p) })
      return
    }
    // A double tap can reset the value just painted by the first tap.
    // Join only that exact stroke, never a neighbouring edit.
    const join = firstTap && this.state.past.at(-1)?.p === firstTap
    if (join) old.p = this.state.past.pop().p
    const previous = old.pattern || old.p
    const current = old.pattern ? phrase(this.p) : this.p
    if (same(previous, current)) {
      if (join) this.notify('history', { before: previous })
      return
    }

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
    if (old.phases) snapshot.phases = old.phases
    this.record(snapshot, old.tuned)
    return snapshot.follow
  }
  record(snapshot, tuned) {
    this.state.past.push(snapshot)
    if (this.state.past.length > 64) this.state.past.shift()
    this.state.future = []
    this.notify('history', { tuned, before: snapshot.p })
  }
  // Batch forms a single undo step for a drawing stroke, a linked pair
  // of handles or a drag across several parameters.
  begin(name, owner) {
    this.touch(name, owner)
    this.pending.started ??= performance.now()
    this.multi = true
  }
  update(m, k, v) {
    this.param(m, k).set(v)
  }
  // A temporary group sits over the existing part, pad or send solo.
  // An explicit solo elsewhere replaces both.
  get solo() {
    return this.soloParts ?? this.soloId
  }
  set solo(id) {
    this.soloId = id
    this.soloParts = null
  }

  // a send solo keeps its part and pad reachable while the other inputs dim.
  inSolo(m) {
    if (this.soloParts) {
      if (m.kind === 'pad') return this.soloParts.some((id) => this.owners.get(id)?.pad === m.id)
      return this.soloParts.includes(m.id)
    }
    if (!this.soloId || this.soloId === m.id || this.soloId === m.pad) return true
    const owner = this.owners.get(this.soloId)
    return owner === m || owner?.pad === m.id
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
    if (this.soloId && !this.byId.has(this.soloId)) this.soloId = ''
    if (this.soloParts?.some((id) => !this.owners.has(id))) this.soloParts = null
    this.notify('structure', options)
  }
  swapModule(m, kind) {
    return exchangeChoice(this, m, kind).commit()
  }
  edit(name, fn, { phases, swapped, select } = {}) {
    this.begin(name)
    this.pending.atomic = true
    this.pending.phases = phases
    const before = this.pending.p
    let result, edits
    try {
      result = fn(this.p)
      edits = phases || swapped ? null : changes(before, this.p)
      // reject an invalid graph before it reaches undo or the audio host.
      if (!edits || edits.some((e) => e.key === 'asset' || e.key === 'cycles'))
        validate(this.p, this.other)
    } catch (e) {
      this.finish(true)
      throw e
    }
    const follow = this.finish()
    // select the committed item before publishing a single new view.
    select?.(result)
    this.refresh({ edits, phases, swapped, follow })
    return result
  }
  // a phrase edit owns the event list and the ids it allocates. leave the
  // clock, synth, live bindings and recorded automation in place.
  arrange(name, change) {
    if (this.pending) return
    const draft = copy({ serial: this.p.serial, seq: this.p.seq })
    change(draft)
    const next = phrase(draft)
    const before = phrase(this.p)
    if (same(next, before)) return
    validate(withPhrase(this.p, next), this.other)
    this.record({ name, pattern: before })
    this.setPattern(next)
  }
  setPattern(next) {
    const { seq } = this.p
    const edits = changes(seq, { ...seq, steps: next.steps, events: next.events })
    this.p.serial = next.serial
    writePhrase(seq, next)

    this.index()
    for (const [key, p] of this.params) if (p.node.kind === 'event') this.params.delete(key)
    this.notify('structure', { edits, pattern: true })
  }
  setMonitor(id = '', band = '', index = 0, strike) {
    this.monitor = id
    this.band = band
    this.monitorIndex = index
    this.monitorStrike = strike
  }

  // unrelated sounds can have the same module IDs. keep their selections,
  // finished MIDI takes and bindings with their own side through undo.
  exchange({ selection, ...sound }) {
    const { past, future, ...previous } = this.state
    previous.selection = { pad: this.pad, scope: this.scope, solo: this.soloId }
    for (const take of previous.takes.values()) take.interrupt()
    this.bank[this.active] = { ...sound, past, future }
    this.select(selection?.pad || sound.p.pads[0]?.id || '', selection?.scope)
    this.solo = selection?.solo || ''
    this.setMonitor()
    return previous
  }
  useSound(patch) {
    if (this.pending || patch.device !== this.p.device) throw Error('Cannot replace this sound')
    const next = this.side(copy(validate(patch, this.other)))
    const sound = this.exchange(next)
    this.record({ name: 'Use ' + patch.name, sound })
    this.refresh({ replace: { from: sound.selection } })
  }
  undo(redo = false) {
    const { past, future } = this.state
    const src = redo ? future : past,
      dst = redo ? past : future
    if (this.pending || !src.length) return
    // the other side may have acquired recordings since this edit.
    const snap = src.at(-1)
    const next = snap.pattern ? withPhrase(this.p, snap.pattern) : (snap.sound?.p ?? snap.p)
    validate(next, this.other)
    src.pop()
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
    // redo creates the copy again, at the original's current position.
    const phases = redo ? snap.phases : undefined
    this.refresh({ edits: changes(before, this.p), follow: snap.follow, phases, previous: before })
  }
  reset() {
    this.edit('Reset patch', () => {
      this.state.p = snapshot(this.initial[this.active])
    })
  }
  compare(n) {
    if (this.active === n) return
    const before = this.p
    for (const take of this.state.takes.values()) take.interrupt()
    this.soloParts = null
    this.active = n
    this.refresh({ edits: changes(before, this.p), rewind: !samePhrase(before, this.p) })
  }
  duplicate() {
    validate(this.p, this.p)
    const i = 1 - this.active
    const other = this.bank[i]
    this.bank[i] = this.side(this.p)
    this.bank[i].past = [...other.past.slice(-63), step('Copy comparison', other.p, this.p)]
    this.compare(i)
  }
  select(pad, scope = '') {
    // shared editors on different pads can stay mounted during a drag.
    if (this.scope || scope) this.params.clear()
    this.pad = pad
    this.scope = scope
  }
  partFor(m) {
    return this.owners.get(m.kind === 'route' ? m.to : m.id)
  }
  padFor(m) {
    return this.byId.get(this.partFor(m)?.pad)
  }
  applies(m) {
    const pad = this.padFor(m)
    return !!pad && (!this.scope || pad.id === this.pad)
  }
  scopeFor(m) {
    return this.local && this.applies(m) ? this.local : ''
  }
  frameKey(m, lane) {
    return address(m, lane + this.active + this.scopeFor(m))
  }
  val(m, k, scope = this.scopeFor(m)) {
    return read(this.p, m, k, scope)
  }
  has(m, k, scope = this.local) {
    return this.p.local[scope]?.[address(m, k)] != null
  }
  clearLocal(m, k, scope = this.local) {
    this.edit('Restore shared ' + (spec(this.p, m, k) || shapes[m.kind]).name, (p) => {
      if (m.kind === 'part' && ranges.edges[k]) ranges.restore(p, m, k, scope)
      else if (p.local[scope]) delete p.local[scope][address(m, k)]
    })
  }
  reshape(m, fn) {
    const { key, name } = shapes[m.kind]
    const scope = this.scopeFor(m),
      id = address(m, key)
    const old = this.pending
    this.touch(name)
    const field = scope ? (this.p.local[scope] ||= {}) : m
    const k = scope ? id : key
    if (!field[k]) field[k] = snapshot(m[key])
    fn(field[k])
    if (!this.pending.atomic) this.notify('shape', { node: m, key, value: field[k], scope })
    if (!old) this.finish()
  }
  placeParts(p, bundle, share = false) {
    const start = p.parts.length
    const first = paste(p, bundle, this.pad, share)
    for (let i = start; i < p.parts.length; ++i) this.localize(p.parts[i], this.pad, p)
    return first
  }
  pasteParts(bundle, { share = false, select } = {}) {
    const count = bundle.parts.length
    const title = count === 1 ? 'Add ' + bundle.parts[0].name : 'Add ' + count + ' parts'
    return this.edit(title, (p) => this.placeParts(p, bundle, share), { select })
  }

  audition(bundle) {
    const patch = copy(this.p)
    const pad = bundle.pad ? pastePad(patch, bundle) : patch.pads.find((d) => d.id === this.pad)
    if (!bundle.pad) this.placeParts(patch, bundle)
    return {
      patch: validate(patch),
      pad,
      parts: patch.parts.slice(this.p.parts.length),
      scope: bundle.pad ? '' : this.scope
    }
  }

  connection(from, to, key) {
    // imported patches can have several responses on the same pair of ports.
    const links = this.targets.get(to + '.' + key)?.filter((l) => l.from === from)
    return links?.find((l) => this.val(l, 'on')) || links?.[0]
  }

  newConnection(source, to, key, p = this.p, amount) {
    const link = route(p, source, to, key, amount, '', { scope: this.local })
    return this.localize(link, this.owners.get(to)?.pad, p)
  }

  connect(from, to, key) {
    const existing = this.connection(from, to, key)
    if (existing) {
      if (this.val(existing, 'on')) return { link: existing, state: 'existing' }
      this.update(existing, 'on', 1)
      return { link: existing, state: 'enabled' }
    }

    const source = motionSource(this.byId.get(from))
    if (!source) throw Error('Unknown modulation source')
    const link = this.edit('Connect ' + source.name, () => this.newConnection(from, to, key))
    return { link, state: 'added' }
  }

  newMovement(kind, part = this.recentPart, p = this.p) {
    const m = addMod(p, kind)
    if (part && kind === 'follower') m.listen = part.id
    if (part && kind === 'repeat' && !part.rule) repeat.assign(lookup(p, part.id), m)
    return m
  }

  addModulation(kind, to, key) {
    return modulationChoice(this, kind, to, key).commit()
  }

  pasteResponse(data, to, key) {
    const target = this.byId.get(to)
    const existing = data.source.kind === 'input' && this.connection(data.source.id, to, key)
    const local = existing && this.scopeFor(existing)

    // a fixed input reuses its route. both strokes share its via source.
    if (local && !same(data.via, motionSource(this.byId.get(existing.via)) || null))
      throw Error('Choose Shared to change Via for both strokes')

    return this.edit('Paste ' + data.source.name + ' response', (p) => {
      if (local) {
        const values = responseValues(p, data, target, key)
        for (const [k, value] of Object.entries(values)) this.update(existing, k, value)
        this.update(existing, 'on', 1)
        return existing
      }
      const link = pasteResponse(p, data, target, key)
      return existing ? link : this.localize(link, this.owners.get(to)?.pad)
    })
  }

  // Adding a path to one stroke uses the same power switch the player
  // can edit later. The other stroke stays silent on this new path.
  localize(m, pad, patch = this.p) {
    if (!this.local || pad !== this.pad) return m
    const id = address(m, 'on')
    const power = read(patch, m, 'on', this.local)
    m.on = 0
    const other = pad + (this.scope === 'B' ? 'A' : 'B')
    if (patch.local[other]) delete patch.local[other][id]
    ;(patch.local[this.local] ||= {})[id] = power
    return m
  }
  reflect(id, key, value) {
    const m = this.byId.get(id)
    if (!m || m[key] === value || !Number.isFinite(value)) return false
    const bound =
      m === this.p.main ? fields.main.includes(key) : this.p.automation?.includes(hostPath(m, key))
    if (!bound) return false

    // host lanes change the shared value. a stroke's override stays on screen.
    const p = this.has(m, key) ? null : this.params.get(address(m, key))
    const before = this.pending?.p && control(this.pending.p, id)
    if (p?.editing || (before && before[key] !== m[key])) return false

    m[key] = value
    if (before) before[key] = value
    p?.set(value, true)
    return true
  }
  alternateUnits(m, key, { unit, step, ratioBase }) {
    const depth = m.kind === 'route' && key === 'amount'
    if (depth && m.from === 'key' && spec(this.p, this.byId.get(m.to), m.key).logPitch) {
      return () => {
        if (m.via || this.val(m, 'curve')) return scaledUnit('ct', 100)
        const range = { scale: this.val(m, 'scale') }
        const span = math.response(range, 1) - math.response(range, 0)
        return scaledUnit('%', (100 * span) / limits.keySpan)
      }
    }
    if (unit === 'st' && !step) return () => scaledUnit('ct', 100)
    if (depth) {
      key = m.key
      m = this.byId.get(m.to)
    }

    if (
      (m.kind === 'take' && ['start', 'end', 'seek'].includes(key)) ||
      (m.kind === 'convolve' && key === 'start')
    ) {
      return () => {
        const tick = sampleExtent(media.frames.get(this.val(m, 'asset').id)) / 100
        if (key !== 'seek') return scaledUnit('ms', tick)

        // position addresses the original recording. a modulation amount
        // is a distance along the cut, including its direction.
        const start = this.val(m, 'start')
        const span = this.val(m, 'end') - start
        return span ? scaledUnit('ms', (tick * span) / 100, depth ? 0 : tick * start) : null
      }
    }
    if (ratioBase) return () => scaledUnit('Hz', this.val(m, ratioBase))
    if (!depth && m.kind === 'comb' && key === 'feedback') {
      // enter a length at the reference key and keep the loop polarity.
      return () => {
        const hz = this.val(m, 'tune')
        const damp = this.val(m, 'damp')
        const feedback = this.val(m, 'feedback')
        return {
          unit: 'ms',
          to: (v) => math.combTime(hz, v, damp),
          from: (ms) => (ms >= 0 ? math.combFeedback(hz, feedback, damp, ms) : NaN)
        }
      }
    }
    if (m.kind === 'formant' && (key === 'centre' || key === 'bandwidth'))
      return () => scaledUnit('Hz', math.hz(60))
    // the current stroke can change the oscillator's input mode.
    if (key !== 'depth' || m.kind !== 'wire') return
    return () => inputUnits(this.val(m, 'link'))
  }
  branchInputs(stage, scope) {
    if (stage.kind !== 'parallel') return []
    const { ports, id } = splitInputs[this.val(stage, 'type', scope)]
    if (!ports) return []
    const whole = defs.lane.input.options[0]
    if (id === 'cycles') return [whole, '1 in ' + this.val(stage, 'every', scope), 'Rest']
    return [whole, ...ports]
  }
  parameterSettings(m, k, scope) {
    const def = spec(this.p, m, k)
    if (!def) throw new Error('No control ' + address(m, k))
    if (def === defs.event.pitch && m.pad)
      return { ...def, parse: notes.entry(() => this.byId.get(m.pad).note) }
    if ([defs.pad.note, defs.soundboard.root, defs.part.keyLow, defs.part.keyHigh].includes(def))
      return { ...def, parse: notes.entry(), format: notes.formatKey }
    if (def === defs.event.key) return { ...def, parse: notes.entry() }
    if (m.kind === 'lane' && k === 'input') {
      const { stage } = chain.locate(this.p, m)
      return { ...def, format: (i) => this.branchInputs(stage, scope)[i] ?? def.options[i] }
    }
    return {
      ...def,
      ...beatSettings(this, m, k, scope),
      ...(def.crossfade ? blendEntry : {}),
      ...(def === oscillator.ratio ? ratioEntry : {}),
      ...(m.kind === 'echo' && delayTaps.some((t) => t.at === k)
        ? { ...fractionEntry, detents: () => tapGrid(this, m).stops }
        : {}),
      ...(def.ratioBase ? { parse: ratioEntry.parse } : {}),
      ...(def.unit === 'st' && !def.step ? intervalEntry : {}),
      alternate: this.alternateUnits(m, k, def),
      notes:
        (def.logPitch && def.unit === 'Hz') ||
        def.ratioBase ||
        (m.kind === 'formant' && k === 'centre')
          ? notes
          : undefined
    }
  }
  param(m, k) {
    const id = address(m, k)
    if (this.params.has(id)) return this.params.get(id)
    const def = this.parameterSettings(m, k)
    const scope = this.scopeFor(m)
    const p = new Parameter({
      ...def,
      initial: read(this.p, m, k, scope),
      home: def.initial,
      change: () => {
        if (!this.multi) this.finish()
      }
    })
    p.node = m
    p.key = k
    if (m.kind === 'part') ranges.bind(this, m, k, p)
    p.onValue((_, external) => {
      if (external || this.params.get(id) !== p) return
      this.touch(patchTitle(this.p, m, k), m)
      if (m.kind === 'event' && k === 'key' && !m.pad) this.pending.tuned = m.id
      if (!this.pending.atomic && (p.editing || this.multi)) {
        const hand = (this.pending.hand ??= new HandMove(this.pending.started ?? p.started))
        hand.sample(this, p, performance.now())
      }
      write(this.p, m, k, p.value, scope)
      if (!this.pending.atomic) this.notify('value', p)
    })
    p.settle = (_, cancel) => {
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
      this.resetControl(cancel)
      this.notify('settle', p)
    }
    this.params.set(id, p)
    return p
  }
}

export { Session }
