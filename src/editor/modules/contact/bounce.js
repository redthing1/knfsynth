import { math } from '../../../host/wasm/module.js'
import { limits } from '../../../knf/patch/catalog.js'
import { relativeMotion } from '../../fabric/adjustment.js'
import { number } from '../../fabric/controls.js'
import { div, el, gap, head, row, span, textButton } from '../../fabric/elements.js'
import { Parameter } from '../../fabric/parameter.js'
import { canvas, plotPoint, wavePath } from '../../fabric/plot.js'
import { bounce, bounceRoom, moveStrike, strikes } from '../../model/contact_bounce.js'
import { audition } from '../../workspace/audition.js'
import { contactSelection, editor, val } from '../../workspace/context.js'
import { dialog, say } from '../../workspace/messages.js'
import { name, points, selected, travel } from './state.js'

function graph(room, status, change) {
  const plot = canvas(
    'Drag a hit for timing and gain · Last hit sets span and decay',
    'bounce-plot'
  )
  const ticks = Array.from({ length: 5 }, () => span(''))
  const stems = plot.trace('bounce-stems')
  const line = plot.trace()
  const dots = Array.from({ length: room.hits }, () => plot.handle())
  const wave = canvas('Selected contacts', 'recording bounce-wave')
  const sound = wave.trace('take-wave')
  const height = 0.83
  let width, hits, held, count, frame
  const x = (hit) => hit.at / width
  const y = (hit) => 0.92 - height * hit.level

  function show(i) {
    const hit = hits[i]
    status.textContent = hit
      ? +hit.at.toFixed(2) + ' ms · ' + Math.round(hit.level * 100) + '%'
      : count + ' / ' + limits.contacts + ' contacts'
    dots.forEach((dot, j) => dot.element.classList.toggle('chosen', i === j))
  }

  function draw(next, plan, seed) {
    hits = next
    count = plan.drawing.length
    // keep a visible waveform even when a close double is only a few samples.
    width = Math.max(0.5, held?.span || 0, hits.at(-1).at * 1.12)
    ticks.forEach(
      (n, i) => (n.textContent = +((width * i) / 4).toFixed(2) + (i === 4 ? ' ms' : ''))
    )
    let path = '',
      bars = ''
    dots.forEach((dot, i) => {
      const h = hits[i]
      if (!h) return dot(-1, 0)
      dot(x(h), y(h))
      path += plotPoint(x(h), y(h), !i)
      bars += plotPoint(x(h), y(h), true) + 'V92'
    })
    line(path)
    stems(bars)
    show(held?.i)

    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      if (!wave.isConnected) return
      const rows = plan.selection.map((i) => plan.drawing[i])
      const start = Math.min(...rows.map((p) => p.at))
      const relative = rows.map((p) => ({ ...p, at: p.at - start }))
      sound(wavePath(math.contactWave(relative, seed, width, 0, editor.audio.sampleRate || 48000)))
    })
  }

  function nearest(e) {
    const r = plot.getBoundingClientRect()
    let distance = Infinity,
      index
    hits.forEach((hit, i) => {
      const dx = e.clientX - r.x - r.width * x(hit)
      const dy = e.clientY - r.y - r.height * y(hit)
      const d = Math.hypot(dx, dy)
      if (d < distance) {
        distance = d
        index = i
      }
    })
    return index
  }

  plot.onpointerdown = (e) => {
    if (!e.isPrimary || e.button || e.ctrlKey) return
    e.preventDefault()
    const i = nearest(e)
    held = { i, hits, span: width, x: e.clientX, y: e.clientY, motion: relativeMotion() }
    plot.setPointerCapture(e.pointerId)
    show(i)
  }
  plot.onpointermove = (e) => {
    if (!held) return show(nearest(e))
    if (!plot.hasPointerCapture(e.pointerId)) return
    const { x, y, i, motion, hits } = held
    const w = plot.clientWidth,
      h = plot.clientHeight
    const dx = (e.clientX - x) / w,
      dy = (e.clientY - y) / h
    const offset = travel({ w, h, dx, dy, travel: () => motion(dx, dy, e.shiftKey) }, held)
    if (!offset) return
    const at = hits[i].at + offset.dx * held.span
    const level = hits[i].level - offset.dy / height
    change(hits, i, at, level)
  }
  plot.onpointercancel = () => {
    if (!held) return
    const { i, hits } = held
    change(hits, i, hits[i].at, hits[i].level)
  }
  plot.onpointerleave = () => !held && show()
  plot.onlostpointercapture = () => {
    held = null
    change()
  }
  return { view: div('bounce-graph', plot, wave, row('bounce-scale', ticks)), draw }
}

