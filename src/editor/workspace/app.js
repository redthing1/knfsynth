import { compareHovered } from '../fabric/choice_hold.js'
import { installControls } from '../fabric/controls.js'
import { $, $$ } from '../fabric/elements.js'
import { preferences } from './preferences.js'
import { contextMenus } from './context_menu.js'
import { clamp, spec, audioTypes } from '../model/patch.js'
import { needsPreparation } from '../model/changes.js'
import { rememberStarts } from '../model/starts.js'
import { meterFrame } from '../model/levels.js'
import { takeFor } from '../model/midi_take.js'
import { repeat } from '../model/repeat.js'
import { traceAssignments } from './assignments.js'
import { prepareSelection } from './desk/selection.js'
import { dragNode } from './drag.js'
import { lower, peek, refreshSources } from '../panels/modulation.js'
import { together } from '../panels/together.js'
import { routeDetail } from '../panels/route_detail.js'
import { showPattern } from '../panels/pattern.js'
import {
  renderPlay,
  firing,
  stop,
  setLoop,
  shiftKeys,
  keys,
  pads,
  keyboardHit,
  raiseFinger,
  clearKeys,
  input
} from '../panels/play.js'
import { keep, learnMacro } from './strip.js'
import { cancelCapture, captureKey } from './capture.js'
import { auditionFrame, endAudition } from './audition.js'
import { get, param, editor, pressure, wheel } from './context.js'
import { createDocuments } from './documents.js'
import { save, openFile, installFileDrop } from './files.js'
import { browse } from '../library/browser.js'
import { reveal, toggleMap, selected, markFocus, restoreFocus } from './focus.js'
import { shortcuts } from './settings.js'
import { swapEditor, workspace, context } from './layout.js'
import { syncPath } from './path/map.js'
import { sidebar } from './path/sidebar.js'
import {
  listen as viewListen,
  setSolo,
  syncGroupSolo,
  validateMonitor,
  updateDrawingListen,
  listenAlong,
  cancelListen
} from './listening.js'
import { levels } from './level_match.js'
import {
  paintControls,
  refresh,
  animate,
  advanceCursors,
  controllersChanged,
  focusMeters
} from './live.js'
import { say } from './messages.js'
import { closeDrawing, open, highlight, returnFromVisit, setView } from './navigation.js'
import { interruptTakes, dismissPreview as resetPreview } from './preview.js'
import { showParam } from './readout.js'
import { recall } from './recall.js'
import { resizeSurface } from './resize.js'
import { changeHistory, historyButtons, monitorLabel, renderTop } from './toolbar.js'

const views = recall.layouts

let previousStep = -1,
  hostBpm,
  ticking = false,
  lastHit

function notify(type, object) {
  if (!editor.session) return
  const s = editor.session
  if (type === 'history' || type === 'structure' || type === 'settle')
    editor.audio.commit?.(object?.follow)
  if (type === 'history' || type === 'settle') routeDetail.updateMove()
  if (type === 'history') {
    markFocus(object.before)
    learnMacro(object.before)
    historyButtons()
    if (object.tuned) showPattern()
    return
  }
  if (type === 'structure') {
    if (object.pattern) {
      historyButtons()
      showPattern()
      editor.audio.program(s.p, s.solo, object)
      return
    }
    if (object.replace) {
      routeDetail.close()
      editor.documents.reframe(object.replace)
    }
    if (object.previous) restoreFocus(object.previous)
    validateMonitor()
    // settle pins and module selections before the host takes its snapshot.
    if (!object.swapped || !swapEditor(object.swapped)) draw()
    else routeDetail.redraw()
    if (object.swapped) open(object.swapped)
    editor.documents.navigate()
    editor.audio.program(s.p, s.solo, object)
    if (object.rewind && editor.playing) editor.audio.loop(true)
    return
  }
  if (type === 'shape') {
    editor.view.strokeFocus.select(s, object.node, object.key)
    editor.audio.value(object.node, object.key, object.value, object.scope)
    if (object.key === 'cycles') updateDrawingListen(object.node)
    refresh()
    return
  }
  const ctl = object
  const m = ctl.node,
    k = ctl.key,
    scope = s.scopeFor(m)
  if (needsPreparation(k)) {
    validateMonitor()
    editor.audio.program(s.p, s.solo)
    refreshSources()
  } else editor.audio.value(m, k, scope && !s.has(m, k) ? null : ctl.value, scope)
  if (k === 'unison' && s.band === 'member') validateMonitor()
  editor.view.strokeFocus.select(s, m, k)
  showParam(ctl)
  // changing to sync bypasses the driver's audio path on both ends of the wire.
  if (m.kind === 'wire' && k === 'link') {
    sidebar()
    showEditors()
  } else if (
    (k === 'clock' && ['bank', 'field', 'take', 'contact', 'receive'].includes(m.kind)) ||
    (m.kind === 'take' && k === 'gate') ||
    (m.kind === 'bank' && k === 'window')
  )
    showEditors()
  refresh()
}

