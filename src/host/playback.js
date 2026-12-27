;(function (M) {
  'use strict'
  // The editor describes gestures and notes once. Hosts supply the connection
  // and decide which physical events need to wake a suspended audio device.
  function playback(port, { update, error }) {
    let deliver,
      active,
      trial,
      latest,
      rev = 0,
      epoch = 0
    let focus = '',
      listen = { type: 'listen', id: '', band: '' },
      pressure = 0,
      bend = 0
    const pending = new Map()
    const scope = new Float32Array(1024)
    function post(m) {
      deliver?.(m)
    }
    function receive(m) {
      if (m.type === 'error') {
        error(m.message)
        return
      }
      if (trial?.whole && m.type !== 'tick') return
      if (m.type === 'tick') {
        if (m.revision !== rev) return
        // a whole replacement can reuse module IDs for different roles.
        if (trial?.whole) m.preview = true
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
      post({ type: 'focus', pad: focus })
      post({ type: 'pressure', value: pressure })
      post({ type: 'bend', value: bend })
    }
    function detach() {
      pending.clear()
      epoch++
      deliver = latest = null
    }
    async function send(m) {
      const token = epoch
      const sound = trial
      try {
        const opening = port.wake?.()
        if (opening) await opening
        if (token !== epoch || (m.type === 'on' && sound && sound !== trial)) return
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
    // an audition is a temporary graph over the same keys and transport.
    // the document and its listening controls still belong to the editor.
    function audition(p, whole = false) {
      if (!active || (!trial && !p)) return
      flush()
      trial = p && { patch: p, whole }
      if (deliver) publishTrial()
    }
    function publishTrial() {
      const p = trial?.patch
      post({
        type: 'program',
        patch: p || active.p,
        audition: !!p,
        whole: trial?.whole,
        solo: p ? '' : active.solo,
        revision: ++rev
      })
      post(p ? { type: 'listen', id: '', band: '' } : listen)
    }
    function program(
      p,
      solo = '',
      { restart = false, phases, edits, replace = false, pattern = false } = {}
    ) {
      // accepting the candidate hands off directly, without a block of the original.
      if (!restart && !replace && trial) audition(null)
      trial = null
      const changedSolo = active?.solo !== solo
      active = { p, solo }
      if (restart || replace) {
        listen = { type: 'listen', id: '', band: '' }
      }
      if (!deliver) return
      if ((edits || pattern) && !restart && !replace) {
        if (edits) for (const change of edits) queue(change)
        flush()
        if (!edits) post({ type: 'phrase', patch: p })
        if (changedSolo) post({ type: 'solo', id: solo })
        return
      }
      pending.clear()
      post({ type: 'program', patch: p, solo, restart, phases, revision: ++rev })
      if (replace) post(listen)
      if (restart && pressure) post({ type: 'pressure', value: pressure })
      if (restart && bend) post({ type: 'bend', value: bend })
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
      attach,
      detach,
      receive,
      flush,
      program,
      audition,
      value,
      hit,
      focus(pad) {
        if (focus !== pad) {
          focus = pad
          post({ type: 'focus', pad })
        }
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
      listen(id, band = '') {
        listen = { type: 'listen', id, band }
        post(listen)
      },
      stop() {
        epoch++
        post({ type: 'panic' })
      },
      release() {
        if (port.started) send({ type: 'release' })
      },
      pressure(value) {
        pressure = value
        post({ type: 'pressure', value })
      },
      bend(value) {
        bend = value
        post({ type: 'bend', value })
      },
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
  M.playback = playback
})(KNF.Instruments)
