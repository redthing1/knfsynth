import { fields, modulators } from '../../knf/patch/catalog.js'
import { $, $$, marker, short, span } from '../fabric/elements.js'
import { indicator } from '../fabric/indicator.js'
import { adjustable } from '../fabric/input.js'
import { address, controlTitle, incoming, paths } from '../model/patch.js'
import { reach } from '../model/assignment.js'
import { editor, get, getSource, part, tint, val, color } from './context.js'
import { live, motion } from './live.js'
import { showPath } from './readout.js'

export function routeMeter(link, node) {
  const gauge = indicator(node)
  if (!gauge) return
  const stroke = editor.session.scopeFor(link)
  motion(gauge.surface, (info) => {
    const active = !stroke || stroke === info.scope
    gauge.show(active ? info.contributions?.[link.id] : undefined)
  })
}

function movement(m, key, node, links) {
  const gauge = indicator(node)
  if (!gauge) return
  const { surface, current, show } = gauge
  if (links.length === 1) tint(current, getSource(links[0].from))

  // observe the control itself. a hidden tick cannot signal its own
  // first intersection when the first note arrives.
  const port = fields[m.kind].indexOf(key)
  motion(surface, (msg) => show(msg.controls?.[m.id]?.[port]))

  const ranges = links.map((link, index) => {
    const bar = gauge.range(index)
    tint(bar.element, getSource(link.from))
    bar.element.dataset.assignment = link.id
    return bar
  })
  surface.visibleOnly = true
  live(surface, () => {
    for (const [index, link] of links.entries()) {
      const bar = ranges[index]
      const extent = reach(editor.session, link)
      bar.element.toggleAttribute('hidden', !extent)
      if (extent) bar.draw(...extent)
    }
  })
}

// an input beside a diagram opens exactly the same routes as its value.
export function inputButton(m, key, field, label, inlineMacro = false) {
  const links = incoming(editor.session.p, m.id, key)
  const source = links.length ? getSource(links[0].from) : null
  const button = short(
    m.name + ' · ' + label + ' inputs',
    span('source-name', source?.name ?? '+ Source'),
    () => editor.redraw.routes($('.mod-mark', field))
  )
  const macro = inlineMacro && links.length === 1 && source.kind === 'macro'
  if (source && !macro) button.prepend(marker(color(source)))
  if (links.length > 1) button.append('+' + (links.length - 1))
  return { button, source, macro }
}

function describeInputs(button, control, labels) {
  const inputs = labels.join(' · ')
  button.setAttribute('aria-description', inputs)
  let restore
  function describe(event) {
    if (event.buttons || editor.session.pending) return
    const count = labels.length + (labels.length === 1 ? ' input' : ' inputs')
    restore = showPath(
      span(
        'input-path',
        span('input-target', control + ' ·'),
        span('input-count', count),
        span('input-names', inputs)
      )
    )
  }
  button.onpointerenter = button.onfocus = describe
  button.onpointerleave = button.onblur = () => restore?.()
}

export function inputName(link) {
  const source = getSource(link.from)
  const via = getSource(link.via)
  return via ? source.name + ' × ' + via.name : source.name
}

export function assignmentMark(m, key, node, control) {
  const links = incoming(editor.session.p, m.id, key)
  const button = short(
    'Modulate ' + node.getAttribute('aria-label'),
    '',
    (e) => editor.redraw.routes(e.currentTarget, { quick: e.shiftKey }),
    'mod-mark'
  )
  button.setAttribute('aria-haspopup', 'dialog')
  button.setAttribute('aria-expanded', 'false')
  if (node.matches('.kf-knob:not(.bare)')) adjustable(button, node.parameter)
  if (!links.length) {
    button.title = 'Modulate ' + control
    button.append(span('mark-add', '+'))
    return button
  }
  const labels = []
  for (const link of links) {
    const from = getSource(link.from)
    const stripe = tint(span('stripe'), from)
    stripe.dataset.assignment = link.id
    live(stripe, (n) => n.classList.toggle('is-off', !val(link, 'on')))
    button.append(stripe)
    labels.push(inputName(link))
  }
  describeInputs(button, control, labels)
  const description = labels.join(' · ') + ' → ' + control
  button.title = description
  live(button, (n) => {
    const { aux, follow } = editor.view
    const here = aux === 'Routes' && !editor.folded && follow.to === m.id && follow.key === key
    n.classList.toggle('docked', here)
    const dock = editor.dockMode === 'split' && n.closest('#editors')
    const tip = dock ? description + ' · Shift-click for pop-up' : description
    if (n.title !== tip) n.title = tip
  })
  movement(m, key, node, links)
  return button
}

