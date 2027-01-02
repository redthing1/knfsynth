import { modulators } from '../../knf/patch/catalog.js'
import { $, short, span } from '../fabric/elements.js'
import { requires } from '../model/assignment.js'
import { dockedTargets, title, spec } from '../model/patch.js'
import { editor, get, part } from '../workspace/context.js'
import { linkName } from '../workspace/driver.js'
import { live } from '../workspace/live.js'
import { follow, openField, openGroup, visitDestination } from '../workspace/navigation.js'
import { into } from '../workspace/scroll.js'

export function targetPath(m) {
  const pad = get(part(m.id)?.pad)
  const path = title(editor.session.p, m)
  return pad ? pad.name + ' · ' + path : path
}

export function destination(l, { caption, header, close } = {}) {
  const target = get(l.to)
  const b = part(l.to)
  const field = spec(editor.session.p, target, l.key).name
  const path = targetPath(target)
  const showField = target.kind !== 'route' || l.key !== 'amount'
  const name = showField ? path + ' · ' + field : path
  const showWire = header && target.kind === 'wire' && l.key === 'depth'
  const label = span('route-path')
  const go = short(
    'Reveal ' + name,
    showWire || !showField ? label : [label, span('route-field', ' · ' + field)],
    () => {
      close?.()
      if (target.kind === 'route') return follow({ to: target.to, key: target.key }, target.id)

      // keep Routes visible when the destination normally lives in its dock.
      const keepRoutes = !close && dockedTargets.has(target.kind)
      if (keepRoutes && !editor.view.together?.ids.includes(l.to))
        openGroup(name, [l.to + '.' + l.key])
      visitDestination(l)
      openField(l.to, l.key)
      const box = $('#editors [data-knob="' + l.to + '.' + l.key + '"]')
      if (box) {
        if (!editor.view.drawingId) into(box, $('#editors'))
        box.animate([{ opacity: 0.32 }, { opacity: 1 }], { duration: 360 })
      }
    },
    'key destination'
  )
  if (!b && target.kind !== 'pad')
    go.title += modulators.includes(target.kind) ? ' · motion' : ' · shared'
  return live(go, () => {
    const needs = requires(editor.session, target, l.key)
    const where = showWire ? linkName(target) : caption || path
    const text = needs ? needs + ' only · ' + where : where
    if (label.textContent !== text) label.textContent = text
  })
}