function prepareView() {
  together.refreshGroup()
  syncGroupSolo()
  prepareSelection()
  updateDrawingListen()
}

function showEditors() {
  prepareView()
  workspace()
}

function draw(options) {
  const s = editor.session,
    v = editor.view
  if (v.routeBack && v.routeBack.side !== s.active) v.routeBack = null
  if (s.kit && s.group.length === 0) {
    s.select(s.p.pads[0].id)
  }
  if (s.kit && v.aux === 'Keys') v.aux = 'Kit'
  if (!s.kit && v.aux === 'Kit') v.aux = 'Keys'
  $('#instrument').dataset.instrument = s.p.device
  prepareView()
  renderTop()
  sidebar()
  if (options?.keepEditors) context()
  else workspace()
  lower()
  renderPlay()
  routeDetail.redraw()
  refresh()
}

function update(info) {
  if (info.type === 'interrupted')
    return interruptTakes(editor.session, say, 'fewer simultaneous notes may help')
  if (info.type === 'generated' || info.type === 'ended' || info.type === 'cycle') {
    const rule = get(info.rule)
    if (rule?.kind !== 'repeat') return
    const error = takeFor(editor.session, rule).hear(info, get(info.pad))
    if (error) say(error)
    if (info.type !== 'ended') repeat.hear(editor.session.state.passes, rule, info)
    editor.sleeping = false
    return
  }
  if (info.type === 'strike') {
    captureKey(info.key)
    if (info.rule) {
      repeat.hear(editor.session.state.passes, get(info.rule), info)
      editor.sleeping = false
    }
    firing(info)
    return
  }
  rememberStarts(editor.session, info)
  levels.hear(editor.session, info)
  lastHit = meterFrame(lastHit, info)
  scheduleFrame()
}

function scheduleFrame() {
  if (ticking) return
  ticking = true
  requestAnimationFrame((time) => {
    ticking = false
    if (lastHit) {
      const info = lastHit
      lastHit = null
      paintMeters(info, time)
    }
    if (advanceCursors(time)) scheduleFrame()
  })
}

function paintMeters(m, time) {
  const level = $('#meter')
  if (level) {
    level.style.width = clamp(1 + (20 * Math.log10(m.peak || 0.00001)) / 54) * 100 + '%'
    level.classList.toggle('over', m.peak > 0.72)
  }
  if (m.step !== previousStep || !m.playing) {
    if (previousStep !== m.step) {
      for (const n of $$('.playing')) n.classList.remove('playing')
      for (const n of $$('[data-step="' + m.step + '"]')) n.classList.add('playing')
    }
    previousStep = m.step
  }
  if (m.preview) {
    m = auditionFrame(m)
    if (!m) return
  }
  if (editor.audio.mode === 'Native' && m.x) {
    if (!wheel.editing) wheel.set(m.x.wheel * 127, true)
    if (!pressure.editing) pressure.set(m.x.pressure * 127, true)
  }
  const idle = !m.spectrum && !m.count && m.peak < 0.00001 && !Object.keys(m.steps).length
  if (idle && editor.sleeping && m.hostBpm === hostBpm) return
  hostBpm = m.hostBpm
  editor.sleeping = idle
  animate(m, time)
}

