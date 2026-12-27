import { media } from '../../editor/model/material.js'
import { recall } from '../../editor/workspace/recall.js'
import { commands } from '../commands.js'
import { monitor } from '../monitor.js'
import { playback } from '../playback.js'
import { nodeIds } from '../../knf/patch/catalog.js'

// Only this adapter knows which edits the native session needs to persist.
// The device, transport and sounding voices continue to belong to the host.
function client(ui, send) {
  const port = { mode: 'Native', sampleRate: 0, running: false, started: true }
  const encode = commands()
  let audio, meters, revision, published, host, samples, waiting
  let loading = false,
    pending = false,
    save = false

  function bindings() {
    const s = ui.editor.session
    const lanes = (s.p.automation || []).map((id) => [id, s.byId.get(id)?.name])
    return JSON.stringify([s.active, lanes])
  }

  function snapshot() {
    return media.snapshot(
      ui.editor.session,
      recall.capture(ui.editor.session, ui.editor.view, ui.editor.layout)
    )
  }

  // Rows are immutable in the editor's pool. A file opening with a
  // conflicting ID is remapped by media.open before we take a snapshot.
  const material = (file) =>
    (file.recordings || [])
      .map((row) => row.id)
      .sort()
      .join(',')

  function post(message) {
    if (waiting) waiting.stale = true
    send(JSON.stringify(message))
  }

  function prepare(cmd, file) {
    cmd.file = file
    const next = material(file)
    if (!cmd.restart && next === samples) {
      delete file.recordings
      cmd.reuse = true
    }
    return next
  }

  function deliver(input) {
    const cmd = encode(input)
    if (!cmd) return
    if (cmd.type === 'program') {
      revision = cmd.revision
      if ('audition' in input) {
        if (loading) return
        const trial = { type: 'audition' }
        if (input.whole) trial.whole = true
        if (input.audition)
          prepare(trial, { ...cmd.patch, recordings: media.recordings(cmd.patch) })
        post(trial)
        return post({ type: 'solo', id: cmd.solo })
      }
      published = bindings()
      save = false
      if (loading) return
      delete cmd.patch
      samples = prepare(cmd, snapshot())
    } else if (loading && cmd.type !== 'focus') return
    if (cmd.type === 'panel' && cmd.changes.some((x) => x.kind === 'take')) {
      audio.program(ui.editor.session.p, ui.editor.session.solo)
      return
    }
    post(cmd)
  }

  function commit() {
    save = true
    if (pending) return
    pending = true
    // history and structure can be reported by the same operation.
    queueMicrotask(() => {
      pending = false
      audio.flush()
      send('finish')
      if (!save) return
      save = false
      const file = snapshot()
      if (bindings() !== published || material(file) !== samples) {
        audio.program(ui.editor.session.p, ui.editor.session.solo)
      } else {
        delete file.recordings
        post({ type: 'remember', file })
      }
    })
  }

  function connect(events) {
    audio = playback(port, events)
    meters = monitor(nodeIds, audio.receive)
    audio.commit = commit
    audio.attach(deliver)
    return audio
  }

  function open(data) {
    const loaded = media.open(data.file)
    const same = data.file.recordings?.every((row) => {
      const existing = media.rows.get(row.id)
      return existing?.pcm === row.pcm && existing.rate === row.rate && existing.name === row.name
    })
    samples = same === false ? null : material(data.file)
    host.device = data.switchable ? undefined : loaded.patch.device
    ui.editor.documents.load('instance', loaded)
  }

  function receive(data) {
    const request = waiting
    waiting = null
    port.sampleRate = data.rate
    port.running = data.rate > 0
    if (data.file || data.clearPreview) {
      loading = true
      try {
        if (data.clearPreview && ui.editor.session) ui.dismissPreview()
        if (data.file) open(data)
      } finally {
        loading = false
      }
    }

    // the host sends each strike once. a gate release can outlive
    // its control snapshot, but only on the side that played it.
    if (!data.file && request && request.side !== ui.editor.session?.state) return
    if (data.strikes) meters.strikes(data.strikes)
    if (!data.file && request?.stale) return

    let redraw = false
    for (const [id, key, value] of data.values)
      if (ui.editor.session.reflect(meters.name(id), key, value)) redraw = true
    if (redraw) ui.refresh()
    if (data.scope) audio.scope.set(data.scope)
    if (data.status) audio.receive(meters.status(data.status, 0, revision))
  }

  function poll() {
    if (waiting) return
    waiting = { side: ui.editor.session?.state, stale: false }
    send('poll')
  }

  host = { audio: connect, receive, poll }
  return host
}

export { client }
