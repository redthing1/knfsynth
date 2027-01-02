import { icon, mark, row, short, span } from '../fabric/elements.js'
import { controlTitle } from '../model/patch.js'
import { strokeValue } from '../model/stroke_compare.js'
import { editor } from '../workspace/context.js'
import { live } from '../workspace/live.js'
import { openControl, selectStroke } from '../workspace/navigation.js'
import { padTarget, strokeTabs } from './play.js'
import { compareButton, hearButtons, strokeSides } from './stroke_compare.js'

function readout(s, play, sides) {
  const layered = s.group.length > 1
  let field
  const open = short(
    'Show control',
    span('short-name'),
    () => openControl(field.node, field.key),
    'flat stroke-field'
  )
  const base = span('stroke-value')
  const shared = row('stroke-base', span('', 'Shared'), base)

  const strokes = sides.map(({ scope, name }, i) => {
    const key = play[i]
    const value = span('stroke-value')
    key.append(value)
    const reset = icon('Restore shared value', 'links', () =>
      s.clearLocal(field.node, field.key, scope)
    )
    return { key, value, scope, name, reset }
  })

  const strip = row(
    'stroke-readout',
    open,
    shared,
    strokes.map(({ key, reset }) => row('stroke-listen', key, reset))
  )
  const focus = editor.view.strokeFocus
  return live(strip, () => {
    const selected = focus.current(s)
    if (selected?.node !== field?.node || selected?.key !== field?.key) {
      field = selected
      if (field) {
        const title = controlTitle(s.p, field.node, field.key)
        open.firstChild.textContent = layered ? title.name : title.field
        mark(open, 'Show ' + title.name)
      }
    }

    open.hidden = shared.hidden = !field
    if (field) base.textContent = strokeValue(s, field.node, field.key)

    for (const item of strokes) {
      const own = field && s.has(field.node, field.key, item.scope)
      item.reset.hidden = !own
      item.value.hidden = !field
      if (!field) continue
      item.value.classList.toggle('own', !!own)
      item.value.textContent = strokeValue(s, field.node, field.key, item.scope)
      if (own) mark(item.reset, 'Restore ' + item.name + ' to shared · ' + base.textContent)
      item.key.title =
        'Hear ' +
        item.name +
        ' · ' +
        item.value.textContent +
        (own ? '' : ' · Shared') +
        ' · Hold M to compare'
    }
  })
}

export function scopes(full = false) {
  const s = editor.session,
    pad = s.padData
  const scope = strokeTabs(pad, s.scope, selectStroke, true)
  const sides = strokeSides(pad)
  const play = hearButtons(pad, sides)
  const edit = row(
    'stroke-edit',
    padTarget(span('pad-name', pad.name), pad),
    span('edit-label', 'Edit'),
    scope,
    compareButton(pad)
  )
  const keys = full ? readout(s, play, sides) : row('stroke-hear', play)
  return row('scopes' + (full ? ' stroke-desk' : ''), edit, keys)
}
