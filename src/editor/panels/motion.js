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
import { paths, controlTitle } from '../model/patch.js'
import { launchControl } from '../modules/hit_input.js'
import { contourEditor } from '../modules/contour.js'
import { envelope } from '../modules/envelope.js'
import { chart } from '../modules/graph.js'
import { modActions, addMod, hostAction } from '../workspace/actions.js'
import { tint, editor, get, getSource, part, sourceName } from '../workspace/context.js'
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

function useCount(m) {
  const count = paths(editor.session.p, m.id).length
  const show = (link) => follow({ from: m.id }, link?.id)
  return count
    ? short('See where ' + m.name + ' goes', '→ ' + count, () => show(), 'flat use-count')
    : m.kind !== 'repeat' && targetMenu(m.id, m.name, show)
}

function modHead(m, units, jump) {
  return head(
    'motion-header',
    source(m),
    scopeMark(m),
    gap(),
    envelopes.includes(m.kind) ? envelope.start(m) : null,
    m.kind === 'follower' ? choice(m, 'type', { arrows: false }) : null,
    m.kind === 'hold' || m.kind === 'steps' ? launchControl(m) : null,
    units,
    jump ?? useCount(m),
    m.kind !== 'macro' && power(m),
    menu(m.name + ' actions', () => modActions(m), '', 'plain')
  )
}

function outputCaption(from, link, grouped) {
  const target = get(link.to)
  const control = controlTitle(editor.session.p, target, link.key)
  const other = from === link.from ? link.via : link.from
  const factor = other ? '× ' + getSource(other).name : ''
  const name = (factor && factor + ' ') + '→ ' + control.name
  if (!grouped) return { name, caption: name }

  const context = [factor, control.owner].filter(Boolean).join(' → ')
  let label = control.field
  if (target.kind === 'feed' && target.from && link.key === 'level') {
    const input = sourceName(target, part(target.id)?.sources.length === 1)
    label = input + ' → ' + get(target.to).name
  }
  const caption = [context && span('output-context', context), span('output-field', label)]
  return { name, caption }
}

function outputs(m, links, grouped = false) {
  const s = editor.session
  const rail = grouped ? div('macro-targets') : row('motion-outputs')
  const listen = inspectRoutes(links, { from: m.id })
  links.forEach((link, i) => {
    const via = link.from !== m.id
    const { name, caption } = outputCaption(m.id, link, grouped)
    const button = short(
      'Show assignment · ' + name,
      caption,
      () => follow({ from: m.id }, link.id),
      'flat output-link'
    )
    listen(button, i)
    const amount = knob(link, via ? 'viaAmount' : 'amount', '', { accent: 'var(--ink)' })
    const bypass = editor.view.together?.links && !via && power(link)
    const response = grouped && !via && plotRoute(link, true)
    const output = row('motion-output', bypass, amount, button, response)
    output.dataset.route = link.id
    live(output, (n) => n.classList.toggle('muted', !s.val(link, 'on')))
    rail.append(output)
  })
  return grouped ? rail : row('rotaries', rail)
}

function visibleLinks(m, path) {
  const s = editor.session
  return paths(s.p, m.id).filter((link) => {
    if (path && !path.has(link.id)) return false
    const owner = part(link.to)
    return !owner || owner.pad === s.pad
  })
}

// a response curve belongs to a direct assignment. a macro that scales
// another source edits the depth of that source instead.
function macroEditor(section, m, links) {
  const field = div('mini-fields', knob(m, 'value', ''), number(m, 'value'))
  if (links.length === 1 && links[0].from === m.id) {
    const graph = div('display', plotRoute(links[0], true))
    section.append(row('mod-mid', graph, field), outputs(m, links))
  } else {
    const targets = links.length > 0 && outputs(m, links, true)
    section.append(row('mod-mid', targets, field))
  }
}

function modPanel(m, large = false, jump) {
  const path = large ? editor.view.together?.links : undefined
  const links = large ? visibleLinks(m, path) : []
  const steps = stepSources.includes(m.kind) && stepDestination(m, path)
  const h = modHead(m, steps?.picker, jump),
    section = panel('motion-panel inset', h)
  tint(section, m)
  section.dataset.module = m.id
  if (m.kind === 'macro') {
    macroEditor(section, m, links)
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
    if (links.length && m.kind !== 'macro') section.append(outputs(m, links))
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

function sourceEditor(m, large = false, jump) {
  return m.kind === 'macro' && !large ? macros([m]) : modPanel(m, large, jump)
}

export { modHead, sourceEditor, motions }
