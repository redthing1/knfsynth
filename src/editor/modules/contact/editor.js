import { contactPoint } from '../../../knf/patch/catalog.js'
import { div, row, span, panel, short, gap, icon, pressed } from '../../fabric/elements.js'
import { poke } from '../../panels/play.js'
import { editor } from '../../workspace/context.js'
import { pair, knob } from '../../workspace/controls.js'
import { tap } from '../../workspace/listening.js'
import { live } from '../../workspace/live.js'
import { drawingNumber } from '../drawing.js'
import { current, index, name, rename } from './state.js'
import { timeline } from './timeline.js'
import { overview } from './wave.js'
import { pitchGraph } from './pitch.js'

function field(m, key) {
  const spec = contactPoint[key]
  const widget = drawingNumber(
    m,
    { ...spec, name: 'Contact ' + spec.name, home: spec.initial },
    () => current(m)[key],
    (drawing, value) => (drawing[index(m)][key] = value)
  )
  return row('pair', span('pair-name', spec.name), gap(), widget)
}

function detail(m) {
  const title = live(
    short('Rename contact', '', () => rename(m), 'flat contact-title'),
    (el) => (el.textContent = name(m))
  )
  const hear = () => {
    const { session: s, view } = editor
    if (!s.kit) poke(view.note ?? 60)
  }
  const tools = row(
    'contact-actions',
    title,
    tap(m, 'contact'),
    gap(),
    !editor.session.kit && icon('Play stroke', 'right', hear, 'key')
  )
  const timing = div('contact-fields', ...['at', 'level', 'rise', 'decay'].map((k) => field(m, k)))
  const colour = div('contact-fields', ...['hz', 'width', 'bend', 'sweep'].map((k) => field(m, k)))
  const invert = live(
    short('Flip polarity', 'Invert', () =>
      editor.session.reshape(m, (x) => (x[index(m)].level *= -1))
    ),
    (el) => pressed(el, current(m).level < 0)
  )
  const grain = live(field(m, 'seed'), (el) => (el.hidden = !current(m).width))
  return panel(
    'contact-point',
    tools,
    pitchGraph(m),
    colour,
    timing,
    row('contact-finish', invert, grain)
  )
}

export function contactEditor(m) {
  const { track, axis } = timeline(m)
  const controls = row(
    'rotaries',
    ...['pitch', 'track', 'stretch', 'touch', 'level'].map((key) => knob(m, key))
  )
  return div(
    'contact-editor',
    panel('contact-taps', track),
    detail(m),
    panel('contact-base', overview(m, axis), controls, pair(m, 'seed'))
  )
}
