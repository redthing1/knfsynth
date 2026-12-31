import { contactPoint } from '../../../knf/patch/catalog.js'
import { available } from '../../model/assignment.js'
import { capture } from '../../model/contact_group.js'
import { place, positions } from '../../model/contact_surface.js'
import { noteField } from '../../model/notes.js'
import { div, row, span, panel, short, gap, icon, pressed } from '../../fabric/elements.js'
import { menu } from '../../fabric/controls.js'
import { symbol } from '../../fabric/symbols.js'
import { poke } from '../../panels/play.js'
import { contactSelection, grainTargets, editor, val } from '../../workspace/context.js'
import { pair, knob } from '../../workspace/controls.js'
import { listen, tap } from '../../workspace/listening.js'
import { live, refresh } from '../../workspace/live.js'
import { drawingNumber } from '../drawing.js'
import {
  contactDials,
  current,
  index,
  name,
  rename,
  raking,
  selected,
  invert,
  points
} from './state.js'
import { rakeStrip } from './rake.js'
import { groupFields } from './group.js'
import { timeline } from './timeline.js'
import { overview } from './wave.js'
import { pitchGraph } from './pitch.js'

function field(m, key, spec = key === 'place' ? place : contactPoint[key]) {
  const widget = drawingNumber(
    m,
    { ...spec, name: 'Contact ' + spec.name, home: spec.home ?? spec.initial },
    () => (key === 'place' ? positions(points(m))[index(m)] : current(m)[key]),
    (drawing, value) => (drawing[index(m)][key] = value)
  )
  return row('pair', span('pair-name', spec.name), gap(), widget)
}

function singleFields(m, tuned) {
  const fields = (...keys) =>
    div(
      'contact-fields',
      keys.map((k) => field(m, k, tuned && k === 'hz' ? noteField(contactPoint.hz) : undefined))
    )
  return [
    pitchGraph(m),
    fields('hz', 'width', 'bend', 'sweep'),
    fields(raking(m) ? 'place' : 'at', 'level', 'rise', 'decay')
  ]
}

function outlet(m) {
  const targets = grainTargets(m)
  const state = contactSelection(m)
  const receiver =
    targets.find((n) => n.id === state.through) ??
    (!state.through && !val(m, 'level') && targets.length === 1 ? targets[0] : m)
  if (!targets.length) return { receiver }
  const choose = (node) => {
    if (node === receiver) return
    const s = editor.session
    const playing = s.band === 'contact' && s.monitor === receiver.id
    state.through = node.id
    if (playing) listen(node.id, 'contact')
    editor.redraw.editors()
  }
  const label = (node) => (node === m ? 'Dry' : node.name)
  const items = [m, ...targets].map((node) => ({
    name: label(node),
    current: node === receiver,
    action: () => choose(node)
  }))
  const picker = menu(
    'Hear selected contacts through',
    items,
    span('source-name', label(receiver)),
    'key contact-audio'
  )
  picker.append(symbol('down'))
  return { receiver, picker }
}

function detail(m, { receiver, picker }) {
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
    tap(receiver, 'contact'),
    picker,
    gap(),
    !editor.session.kit && icon('Play stroke', 'right', hear, 'key')
  )
  const flip = short('Flip polarity', 'Invert', () => invert(m))
  const grain = field(m, 'seed')
  const body = div('contact-inspect')
  const box = panel('contact-point', tools, body, row('contact-finish', flip, grain))
  let previous, selection, named
  return live(box, () => {
    const indices = selected(m)
    const group = indices.length > 1
    const tuned = receiver !== m && val(receiver, 'pitchSource')
    if (group) selection = capture(points(m), indices, raking(m))
    if (previous !== indices || named !== tuned) {
      previous = indices
      named = tuned
      title.hidden = group
      count.hidden = !group
      title.textContent = name(m)
      count.textContent = indices.length + ' contacts'
      body.replaceChildren(...(group ? groupFields(m, () => selection) : singleFields(m, tuned)))
      refresh()
    }
    if (group) flip.removeAttribute('aria-pressed')
    else pressed(flip, current(m).level < 0)
    grain.hidden = group || !current(m).width
  })
}

export function contactEditor(m) {
  const hearing = outlet(m)
  const { track, axis } = timeline(m, hearing.receiver)
  const dials = contactDials(true).map((key) => [key, knob(m, key)])
  const controls = row(
    'rotaries',
    dials.map(([, dial]) => dial),
    knob(m, 'level', hearing.picker ? 'Direct' : undefined)
  )
  const texture = div('contact-grain', pair(m, 'texture'), pair(m, 'seed'))
  const surface = raking(m)
    ? rakeStrip(m, hearing.receiver === m ? null : hearing.receiver)
    : overview(m, axis)
  surface.classList.add('contact-wave')
  const base = panel('contact-base', surface, texture, controls)

  live(base, () => {
    for (const [key, dial] of dials) dial.hidden = !available(editor.session, m, key)
    texture.hidden = !available(editor.session, m, 'texture')
  })
  return div('contact-editor', panel('contact-taps', track), detail(m, hearing), base)
}
