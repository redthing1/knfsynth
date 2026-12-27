;(function (M, U) {
  'use strict'
  const { get, param, refresh, $, $$, say, historyButtons, showParam } = U
  const views = M.recall.layouts
  U.playing = false
  U.layout = views[0]
  let previousStep = -1,
    ticking = false,
    lastHit

  function notify(type, object) {
    if (!U.s) return
    const s = U.s
    if (type === 'history' || type === 'structure' || type === 'settle') U.audio.commit?.()
    if (type === 'history') {
      historyButtons()
      if (object.tuned) U.showPattern()
      return
    }
    if (type === 'structure') {
      if (object.pattern) {
        historyButtons()
        U.showPattern()
        U.audio.program(s.p, s.solo, object)
        return
      }
      if (object.replace) U.documents.reframe(object.replace)
      if (
        s.monitor &&
        (!get(s.monitor) ||
          (s.band === 'high' && get(s.monitor).kind !== 'wave') ||
          (s.band === 'group' && get(s.monitor).kind !== 'bank'))
      )
        U.listen('')
      // settle pins and module selections before the host takes its snapshot.
      if (!object.swapped || !U.swapEditor(object.swapped)) draw()
      if (object.swapped) U.open(object.swapped)
      U.navigate()
      U.audio.program(s.p, s.solo, object)
      if (object.rewind && U.playing) U.audio.loop(true)
      return
    }
    if (type === 'shape') {
      U.audio.value(object.node, object.key, object.value, object.scope)
      refresh()
      return
    }
    const ctl = object
    const m = ctl.node,
      k = ctl.key,
      scope = s.scopeFor(m)
    U.audio.value(m, k, scope && !s.has(m, k) ? null : ctl.value, scope)
    showParam(ctl)
    if (k === 'clock' && (m.kind === 'bank' || m.kind === 'field')) U.workspace()
    refresh()
  }
  function draw() {
    const s = U.s,
      v = U.v
    if (s.kit && s.group.length === 0) {
      s.select(s.p.pads[0].id)
    }
    if (s.kit && v.aux === 'Keys') v.aux = 'Kit'
    if (!s.kit && v.aux === 'Kit') v.aux = 'Keys'
    U.audio.focus(s.pad)
    $('#instrument').dataset.instrument = s.p.device
    U.renderTop()
    U.sidebar()
    U.workspace()
    U.lower()
    U.renderPlay()
    refresh()
  }
  function interruptTakes(reason) {
    U.s.state.passes.clear()
    for (const take of U.s.state.takes.values()) {
      if (take.recording) U.say('MIDI capture interrupted · ' + reason)
      take.cancel()
    }
  }

  function update(info) {
    if (info.type === 'interrupted') return interruptTakes('fewer simultaneous notes may help')
    if (info.type === 'generated' || info.type === 'ended') {
      const { takes, passes } = U.s.state
      const error = takes.get(info.rule)?.hear(info, get(info.pad))
      if (error) U.say(error)
      if (info.type === 'generated') M.repeat.hear(passes, get(info.rule), info)
      U.sleeping = false
      return
    }
    if (info.type === 'strike') {
      if (info.rule) {
        M.repeat.hear(U.s.state.passes, get(info.rule), info)
        U.sleeping = false
      }
      U.firing(info)
      return
    }
    lastHit = info
    if (ticking) return
    ticking = true
    requestAnimationFrame(() => {
      ticking = false
      const m = lastHit
      const level = $('#meter')
      if (level) {
        level.style.width = M.clamp(1 + (20 * Math.log10(m.peak || 0.00001)) / 54) * 100 + '%'
        level.classList.toggle('over', m.peak > 0.72)
      }
      if (m.step !== previousStep || !m.playing) {
        if (previousStep !== m.step) {
          for (const n of $$('.playing')) n.classList.remove('playing')
          for (const n of $$('[data-step="' + m.step + '"]')) n.classList.add('playing')
        }
        previousStep = m.step
      }
      if (m.preview) return
      const idle = !m.count && m.peak < 0.00001 && !Object.keys(m.steps).length
      if (idle && U.sleeping) return
      U.sleeping = idle
      U.animate(m)
    })
  }
  function listen() {
    U.resizeSurface()
    $('#editors').addEventListener(
      'scroll',
      (e) => {
        U.v.scroll[e.currentTarget.dataset.layout] = e.currentTarget.scrollTop
      },
      { passive: true }
    )
    $('#instrument').addEventListener('pointerover', (e) => {
      const dest = e.target.closest('[data-target]')
      if (dest) {
        const [to, key] = dest.dataset.target.split('.')
        U.hover = { to, key }
      }
      const field = e.target.closest('[data-control]')
      if (!field || U.s.pending || $('[data-active]')) return
      const [id, k] = field.dataset.control.split('.'),
        m = get(id)
      if (m && M.spec(U.s.p, m, k)) showParam(param(m, k))
    })
    $('#instrument').addEventListener('pointerdown', U.dragSource)
    $('#editors').addEventListener(
      'pointerdown',
      (e) => {
        if (e.target.closest('[data-solo],[data-tap],[data-keep]')) return
        const id = e.target.closest('[data-module]')?.dataset.module
        if (id && M.targetTypes.has(get(id)?.kind)) U.highlight(id)
      },
      true
    )
    $('#instrument').addEventListener('pointerdown', (e) => {
      if ($('#work.show-map') && !e.target.closest('#map,#show-map,dialog')) U.toggleMap(false)
    })
    $('#instrument').addEventListener(
      'wheel',
      (e) => {
        if (
          e.defaultPrevented ||
          e.ctrlKey ||
          e.metaKey ||
          Math.abs(e.deltaY) <= Math.abs(e.deltaX)
        )
          return
        const lane = e.target.closest(
          '.source-palette,.desk-chain,.trigger-bank,.strip-rail,.motions,.kit-mixer,.repeat-targets,.repeat-scroll'
        )
        if (!lane || lane.scrollWidth <= lane.clientWidth) return
        lane.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 18 : 1)
        e.preventDefault()
      },
      { passive: false }
    )
    U.pressure.watch((m) => U.audio.pressure(m.value / 127))
    window.addEventListener('keydown', (e) => {
      if ($('dialog[open]') || e.defaultPrevented || e.target.closest('input,textarea')) return
      const k = e.key.toLowerCase()
      if (e.ctrlKey || e.metaKey) {
        if (k === 'z' && !U.s.pending) {
          e.preventDefault()
          U.s.undo(e.shiftKey)
        }
        if (k === 's') {
          e.preventDefault()
          U.documents.save(e.shiftKey)
        }
        return
      }
      if (e.altKey || e.repeat) return
      if ($('[data-active]') && ['v', '?', 'z', 'x', '1', '2', '3', '4', 'q'].includes(k)) return
      if (k === 'q' && !U.s.pending) {
        e.preventDefault()
        U.keep(
          ($('[data-control]:hover') || document.activeElement?.closest('[data-control]'))?.dataset
            .control
        )
        return
      }
      if (k === 'v') {
        e.preventDefault()
        U.peek(true)
        return
      }
      if (k === 'escape') {
        if (!$('[data-active]')) {
          U.listen('')
          U.stop()
        }
        return
      }
      if (k === ' ') {
        e.preventDefault()
        U.setLoop(!U.playing)
        return
      }
      if (k === '?') {
        e.preventDefault()
        U.help()
        return
      }
      if (k === 'z' || k === 'x') {
        U.shiftOct(k === 'z' ? -1 : 1)
        return
      }
      if (views[+k - 1]) {
        U.setView(views[+k - 1])
        return
      }
      if (U.keys.includes(k) || U.pads.includes(k)) {
        e.preventDefault()
        U.keyboardHit(k, true, e.shiftKey)
      }
    })
    window.addEventListener('keyup', (e) => {
      if (e.key.toLowerCase() === 'v') U.peek(false)
      U.keyboardHit(e.key.toLowerCase(), false)
    })
    const raise = (e) => U.raiseFinger(e.pointerId)
    window.addEventListener('pointerup', raise, true)
    window.addEventListener('pointercancel', raise, true)
    window.addEventListener('blur', () => {
      U.peek(false)
      U.audio.release()
      U.clearKeys()
    })
    window.addEventListener('pagehide', () => U.host.leave?.())
  }

  // the host has lifted virtual keys. leave the open sound and its history in place.
  function dismissPreview() {
    interruptTakes('editor was hidden')
    U.endAudition()
    U.peek(false)
    U.clearKeys()
    U.setLoop(false)
    U.setSolo('')
    U.pressure.set(0, true)
    U.audio.bend(0)
  }

  Object.assign(U, { notify, draw, dismissPreview })
  U.start = (host) => {
    U.host = host
    U.audio = host.audio({ update, error: say })
    U.midiInput = host.midi?.(U.input)
    listen()
    host.navigation.subscribe(U.documents.go)
  }
})(KNF.Instruments, KNF.Instruments.UI)
