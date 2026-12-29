import { peakControls, warpControls } from '../../knf/patch/catalog.js'
import { icon, mark, pressed, row, short, span } from '../fabric/elements.js'
import { scopeMode } from '../model/pages.js'
import { incoming } from '../model/patch.js'
import { editor, val } from '../workspace/context.js'
import { plotField } from '../workspace/controls.js'
import { refresh } from '../workspace/live.js'
import { peakEditor } from './peak.js'
import { sourceSpectrum } from './source_spectrum.js'
import { warpEditor } from './table/warp.js'

export function sourceScope(plot, source, trace, before) {
  const state = editor.view.frames
  const id = source.id + '.scope'
  const mode = () => scopeMode(source, state[id])
  const warping = () => mode() === 'warp'
  const peaking = () => mode() === 'peak'
  const bars = () => peaking() || mode() === 'spectrum'

  const label = span('source-reading')
  const value = span('reading-value')
  const detail = span('reading-detail')
  label.append(value, detail)
  const warp =
    source.kind === 'table' &&
    short('Edit warp · ' + source.name, 'Warp', () => setMode(warping() ? null : 'warp'))
  const peak = short('Edit peak · ' + source.name, 'Peak', () =>
    setMode(peaking() ? 'spectrum' : 'peak')
  )
  const spectrum = icon('Spectrum · ' + source.name, 'tone', () =>
    setMode(bars() ? null : 'spectrum')
  )
  const footer = row('wave-caption', label, warp, peak, spectrum)
  const linked = incoming(editor.session.p, source.id, 'peakGain').length > 0
  const partials = sourceSpectrum(plot, trace, before, spectrum, caption)
  let band, bend, ordinary, hint

  function caption(text, extra = '') {
    const hide = warping() || !(bars() || linked || val(source, 'peakGain'))
    if (peak.hidden !== hide) peak.hidden = hide
    if (value.textContent === text && detail.textContent === extra) return
    value.textContent = text
    detail.textContent = extra
    label.title = text + extra
    spectrum.setAttribute('aria-description', label.title)
  }

  function display() {
    if (warping()) bend ??= warpEditor(plot, source, ordinary, trace, before, caption)
    if (peaking()) band ??= peakEditor(plot, source, ordinary)
    ordinary.hidden = peaking() || warping()
    bend?.show(warping())
    band?.show(peaking())
    partials.show(bars(), peaking() ? band : null)

    if (warp) pressed(warp, warping())
    pressed(peak, peaking())
    pressed(spectrum, bars())
    mark(
      plot,
      warping()
        ? 'Focus ↔ · Warp ↕ · Shift for fine'
        : peaking()
          ? 'Harmonic ↔ · Gain ↕ · Shift for fine'
          : hint
    )
  }

  function setMode(next) {
    if (mode() === next) return
    if (next) state[id] = next
    else delete state[id]
    display()
    refresh()
  }

  plotField(plot, source, () => (peaking() ? 'peakGain' : warping() ? 'warp' : null))
  plot.attachFields = (body, fields) => {
    ordinary = fields
    hint = plot.title
    body.showField = (key) => {
      if (Object.hasOwn(peakControls, key)) setMode('peak')
      else if (warp && Object.hasOwn(warpControls, key)) setMode('warp')
      else if (ordinary.hidden && ordinary.querySelector('[data-control$=".' + key + '"]'))
        setMode(peaking() ? 'spectrum' : null)
    }
    display()
  }
  return {
    footer,
    caption,
    enabled: mode,
    warping,
    editing: () => peaking() || warping(),
    begin: (point) => (warping() ? bend : partials).begin(point),
    paint: (frame, edited) => (warping() ? bend : partials).paint(frame, edited)
  }
}
