import { motionPlot } from './route_motion.js'
import { div, row, span } from '../fabric/elements.js'
import { spec } from '../model/patch.js'
import { compactName, editor, get, part, tint } from '../workspace/context.js'
import { dialValue, power, source } from '../workspace/controls.js'
import { follow } from '../workspace/navigation.js'
import { responseControls, routeOptions, signedDepth } from './connection.js'

// a gesture can set an amount directly or scale somebody else's movement.
// keep the same pair of dials, changing what the gesture controls on the right.
function partner(link, id) {
  return link.from === id ? link.via : link.from
}

function response(link, scale, source) {
  const {
    scale: mode,
    curve,
    follow: tracking,
    multiplier,
    viaLevel
  } = responseControls(
    link,
    (from) => follow({ from }, link.id, editor.view.routeBack),
    source ? (link) => motionPlot(link, source) : undefined
  )
  curve.visibleOnly = true
  return div(
    'depth-response',
    row('depth-options', mode, tracking, multiplier, !scale && viaLevel),
    curve
  )
}

function depths(m, links, travel) {
  const other = partner(links[0], m.id)
  const shared = other && links.every((l) => partner(l, m.id) === other) && get(other)
  const owners = new Set(links.map((l) => part(l.to)).filter(Boolean))
  const pads = new Set([...owners].map((b) => b.pad))
  const factor = shared && row('depth-factor', span('', '×'), source(shared))

  function caption(link, target) {
    const owner = part(link.to)
    const pad = pads.size > 1 && get(owner?.pad)
    const partName = owners.size > 1 && owner && owner !== target && owner.name
    const module = target.kind === 'feed' ? get(target.to).name : compactName(target)
    const control = spec(editor.session.p, target, link.key).name
    return [pad?.name, partName, module, control].filter(Boolean).join(' · ')
  }

  function column(link, target, go) {
    const scale = link.from !== m.id
    const multiply = !shared && get(partner(link, m.id))
    const role = scale ? 'Via' : 'Depth'
    const label = multiply ? role + ' × ' + multiply.name : role
    const header = row('depth-target', power(link), go, routeOptions(link))
    if (travel && links.length > 1) {
      return div('depth-column travel-column', header, motionPlot(link, m))
    }
    const depth = (name) =>
      dialValue(link, 'amount', name, { accent: 'var(--ink)' }, signedDepth(link))
    const base = scale ? depth('Depth') : dialValue(target, link.key, 'Base')
    const amount = scale
      ? tint(dialValue(link, 'viaAmount', label, { accent: 'var(--ink)' }), m)
      : depth(label)
    return div(
      'depth-column',
      div('depth-main', header, row('depth-pair', base, amount)),
      links.length <= 3 && response(link, scale, travel && m)
    )
  }

  return { caption, column, factor }
}

export { depths }
