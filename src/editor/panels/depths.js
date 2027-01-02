import { spec } from '../model/patch.js'
import { motionPlot } from './route_motion.js'
import { div, row, span } from '../fabric/elements.js'
import { compactName, editor, get, getSource, part, tint } from '../workspace/context.js'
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

function captions(links) {
  const s = editor.session
  const owners = new Set(links.map((l) => part(l.to)))
  const pads = new Set([...owners].map((b) => b?.pad))
  const layered = new Set()
  for (const b of owners) {
    if (b?.pad && s.p.parts.some((other) => other !== b && other.pad === b.pad)) layered.add(b.pad)
  }
  const names = new Map()
  const targets = new Map()

  // Lead with the part on layered pads, so the distinguishing name
  // survives truncation. Expand only the labels that still collide.
  for (const l of links) {
    const m = get(l.to)
    const b = part(l.to)
    const pad = get(b?.pad)
    const field = spec(s.p, m, l.key).name
    const owner = owners.size > 1 && b?.name
    const kit = pad && (pads.size > 1 || s.pad !== pad.id) && pad.name
    const path = [
      ...(pad && layered.has(pad.id) ? [owner, kit] : [kit, owner]),
      m.kind === 'feed' ? get(m.to).name : compactName(m)
    ].filter((word, i, all) => word && all.indexOf(word) === i)
    const captions = path.map((_, i) => path.slice(0, i + 1).join(' · '))
    names.set(l, { field, captions })
    for (const label of captions) {
      const key = label + ' · ' + field
      if (!targets.has(key)) targets.set(key, m.id)
      else if (targets.get(key) !== m.id) targets.set(key, null)
    }
  }

  return (l) => {
    const { field, captions } = names.get(l)
    return captions.find((label) => targets.get(label + ' · ' + field)) || captions.at(-1)
  }
}

function depths(m, links, travel, voices) {
  const factorFor = (link) => (voices ? link.via : partner(link, m.id))
  const other = factorFor(links[0])
  const shared = other && links.every((l) => factorFor(l) === other) && getSource(other)
  const factor = shared && row('depth-factor', span('', '×'), source(shared))

  function column(link, target, go) {
    const header = row('depth-target', power(link), go, routeOptions(link))
    const multiply = !shared && getSource(factorFor(link))
    if (voices) return div('depth-column voice-column', header, voices.controls(link, multiply))
    if (travel && links.length > 1) {
      return div('depth-column travel-column', header, motionPlot(link, m))
    }
    const scale = link.from !== m.id
    const role = scale ? 'Via' : 'Depth'
    const label = multiply ? role + ' × ' + multiply.name : role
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

  return { caption: captions(links), column, factor }
}

export { depths }
