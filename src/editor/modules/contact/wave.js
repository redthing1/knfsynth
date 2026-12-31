import { math } from '../../../host/wasm/module.js'
import { contactMask } from '../../../knf/patch/catalog.js'
import { captureDrag } from '../../fabric/input.js'
import { canvas, wavePath } from '../../fabric/plot.js'
import { clamp } from '../../model/patch.js'
import { editor, contactSelection } from '../../workspace/context.js'
import { refresh, live, activePlot } from '../../workspace/live.js'
import { grain, points } from './state.js'
import { grainTraces } from './windows.js'

// the entire drawing stays in view while the ruler moves above it.
export function overview(m, axis, take) {
  const g = canvas('Drag to zoom or pan · Double-click to fit', 'recording contact-wave')
  const wave = !take && g.trace('take-wave')
  const windows = take && grainTraces(g, take)
  if (take) activePlot(g, take, windows.light)
  const shade = g.trace('take-mask')
  const line = g.trace('main-line')
  const view = contactSelection(m)
  let key, full, start

  g.addEventListener('pointerdown', (e) => {
    if (e.button || !e.isPrimary || e.ctrlKey) return
    const box = g.getBoundingClientRect()
    const at = clamp((e.clientX - box.left) / box.width) * full
    start = {
      box,
      at,
      grab: at < axis.left || at > axis.left + axis.span ? axis.span * 0.5 : at - axis.left
    }
    captureDrag(g, e)
  })
  const move = (e) => {
    if (!g.hasPointerCapture(e.pointerId) || !start) return
    const { box, at, grab } = start
    const t = clamp((e.clientX - box.left) / box.width) * full
    if (view.zoom > 1 && !start.window)
      view.offset = clamp(t - grab, 0, Math.max(0, full - axis.span))
    else {
      if ((Math.abs(at - t) * box.width) / full < 3) return
      start.window = true
      view.zoom = clamp(full / Math.abs(at - t), 1, Math.min(128, full))
      view.offset = Math.min(at, t)
    }
    refresh()
  }
  g.addEventListener('pointermove', move)
  g.addEventListener('pointerup', (e) => {
    move(e)
    start = null
  })
  g.addEventListener('dblclick', () => {
    view.offset = 0
    view.zoom = 1
    refresh()
  })

  return live(g, () => {
    full = axis.full
    if (take) windows.draw(axis.grains, (t) => t / full)
    else {
      const s = editor.session
      const mask = s.monitor === m.id && s.band === 'contact' ? contactMask(view.indices) : 0
      const p = points(m),
        surface = grain(m)
      const rate = editor.audio.sampleRate || 48000
      const next = JSON.stringify([p, surface, mask, rate, full])
      if (key !== next) {
        key = next
        g.classList.toggle('focus', !!mask)
        wave(wavePath(math.contactWave(p, surface, full, mask, rate)))
      }
    }
    const a = 360 * clamp(axis.left / full)
    const b = 360 * clamp((axis.left + axis.span) / full)
    const visible = a > 0 || b < 360
    shade(visible ? 'M0 0H' + a + 'V100H0ZM360 0H' + b + 'V100H360Z' : '')
    line(visible ? 'M' + a + ' 0V100M' + b + ' 0V100' : '')
  })
}
