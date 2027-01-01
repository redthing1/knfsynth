import { span, short } from '../../fabric/elements.js'
import { symbol } from '../../fabric/symbols.js'
import { chain } from '../../model/chain.js'
import { separated } from '../../model/outlets.js'
import { chainNodes, signalChain } from '../../model/patch.js'
import { compactName, editor, get, routeNames, val } from '../context.js'
import { signalControl } from '../controls.js'
import { live } from '../live.js'
import { openField } from '../navigation.js'
import { openPort, portLink, portName } from '../ports.js'

export function devices(b) {
  const p = editor.session.p
  const fx = chainNodes(b ? signalChain(b) : p.bus).filter((m) => m.kind !== 'lane')
  return b ? [...b.sources.flatMap((m) => [m, ...(m.modFx || [])]), ...fx] : [...fx, p.main]
}

export function shortcut(m, b, band = false) {
  const to = b?.wires?.filter((w) => w.from === m.id && w.to).map((w) => get(w.to).name)
  const label = separated(m) ? portName(m, band) : compactName(m)
  const name = (b ? b.name + ' · ' : '') + portName(m, band)
  const key = short(name, label, () => openPort(m, band), 'node-button')
  portLink(key, m, band)
  if (to?.length) key.title += ' → ' + to.join(' + ')
  if (m.follows) key.title += ' · Tuned from ' + get(m.follows).name
  if (m.kind === 'amp') key.title = 'Drag to move envelope'
  if (chain.reorderable(m)) key.dataset.insert = m.id
  if (chain.isMixer(m)) {
    key.append(span('path-count', symbol('parallel'), m.lanes.length))
    key.title = routeNames(m) || name
  }
  if (m.on != null) live(key, (n) => n.classList.toggle('bypassed', !val(m, 'on')))
  return key
}

export function outputLevel(b, source) {
  const m = source || b.amp
  const label = source ? compactName(source) + ' · Direct' : 'Part out'
  const name = b.name + ' · ' + (source ? label : 'Level after inserts')
  const button = short(name, label, () => openField(m.id, 'level'), 'node-button')
  button.dataset.listen = (source || b).id
  return signalControl(button, m, 'level')
}
