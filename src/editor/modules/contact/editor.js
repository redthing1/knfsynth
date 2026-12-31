import { contactPoint } from '../../../knf/patch/catalog.js'
import { available } from '../../model/assignment.js'
import { strikeContacts } from '../../model/contact_edit.js'
import { capture } from '../../model/contact_group.js'
import { place, positions } from '../../model/contact_surface.js'
import { div, row, span, panel, short, gap, pressed } from '../../fabric/elements.js'
import { menu } from '../../fabric/controls.js'
import { symbol } from '../../fabric/symbols.js'
import { input } from '../../panels/play.js'
import { contactSelection, grainTargets, editor, val } from '../../workspace/context.js'
import { audition } from '../../workspace/audition.js'
import { say } from '../../workspace/messages.js'
import { choice, pair, knob } from '../../workspace/controls.js'
import { listen, tap } from '../../workspace/listening.js'
import { live, refresh } from '../../workspace/live.js'
import { inspectSettings } from '../../workspace/model_comparison.js'
import { drawingNumber } from '../drawing.js'
import { hitControls } from '../hit_picker.js'
import {
  contactDials,
  contactShapes,
  current,
  index,
  name,
  performance,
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

function field(m, key) {
  const spec = key === 'place' ? place : contactPoint[key]
  const widget = drawingNumber(
    m,
    { ...spec, name: 'Contact ' + spec.name, home: spec.home ?? spec.initial },
    () => (key === 'place' ? positions(points(m))[index(m)] : current(m)[key]),
    (drawing, value) => (drawing[index(m)][key] = value)
  )
  return row('pair', span('pair-name', spec.name), gap(), widget)
}

function singleFields(m) {
  const fields = (...keys) => div('contact-fields', ...keys.map((k) => field(m, k)))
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
  const label = (node) => (node === m ? 'Sound' : node.name)
  const items = [m, ...targets].map((node) => ({
    name: label(node),
    current: node === receiver,
    action: () => choose(node)
  }))
  const picker = menu(
    'Edit and hear contacts through',
    items,
    span('source-name', label(receiver)),
    'key contact-audio'
  )
  picker.append(symbol('down'))
  return { receiver, picker }
}

function playback(m) {
  const { receiver, picker } = outlet(m)
  const take = receiver === m ? null : receiver
  const playing = () => editor.playing || input.held
  const trial = audition(
    () => {
      const hits = selected(m)
      const active = playing()
      const result = strikeContacts(editor.session, m, receiver, hits, active)
      if (!active && result.band === 'strike') {
        const rows = contactShapes(m, performance(m))
        const last = Math.max(...hits.map((i) => rows[i].at))
        if (last > 500) result.listenMs = last + 500
      }
      return result
    },
    (error) => say(error.message)
  )
  // A strike keeps the same controls and routes. Let the meters show
  // which gesture and step caught the selected hit.
  trial.live = true
  return {
    receiver,
    picker,
    take,
    button: trial.button,
    pitched: () => !!take && !!val(take, 'pitchSource'),
    preview() {
      if (!playing() && !editor.session.pending) trial.play()
    }
  }
}

function finish(m, take) {
  if (take)
    return row(
      'contact-finish',
      choice(take, 'pitchSource', { group: true, inspect: inspectSettings(take, 'pitchSource') }),
      pair(take, 'track')
    )
  const flip = short('Flip polarity', 'Invert', () => invert(m))
  const grain = field(m, 'seed')
  return live(row('contact-finish', flip, grain), () => {
    const group = selected(m).length > 1
    if (group) flip.removeAttribute('aria-pressed')
    else pressed(flip, current(m).level < 0)
    grain.hidden = group || !current(m).width
  })
}

function detail(m, sound) {
  const { receiver, picker, take, button } = sound
  const title = short('Rename contact', '', () => rename(m), 'flat contact-title')
  const count = span('contact-title')
  const tools = row(
    'contact-actions',
    title,
    count,
    tap(receiver, 'contact'),
    picker,
    gap(),
    button
  )
  const body = div('contact-inspect')
  const box = panel('contact-point', tools, body, finish(m, take))
  let previous, selection, pitched
  return live(box, () => {
    const indices = selected(m)
    const group = indices.length > 1
    if (group || take) selection = capture(points(m), indices, raking(m))
    if (previous === indices && pitched === sound.pitched()) return
    previous = indices
    pitched = sound.pitched()
    title.hidden = group
    count.hidden = !group
    title.textContent = name(m)
    count.textContent = indices.length + ' contacts'
    const fields = group || take ? groupFields(m, () => selection, sound) : singleFields(m)
    body.replaceChildren(...fields)
    refresh()
  })
}

export function contactEditor(m) {
  const sound = playback(m)
  const { take, picker } = sound
  const { track, axis } = timeline(m, sound)
  const dials = contactDials(true).map((key) => [key, knob(m, key)])
  const controls = row(
    'rotaries',
    dials.map(([, dial]) => dial),
    knob(m, 'level', picker ? 'Direct' : undefined)
  )
  const settings = take
    ? div('contact-grain', ...hitControls(take))
    : div('contact-grain', pair(m, 'texture'), pair(m, 'seed'))
  const surface = raking(m) ? rakeStrip(m, take) : overview(m, axis, take)
  surface.classList.add('contact-wave')
  const base = panel('contact-base', surface, settings, controls)

  live(base, () => {
    for (const [key, dial] of dials) {
      const dry =
        take &&
        ((key === 'stretch' && raking(m)) ||
          ((key === 'pitch' || key === 'track') && !sound.pitched()))
      dial.hidden = dry || !available(editor.session, m, key)
    }
    settings.hidden = !take && !available(editor.session, m, 'texture')
  })
  return div('contact-editor', panel('contact-taps', track), detail(m, sound), base)
}
