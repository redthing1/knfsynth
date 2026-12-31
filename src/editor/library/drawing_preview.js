import { math } from '../../host/wasm/module.js'
import { defs, fields, shapes } from '../../knf/patch/catalog.js'
import { div, gap, icon, mark, pressed, row, span } from '../fabric/elements.js'
import { ms, freq } from '../fabric/parameter.js'
import { canvas, plotPoint } from '../fabric/plot.js'
import { preview, destination } from '../model/preview.js'
import { positions } from '../model/contact_surface.js'
import { drawings } from '../model/drawings.js'
import { lookup } from '../model/patch.js'
import { resonanceScale } from '../model/resonator.js'
import { contactTrace } from '../modules/contact/trace.js'
import { audition } from '../workspace/audition.js'
import { editor, soundingPitch, strokeLabel, tempo } from '../workspace/context.js'
import { segments } from '../workspace/controls.js'
import { hearRhythm, rhythmPlots } from './rhythm_preview.js'
import { waveOptions, wavePlots } from './wave_preview.js'

function contacts(pair, { pitch, duration, rate }) {
  const plots = pair.map((m) => {
    const rows = m.contacts.map((p) => math.contact(m, p, pitch, duration, rate))
    const end = Math.max(...rows.map((r) => r.at + r.rise + r.decay))
    return { rows, end }
  })
  const extent = Math.max(...plots.map((p) => p.end))
  return plots.map(({ rows, end }, i) => {
    const count = rows.length + (rows.length === 1 ? ' hit' : ' hits')
    if (pair[i].clock) {
      const plot = canvas('Rake')
      const places = positions(pair[i].contacts)
      plot.trace()(
        rows
          .map((r, j) => {
            const x = places[j] / 100
            return (
              plotPoint(x, 0.97, true) + plotPoint(x, 0.95 - 0.85 * Math.sqrt(Math.abs(r.level)))
            )
          })
          .join('')
      )
      return { plot, label: count + ' · Rake' }
    }
    const plot = canvas('Contacts', 'contact-summary')
    const width = end * 2 < extent ? end : extent
    for (const p of rows) contactTrace(plot, true).draw(p, width)
    return { plot, label: count + ' · ' + ms(end) }
  })
}

function shells(pair, { pitch }, option) {
  const rings = pair.map((m) => math.resonances(m, pitch))
  const scale = resonanceScale(...rings)
  const hz = rings[0][0].frequency
  const longest = Math.max(...rings.flat().map((ring) => ring.duration))
  return rings.map((rows, i) => {
    const geometry = defs.body.mode.options[pair[i].mode]
    const plot = canvas(geometry)
    for (const ring of rows) {
      const x = scale.at(ring.frequency, hz)
      const value = option === 'Ring' ? ring.duration / longest : ring.level
      const y = 0.94 - 0.86 * Math.sqrt(value)
      plot.trace()(plotPoint(x, 0.95, true) + plotPoint(x, y))
      plot.handle()(x, y)
    }
    const detail =
      option === 'Ring' ? ms(Math.max(...rows.map((r) => r.duration))) : freq(rows[0].frequency)
    return { plot, label: geometry + ' · ' + detail }
  })
}

const plots = { body: shells, contact: contacts, table: wavePlots, repeat: rhythmPlots }

function optionsFor(m, change) {
  const s = editor.session
  const spec = drawings[m.kind]
  if (m.kind === 'table') {
    const tables = [s.val(m, 'cycles')]
    const pad = s.padFor(m)
    if (pad && !s.scope) {
      for (const side of ['A', 'B']) tables.push(s.val(m, 'cycles', pad.id + side))
    }
    return waveOptions(tables, spec, change)
  }
  const { name, options } = spec
  const tools = segments('Borrow ' + name, options, options[0], change)
  return { tools, option: () => options[tools.parameter.value] }
}

