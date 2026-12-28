import { math } from '../../../host/wasm/module.js'
import { canvas, wavePath } from '../../fabric/plot.js'
import { contact } from '../../model/contact.js'
import { clamp } from '../../model/patch.js'
import { editor, contactSelection, val } from '../../workspace/context.js'
import { refresh, live } from '../../workspace/live.js'
import { index, points } from './state.js'

// the entire drawing stays in view while the ruler moves above it.
export function overview(m, axis) {
  const g = canvas(
    'Strike before performance controls · drag to zoom or pan · double-click to fit',
    'recording contact-wave'
  )
  const wave = g.trace('take-wave')
  const mask = g.trace('take-mask')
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
    g.setPointerCapture(e.pointerId)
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
    const s = editor.session
    const outlet = s.monitor === m.id && s.band === 'contact' ? index(m) + 1 : 0
    const p = points(m),
      seed = val(m, 'seed')
    const rate = editor.audio.sampleRate || 48000
    full = contact.extent(p)
    const next = JSON.stringify([p, seed, outlet, rate])
    if (key !== next) {
      key = next
      g.classList.toggle('focus', !!outlet)
      wave(wavePath(math.contactWave(p, seed, full, outlet, rate)))
    }
    const a = 360 * clamp(axis.left / full)
    const b = 360 * clamp((axis.left + axis.span) / full)
    const visible = a > 0 || b < 360
    mask(visible ? 'M0 0H' + a + 'V100H0ZM360 0H' + b + 'V100H360Z' : '')
    line(visible ? 'M' + a + ' 0V100M' + b + ' 0V100' : '')
  })
}
