import { peakControls, pullControls, warpControls } from '../../knf/patch/catalog.js'
import { icon, mark, pressed, row, short, span } from '../fabric/elements.js'
import { scopeMode } from '../model/pages.js'
import { incoming } from '../model/patch.js'
import { editor, peakInUse, val } from '../workspace/context.js'
import { plotField } from '../workspace/controls.js'
import { live, refresh } from '../workspace/live.js'
import { peakEditor } from './peak.js'
import { sourceSpectrum } from './source_spectrum.js'
import { warpEditor } from './table/warp.js'

export function sourceScope(plot, source, trace, before, clock) {
  const id = source.id + '.scope'
  const pair = editor.view.together
  // the left editor already shows the locked waveform. keep the spectrum
  // choice local to this pairing so leaving it restores the source editor.
  const state =
    clock && clock.id === pair?.receiver
      ? (pair.scopes ??= { [id]: 'spectrum' })
      : editor.view.frames
  const mode = () => scopeMode(source, state[id])
  const warping = () => mode() === 'warp' || mode() === 'pull'
  const peaking = () => mode() === 'peak'
  const bars = () => peaking() || mode() === 'spectrum'

  const label = span('source-reading')
  const value = span('reading-value')
  const detail = span('reading-detail')
  label.append(value, detail)
  const tools =
    source.kind === 'table'
      ? [
          { key: 'warp', label: 'Warp', fields: warpControls },
          { key: 'pull', label: 'Pull', fields: pullControls }
        ]
      : []
  for (const tool of tools) {
    const { key, label } = tool
    tool.button = short('Edit ' + key + ' · ' + source.name, label, () =>
      setMode(mode() === key ? null : key)
    )
    const assigned = incoming(editor.session.p, source.id, key).length > 0
    live(tool.button, (button) => button.classList.toggle('shaped', assigned || !!val(source, key)))
  }
  const peak = short('Edit peak · ' + source.name, 'Peak', () =>
    setMode(peaking() ? 'spectrum' : 'peak')
  )
  const spectrum = icon('Spectrum · ' + source.name, 'tone', () =>
    setMode(bars() ? null : 'spectrum')
  )
  const footer = row(
    'wave-caption',
    label,
    tools.map((t) => t.button),
    peak,
    spectrum
  )
  const linked = peakInUse(source)
  const partials = sourceSpectrum(plot, source, trace, before, spectrum, caption)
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
    bend = null
    for (const tool of tools) {
      const active = mode() === tool.key
      if (active) {
        tool.view ??= warpEditor(plot, source, ordinary, trace, before, caption, tool.key)
        bend = tool.view
      }
      tool.view?.show(active)
      tool.button.classList.toggle('wave-only', bars())
      pressed(tool.button, active)
    }
    if (peaking()) band ??= peakEditor(plot, source, ordinary, clock)
    ordinary.hidden = peaking() || warping()
    band?.show(peaking())
    partials.show(bars(), peaking() ? band : null)

    pressed(peak, peaking())
    pressed(spectrum, bars())
    mark(
      plot,
      bend ? bend.hint : bars() ? 'Harmonic ↔ · Gain ↕ · Shift for fine · M to listen' : hint
    )
  }

  function setMode(next) {
    if (mode() === next) return
    if (next) state[id] = next
    else delete state[id]
    display()
    refresh()
  }

  plotField(plot, source, (point) => (bars() ? 'peakGain' : bend?.field(point)))
  plot.attachFields = (body, fields) => {
    ordinary = fields
    hint = plot.title
    body.showField = (key) => {
      const tool = tools.find((t) => Object.hasOwn(t.fields, key))
      if (tool) setMode(tool.key)
      else if (Object.hasOwn(peakControls, key)) setMode('peak')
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
    editing: () => bars() || warping(),
    begin(point) {
      if (bend) return bend.begin(point)
      const opening = !peaking()
      if (opening) setMode('peak')
      return partials.begin(point, opening)
    },
    paint: (frame, edited) => {
      if (clock && bars()) frame.clock = clock.from
      const graph = bend || partials
      graph.paint(frame, edited)
    }
  }
}