function listen() {
  document.addEventListener('visibilitychange', focusMeters)
  installFileDrop(window)
  resizeSurface(selected)
  contextMenus($('#instrument'))
  window.addEventListener(
    'keydown',
    (e) => {
      if (!editor.session?.pending) compareHovered(e)
    },
    true
  )
  traceAssignments($('#instrument'))
  $('#editors').addEventListener(
    'scroll',
    (e) => {
      const { layout } = e.currentTarget.dataset
      if (layout === 'Desk') editor.view.desk.current.scroll = e.currentTarget.scrollTop
      else editor.view.scroll[layout] = e.currentTarget.scrollTop
    },
    { passive: true }
  )
  function describe(e) {
    const dest = e.target.closest('[data-target]')
    if (dest) {
      const [to, key] = dest.dataset.target.split('.')
      editor.hover = { to, key }
    }
    const field = e.target.closest('[data-control]')
    if (!field || editor.session.pending || $('[data-active]')) return
    const [id, k] = field.dataset.control.split('.'),
      m = get(id)
    if (m && spec(editor.session.p, m, k)) showParam(param(m, k))
  }

  // keep the comparison stable when crossing a dial on the way to the audition keys.
  function selectField(e) {
    if (!editor.session?.kit) return
    const path = e.target.closest('[data-control]')?.dataset.control
    if (!path) return
    const [id, key] = path.split('.')
    if (editor.view.strokeFocus.select(editor.session, get(id), key)) refresh()
  }

  $('#instrument').addEventListener('pointerdown', selectField, true)
  $('#instrument').addEventListener('focusin', selectField)
  $('#instrument').addEventListener('pointerover', describe)
  $('#instrument').addEventListener('focusin', describe)
  $('#instrument').addEventListener('pointerdown', dragNode)
  $('#editors').addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== 0 || e.ctrlKey) return
      if (
        e.target.closest(
          '[data-solo],[data-tap],[data-keep],[data-insert],.layer-keys,.path-name,.feed-from,.send-origin,.add-insert,.capture-output,.spectrum-button,.spectrum-history'
        )
      )
        return
      const row = e.target.closest('[data-module],[data-feed],[data-lane]')?.dataset
      const id = row?.feed || row?.lane || row?.module
      if (id && (audioTypes.has(get(id)?.kind) || editor.view.together?.ids.includes(id)))
        highlight(id, e.target.closest('[data-paths]'))
    },
    true
  )
  $('#instrument').addEventListener('pointerdown', (e) => {
    if ($('#work.show-map') && !e.target.closest('#map,#show-map,dialog')) toggleMap(false)
  })
  $('#instrument').addEventListener(
    'wheel',
    (e) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX))
        return
      const lane = e.target.closest(
        '.source-palette,.desk-chain,.trigger-bank,.strip-rail,.motion-outputs,.motions,.kit-mixer,.repeat-targets,.repeat-scroll'
      )
      if (!lane || lane.scrollWidth <= lane.clientWidth) return
      lane.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 18 : 1)
      e.preventDefault()
    },
    { passive: false }
  )
  wheel.onValue((m, external) => editor.audio.wheel(m.value / 127, external))
  pressure.onValue((m, external) => editor.audio.pressure(m.value / 127, external))
  wheel.onValue(controllersChanged)
  pressure.onValue(controllersChanged)
  window.addEventListener('keydown', (e) => {
    if ($('dialog[open]') || e.defaultPrevented || e.target.closest('input,textarea')) return
    const k = e.key.toLowerCase()
    if (e.ctrlKey || e.metaKey) {
      if (k === 'z' && !editor.session.pending) {
        e.preventDefault()
        changeHistory(() => editor.session.undo(e.shiftKey))
      }
      if (k === 'o' && !editor.session.pending) {
        e.preventDefault()
        openFile()
      }
      if (k === 's') {
        e.preventDefault()
        save(e.shiftKey)
      }
      return
    }
    if (e.altKey || e.repeat) return
    if ($('[data-active]') && (['v', 'm', '?', 'z', 'x', 'q'].includes(k) || views[+k - 1])) return
    if (k === '/' || k === '[' || k === ']') {
      e.preventDefault()
      if (!editor.session.pending && !$('[data-active]')) {
        if (k === '/') browse('open')
        else editor.documents.cycle(k === '[' ? -1 : 1)
      }
      return
    }
    if (k === 'q' && !editor.session.pending) {
      e.preventDefault()
      keep(
        ($('[data-control]:hover') || document.activeElement?.closest('[data-control]'))?.dataset
          .control
      )
      return
    }
    if (k === 'm' && !editor.session.pending) {
      e.preventDefault()
      listenAlong(e.shiftKey)
      return
    }
    if (k === 'v') {
      e.preventDefault()
      peek(true)
      return
    }
    if (k === 'escape') {
      if (cancelListen()) return
      if (!$('[data-active]')) {
        if (routeDetail.escape()) return
        if (editor.view.drawingId) return closeDrawing()
        if (editor.view.together) return together.back()
        if (editor.view.visit) return returnFromVisit()
        viewListen('')
        stop()
      }
      return
    }
    if (k === ' ') {
      e.preventDefault()
      setLoop(!editor.playing)
      return
    }
    if (k === '?') {
      e.preventDefault()
      shortcuts()
      return
    }
    if (k === 'z' || k === 'x') {
      shiftKeys(k === 'z' ? -1 : 1)
      return
    }
    if (views[+k - 1]) {
      setView(views[+k - 1])
      return
    }
    if ((editor.session.kit ? pads : keys).includes(k)) {
      e.preventDefault()
      keyboardHit(k, true, e.shiftKey)
    }
  })
  window.addEventListener('keyup', (e) => {
    if (e.key.toLowerCase() === 'v') peek(false)
    keyboardHit(e.key.toLowerCase(), false)
  })
  const raise = (e) => raiseFinger(e.pointerId)
  window.addEventListener('pointerup', raise, true)
  window.addEventListener('pointercancel', raise, true)
  window.addEventListener('blur', () => {
    peek(false)
    editor.audio.release()
    clearKeys()
  })
}

