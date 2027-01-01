import { Playhead } from '../model/playhead.js'
import { idleScan } from '../model/route_motion.js'
import { clockedSteps, drivenContour, scansContour } from '../../knf/patch/catalog.js'
import { $$ } from '../fabric/elements.js'
import { editor, part, pressure, signal, tempo, wheel } from './context.js'

function triggerAge(info, b) {
  if (!info?.count) return -1
  if (b && !info.timing?.[b.id]) return -1
  if (
    b?.pad &&
    (info.scope?.slice(0, -1) !== b.pad ||
      (editor.session.local && editor.session.local !== info.scope))
  )
    return -1
  return b ? info.timing[b.id].age : info.age
}

function live(n, paint) {
  n.dataset.reactive = ''
  n.reactive = () => paint(n)
  return n
}

// Keep a plot's model between audio frames. The drawing may also depend
// on one selection, such as the active EQ band or a played pitch.
export function plotChanges(m, keys, draw) {
  const model = { kind: m.kind }
  const fields = keys.map((key) => (Array.isArray(key) ? key : [m, key]))
  let rate, last, bpm
  return (info, selection) => {
    const hz = editor.audio?.sampleRate || 48000
    let changed = hz !== rate || last !== selection
    for (const [node, key] of fields) {
      const value = signal(node, key, info?.controls)
      if (model[key] !== value) changed = true
      model[key] = value
    }
    const clock = model.sync ? tempo() : 0
    if (!changed && clock === bpm) return
    bpm = clock
    last = selection
    rate = hz
    draw(model, rate, selection, bpm)
  }
}

export function liveSize(node, paint, bounds = node) {
  let size
  const observer = new ResizeObserver(([entry]) => {
    if (!node.isConnected) return observer.disconnect()
    size = entry.contentRect
    node.reactive()
  })
  observer.observe(bounds)
  return live(node, () => {
    if (size?.width && size.height) paint(size)
  })
}

// Large groups can have hundreds of off-screen plots. Keep them editable,
// but spend animation time only on instruments visible in the window.
const visible = new Set(),
  watching = new Set()
let observer

export function focusMeters() {
  const id = editor.view?.spectrum
  if (id && !document.hidden) {
    for (const node of visible) {
      if (node.isConnected && node.spectrum?.key === id && !node.spectrum.frozen) {
        return editor.audio.focus(editor.session.pad, node.spectrum)
      }
    }
  }
  if (editor.session) editor.audio.focus(editor.session.pad)
}

function visibilityChanged(records) {
  for (const { target: n, isIntersecting } of records) {
    if (!n.isConnected) continue
    if (isIntersecting) {
      visible.add(n)
      n.reactive?.()
      if (n.tick && editor.audio?.info && !editor.audio.info.preview) n.tick(editor.audio.info)
    } else visible.delete(n)
  }
  if (editor.view?.spectrum) focusMeters()
}
function watch(n) {
  if (!watching.has(n)) {
    observer ??= new IntersectionObserver(visibilityChanged)
    watching.add(n)
    observer.observe(n)
  }
}

function motion(n, paint) {
  n.dataset.motion = ''
  const previous = n.tick
  n.tick = (msg) => {
    previous?.(msg)
    paint(msg, n)
  }
  watch(n)
  return n
}

// the audio device can still be asleep when a controller moves.
export function controllersChanged() {
  if (editor.audio?.info?.count) return
  for (const n of visible) if (n.isConnected) n.scan?.()
}

export function trackScan(node, m, show) {
  const steps = m.kind === 'steps'
  if (!steps && m.kind !== 'contour') return
  const input = steps ? 'level' : 'seek'
  const update = (info) => {
    if ((!steps && !drivenContour(m)) || !m.on) return show()
    if (clockedSteps(m)) return show(null, info)
    const triggered = !steps && !scansContour(m)
    if (!triggered && !info?.count) {
      const values = { pressure: pressure.value / 127, wheel: wheel.value / 127 }
      return show(idleScan(editor.session, m, values, input))
    }
    if (!info || (!triggered && info.x[m.id] == null)) return show()
    const x = triggered ? info.cursor?.[m.id] : signal(m, input, info.controls) * 0.01
    if (x == null) return show()
    const read = (id) => (id === 'pressure' ? info.notePressure : info.x[id])
    show({ x, read }, info)
  }
  // Live ticks already passed the audition's compatibility check.
  // A manual redraw can see an unrelated preview in the host cache.
  node.scan = () => {
    const info = editor.audio?.info
    if (!info?.preview) update(info)
  }
  motion(node, update)
  return node.scan
}

export function timed(n, paint) {
  let bpm
  live(n, () => {
    bpm = tempo()
    paint(n)
  })
  return motion(n, () => {
    if (bpm !== tempo()) n.reactive()
  })
}

const playhead = new Playhead()
let latest

export function cursor(node, paint) {
  node.cursor = paint
  watch(node)
}

export function advanceCursors(time) {
  if (!latest) return false
  const elapsed = playhead.elapsed(time)
  const sampled = playhead.sampled(time)
  let active = false
  for (const n of visible) {
    if (!n.cursor || !n.isConnected) continue
    n.cursor(latest, elapsed, sampled)
    active = true
  }
  if (active && playhead.running && elapsed < 50) return true
  latest = null
  return false
}

function animate(info, time) {
  playhead.hear(info.seconds, time, !!info.count)
  latest = info
  for (const n of visible) if (n.tick && n.isConnected) n.tick(info)
}

function paintControls(root) {
  for (const n of $$('[data-reactive]', root)) {
    if (n.classList.contains('plot') || n.visibleOnly) {
      if (watching.has(n) && !visible.has(n) && n.painted) continue
      watch(n)
      n.painted = true
    }
    n.reactive()
  }
}

let rendering = 0
function refresh() {
  if (rendering) return
  rendering = requestAnimationFrame(() => {
    rendering = 0
    for (const n of watching)
      if (!n.isConnected) {
        observer.unobserve(n)
        watching.delete(n)
        visible.delete(n)
      }
    paintControls()
    focusMeters()
  })
}

const active = (node, module, paint) => {
  const owner = part(module.id)
  let visible = false
  motion(node, (info, element) => {
    if (!element.isConnected) return
    const playing = triggerAge(info, owner) >= 0
    if (visible || playing) paint(playing ? info : null)
    visible = playing
  })
}

export { paintControls, triggerAge, live, motion, refresh, animate, active as activePlot }
