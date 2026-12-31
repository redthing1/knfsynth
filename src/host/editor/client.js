import { library } from '../../editor/model/library.js'
import { media } from '../../editor/model/material.js'
import { hostField } from '../../editor/model/automation.js'
import { recall } from '../../editor/workspace/recall.js'
import { commands, nodeNumber } from '../commands.js'
import { waves } from './waves.js'
import { monitor } from '../monitor.js'
import { playback } from '../playback.js'
import { nodeIds } from '../../knf/patch/catalog.js'

// A factory sound opened by the host should occupy its usual place in the browser.
function slotFor(sound) {
  for (const entry of library.values()) {
    if (entry.bank !== 'Factory' || entry.ingredients[0].name !== sound.patch.name) continue
    if (JSON.stringify(entry.open()) === JSON.stringify(sound)) return entry.key
  }
  return 'instance'
}

// Only this adapter knows which edits the native session needs to persist.
// The device, transport and sounding voices continue to belong to the host.
function client(ui, send) {
  const port = { mode: 'Native', canKeep: true, sampleRate: 0, running: false, started: true }
  const encode = commands()
  const tables = waves()
  let audio, meters, revision, published, host, samples, waiting, follow
  let loading, pending, savedView
  let save = false

  function bindings() {
    const s = ui.editor.session
    const lanes = (s.p.automation || []).map((path) => [path, s.byId.get(hostField(path).id)?.name])
    return JSON.stringify([s.active, lanes])
  }

  function view() {
    const { session, view, layout } = ui.editor
    return recall.capture(session, view, layout)
  }

  function snapshot() {
    const state = view()
    savedView = JSON.stringify(state)
    return media.snapshot(ui.editor.session, state)
  }

  function rememberView() {
    if (loading || pending || !ui.editor.session) return
    const next = JSON.stringify(view())
    if (next === savedView) return
    savedView = next
    // navigation leaves the poll for incoming host controls valid.
    send(`{"type":"view","state":${next}}`)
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
    send(tables.encode(message))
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
      if (follow?.length && !cmd.restart)
        cmd.follow = follow.map(([id, key]) => [nodeNumber(id), key])
      samples = prepare(cmd, snapshot())
    } else if (loading) {
      // drawing the new kit can select a pad before the host knows it opened.
      if (cmd.type === 'focus') loading.focus = cmd
      return
    }
    if (cmd.type === 'panel' && input.audition) {
      if (input.end) return post({ type: 'audition' })
      const trial = { type: 'audition', changes: cmd.changes }
      if (input.restore) trial.restore = encode({ type: 'panel', changes: input.restore }).changes
      return post(trial)
    }
    if (cmd.type === 'panel' && cmd.changes.some((x) => x.key === 'asset')) {
      audio.program(ui.editor.session.p, ui.editor.session.solo)
      return
    }
    post(cmd)
  }

  function remember() {
    const file = snapshot()
    if (bindings() !== published || material(file) !== samples) {
      audio.program(ui.editor.session.p, ui.editor.session.solo)
    } else {
      delete file.recordings
      post({ type: 'remember', file })
    }
  }

  function commit(unchanged) {
    if (loading) return

    // undo already knows which controls the edit left alone. the host
    // may have written those controls since the last editor poll.
    follow = unchanged
    save = true
    if (pending) return

    // a host load can replace the document before this gesture finishes.
    const session = ui.editor.session
    pending = session
    queueMicrotask(() => {
      if (pending !== session) return
      pending = undefined
      audio.flush()
      send('finish')
      if (save) remember()
      save = false
      follow = undefined
    })
  }

  function connect(events) {
    port.capture = (id, samples, recent, held) =>
      send(
        JSON.stringify({
          type: 'capture',
          id,
          rate: samples && Math.round(port.sampleRate),
          recent,
          held: nodeNumber(held)
        })
      )
    audio = playback(port, events)
    meters = monitor(nodeIds, audio.receive)
    audio.commit = commit
    audio.attach(deliver)
    return audio
  }

  function open(data) {
    const loaded = media.open(data.file)
    tables.open(data.file, data.waveCount)
    const same = data.file.recordings?.every((row) => {
      const existing = media.rows.get(row.id)
      return existing?.pcm === row.pcm && existing.rate === row.rate && existing.name === row.name
    })
    samples = same === false ? null : material(data.file)

    pending = follow = undefined
    host.device = data.switchable ? undefined : loaded.patch.device
    ui.editor.documents.load(slotFor(loaded), loaded)
    savedView = JSON.stringify(view())
    if (data.replacement) send('opened ' + data.replacement)
  }

  function receive(data) {
    const request = waiting
    waiting = null
    port.sampleRate = data.rate
    port.running = data.rate > 0
    if (data.file || data.clearPreview || !port.running) audio.capture.cancel()
    else if (data.capture) audio.capture.receive(data.capture)
    if (data.file || data.clearPreview) {
      loading = {}
      try {
        if (data.clearPreview && ui.editor.session) ui.dismissPreview()
        if (data.file) open(data)
        if (loading.focus) post(loading.focus)
      } finally {
        loading = undefined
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
    if (data.status) {
      const tick = meters.status(data.status, 0, revision)
      if (data.spectrum) tick.spectrum = { ...data.spectrum, id: meters.name(data.spectrum.id) }
      audio.receive(tick)
    }
  }

  function poll() {
    // the ready message already requested the first document.
    if (waiting || !ui.editor.session) return
    waiting = { side: ui.editor.session.state, stale: false }
    send('poll')
  }

  host = { audio: connect, receive, poll, rememberView }
  return host
}

export { client }
