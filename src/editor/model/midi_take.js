;(function (M) {
  'use strict'

  // takes are local to a comparison side. an unsuccessful recording leaves
  // the last complete one available for export.
  class MidiTake {
    constructor(channel) {
      this.channel = channel
      this.clip = []
      this.draft = null
      this.open = new Map()
    }

    get recording() {
      return this.draft !== null
    }
    get count() {
      return (this.draft || this.clip).length
    }
    begin() {
      this.draft = []
      this.open.clear()
      this.closing = false
      this.origin = null
      this.latest = 0
    }
    cancel() {
      this.draft = null
      this.open.clear()
      this.closing = false
    }
    finish() {
      if (!this.recording) return
      if (this.open.size) {
        this.closing = true
        return
      }
      if (this.draft.length) this.clip = this.draft
      this.cancel()
    }

    // a new attack after Stop belongs to the next take. a release can still
    // complete a tie that was sounding when the player pressed Stop.
    hear(hit, pad) {
      if (!this.recording) return
      if (hit.beat < this.latest) {
        this.cancel()
        return 'The clock reset during MIDI capture'
      }
      this.latest = hit.beat
      if (hit.type === 'ended') {
        const note = this.open.get(hit.gate)
        if (!note) return
        note.end = hit.beat - this.origin
        this.open.delete(hit.gate)
        if (this.closing) this.finish()
        return
      }
      if (this.closing) return
      if (this.draft.length >= 16384 || this.open.has(hit.gate) || (hit.pad && !pad)) {
        this.cancel()
        return 'MIDI capture interrupted · try a shorter take'
      }
      this.origin ??= hit.beat
      const alternate = pad && hit.v <= pad.altMax
      const note = {
        key: pad ? pad.key : hit.key,
        velocity: hit.v,
        start: hit.beat - this.origin,
        changed: !!pad && (hit.root !== hit.key || hit.alt !== alternate)
      }
      this.draft.push(note)
      this.open.set(hit.gate, note)
    }

    file() {
      if (this.recording) throw Error('Stop MIDI capture first')
      return M.midiFile(this.clip, this.channel)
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

  M.MidiTake = MidiTake
  M.takeFor = takeFor
})(KNF.Instruments)