function describeOutputs(name, links) {
  const owners = new Set(links.map((link) => part(link.to)))
  const targets = links.slice(0, 3).map((link) => {
    const title = controlTitle(editor.session.p, get(link.to), link.key)
    const pad = get(part(link.to)?.pad)
    if (pad && part(link.to).name !== pad.name) return pad.name + ' · ' + title.name
    return owners.size > 1 || links.length === 1 ? title.name : title.field
  })
  if (links.length > targets.length) targets.push('+' + (links.length - targets.length))
  return showPath(
    span(
      'input-path',
      span('input-target', name),
      span('input-count', links.length === 1 ? '→' : '→ ' + links.length),
      span('input-names', targets.join(' / '))
    )
  )
}

// trace a source or destination in the current layout without selecting
// anything, opening a panel or interrupting the note being played.
export function traceAssignments(root) {
  let last, restore
  const marked = new Set()
  function mark(node) {
    node.classList.add('related')
    marked.add(node)
  }

  function trace(target) {
    const spot =
      target?.closest('[data-source],[data-target],[data-control],[data-route]') ??
      target?.closest('.motion-panel .plot,.motion-panel .use-count')
    if (spot === last) return
    last = spot
    restore?.()
    restore = null
    for (const node of marked) node.classList.remove('related')
    marked.clear()
    if (!spot) return

    const { source, control, target: path, route } = spot.dataset
    const field = path || control
    const [id, key] = field ? field.split('.') : [route]
    if (field) {
      const signals = $$('button[data-target="' + field + '"]', root)
      const controls = $$('[data-knob="' + field + '"]', root)
      if (signals.length || controls.length > 1) {
        for (const button of signals) mark(button)
        for (const control of controls) mark(control)
      }
    }

    // The drawing and its parameter controls shape the whole source.
    // Its modulation mark still leads upstream to the inputs of that field.
    const m = get(id)
    const panel = !field && !route && spot.closest('.motion-panel')?.dataset.module
    const from =
      source || panel || (modulators.includes(m?.kind) && !target.closest('.mod-mark') && id)
    const related = from
      ? paths(editor.session.p, from)
      : editor.session.p.links.filter((l) => l.id === id || (l.to === id && l.key === key))
    if (!related.length) return
    if (!field && !editor.session.pending) {
      if (from) restore = describeOutputs(getSource(from).name, related)
      else if (route && m?.kind === 'route') restore = describeOutputs(inputName(m), [m])
    }
    const links = new Set(related.map((r) => r.id))
    const inputs = new Set(from ? [from] : related.flatMap((r) => [r.from, r.via]))
    const targets = new Set(related.map((l) => address(get(l.to), l.key)))
    for (const n of $$('[data-assignment],[data-route],[data-knob]', root)) {
      const { assignment, route, knob } = n.dataset
      if (links.has(assignment || route) || targets.has(knob)) mark(n)
    }
    for (const n of $$('[data-source]', root)) {
      if (inputs.has(n.dataset.source)) mark(n)
    }
  }
  for (const type of ['pointerover', 'focusin']) root.addEventListener(type, (e) => trace(e.target))
  for (const type of ['pointerleave', 'focusout']) root.addEventListener(type, () => trace(null))
}
