import { span, $ } from '../fabric/elements.js'
import { ms } from '../fabric/parameter.js'
import { choke } from '../model/choke.js'
import { scaledTime } from '../model/timing.js'
import { title } from '../model/patch.js'
import { get, editor, strokeLabel } from './context.js'

function read(name, value, scope) {
  const n = $('#value')
  if (!n) return
  if (!name) {
    const s = editor.session
    const pad = s.padData
    const count = pad ? s.group.length : s.p.parts.length
    const parts = count + (count === 1 ? ' part' : ' parts')
    const routes = s.p.links.length
    const grouped = pad?.choke
    const caption = pad
      ? pad.name + (grouped ? choke.suffix(pad) : ' · ' + parts)
      : parts + '  ·  ' + routes + (routes === 1 ? ' route' : ' routes')
    const label = span('patch-caption', caption)
    label.title = grouped ? caption + ' · ' + parts : caption
    n.replaceChildren(label)
  } else {
    n.replaceChildren(
      span('control-name', name),
      span('control-value', value ?? ''),
      ...(scope ? [span('control-scope', scope)] : [])
    )
  }
}

function showParam(p) {
  const s = editor.session,
    m = p.node
  if (!m) return
  const raw =
    m.kind === 'route'
      ? get(m.from).name + ' → ' + title(s.p, get(m.to), m.key)
      : title(s.p, m, p.key)
  const target = m.kind === 'route' ? get(m.to) : m
  const key = m.kind === 'route' ? m.key : p.key
  const desc = key === 'depth' && !target.to ? 'No target · ' + raw : raw
  const factor = scaledTime(s, m, p.key)
  const value =
    factor !== 1 && p.value
      ? p.format() + ' → ' + ms(p.value * factor)
      : [p.format(), p.secondary()].filter(Boolean).join(' · ')
  const stroke = s.has(m, p.key) ? strokeLabel(s) : 'Shared'
  read(desc, value, s.scopeFor(m) ? stroke : '')
}

export { read, showParam }
