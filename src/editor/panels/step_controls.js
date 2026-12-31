import {
  clockedSteps,
  readsBeat,
  readsHits,
  stepCells,
  variationModes
} from '../../knf/patch/catalog.js'
import { menu, number as readout } from '../fabric/controls.js'
import { cmd, row, short, span } from '../fabric/elements.js'
import { openCommands } from '../fabric/menu.js'
import { fmt } from '../fabric/parameter.js'
import { barAt } from '../model/bar_position.js'
import { hearBarStep } from '../model/bar_strike.js'
import { drawingChoice, listenPosition } from '../model/choices.js'
import { incoming, spec, title } from '../model/patch.js'
import { melodies } from '../model/pitch_rows.js'
import { beatFields } from '../modules/beats.js'
import { launchControl } from '../modules/hit_input.js'
import { inputButton } from '../workspace/assignments.js'
import { audibleItem } from '../workspace/audition.js'
import { clipboard, editor, get, getSource, param, signal, stepLinks } from '../workspace/context.js'
import { choice, number } from '../workspace/controls.js'
import { motionClipboard, rowChoice } from '../workspace/motion_clipboard.js'
import { activePlot, live } from '../workspace/live.js'
import { compareItems, inspectSettings } from '../workspace/model_comparison.js'
import { input } from './play.js'

// choosing units edits the same row through one of its destinations.
export function stepDestination(m, path) {
  const { session, view } = editor
  const { links, link } = stepLinks(m, path)
  if (!links.length) return {}

  const name = (l) => (l ? title(session.p, get(l.to), l.key) : 'Source %')
  const choices = () =>
    [undefined, ...links].map((l) => ({
      name: name(l),
      current: link === l,
      action() {
        if (link === l) return
        view.stepUnits.set(m.id, l?.id ?? '')
        editor.redraw.all()
      }
    }))
  const label = link ? spec(session.p, get(link.to), link.key).name : '%'
  const picker = menu(
    'Edit steps · ' + name(link),
    choices,
    span('', label),
    'select step-units',
    'down'
  )
  return { picker, link }
}

// The headphones hold a proposed value. Keeping it writes just this cell.
export function chooseStep(m, key, scale, point) {
  const stops = scale?.stops ?? scale?.blend?.positions
  if (!stops) return
  const title = scale.bars ? 'Choose bar' : 'Choose blend'
  const hear = scale.bars ? hearBarStep : listenPosition
  return cmd(title + '…', (anchor) => {
    const s = editor.session
    const y0 = scale.read(s.val(m, key))
    const current = scale.bars ? scale.snap(y0) : y0
    const items = stops.map((y) => {
      const name = scale.format(y)
      const raw = s.param(m, key).clamp(scale.write(y))
      const item = audibleItem(name, () => {
        const { choice } = drawingChoice(s, m, name, { [key]: raw })
        if (!input.idle) return choice
        return { ...choice, hear: () => hear(s, m, key, raw) }
      })
      item.hint = scale.bars
        ? 'Bar ' + (barAt(scale.value(y) / 100) + 1)
        : scale.blend.hint(scale.value(y))
      item.current = Math.abs(current - y) < 1e-6
      return item
    })
    openCommands(anchor, title, compareItems(items), point)
  })
}

