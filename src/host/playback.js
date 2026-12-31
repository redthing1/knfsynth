import { recorder } from './capture.js'
import { changes } from '../editor/model/changes.js'
import { shapes } from '../knf/patch/catalog.js'

const drawings = new Set(Object.values(shapes).map(({ key }) => key))
const numericEdit = ({ value }) => Number.isFinite(value)

function listenTo(id = '', band = '', index = 0, cycle, strike) {
  const message = { type: 'listen', id, band, index }
  if (cycle) message.cycle = cycle
  if (strike) message.strike = strike
  return message
}

function previewEdit(edit) {
  if (numericEdit(edit)) return true
  return edit.key !== 'asset' && drawings.has(edit.key) && edit.value != null
}

// The editor describes gestures and notes once. Hosts supply the connection
// and decide which physical events need to wake a suspended audio device.
function playback(port, { update, error }) {
  const capture = recorder(port)
  let deliver,
    active,
    trial,
    latest,
    rev = 0,
    epoch = 0
  let focus = { type: 'focus', pad: '' },
    listen = listenTo()
  const expression = { pressure: 0, bend: 0, wheel: 0 }
  const control =
    (type) =>
    (value, external = false) => {
      expression[type] = value
      if (!external) post({ type, value })
    }
  function restore(all = false) {
    for (const [type, value] of Object.entries(expression)) if (all || value) post({ type, value })
  }
  const pending = new Map()
  const scope = new Float32Array(1024)
  function post(m) {
    deliver?.(m)
  }
  function receive(m) {
    if (m.type === 'capture') return capture.receive(m)
    if (m.type === 'error') {
      error(m.message)
      return
    }
    if (trial?.whole && m.type !== 'tick') return
    if (m.type === 'tick') {
      if (m.revision !== rev) return
      // an audition can reuse an id with a different engine and control layout.
      if (trial) m.preview = true
      latest = m
      if (m.count || m.peak > 0.0001) port.readScope?.(scope)
    }
    update(m)
  }
  function attach(sender) {
    deliver = sender
    if (!active) return
    if (trial) publishTrial()
    else {
      program(active.p, active.solo)
      post(listen)
    }
    post(focus)
    restore(true)
  }
  function detach() {
    capture.cancel()
    pending.clear()
    epoch++
    deliver = latest = null
  }
  async function send(m) {
    const token = epoch
    const owner = trial || active
    try {
      const opening = port.wake?.(m)
      if (opening) await opening
      if (token !== epoch) return
      const keyed = m.type === 'on' || m.type === 'keyPressure' || m.type === 'keyTuning'
      if (keyed && owner !== active && owner !== trial) return
      post(m)
    } catch (e) {
      error('Audio unavailable · ' + e.message)
    }
  }
  function flush() {
    if (!pending.size) return
    // hosts can check which takes are still in use before evicting cached samples.
    post({ type: 'panel', changes: [...pending.values()], patch: active?.p })
    pending.clear()
  }

  // input and output are taps on the same playing graph.
  function moveTap(before, after) {
    if (
      before.id !== after.id ||
      before.band !== after.band ||
      before.index !== after.index ||
      before.cycle !== after.cycle ||
      before.strike !== after.strike
    )
      post(after)
  }

  // a value comparison can run on the sounding patch. keep a way back
  // from each candidate even if it touches a different set of controls.
  function compare(next) {
    if (!next) {
      if (!trial.restore) return false
      post({ type: 'panel', audition: true, end: true, changes: trial.restore })
      moveTap(trial.listen, listen)
      return true
    }
    if (next.whole || trial?.whole || next.patch === trial?.patch) return false
    if (next.solo !== (trial ?? active).solo) return false

    const edits = changes(trial?.patch ?? active.p, next.patch)
    if (!edits?.every(previewEdit)) return false
    if (!trial || trial.restore) {
      if (!edits.every(numericEdit)) return false
      const restore = changes(next.patch, active.p)
      if (!restore?.every(numericEdit)) return false
      next.restore = restore
    }

    if (edits.length) post({ type: 'panel', changes: edits, audition: true, restore: next.restore })
    moveTap(trial?.listen ?? listen, next.listen)
    return true
  }

  function audition(p, { whole = false, monitor, band, index, solo = '' } = {}) {
    if (!active || (!trial && !p)) return
    flush()
    // a latched selection may carry a drawn cycle or captured strike.
    const keep = monitor === listen.id && band === listen.band && index === listen.index
    const tap = keep ? listen : listenTo(monitor, band, index)
    const next = p && { patch: p, whole, listen: tap, solo }
    const adjusted = deliver && compare(next)
    trial = next
    if (deliver && !adjusted) publishTrial()
  }

  function publishTrial() {
    const p = trial?.patch
    // a new connection has no saved graph to adjust yet.
    if (trial) delete trial.restore
    post({
      type: 'program',
      patch: p || active.p,
      audition: !!p,
      whole: trial?.whole,
      solo: p ? trial.solo : active.solo,
      revision: ++rev
    })
    post(trial?.listen ?? listen)
  }
  function program(
    p,
    solo = '',
    { restart = false, phases, edits, replace = false, pattern = false } = {}
  ) {
    // a delta needs the saved graph. a full program can replace the audition directly.
    const delta = !restart && !replace && (edits || pattern)
    if (trial && delta) audition(null)
    const restoreListen = trial || listen.cycle
    trial = null
    const changedSolo = active?.solo !== solo

    // edits keep the owner of a pending key. opening a new patch clears
    // the editor's held keys, so the old attack can no longer be released.
    if (!active || restart) active = {}
    active.p = p
    active.solo = solo
    if (restart || replace) {
      listen = listenTo()
    }
    if (!deliver) return
    if (delta) {
      if (edits) for (const change of edits) queue(change)
      flush()
      if (!edits) post({ type: 'phrase', patch: p })
      if (changedSolo) post({ type: 'solo', id: solo })
      return
    }
    pending.clear()
    post({ type: 'program', patch: p, solo, restart, phases, revision: ++rev })
    if (replace || (restoreListen && !restart)) post(listen)
    if (restart) restore()
  }
  function queue(change) {
    pending.set(change.scope + '.' + change.id + '.' + change.key, change)
  }
  function value(obj, key, val, local = '') {
    if (!deliver) return
    // coalesce linked controls in the same gesture without tying sound to repaint.
    if (!pending.size) queueMicrotask(flush)
    queue({ id: obj.id, key, value: val, scope: local })
  }
  function hit(note) {
    flush()
    return send({ ...note, type: 'on' })
  }
  return {
    capture,
    attach,
    detach,
    receive,
    flush,
    program,
    audition,
    value,
    hit,
    focus(pad, range) {
      if (focus.pad !== pad || focus.first !== range?.first || focus.last !== range?.last) {
        focus = { type: 'focus', pad }
        if (range) {
          focus.first = range.first
          focus.last = range.last
        }
        post(focus)
      }
    },
    keyPressure(id, value) {
      return send({ type: 'keyPressure', id, value })
    },
    keyTuning(id, value) {
      return send({ type: 'keyTuning', id, value })
    },
    off(id, cut) {
      if (port.started) send({ type: 'off', id, cut })
    },
    loop(play) {
      if (play || port.started) return send({ type: 'loop', play })
    },
    solo(id) {
      active.solo = id
      post({ type: 'solo', id })
    },
    comparePower(id = '', scope = '') {
      // complete a tap before asking the player to lift the temporary switch.
      flush()
      post({ type: 'comparePower', id, scope })
    },
    freeze(id, down) {
      post({ type: 'freeze', id, down })
    },
    listen(id, band, index, cycle, strike) {
      listen = listenTo(id, band, index, cycle, strike)
      post(listen)
    },
    stop() {
      epoch++
      post({ type: 'panic' })
    },
    release() {
      if (port.started) send({ type: 'release' })
    },
    pressure: control('pressure'),
    bend: control('bend'),
    wheel: control('wheel'),
    get info() {
      return latest
    },

    get scope() {
      return scope
    },
    get mode() {
      return port.mode
    },
    get running() {
      return port.running
    },
    get sampleRate() {
      return port.sampleRate
    }
  }
}

export { playback }
