import {
  stepSources,
  modulators,
  motionProcessors,
  labels,
  envelopes
} from '../../knf/patch/catalog.js'
import { menu } from '../fabric/controls.js'
import { div, span, row, head, panel, gap, icon, short } from '../fabric/elements.js'
import { midi } from '../fabric/parameter.js'
import { lfoClock, lfoShape, lfoSpan } from '../model/lfo.js'
import { paths, title } from '../model/patch.js'
import { launchControl } from '../modules/hit_input.js'
import { contourEditor } from '../modules/contour.js'
import { envelope } from '../modules/envelope.js'
import { chart } from '../modules/graph.js'
import { modActions, addMod, hostAction } from '../workspace/actions.js'
import { tint, editor, get, getSource, part } from '../workspace/context.js'
import { pair, knob, number, choice, power, source } from '../workspace/controls.js'
import { live } from '../workspace/live.js'
import { inspectRoutes } from '../workspace/model_comparison.js'
import { follow } from '../workspace/navigation.js'
import { scopeMark } from '../workspace/readout.js'
import { plotRoute, targetMenu } from './connection.js'
import { combination } from './combine.js'
import { responsePanel } from './response.js'
import { repeatPreview } from './repeat.js'
import { stepDestination } from './step_controls.js'
import { stepRow } from './step_row.js'

function modHead(m, units) {
  const count = paths(editor.session.p, m.id).length
  const show = (link) => follow({ from: m.id }, link?.id)
  const n = count
    ? short('See where ' + m.name + ' goes', '→ ' + count, () => show(), 'flat use-count')
    : m.kind !== 'repeat' && targetMenu(m.id, m.name, show)
  return head(
    'motion-header',
    source(m),
    scopeMark(m),
    gap(),
    envelopes.includes(m.kind) ? envelope.start(m) : null,
    m.kind === 'follower' ? choice(m, 'type', { arrows: false }) : null,
    m.kind === 'hold' || m.kind === 'steps' ? launchControl(m) : null,
    units,
    n,
    m.kind !== 'macro' && power(m),
    menu(m.name + ' actions', () => modActions(m), '', 'plain')
  )
}

function outputs(m, links) {
  const s = editor.session
  const rail = row('motion-outputs')
  const listen = inspectRoutes(links, { from: m.id })
  links.forEach((link, i) => {
    const owner = part(link.to)
    if (owner && owner.pad !== s.pad) return
    const via = link.from !== m.id
    const label = title(s.p, get(link.to), link.key)
    const other = via ? link.from : link.via
    const name = (other ? '× ' + getSource(other).name + ' ' : '') + '→ ' + label
    const button = short(
      'Show assignment · ' + name,
      name,
      () => follow({ from: m.id }, link.id),
      'flat output-link'
    )
    listen(button, i)
    const amount = knob(link, via ? 'viaAmount' : 'amount', '', { accent: 'var(--ink)' })
    const bypass = editor.view.together?.links && !via && power(link)
    const output = row('motion-output', bypass, amount, button)
    output.dataset.route = link.id
    live(output, (n) => n.classList.toggle('muted', !s.val(link, 'on')))
    rail.append(output)
  })
  return rail.childElementCount ? row('rotaries', rail) : null
}

function modPanel(m, large = false) {
  const path = large ? editor.view.together?.links : undefined
  const links = large && paths(editor.session.p, m.id).filter((l) => !path || path.has(l.id))
  const steps = stepSources.includes(m.kind) && stepDestination(m, path)
  const h = modHead(m, steps?.picker),
    section = panel('motion-panel inset', h)
  tint(section, m)
  section.dataset.module = m.id
  if (m.kind === 'macro') {
    const link = links.find((l) => l.from === m.id)
    section.append(
      row(
        'mod-mid',
        link && div('display', plotRoute(link, true)),
        div('mini-fields', knob(m, 'value', ''), number(m, 'value'))
      )
    )
  } else if (m.kind === 'repeat') {
    section.append(repeatPreview(m))
  } else if (steps) {
    section.append(stepRow(m, steps.link, { large }))
  } else if (m.kind === 'follower' || motionProcessors.includes(m.kind)) {
    if (motionProcessors.includes(m.kind)) section.classList.add('process-panel')
    section.append(responsePanel(m))
  } else if (m.kind === 'combine') {
    section.append(combination(m))
  } else if (m.kind === 'map') {
    const keys = live(span('map-keys'), (n) => {
      n.textContent = m.input ? '' : midi(m.start) + ' → ' + midi(m.end)
    })
    section.append(
      row(
        'mod-mid',
        div(
          'display',
          chart(m),
          row('extras map-input', choice(m, 'input', { arrows: false }), keys)
        ),
        div('mini-fields', pair(m, 'start'), pair(m, 'end'), pair(m, 'curve'))
      )
    )
  } else if (m.kind === 'contour') {
    section.classList.add('contour-panel')
    section.append(contourEditor(m))
  } else if (m.kind === 'env') {
    const controls = envelope.controls(m, large)
    section.append(controls)
    section.showField = controls.showField
  } else {
    const choices = row(
      'extras lfo-mode',
      choice(m, 'type', { arrows: false }),
      choice(m, 'clock', { arrows: false })
    )
    const tempo = live(
      div('tempo', number(m, 'rate'), choice(m, 'division', { arrows: false })),
      (node) => {
        node.firstChild.hidden = lfoClock(m) === 'beat'
        node.lastChild.hidden = !node.firstChild.hidden
      }
    )
    section.append(
      row(
        'mod-mid',
        div('display', chart(m), choices),
        div(
          'mini-fields',
          tempo,
          pair(m, 'phase'),
          live(pair(m, 'bend'), (field) => (field.hidden = lfoShape(m) === 'random')),
          live(pair(m, 'seed', null, true), (field) => (field.hidden = lfoSpan(m) === 1))
        )
      )
    )
  }
  if (large) {
    section.classList.add('module', 'large', m.kind === 'macro' ? 'macro-panel' : m.kind)
    const rail = outputs(m, links)
    if (rail) section.append(rail)
  }
  return section
}

function macros(ms) {
  const box = panel(
    'macros',
    head(
      'motion-header',
      'Macros',
      scopeMark(ms[0]),
      gap(),
      icon('Add a macro', 'plus', () => addMod('macro'))
    )
  )
  const dials = row('macro-set')
  for (const m of ms) {
    const label = source(m, 'source macro-source')
    const dial = div('macro', knob(m, 'value', ''), label)
    const host = hostAction(m, 'value')
    if (host) {
      const title = m.name + ' · Host automation · ' + (host.hint || 'Unassigned')
      label.title += ' · ' + (host.slot ? 'Host macro ' + host.slot : 'Unassigned')
      const text = host.slot ? 'Host ' + host.slot : '+ Host'
      dial.append(short(title, text, (e) => host.action(e.currentTarget), 'flat host-slot'))
    }
    dials.append(dial)
  }
  box.append(dials)
  return box
}

function motions() {
  const a = editor.session.p.mods
  const r = div('motions')
  const mac = a.filter((m) => m.kind === 'macro')
  if (mac.length) r.append(macros(mac))
  for (const m of a.filter((m) => m.kind !== 'macro')) r.append(modPanel(m))
  if (!a.length) r.append(quickAdd())
  return r
}

function quickAdd() {
  return row(
    'add-mod',
    modulators.map((kind) => short('Add ' + labels[kind], '+ ' + labels[kind], () => addMod(kind)))
  )
}

function sourceEditor(m, large = false) {
  return m.kind === 'macro' && !large ? macros([m]) : modPanel(m, large)
}

export { modHead, sourceEditor, motions }