function dismissPreview() {
  resetPreview(editor, { say, endAudition, peek, clearKeys, setLoop, setSolo, pressure, wheel })
}
function leaveSound() {
  editor.session.soloParts = null
  cancelCapture()
  editor.view.visit = null
  routeDetail.close()
  endAudition()
  for (const dialog of $$('dialog[open]')) dialog.close()
  peek(false)
  viewListen('')
  clearKeys()
}

export const start = (host) => {
  installControls()
  editor.redraw = {
    all: draw,
    editors: showEditors,
    path: syncPath,
    context() {
      context()
      paintControls($('#context'))
    },
    toolbar: renderTop,
    monitor: monitorLabel,
    dock: lower,
    routes: routeDetail.open,
    pattern: showPattern
  }
  editor.documents = createDocuments(editor, { change: notify, leave: leaveSound, draw, reveal })
  editor.host = host
  editor.preferences = preferences(
    host.preferences,
    (theme) => {
      const instrument = $('#instrument')
      instrument.setAttribute('data-theme', theme)
      host.themeChanged?.(instrument)
    },
    () => say('Preferences apply to this window only')
  )
  editor.audio = host.audio({ update, error: say })
  editor.midiInput = host.midi?.(input)
  listen()
  host.navigation.subscribe(editor.documents.go)
}

export { notify, draw, dismissPreview }
