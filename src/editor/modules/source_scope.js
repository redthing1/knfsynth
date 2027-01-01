import { peakControls, pullControls, warpControls } from '../../knf/patch/catalog.js'
import { icon, mark, pressed, row, short, span } from '../fabric/elements.js'
import { scopeMode } from '../model/pages.js'
import { incoming } from '../model/patch.js'
import { editor, peakInUse, val } from '../workspace/context.js'
import { plotAxes } from '../workspace/controls.js'
import { live, refresh } from '../workspace/live.js'
import { peakEditor } from './peak.js'
import { sourceSpectrum } from './source_spectrum.js'
import { listenAcross } from '../workspace/listen_path.js'
import { combEditor } from './table/comb.js'
import { warpEditor } from './table/warp.js'

export function sourceScope(plot, source, trace, before, clock, axes) {
  const id = source.id + '.scope'
  const pair = editor.view.together
  // the left editor already shows the locked waveform. keep the spectrum
  // choice local to this pairing so leaving it restores the source editor.
  const state =
    clock && clock.id === pair?.receiver
      ? (pair.scopes ??= { [id]: 'spectrum' })
      : editor.view.frames
  const mode = () => scopeMode(source, state[id])
  const shaping = () => !!shape
  const peaking = () => mode() === 'peak'
  const bars = () => peaking() || mode() === 'spectrum'

  const label = span('source-reading')
  const value = span('reading-value')
  const detail = span('reading-detail')
  label.append(value, detail)
  const tools =
    source.kind === 'table'
      ? [
          {
            key: 'comb',
            depth: 'odd',
            label: 'Comb',
            fields: ['odd', 'combStep'],
            edit: combEditor
          },
          { key: 'warp', label: 'Warp', fields: Object.keys(warpControls), edit: warpEditor },
          { key: 'pull', label: 'Pull', fields: Object.keys(pullControls), edit: warpEditor }
        ]
      : []
  for (const tool of tools) {
    const { key, label } = tool
    tool.button = short('Edit ' + key + ' · ' + source.name, label, () =>
      setMode(mode() === key ? null : key)
    )
    const depth = tool.depth || key
    const assigned = incoming(editor.session.p, source.id, depth).length > 0
    live(tool.button, (button) =>
      button.classList.toggle('shaped', assigned || !!val(source, depth))
    )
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
    !tools.length && plotAxes(source, ...axes),
    tools.map((t) => t.button),
    peak,
    spectrum
  )
  const linked = peakInUse(source)
  const partials = sourceSpectrum(plot, source, trace, before, spectrum, caption)
  let band, shape, ordinary, hint, listen, closeLayer
  const sweep = listenAcross(plot, source, 'peak', {
    current: () => listen.current(),
    at: (x) => listen.at(x),
    select: (h) => listen.select(h)
  })

  function caption(text, extra = '') {
    const hide = shaping() || !(bars() || linked || val(source, 'peakGain'))
    if (peak.hidden !== hide) peak.hidden = hide
    if (value.textContent === text && detail.textContent === extra) return
    value.textContent = text
    detail.textContent = extra
    label.title = text + extra
    spectrum.setAttribute('aria-description', label.title)
  }

  function display() {
    shape = null
    for (const tool of tools) {
      const active = mode() === tool.key
      if (active) {
        tool.view ??= tool.edit(plot, source, ordinary, trace, before, caption, tool.key)
        shape = tool.view
      }
      tool.view?.show(active)
      tool.button.classList.toggle('wave-only', bars())
      pressed(tool.button, active)
    }
    if (peaking()) band ??= peakEditor(plot, source, ordinary, clock)
    ordinary.hidden = peaking() || shaping()
    band?.show(peaking())
    partials.show(bars(), peaking() ? band : null)
    listen = bars() ? partials.listen : shape?.listen
    sweep(!!listen)

    pressed(peak, peaking())
    pressed(spectrum, bars())
    mark(
      plot,
      shape ? shape.hint : bars() ? 'Harmonic ↔ · Gain ↕ · Shift for fine · M to listen' : hint
    )
  }

  function setMode(next) {
    if (mode() === next) return
    if (next === 'peak') closeLayer?.()
    if (next) state[id] = next
    else delete state[id]
    display()
    refresh()
  }

  plot.attachFields = (body, fields) => {
    ordinary = fields
    hint = plot.title
    if (source.kind === 'osc') {
      // The spectral peak and the layer use the same field column.
      body.selectLayer = (layer, close) => {
        closeLayer = layer ? close : null
        if (layer && peaking()) setMode('spectrum')
      }
    }
    body.showField = (key) => {
      const tool = tools.find((t) => t.fields.includes(key))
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
    shaping,
    editing: () => bars() || shaping(),
    field: (point) => (bars() ? 'peakGain' : shape?.field(point)),
    begin(point) {
      if (shape) return shape.begin(point)
      const opening = !peaking()
      if (opening) setMode('peak')
      return partials.begin(point, opening)
    },
    paint: (frame, edited) => {
      if (clock && bars()) frame.clock = clock.from
      const graph = shape || partials
      graph.paint(frame, edited)
    }
  }
}
