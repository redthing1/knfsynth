import { holdChoice } from '../fabric/choice_hold.js'
import { button, div, head, icon, mark, row, short, span } from '../fabric/elements.js'
import { onContext, openCommands, popup } from '../fabric/menu.js'
import { strokeCommands, strokeGroups, strokeValue } from '../model/stroke_compare.js'
import { editor } from '../workspace/context.js'
import { solo } from '../workspace/listening.js'
import { live, paintControls } from '../workspace/live.js'
import { openControl, selectPad } from '../workspace/navigation.js'
import { strike } from './play.js'

export function hasOverrides(scope) {
  return Object.keys(editor.session.p.local[scope] || {}).length > 0
}

export function restoreStroke(scope) {
  editor.session.edit('Restore shared settings', (p) => delete p.local[scope])
}

export function canCompare(d) {
  return hasOverrides(d.id + 'A') || hasOverrides(d.id + 'B')
}

export function compareButton(d) {
  const b = button('Compare strokes', {
    icon: 'links',
    text: span('', 'Compare'),
    style: 'key compare-strokes',
    action: () => compareStrokes(b, d)
  })
  b.setAttribute('aria-haspopup', 'dialog')
  b.setAttribute('aria-expanded', 'false')
  return live(b, (n) => {
    n.hidden = !canCompare(d)
  })
}

export function strokeSides(pad) {
  return [
    { side: 'A', name: pad.main, scope: pad.id + 'A' },
    { side: 'B', name: pad.alt, scope: pad.id + 'B' }
  ]
}

export function hearButtons(pad, sides, focus = false) {
  const hear = (side) => strike(pad, side === 'B')
  const pair = { begin: () => ({ visit: hear, finish() {} }) }
  return sides.map(({ name, side, scope }) => {
    const b = button('Hear ' + name, {
      icon: 'right',
      style: 'key pad-key',
      text: span('', name),
      action: () => hear(side)
    })
    b.title += ' · Hold M and move between strokes'
    b.dataset.trigger = scope
    b.autofocus = focus && side === (editor.session.scope || 'A')
    holdChoice(b, side, pair)
    return b
  })
}

function cell(group, field, column, edit) {
  const s = editor.session
  const { node } = group
  const { name, key } = field
  const { scope, side } = column
  const label = column.name + ' · ' + group.name + ' · ' + name
  const text = span('')
  const value = short('Edit ' + label, text, () => edit(side, node, key), 'flat')
  const link =
    side &&
    icon('Restore ' + label, 'links', () => {
      s.clearLocal(node, key, scope)
      value.focus({ preventScroll: true })
    })
  if (side)
    onContext(value, (_, point) =>
      openCommands(value, label, strokeCommands(s, node, key, scope), point)
    )
  return live(row(side ? 'stroke-cell' : 'stroke-cell shared', value, link), (n) => {
    const own = !!side && s.has(node, key, scope)
    const current = strokeValue(s, node, key, scope)
    n.classList.toggle('own', own)
    if (link) link.hidden = !own
    text.textContent = current
    mark(value, 'Edit ' + label + ' · ' + current + (!side || own ? '' : ' · Shared'))
    if (own) mark(link, 'Restore ' + label + ' to shared · ' + strokeValue(s, node, key))
  })
}

export function compareStrokes(anchor, pad) {
  const s = editor.session
  if (s.pending) return
  const sides = strokeSides(pad)
  const close = icon('Close comparison', 'close', () => dialog.close())
  const title = row('stroke-title', close, span('', pad.name))
  const shared = { name: 'Shared', side: '', scope: '' }
  const names = div(
    'stroke-row stroke-hear',
    title,
    span('stroke-shared', 'Shared'),
    hearButtons(pad, sides, true)
  )
  const body = div('stroke-compare', names)

  function edit(side, node, key) {
    dialog.addEventListener(
      'close',
      () => {
        selectPad(pad.id, side)
        editor.view.strokeFocus.select(s, node, key)
        openControl(node, key)
      },
      { once: true }
    )
    dialog.close()
  }

  // Rejoining a value must not move the next link under the pointer.
  const layered = s.p.parts.filter((b) => b.pad === pad.id).length > 1
  let previous
  for (const group of strokeGroups(s, pad)) {
    const hear = layered && previous !== group.part && solo(group.part)
    previous = group.part
    const name = span('', group.name)
    name.title = group.name
    const section = div('stroke-section', head('stroke-owner', name, hear))
    body.append(section)
    for (const field of group.fields) {
      const cells = [shared, ...sides].map((column) => cell(group, field, column, edit))
      section.append(div('stroke-row', span('', field.name), cells))
    }
  }
  const resets = sides.map(({ scope, name }) => {
    const reset = short('Restore shared values on ' + name, span('', name), () =>
      restoreStroke(scope)
    )
    return live(reset, (n) => {
      n.disabled = !hasOverrides(scope)
    })
  })
  body.append(div('stroke-row stroke-reset', span('', 'Restore shared'), resets))
  paintControls(body)
  const dialog = popup(anchor, 'Compare strokes · ' + pad.name, body)
}