function controls(room, draw) {
  const count = Math.min(4, room.hits)
  const hits = new Parameter({
    name: 'Hits',
    min: 2,
    max: Math.max(3, room.hits),
    step: 1,
    initial: count
  })
  const duration = new Parameter({
    name: 'Span',
    unit: 'ms',
    min: Math.min(1, room.span / 2),
    max: room.span,
    initial: Math.min((count - 1) * 25, room.span),
    log: true
  })
  const tighten = new Parameter({
    name: 'Tighten',
    unit: '%',
    min: -100,
    max: 100,
    initial: 36,
    home: 0,
    digits: 0
  })
  const end = new Parameter({
    name: 'Last',
    unit: '%',
    min: 1,
    max: 100,
    initial: count > 2 ? 25 : 60,
    digits: 1
  })
  const all = [hits, duration, tighten, end]
  for (const p of all) p.onValue((_, external) => !external && draw())
  const pace = number(tighten)
  const field = (p, widget = number(p)) => row('bounce-control', p.name, widget)
  const fields = row(
    'bounce-controls',
    field(hits, number(hits, { arrows: room.hits > 2, disabled: room.hits === 2 })),
    field(duration),
    field(tighten, pace),
    field(end)
  )
  hits.watch((p) => {
    pace.setAttribute('aria-disabled', p.value === 2)
    pace.tabIndex = p.value === 2 ? -1 : 0
  })
  function read() {
    return { hits: hits.value, span: duration.value, tighten: tighten.value, end: end.value }
  }
  function tail(at, level) {
    duration.set(at, true)
    end.set(level * 100, true)
  }
  const reset = () => all.forEach((p) => p.set(p.initial, true))
  return { fields, read, tail, reset }
}

export function bounceContacts(m) {
  const s = editor.session
  const indices = selected(m)
  const room = bounceRoom(points(m), indices)
  if (s.pending || !room.available) return
  const status = span('bounce-status')
  const title = indices.map((i) => name(m, i)).join(' + ')
  const settings = controls(room, draw)
  let profile, plan
  const display = graph(room, status, (base, index, at, level) => {
    if (base) {
      if (index === base.length - 1) settings.tail(at, level)
      else profile = moveStrike(base, index, at, level, settings.read().tighten)
    }
    draw()
  })

  function draw() {
    const pattern = strikes(settings.read(), profile)
    plan = bounce(s, m, indices, pattern)
    display.draw(pattern, plan, val(m, 'seed'))
  }

  function reset() {
    profile = undefined
    settings.reset()
    draw()
  }

  const listen = audition(
    () => plan.hear(),
    (error) => say(error.message)
  )
  const apply = textButton('Apply')
  apply.type = 'submit'
  if (s.scope) apply.title = 'Apply to ' + (s.scope === 'A' ? s.padData.main : s.padData.alt)
  const form = el(
    'form',
    'contact-bounce',
    head('', 'Bounce', span('bounce-name', title), gap(), status),
    display.view,
    settings.fields,
    row(
      '',
      listen.button,
      textButton('Reset', reset, 'flat'),
      gap(),
      textButton('Cancel', () => panel.close(), 'flat'),
      apply
    )
  )
  const panel = dialog('Bounce contacts', form)
  draw()
  form.onkeydown = (e) => {
    if (!e.target.closest('button')) listen.hold(e)
  }
  form.onsubmit = (e) => {
    e.preventDefault()
    if (s !== editor.session || s.byId.get(m.id) !== m) return panel.close()
    listen.stop()
    panel.close()
    plan.commit(() => {
      const indices = plan.selection
      Object.assign(contactSelection(m), {
        indices,
        anchor: indices[0],
        i: indices.at(-1),
        zoom: 1,
        offset: 0
      })
    })
  }
}