function shapes(m, scale) {
  const keys = stepCells.slice(0, m.slots)
  const values = keys.map((key) => m[key])
  const offset = (v) => (scale ? scale.write(v) : v)
  const low = !scale && m.kind === 'steps' ? 0 : -100
  const snap = (value) => offset(scale ? scale.snap(value) : value)
  const runs = scale?.runs(
    keys.length,
    melodies(editor.session, m, editor.view, {
      instrument: scale.bars,
      shape: clipboard.motion?.shape
    })
  )
  const title = scale?.bars ? 'Play on bars' : 'Tune row'
  const tune = cmd(title + '…', (anchor) => {
    const items = runs.map(({ name, steps, raw }) => {
      const offsets = Object.fromEntries(keys.map((k, i) => [k, raw[i]]))
      const make = () => rowChoice(m, name, offsets).choice
      const item = audibleItem(name, make)
      item.current = raw.every((v, i) => Math.abs(v - values[i]) < 1e-5)
      item.hint = steps.join(' ')
      return item
    })
    openCommands(anchor, title, compareItems(items))
  })
  const fill = (name, value) =>
    cmd(name, () => {
      const s = editor.session
      s.begin(name + ' · ' + m.name, m)
      keys.forEach((key, i) => s.update(m, key, value(i)))
      s.finish()
    })
  return [
    fill(m.kind === 'steps' ? 'Zero' : 'Centre', () => offset(scale?.zero ?? 0)),
    fill('Alternate', (i) => offset(i % 2 ? 100 : low)),
    fill('Spread', (i) => snap(low + ((100 - low) * i) / (keys.length - 1))),
    fill('Scatter', () => snap(Math.round(low + (100 - low) * Math.random()))),
    ...(runs?.length ? [tune] : []),
    fill('Reverse', (i) => values.at(-i - 1)),
    fill('Rotate right', (i) => values.at(i - 1)),
    ...motionClipboard(m, { scale })
  ]
}

function stepInput(m, detail) {
  if (!detail) {
    const field = number(m, 'level', { format: (v) => '+' + fmt(v) + ' %' })
    const { button, source, macro } = inputButton(m, 'level', field, 'Input', true)
    const hand = macro && number(source, 'value')
    return row('combine-input step-input', button, hand, field)
  }
  const links = incoming(editor.session.p, m.id, 'level')
  const source = links.length ? getSource(links[0].from) : null
  const label = links.length > 1 ? source.name + ' +' + (links.length - 1) : source?.name
  const input = links.length
    ? short('Edit input · ' + label, span('source-name', label), detail.edit, 'key')
    : menu('Choose input', detail.choices, '+ Source')
  const macro = links.length === 1 && source.kind === 'macro'
  const value = macro ? param(source, 'value') : param(m, 'level')
  const field = readout(value, macro ? {} : { format: (v) => '+' + fmt(v) + ' %' })
  field.title = macro ? source.name : 'Input before modulation'
  return row('combine-input step-input', input, field)
}

function order(m) {
  const by = choice(m, 'order', { group: true })
  const hints = {
    cycle: 'Next step on each attack · separate cycle per pad',
    held: 'Held keys keep their places · release one to free it',
    key: 'Repeat across the keyboard · choose 12 for one octave',
    rotate: 'Next free voice · skip held positions'
  }
  Object.keys(variationModes).forEach((key, i) => (by.children[i].title = hints[key]))
  return by
}

function advance(m, input, count) {
  const level = stepInput(m, input)
  const pick = choice(m, 'order', {
    arrows: false,
    icon: 'down',
    inspect: inspectSettings(m, 'order')
  })
  const hits = row('step-order', pick, span('pair-name', 'Steps'))
  const { division, swing } = beatFields(m)
  const period = row('step-order step-period', division, span('pair-name', '×'))
  live(hits, () => {
    level.hidden = readsHits(m) || readsBeat(m)
    hits.hidden = !readsHits(m)
    period.hidden = swing.hidden = !readsBeat(m)
  })
  return [level, hits, period, count, swing]
}

function shiftField(m, played) {
  const field = row('step-shift', span('pair-name', 'Shift'), number(m, 'shift'))
  activePlot(field, m, (info) => {
    const next = Math.round(signal(m, 'shift', info?.controls))
    const text = next === m.shift ? '' : '→ ' + next
    if (text !== played.textContent) played.textContent = text
  })
  return live(field, (n) => (n.hidden = !clockedSteps(m)))
}

export function stepControls(m, { separate, input }, scale) {
  const steps = m.kind === 'steps'
  const count = number(m, 'slots', { arrows: true })
  const reading = span('offset-value')
  const played = steps && span('step-rotation')
  const shape = menu('Shape offsets', () => shapes(m, scale()), 'Shape')
  const tools = row(
    'offset-tools',
    steps && input && launchControl(m),
    ...(steps ? advance(m, input, count) : [order(m), count]),
    steps && shiftField(m, played),
    row('offset-status', played, reading),
    separate && short(separate.name, 'Separate', separate.action),
    shape
  )
  return { tools, shape, reading }
}
