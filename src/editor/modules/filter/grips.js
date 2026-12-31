import { vowelType } from '../../../knf/patch/catalog.js'
import { resetGesture } from '../../fabric/input.js'
import { plotField } from '../../workspace/controls.js'
import { plotHandles } from '../handles.js'
import { dipHandle } from './dip.js'
import { fmHandle, liftHandle } from './range.js'
import { vowelHandles } from './vowel.js'

// give each grip the same space for dragging, exact entry and modulation.
// an added FM input can cross a dip or a formant without stealing its grip.
export function filterGrips(plot, m, cut, q) {
  const primary = {
    key: 'cut',
    handle: plot.handle(),
    position: ({ height }) => ({ x: cut.fraction(), y: height })
  }
  const peaks = m.kind === 'filter' ? vowelHandles(plot, m, cut) : []
  const lift = m.kind === 'rise' && liftHandle(plot, m, cut)
  const dip = 'poles' in m && dipHandle(plot, m, cut)
  const fm = m.driver && fmHandle(plot, m, cut)
  const items = [primary, ...peaks, lift, dip, fm].filter(Boolean)
  const visible = []
  const pins = plotHandles(plot, visible, (item) => item.anchor)
  const title = plot.title

  function draw(model, tuning, pitch, rate) {
    const formants = m.kind === 'filter' && model.type === vowelType
    const height = 0.91 - 0.82 * q.fraction()
    const state = { model, tuning, pitch, rate, height }
    visible.length = 0
    for (const item of items) {
      const shown = formants ? item !== primary : !peaks.includes(item)
      item.anchor = shown && item.position(state)
      if (item.anchor) visible.push(item)
      else item.handle.element.hidden = true
    }
    pins.position()

    let hint = formants
      ? 'Drag 1 or 2 to tune ↔ · Balance ↕ · Drag the curve to move both'
      : title
    if (visible.includes(dip)) hint += ' · Square adjusts dip'
    if (fm) hint += ' · Diamond adjusts FM'
    plot.title = hint
    return formants
  }

  function hit(p) {
    if (!visible.length) return
    const item = pins.closest(visible[0], p)
    const { x, y } = item.grip
    if (Math.hypot((x - p.x) * p.w, (y - p.y) * p.h) <= 12) return item
  }

  plotField(plot, m, (p) => hit(p)?.key || 'cut')
  resetGesture(plot, (e) => plot.fieldAt({ x: e.clientX, y: e.clientY }))
  return { draw, hit, text: (item) => item.text?.() ?? cut.format() }
}
