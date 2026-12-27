import { midiFile } from '../../host/midi_file.js'

// a manual take starts at its first hit. a cycle also has an origin when
// the first step is a rest. in both cases the player owns the edges.
class Phrase {
  constructor(origin = null) {
    this.origin = origin
    this.latest = origin
    this.notes = []
    this.open = new Map()
  }

  hear(hit, pad) {
    if (this.latest !== null && hit.beat < this.latest) return 'The clock reset during MIDI capture'
    this.latest = hit.beat
    if (hit.type === 'ended') {
      const note = this.open.get(hit.gate)
      if (!note) return
      note.end = hit.beat - this.origin
      this.open.delete(hit.gate)
      return
    }
    if (this.notes.length >= 16384 || this.open.has(hit.gate) || (hit.pad && !pad))
      return 'MIDI capture interrupted · try a shorter take'

    this.origin ??= hit.beat
    const alternate = pad && hit.v <= pad.altMax
    const note = {
      key: pad ? pad.key : hit.key,
      velocity: hit.v,
      start: hit.beat - this.origin,
      changed: !!pad && (hit.root !== hit.key || hit.alt !== alternate)
    }
    this.notes.push(note)
    this.open.set(hit.gate, note)
  }
}

class MidiTake {
  constructor(channel) {
    this.channel = channel
    this.clip = []
    this.lastCycle = null
    this.interrupt()
  }

  get recording() {
    return !!this.draft
  }

  get count() {
    return (this.draft?.notes || this.clip).length
  }

  begin() {
    this.draft = new Phrase()
    this.closing = false
  }

  cancel() {
    this.draft = null
    this.closing = false
  }

  interrupt() {
    this.cancel()
    this.cycle = this.tail = null
  }

  finish() {
    if (!this.recording) return
    if (this.draft.open.size) {
      this.closing = true
      return
    }
    if (this.draft.notes.length) this.clip = this.draft.notes
    this.cancel()
  }

  boundary({ beat, opens, seals }) {
    const completed = this.cycle
    this.cycle = opens ? new Phrase(beat) : null
    this.tail = null
    if (!seals || !completed?.notes.length || beat < completed.latest || beat <= completed.origin)
      return

    completed.span = beat - completed.origin
    // a tie can carry the last chord past the wrap. wait for its real
    // releases while the next pass starts, keeping the last good cycle.
    if (completed.open.size) this.tail = completed
    else this.lastCycle = completed
  }

  hear(hit, pad) {
    if (hit.type === 'cycle') {
      this.boundary(hit)
      return
    }
    if (hit.type === 'ended' && this.tail?.open.has(hit.gate)) {
      if (this.tail.hear(hit)) this.tail = null
      else if (!this.tail.open.size) {
        this.lastCycle = this.tail
        this.tail = null
      }
    } else if (this.cycle?.hear(hit, pad)) this.cycle = null

    // Stop waits only for the gates already in the manual take.
    if (!this.recording || (this.closing && hit.type !== 'ended')) return
    const error = this.draft.hear(hit, pad)
    if (error) this.cancel()
    else if (this.closing) this.finish()
    return error
  }

  file(cycle = null) {
    if (cycle) return midiFile(cycle.notes, this.channel, cycle.span)
    if (this.recording) throw Error('Stop MIDI capture first')
    return midiFile(this.clip, this.channel)
  }
}

function takeFor(session, rule) {
  const takes = session.state.takes
  if (!takes.has(rule.id)) {
    const used = new Set(session.p.mods.map((m) => m.channel))
    let channel = 2
    while (channel < 16 && used.has(channel)) ++channel
    takes.set(rule.id, new MidiTake(rule.channel || channel))
  }
  return takes.get(rule.id)
}

export { MidiTake, takeFor }
