import { $ } from '../../fabric/elements.js'
import { resetGesture } from '../../fabric/input.js'
import {
  bendStage,
  envelopeDrag,
  envelopeLevel,
  stageAt,
  envelopeY,
  envelopeGrips
} from '../../model/envelope_shape.js'
import { clamp } from '../../model/patch.js'
import { releasePosition } from '../../model/playhead.js'
import { editor, param } from '../../workspace/context.js'
import { drag, plotField } from '../../workspace/controls.js'
import { showParam } from '../../workspace/readout.js'

// the grip, the slider and the value describe one edit, whichever end picked it up.
function feedback(g, m, shape, stages) {
  const cue = g.handle('', 'node bend-point')
  cue(-1, 0)
  let key, fine
  for (const { key: name, field } of stages) {
    const slider = $('.kf-fader', field)
    const focus = () => show(name)
    const leave = () => {
      if (!slider.matches(':focus-visible, [data-active]')) show()
    }
    slider.addEventListener('focus', focus)
    slider.addEventListener('blur', () => show())
    slider.addEventListener('pointerenter', (e) => {
      if (!e.buttons) focus()
    })
    slider.addEventListener('pointerleave', leave)
    slider.addEventListener('lostpointercapture', () => {
      if (!slider.matches(':hover')) leave()
    })
  }

  function paint(grips) {
    if (!key || !shape()) return
    const { a, d, r } = shape()
    const gate = releasePosition(shape())
    let x
    if (bendStage[key]) {
      x = { attackBend: a / 2, curve: a + d / 2, releaseBend: gate + r / 2 }[key]
      envelopeLevel(shape(), gate, (level) => cue(x, envelopeY(level(x))))
    } else {
      x = (grips ?? envelopeGrips(shape()))[key][0]
    }

    const p = param(m, key)
    const value = (control) => control.format(control.value, fine)
    const caption =
      key === 'd' ? 'D ' + value(p) + ' · S ' + value(param(m, 's')) : p.name + ' ' + value(p)
    g.text(caption)
    $('.legend', g).classList.toggle('right', x < 0.5)
  }

  function show(next, precise = false) {
    if (key === next && fine === precise) return
    key = next
    fine = precise
    if (key) g.dataset.stage = key
    else delete g.dataset.stage
    for (const { key: name, field, grip } of stages) {
      field.classList.toggle('highlight', name === (bendStage[key] || key))
      grip.element.classList.toggle('highlight', name === key)
    }
    if (!bendStage[key]) cue(-1, 0)
    paint()
  }
  return { paint, show }
}

export function editShape(g, m, shape, select, stages) {
  const { show, paint } = feedback(g, m, shape, stages)
  plotField(g, m, (point) => stageAt(shape(), point))
  const field = (e) => g.fieldAt({ x: e.clientX, y: e.clientY })
  resetGesture(g, field)
  g.addEventListener('pointermove', (e) => {
    if (e.buttons || !shape()) return
    const p = field(e)
    if (g.dataset.stage !== p.key) showParam(p)
    show(p.key, e.shiftKey)
  })
  g.addEventListener('pointerleave', () => {
    if (!g.hasAttribute('data-active')) show()
  })

  drag(
    g,
    'Shape envelope',
    (q) => {
      const key = stageAt(shape(), q)
      select?.(key)
      const start = new Map()
      show(key, q.ev.shiftKey)
      const move = (name, amount) => {
        const p = param(m, name)
        // discard travel past a limit so reversing moves the handle immediately.
        const position = clamp((start.get(name) ?? p.fraction()) + amount)
        start.set(name, position - amount)
        editor.session.update(m, name, p.at(position))
      }
      let resting = q.ev.pointerType === 'touch'
      const adjust = envelopeDrag(key, q.w, q.h, resting)
      return (point) => {
        if (resting && Math.hypot(point.dx * q.w, point.dy * q.h) < 5) return
        resting = false
        const field = adjust(point.dx * q.w, point.dy * q.h, point.ev.shiftKey, move)
        if (field && field !== g.dataset.stage) showParam(param(m, field))
        show(field || key, point.ev.shiftKey)
      }
    },
    (q, adjust) => adjust(q),
    () => show()
  )
  return paint
}
