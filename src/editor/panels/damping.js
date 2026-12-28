import { defs } from '../../knf/patch/catalog.js'
import { math } from '../../host/wasm/module.js'
import { menu } from '../fabric/controls.js'
import { cmd, gap, head, panel, row, span, mark } from '../fabric/elements.js'
import { canvas, curve } from '../fabric/plot.js'
import { choke } from '../model/choke.js'
import { editor, tint } from '../workspace/context.js'
import { drag, pair, plotField, source } from '../workspace/controls.js'
import { live, motion } from '../workspace/live.js'
import { follow, selectPad } from '../workspace/navigation.js'

export function showDamping(d) {
  const pad = choke.receiver(editor.session.p.pads, d) || d
  if (pad && pad.id !== editor.session.pad) selectPad(pad.id)
  follow({ from: 'damp' })
}

export function dampingSource(m) {
  const open = () => showDamping(editor.session.padData)
  return live(source(m, 'source', m.name, open), (n) => {
    n.hidden = !dampingActive()
  })
}

function dampingActive() {
  const { p } = editor.session
  return (
    editor.view.follow?.from === 'damp' ||
    p.links.some((l) => l.from === 'damp' || l.via === 'damp') ||
    (p.device === 'Drum'
      ? p.pads.some((d) => (d.choke ? choke.receives(d) : d.restrike > 0))
      : !p.main.mode && p.main.restrike > 0)
  )
}

function padHeader(pads, d, inputs) {
  const label = !d.choke
    ? 'Same pitch'
    : !inputs.length
      ? 'No sender'
      : inputs.map((p) => p.name).join(' + ')
  const path = mark(span('damp-from', label + ' →'), label + ' → ' + d.name)
  const menuItems = () =>
    pads.filter(choke.receives).map((p) => ({
      ...cmd(p.name, () => showDamping(p), p === d ? 'check' : ''),
      hint: p.choke || 'Same pitch'
    }))
  const pad = menu('Damping on ' + d.name, menuItems, d.name, 'key damp-pad', 'down')
  return [path, pad]
}

function response(d, key, inputs) {
  const plot = canvas('Velocity → Damping · drag to set full cut', 'damp-response')
  const path = plot.trace(),
    point = plot.handle('Full cut')
  const position = (v) => 0.9 - 0.8 * math.damping(v * 127, d.cutAt)
  live(plot, () => {
    const on = d[key] > 0
    path(on ? curve(127, position) : 'M0 90H360')
    point(on ? d.cutAt / 127 : -1, 0.1)
    plot.text(on ? '' : 'Let ring')
  })
  const last = plot.handle('Hit', 'node hit')
  last(-1, 0)
  motion(plot, (i) => {
    const v = i?.x?.velocity
    const input = !inputs || inputs.some((p) => p.id === i?.scope?.slice(0, -1))
    last(input && v != null && d[key] ? v : -1, v == null ? 0 : position(v))
  })
  plotField(plot, d, () => 'cutAt')
  drag(
    plot,
    'Full cut at',
    () => true,
    (q) => {
      const s = editor.session
      if (!d[key]) s.update(d, key, defs.pad.cutTime.initial)
      s.update(d, 'cutAt', Math.max(1, Math.round(q.x * 127)))
    }
  )
  return plot
}

export function dampingEditor(m) {
  const s = editor.session
  const pads = s.p.pads
  const pad = s.padData
  const receiver = choke.receiver(pads, pad)
  const d = receiver || s.p.main
  const inputs = receiver && choke.senders(pads, receiver)
  const key = choke.time(d)
  const h = head('motion-header', source(m), gap())
  const box = tint(panel('motion-panel inset damping', h), m)
  if ((s.kit && !receiver) || (!s.kit && d.mode)) {
    box.append(
      span(
        'quiet',
        s.kit ? 'No receiver in ' + (pad?.choke || 'kit') : 'Re-strike needs polyphonic keys'
      )
    )
    return box
  }
  if (receiver) h.append(...padHeader(pads, receiver, inputs))
  else h.append(span('quiet', 'Same key'))
  box.append(
    response(d, key, inputs),
    row(
      'damp-controls',
      pair(d, 'cutAt', 'Cut velocity'),
      gap(),
      pair(d, key, d.choke ? 'Time' : 'Re-strike')
    )
  )
  return box
}