// Listen through the same player and output on both sides. Only the drawing
// changes. Each stroke has its own button even when both will be replaced.
export function drawingPreview(m, prepare, report, change) {
  const s = editor.session
  const part = s.owners.get(m.id)
  const node = div('drawing-preview')
  const path = destination(s, m)
  const original = () => preview(s, part, (p) => lookup(p, m.id), path)
  const sides = part?.pad && !s.scope ? ['A', 'B'] : [s.scope]
  const plot = plots[m.kind]
  const controls = optionsFor(m, (option) => {
    change(option)
    play()
  })
  const buttons = div('drawing-pairs')
  let solo = false
  const listen = icon(
    'Solo',
    'headphones',
    () => {
      solo = !solo
      pressed(listen, solo)
      const held = Array.from(trials.values()).find((t) => t.held())
      if (held) held.refresh({ sustain: true })
      else play()
    },
    'icon monitor'
  )
  node.append(row('drawing-options', controls.tools, gap(), listen), buttons)

  const trials = new Map()
  function follow(node) {
    const button = node?.closest('.drawing-listen')
    const trial = trials.get(button)
    if (trial) return { button, tool: button, candidate: trial.prepare }
  }

  function paint(info) {
    // a drag can hand the sound to the other drawing while the first owns the press.
    for (const [button, trial] of trials)
      trial.paint?.(button.getAttribute('aria-pressed') === 'true' ? info : null, m.id)
  }

  function player(label, side, make) {
    const name = sides.length > 1 ? label + ' · ' + strokeLabel(s, side) : label
    const trial = audition(() => {
      const sound = { ...make(), scope: side }
      if (m.kind === 'repeat') hearRhythm(sound, m.id, tempo())
      if (solo) {
        sound.monitor = m.id
        sound.band = controls.monitor?.()?.band ?? ''
      }
      return sound
    }, report)
    const b = trial.button
    trials.set(b, trial)
    trial.follow = follow
    b.classList.add('drawing-listen')
    b.setAttribute('aria-label', 'Hear ' + name)
    b.title = 'Hear ' + name + ' · Drag to compare'
    const detail = span('library-detail')
    const head = row('drawing-label', b.firstChild, span('library-title', name), detail)
    b.replaceChildren(head)
    function show({ plot, label, paint: update }) {
      if (update) {
        trial.paint = update
        trial.draw = paint
      }
      detail.replaceChildren(label)
      b.replaceChildren(head, plot)
    }
    return { trial, show }
  }

  const pairs = sides.map((side) => {
    const scope = part?.pad && side ? part.pad + side : ''
    const read = (key) => s.val(m, key, scope)
    const current = Object.fromEntries(
      [...fields[m.kind], shapes[m.kind].key].map((k) => [k, read(k)])
    )
    const at = {
      pitch: soundingPitch(part, null, scope),
      duration: part && s.val(part.amp, 'duration', scope),
      rate: editor.audio.sampleRate || 48000
    }
    const left = player('Current', side, original)
    const right = player('Preview', side, prepare)
    buttons.append(left.trial.button, right.trial.button)
    return {
      right: right.trial,
      draw(changes, option) {
        const next = { ...current, ...changes }
        const [before, after] = plot([current, next], at, option)
        left.show(before)
        right.show(after)
      }
    }
  })

  function stop() {
    for (const trial of trials.values()) trial.stop()
  }
  function show(data, silent) {
    node.hidden = !data
    if (!data) return stop()
    listen.disabled = !!silent
    for (const button of trials.keys()) button.disabled = !!silent
    mark(listen, 'Solo ' + (controls.monitor?.()?.name ?? m.name))
    for (const [i, pair] of pairs.entries()) {
      pair.draw(data.pairs[i].after, data.option)
      pair.right.refresh()
    }
  }
  const pick = (alt) => pairs[alt && pairs.length === 2 ? 1 : 0].right
  function play(alt = false) {
    if (!node.hidden && !pairs.some((pair) => pair.right.held())) pick(alt).play()
  }
  const hear = {
    button: pick(false).button,
    hold(e) {
      if (!node.hidden) pick(e.shiftKey).hold(e)
    }
  }
  return { node, stop, show, hear, play, option: controls.option }
}
