import { contactPoint } from '../../../knf/patch/catalog.js'
import { capture } from '../../model/contact_group.js'
import { div, row, span, panel, short, gap, icon, pressed } from '../../fabric/elements.js'
import { poke } from '../../panels/play.js'
import { editor } from '../../workspace/context.js'
import { pair, knob } from '../../workspace/controls.js'
import { tap } from '../../workspace/listening.js'
import { live, refresh } from '../../workspace/live.js'
import { drawingNumber } from '../drawing.js'
import { current, index, name, rename, selected, invert, points } from './state.js'
import { groupFields } from './group.js'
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

function singleFields(m) {
  const fields = (...keys) => div('contact-fields', ...keys.map((k) => field(m, k)))
  return [
    pitchGraph(m),
    fields('hz', 'width', 'bend', 'sweep'),
    fields('at', 'level', 'rise', 'decay')
  ]
}

function detail(m) {
  const title = short('Rename contact', '', () => rename(m), 'flat contact-title')
  const count = span('contact-title')
  const hear = () => {
    const { session: s, view } = editor
    if (!s.kit) poke(view.note ?? 60)
  }
  const tools = row(
    'contact-actions',
    title,
    count,
    tap(m, 'contact'),
    gap(),
    !editor.session.kit && icon('Play stroke', 'right', hear, 'key')
  )
  const flip = short('Flip polarity', 'Invert', () => invert(m))
  const grain = field(m, 'seed')
  const body = div('contact-inspect')
  const box = panel('contact-point', tools, body, row('contact-finish', flip, grain))
  let previous, selection
  return live(box, () => {
    const indices = selected(m)
    const group = indices.length > 1
    if (group) selection = capture(points(m), indices)
    if (previous !== indices) {
      previous = indices
      title.hidden = group
      count.hidden = !group
      title.textContent = name(m)
      count.textContent = indices.length + ' contacts'
      body.replaceChildren(...(group ? groupFields(m, () => selection) : singleFields(m)))
      refresh()
    }
    if (group) flip.removeAttribute('aria-pressed')
    else pressed(flip, current(m).level < 0)
    grain.hidden = group || !current(m).width
  })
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
